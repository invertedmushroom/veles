# Veles

A browser-native agent runtime. A Web Worker owns durable workspace state —
files, conversations, approvals, and the run journal — in IndexedDB and OPFS;
the UI consumes typed projections over a `MessagePort` bridge; and remote
inference and tool execution stay ephemeral and never become the authority for
committed state. Agents read the dense
[architecture contract](.context/architecture.l1-l3.md); humans read the
standalone [architecture walkthrough](docs/architecture.html).

## Quickstart

```sh
npm install        # React runtime + Vite/TypeScript/Playwright toolchain
npm run dev        # 3-Pane Workbench UI on 127.0.0.1 (Vite dev server)
npm test           # all ten Node suites, zero-dependency type-stripped run
```

`npm test` needs a Node release supporting `--experimental-strip-types`
(verified on v22.23.2) and no credentials or network. Live inference in the
workbench and the live Playwright cases read keys from a local env file copied
from the committed env example (see Configuration).

## Current state

| Area | Present | Verified by |
| :--- | :--- | :--- |
| Protocol | Types, validators, transitions, recovery decisions, `MessagePort` wire contracts | `tests/protocol.test.ts` |
| Kernel & storage | Journal, blobs, leases, archives, `IndexedDbJournalBackend`, `OpfsBlobBackend` | `tests/kernel-storage.test.ts` |
| Worker loop, sessions & inference | `AgentKernelRuntime`, 4-Layer `ContextBuilder`, `AgentManager`, `OpenAICompatibleAdapter` | `tests/kernel-runtime.test.ts` |
| Browser tools & preview | `BrowserToolRegistry`, `RESOLVE_APPROVAL` resumption, `PreviewSandboxHost` & `compileMultiFileSrcdoc` (`SEC-INV-01`) | `tests/kernel-tools-preview.test.ts` |
| Program runner | User-launched WASI preview1 `.wasm` programs in an isolated frame: `ProgramHost` (`src/ui/program-host.ts`), `wasiProgramWorker` (`src/ui/wasi-worker.ts`), `ProgramRunner` (`src/ui/ProgramRunner.tsx`); standard streams only, no file or network access | `tests/program-runner.test.ts`, `tests/browser/programs.spec.ts` |
| Multimodal & subagents | `workspace.inspect_image` vision, `agent.delegate` delegation, gateway tool catalog | `tests/multimodal-subagent.test.ts` |
| In-browser agent harness | Multi-tool batching, sha256 drift detection, specialist router, fenced preview | `tests/harness-slices.test.ts` |
| Run control & projections | Durable journal projections, optimistic live commits, archive restore, Stop/cancellation | `tests/run-control.test.ts` |
| Ephemeral gateway | `EphemeralExecutionGateway` (`services/gateway/server.ts`), `GatewayToolExecutionAdapter` (`src/kernel/gateway-client.ts`) | `tests/gateway.test.ts` |
| Worker-to-UI bridge & 3-Pane Workbench | `KernelWorkerHost` (`src/kernel/worker-host.ts`), `bootBrowserKernelWorker` (`src/kernel/worker-entry.ts`), `VelesAppClient` (`src/ui/app-client.ts`), `VelesWorkbenchApp` (`src/ui/VelesWorkbenchApp.tsx`), `WorkbenchLayout` (`src/ui/WorkbenchLayout.tsx`) | `tests/worker-bridge-e2e.test.ts` plus the Chromium suites in `tests/browser/` |
| Development harness | Instructions, routing, context retrieval, client adapters, skill eval preparation | `tests/test_*.py` static validation and regression suite |

`npm test` runs all ten Node suites: 133 tests pass (verified 2026-12-11,
~2.6 s). `npm run check` (strict `tsc -b`) passes. `npm run test:browser` runs
the Chromium suites in `tests/browser/`; live-provider
cases skip when their keys are not configured (`tests/browser/workbench.spec.ts`).
The [active plan](.context/plan.md) records the verified baseline and roadmap.

## Configuration

Everything runs offline without credentials; variables below enable optional
live modes. Verified readers in parentheses.

