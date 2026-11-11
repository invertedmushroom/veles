# Veles

A browser-native agent runtime under development. The target architecture keeps
workspace files, conversations, approvals, and the run journal in a browser Worker
using IndexedDB and OPFS. A future gateway provides ephemeral inference and tool
execution. See the [architecture](.context/architecture.l1-l3.md).

## Current state

| Area | Present | Status |
| :--- | :--- | :--- |
| Protocol | Types, validators, transitions, recovery decisions, `MessagePort` wire contracts | Five unit tests pass (`tests/protocol.test.ts`) |
| Kernel & Storage | Journal, blobs, leases, archives, `IndexedDbJournalBackend`, `OpfsBlobBackend` | Five storage/adapter tests pass (`tests/kernel-storage.test.ts`) |
| Worker Loop, Sessions & Inference | `AgentKernelRuntime`, 4-Layer `ContextBuilder`, `AgentManager`, `OpenAICompatibleAdapter` | Five runtime/session/streaming tests pass (`tests/kernel-runtime.test.ts`) |
| Browser Tools & Preview | `BrowserToolRegistry`, `RESOLVE_APPROVAL` resumption, `PreviewSandboxHost` & `compileMultiFileSrcdoc` (`SEC-INV-01`) | Three tool/approval/sandbox tests pass (`tests/kernel-tools-preview.test.ts`) |
| Ephemeral Gateway | `EphemeralExecutionGateway` (`services/gateway/server.ts`), `GatewayToolExecutionAdapter` (`src/kernel/gateway-client.ts`) | Three gateway/sandbox/reconciliation tests pass (`tests/gateway.test.ts`) |
| Worker-to-UI Bridge & 3-Pane Workbench | `KernelWorkerHost` (`src/kernel/worker-host.ts`), `bootBrowserKernelWorker` (`src/kernel/worker-entry.ts`), `VelesAppClient` (`src/ui/app-client.ts`), `VelesWorkbenchApp` (`src/ui/VelesWorkbenchApp.tsx`), `WorkbenchLayout` (`src/ui/WorkbenchLayout.tsx`), `main.tsx` (`src/ui/main.tsx`) | Three Node `MessagePort` tests (`tests/worker-bridge-e2e.test.ts`) and three real-Chromium Playwright E2E tests (`tests/browser/workbench.spec.ts`, including live OpenAI `gpt-4o` SSE tool execution) pass |
| Development harness | Instructions, routing, context retrieval, client adapters, skill eval preparation | Static validation and Python regression suite pass |

All six Node application suites execute and pass (24 tests), alongside the Playwright Chromium E2E suite (`tests/browser/workbench.spec.ts`, 3 tests). The
[active plan](.context/plan.md) records the verified v0.1 baseline and upcoming roadmap.
Use `npm test` (or `node --experimental-strip-types --test ...`) for zero-dependency verification, `npm run test:browser` for Playwright Chromium E2E verification, or `npm run dev` / `npm run build` with Vite for the 3-Pane Workbench UI.

## Checks

Browser script execution and public fetching use the protected worker and stateless
validation proxy supplied by Vite dev and preview. Serving only `dist/` requires
equivalent endpoints; missing services produce explicit tool errors.

Run from this repository's root. Python checks use the standard library. The
application command uses Node's built-in TypeScript stripping.

```sh
rtk proxy python .autoresearch/prepare_and_eval.py --check-only
rtk proxy python -m unittest discover -s tests -v
rtk proxy node --experimental-strip-types --test tests/protocol.test.ts tests/kernel-storage.test.ts tests/kernel-runtime.test.ts tests/kernel-tools-preview.test.ts tests/gateway.test.ts tests/worker-bridge-e2e.test.ts
```

Use `rtk proxy uv sync --locked` to prepare the local Python environment;
`rtk proxy uv run --locked python ...` runs checks with that interpreter. The
Python checks validate the development harness; `npm test` exercises the Node
protocol, kernel, and gateway suites; and `npm run test:browser` verifies real
Chromium Web Locks, IndexedDB, OPFS, sandboxed preview, and live OpenAI SSE integration.

## Optional domain packs

The browser specialist is enabled by its condition in
`.harness/gates/decision-gates.json`. Core role specialists are independent of it.
Register a new domain with its `id`, `condition`, `inject_path`, `cold_memory`,
keywords or path globs, and optional supporting `references`. Add `priority` for
single-recommendation precedence and `paradigm` when needed. Registration drives
prompt routing, MCP recommendation, required-file checks, and content hashing.
No domain-specific Python change is required.

Reusable domain manuals live in `.context/references/<domain>/`; actual contracts
live in `.context/subsystems/`. The authoring scaffold lives at
`.harness/templates/00-subsystem-template.md`. To remove a domain, remove its
condition and then its owned specialist, references, and evaluation bundle.
Keep the core harness and its tests. See
[registration details](.context/subsystems/tooling.md#domain-pack-registration).

## Project context and tooling

- [Kernel contract](.context/subsystems/browser-kernel.md): source, storage/lease contracts, and browser integration gaps.
- [Execution protocol](.context/subsystems/execution-protocol.md): envelopes, acknowledgements, and recovery rules.
- [Browser specialist](.harness/specialists/typescript-browser-apps.md): conditional browser-runtime and PWA guidance.
- [Source inspection specialist](.harness/specialists/typescript-source-inspection.md): conditional verification of installed-package behavior, `.d.ts` declarations, compiler lib boundaries, and Node runtime flags from `node_modules/` evidence.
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