- `VITE_OPENAI_API_KEY` (fallback `OPENAI_API_KEY`), `VITE_OPENAI_MODEL`,
  `VITE_OPENAI_BASE_URL`: in-browser OpenAI-compatible inference for the
  workbench and live Playwright cases (`vite.config.ts`).
- `TYPESAFE_API_KEY` / `JEV_API_KEY` and `OPENAI_API_KEY`, with `JEV_MODEL`:
  provider classification for the development-harness decision gates; absent
  keys leave deterministic offline routing active (`.harness/gates/run_gate.py`).
- `VELES_HTTPS_KEY_PATH`, `VELES_HTTPS_CERT_PATH`: local TLS key/cert files
  under `.certs/` for `npm run dev:https` / `npm run preview:https` device
  modes (`vite.config.ts`).
- `GROQ_API_KEY` enables the optional Groq provider in the live recall evaluation.

## Checks

`npm run eval:recall` uses the workbench's default OpenAI model and fresh synthetic data in an in-memory workspace. Four label trials and one paraphrased follow-up check whether the historical correction reached the model and whether it returned exactly the requested label. A patch trial checks the cited instruction, reason and exact changed lines after a later edit to the same file. A two-turn cache trial edits the workspace between requests, checks the retained messages on the wire and prints each turn's provider-reported usage. A reported cache hit count of zero is a valid measurement.

Run one case with `npm run eval:recall -- --case paraphrase`. Other case selectors are `labels`, `patch` and `cache`. Add `--provider groq` for Groq or `--model <id>` to select an available model on either provider.

### Checking a generated app

Paste a screenshot into the message box, drop files onto it, or use **Attach** to send images, PDFs and text documents alongside your prompt. Attachments belong to the chat and travel in a full workspace archive. Sharing a generated page exports its app files. Image and PDF interpretation depends on your selected provider and model.

For a visual or interaction problem, ask the agent to reproduce the symptom with `preview.test`, edit the app, and repeat the same inputs. For example, “Press D in the game and check the sprite size and animation callbacks.” Each check opens a fresh copy of the saved page, can click controls, fill text, press keys or tap canvas coordinates, and returns visible text, control bounds, frame intervals, errors and a snapshot of the first canvas. Expand the tool result in chat to see the image. Existing chats with an older saved tool list can use **New Chat** in the same workspace to get the current tools.

Ask the workbench agent to run `workspace.verify` with a source path and a test path. The source exports its functions with `module.exports`. The test is a synchronous JavaScript function body that calls those functions through `subject`, returns `true` on success, and throws or returns a diagnostic string on failure. Both files must be self-contained. The Code Inspector shows the latest result and the two SHA-256 hashes. Changing either input marks that result stale.

Open the [task board example](examples/task-board/preview/index.html) in a browser to move cards offline. With the workbench's OpenAI key configured, `npm run eval:board` seeds a temporary workspace with the same [JavaScript board](examples/task-board/preview/board.js), introduces a duplication bug, and asks the model to repair the move and pass the original test.

Browser script execution and public fetching use the protected worker and stateless
validation proxy supplied by Vite dev and preview. Serving only `dist/` requires
equivalent endpoints; missing services produce explicit tool errors.

Run from this repository's root. Python checks use the standard library. The
application command uses Node's built-in TypeScript stripping.

```sh
rtk proxy uv run --locked python .autoresearch/prepare_and_eval.py --check-only
rtk proxy uv run --locked python -m unittest discover -s tests -v
rtk proxy npm test
rtk proxy npm run check
```

Use `rtk proxy uv sync --locked` to prepare the local Python environment;
`rtk proxy uv run --locked python ...` runs checks with that interpreter. The
Python checks validate the development harness; `npm test` exercises the Node
protocol, kernel, and gateway suites; and `npm run test:browser` verifies real
Chromium Web Locks, IndexedDB, OPFS, sandboxed preview, and live OpenAI SSE integration.

## Optional domain packs

The browser, TypeScript and Rust source-inspection, verified-docs, concept-article,
and diagram-design specialists are enabled by their conditions in
`.harness/gates/decision-gates.json`. Core role specialists are independent of them.
Register a new domain with its `id`, `condition`, `inject_path`, `cold_memory`,
keywords or path globs, and optional supporting `references`. Add `priority` for
single-recommendation precedence and `paradigm` when needed. Registration drives
prompt routing, MCP recommendation, required-file checks, and content hashing.
No domain-specific Python change is required.

Reusable domain manuals live in `.context/references/<domain>/`; actual contracts
live in `.context/subsystems/`. The authoring scaffold lives at
`.harness/templates/00-subsystem-template.md`. To remove a domain, remove its
condition and then its owned specialist, references, assets, and evaluation bundle.
Retain shared resources still needed by another pack. Article requests take
precedence for MCP recommendations and load diagram rules for software figures.
Keep the core harness and its tests. See
[registration details](.context/subsystems/tooling.md#domain-pack-registration).

## Project context and tooling

- [Kernel contract](.context/subsystems/browser-kernel.md): source, storage/lease contracts, and browser integration gaps.
- [Execution protocol](.context/subsystems/execution-protocol.md): envelopes, acknowledgements, and recovery rules.
- [Browser specialist](.harness/specialists/typescript-browser-apps.md): conditional browser-runtime and PWA guidance.
- [Source inspection specialist](.harness/specialists/typescript-source-inspection.md): conditional verification of installed-package behavior, `.d.ts` declarations, compiler lib boundaries, and Node runtime flags from `node_modules/` evidence.
- [Rust source inspection specialist](.harness/specialists/rust-source-inspection.md): conditional verification of resolved crate sources, active features, trait dispatch, and SDK callback ownership and handoff.
- [Verified docs specialist](.harness/specialists/verified-docs.md): human documentation (README, guides under `docs/`, walkthroughs) with mechanically verified claims; interactive deep-dives live as standalone HTML in `docs/`.
- [Concept article specialist](.harness/specialists/concept-article.md): scrolling HTML technical articles and visual essays with code, math, and evidence.
- [Diagram design specialist](.harness/specialists/diagram-design.md): HTML/inline SVG architecture, protocol, state, data-layout, and lifecycle diagrams checked by `.harness/tools/verify-diagram-geometry.py`.
- [Windows shell guide](.harness/tools/windows-shell.md): execution-shell selection, quoting, encoding, and Windows filesystem behavior.
- [Operational notes](.context/symptom-cause-fix.md): project runtime troubleshooting and recovery checks.
- [Development tooling](.context/subsystems/tooling.md): MCP, graph maintenance, and local artifacts.
- [Decision gates](.context/subsystems/decision-gates.md): routing and client hook boundaries.

Keep `CONSTITUTION.md`, `AGENTS.md`, and `CLAUDE.md` byte-identical. The browser specialist's
[evaluation suite](.context/evals/typescript-browser-apps/EVALUATION.md) stays with
the skill and runs explicitly in temporary workspaces. Its intentionally incomplete
fixtures are not Veles application tests.

Optional headless runs and per-case Pareto recording are described in that guide.
Copy the example task/runner configs only when enabling model runs; static checks
do not launch agents.

Install RTK, uv, and ast-grep on PATH. Open the agent client at the Veles repository
root so `.mcp.json` and `.codex/config.toml` launch the local servers correctly.
The context server declares its MCP dependency inline for uv. Verify hook discovery
and enforcement in the intended client session.

Graph databases, Python environments, and traces are local artifacts:

```sh
rtk proxy uvx --from code-review-graph==2.3.9 code-review-graph build --repo .
```

## Google Antigravity

Open the Veles repository root as the workspace, with `uv` on PATH, and start a
new conversation. Existing `AGENTS.md` supplies the project rules.

- `.agents/mcp_config.json` registers both harness servers under `harness-` names.
- `.agents/hooks.json` registers `PreInvocation`, `PreToolUse`, and `Stop` through
  `.harness/gates/antigravity_gate.py`.
- In the App or IDE, inspect **Customizations > Hooks** and the MCP server list.
  CLI users can inspect `/hooks` and `/mcp`.

The adapter shares gate policy with the other clients and preserves normal tool
permissions. See [the Google hook contract](.context/subsystems/antigravity-hooks.md)
for bounded transcript handling and continuation guards. Synthetic fixtures and
direct MCP checks do not establish live client enforcement.
