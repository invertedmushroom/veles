# Veles implementation frontier
@META tier=3 | status=IN_PROGRESS | current_milestone=v0.1_Baseline_Verified

## Current frontier

- **Objective:** Browser-owned durable agent state with ephemeral remote execution.
- **Present baseline:** Protocol (`src/protocol/`), browser kernel + IndexedDB/OPFS storage adapters (`src/kernel/idb-storage.ts`, `src/kernel/opfs-blobs.ts`), Web Worker COMET runtime (`src/kernel/runtime.ts`, `src/kernel/abort.ts`, `src/kernel/run-cancellation.ts`, `src/kernel/workspace-intelligence.ts`), 4-Layer Tiered `ContextBuilder` (with 1-line structural file signatures for CSV/TSV/JSON/HTML/JS/SVG), `VelesHarnessRouter` (`src/kernel/harness-router.ts`, with 8 domain-separated specialist capsules and per-inference `harnessRouting` provenance checkpoints), multi-tool batch execution, OPFS `sha256` drift annotations, repeated-error loop guard (`recordRepeatedCallLoopGuard`), & integrated multi-agent session manager (`src/kernel/agent-session.ts`, with explicit `unrestrictedTools` authority), OpenAI-compatible SSE streaming adapter (`src/inference/openai-compatible.ts`, including multimodal `ChatContentPart` `image_url` serialization), browser workspace tools (`src/kernel/tools.ts`, including `workspace.edit_file`, mechanical preflight verification on writes/edits, CSP-isolated `workspace.run_script`, proxy/DNS-validated `web.fetch_url`, `createSubagentTools` (`agent.delegate` + `agent.spawn`), `workspace.inspect_image`, `image.generate`, `image.transform`, and `registerGatewayToolSpecs`), interactive approval resolution (`resolveApproval`), origin-isolated multi-file preview sandbox (`src/ui/preview-sandbox.ts`, including CSS `url(...)` asset inlining, tombstone-aware `window.veles.kv` hydration, and `(generation, workspaceSeq)` diagnostic fencing), Ephemeral Execution Gateway + client adapter (`services/gateway/server.ts`, `src/kernel/gateway-client.ts`, including `/v1/capabilities` `toolDefinitions` discovery and safe Node startup-flag confinement), Data-Coupled Worker `MessagePort` host & UI client (`src/kernel/worker-host.ts`, `src/ui/app-client.ts`, streaming durable `JOURNAL_COMMITTED` events), and the Vite PWA chat-and-inspector workbench UI & Worker entrypoint (`src/kernel/worker-entry.ts`, `src/ui/service-presets.ts`, `src/ui/pwa-device-session.ts`, `src/ui/chat-timeline.ts`, `src/ui/ChatTimeline.tsx`, `src/ui/WorkspaceBrowsers.tsx`, `src/ui/WorkbenchLayout.tsx`, `src/ui/VelesWorkbenchApp.tsx`, `src/ui/workbench.css`, `src/ui/main.tsx`) are implemented. Static validation, harness regressions (157 tests), Node application suites plus run-control regressions (102/102 tests), and 14 offline Chromium Playwright E2E tests (`tests/browser/workbench.spec.ts`, `tests/browser/workbench-ui.spec.ts`, and `tests/browser/boundaries.spec.ts`) pass. Live OpenAI and TypeSafe cases retain prior baseline evidence and are excluded from offline checks.
- **Next tasks (Upcoming Roadmap):**
  - Generated-artifact follow-up: export `veles-ws-workspace-20-b1gu-seq-27.json` grows the player snake twice, including an empty `{}` segment in `eatFood`. Fix the generated game through its workspace; archive inputs remain unchanged.
  1. **Workspace-as-App Launcher & Docked Studio Polish:** Optional clean full-screen App Mode switcher across generated workspace apps, optional syntax-highlighted editor upgrade (e.g., lazy-loaded CodeMirror 6 / Monaco chunked outside Workbox precache), and direct in-UI script execution runner.
  2. **Isolated interactive chat cards:** Deferred by user choice; keep a separate tool/lifetime and sandbox from the generated application preview.
  3. **Rust Ephemeral Execution Gateway (`services/gateway-rs/`):** Optional replacement of the Node reference gateway with a single-binary Rust (`axum` + `tokio`) gateway enforcing OS-level sandbox confinement.

```sh
rtk proxy uv run --locked python .autoresearch/prepare_and_eval.py --check-only
rtk proxy uv run --locked python -m unittest discover -s tests -v
rtk npm test
rtk proxy npm run test:browser
```

Update this frontier, subsystem status, and verification results at handoff. Mark
completion only after the corresponding check executes successfully.

## Completed v0.1 Baseline Subsystems

- `src/kernel/idb-storage.ts`: Implements `IndexedDbJournalBackend` (`commitAtomic` & `replaceWorkspaceAtomic` inside a single IndexedDB `readwrite` transaction across `workspaces`, `journal`, and `tree_manifests` object stores; resolves strictly on `tx.oncomplete` and guards against newer schema versions).
- `src/kernel/opfs-blobs.ts`: Implements `OpfsBlobBackend` (`opfs://blobs/<sha256>`) with `.tmp` staging and cleanup on quota/write errors.
- `src/kernel/runtime.ts` & `src/kernel/agent-session.ts`: Implements `AgentKernelRuntime` (`created -> preparing -> inferring -> awaiting_tool/approval -> executing_tool -> completed/cancelled/interrupted`), interactive `resolveApproval` resumption (`awaiting_approval -> ToolIntentLogged | ToolDenied -> inferring`), 4-Layer Tiered `ContextBuilder` (reconstructing LLM messages from committed `RunJournalRecord[]` with live OPFS file tree injection, Chain-of-Draft folding for runs older than `hotRunWindow`, and pair-safe token compaction), `AgentManager` multi-session isolation, and boot recovery (`recoverUnfinishedRun` with live gateway status reconciliation via `tryReconcileGatewayStatus`).
- `src/inference/openai-compatible.ts`: Implements `OpenAICompatibleAdapter` normalizing SSE chunks into `{ deltaText, toolCalls, usage, finishReason }` with `AbortSignal`, OpenAI wire tool-name normalization (`workspace.write_file` <-> `workspace__write_file`), and per-run provider/model snapshot isolation.
- `src/kernel/tools.ts`: Implements `BrowserToolRegistry` with effect-classified workspace tools (`workspace.read_file`, `workspace.list_files`, `workspace.write_file`, `workspace.delete_file`), relative path confinement, and fallback gateway status delegation (`queryOperationStatus`).
- `src/ui/preview-sandbox.ts`: Implements `PreviewSandboxHost` and `compileMultiFileSrcdoc` enforcing `<iframe sandbox="allow-scripts">` without `allow-same-origin` (`SEC-INV-01`), inlining relative workspace CSS/JS/SVG assets, injecting a runtime error bridge, validating opaque-origin `postMessage` diagnostics, and executing deterministic `dispose()` cleanup.
- `services/gateway/server.ts` & `src/kernel/gateway-client.ts`: Implements `EphemeralExecutionGateway` (per-boot UUIDv4 `gatewayInstanceId`, bearer auth, `capabilityScope` enforcement, bounded subprocess execution in temp directories wiped in `finally`, `MAX_OPERATION_TTL_MS = 300_000` reaper, and secret redaction) and `GatewayToolExecutionAdapter` (SSE streaming with Stage-4 spoofing validation and `/v1/operations/:id` status reconciliation).
- `src/kernel/worker-host.ts`, `src/kernel/worker-entry.ts`, & `src/ui/app-client.ts`: Implements `KernelWorkerHost`, `bootBrowserKernelWorker`, and `VelesAppClient` communicating exclusively over `WorkerPortLike` (`MessagePort`) with zero storage/kernel imports in `src/ui/**` (`!INVARIANT [Coupling_Cohesion_Law]`), supporting `resolveUncertainTool` and `simulateChaos`.
- `src/ui/WorkbenchLayout.tsx`, `src/ui/VelesWorkbenchApp.tsx`, `src/ui/ChatTimeline.tsx`, `src/ui/WorkspaceBrowsers.tsx`, `src/ui/service-presets.ts`, `src/ui/pwa-device-session.ts`, `src/ui/workbench.css`, & `src/ui/main.tsx`: Implements the responsive Chat/Inspector workbench with a single header Files browser beside Delete with Files/Journal/Project tabs and import/export in Project, single Services overlay (`openai` / `gpt-4o` and `openai-decisions` / `gpt-6-luna` browser defaults plus PWA/device session controls for standalone install, Screen Wake Lock, native document fullscreen, prompted Service Worker updates, and `navigator.storage.persist()`), per-pane work-area fullscreen (`WorkbenchLayout`, `VelesWorkbenchApp`, `mountVelesWorkbench`), dark-teal palette (`#101c25` / `#15242e`), pointer-captured pane dividers releasing on `blur`/`pagehide`/`visibilitychange`, chronological session `ChatTimeline` with expandable tool/run details and Stop, interactive approval gate, `uncertain_tool_outcome` operator resolution banner, and SHA-256 content-addressed file/record inspector + collapsible-console sandboxed live preview.
- `playwright.config.ts`, `tests/browser/workbench.spec.ts`, `tests/browser/workbench-ui.spec.ts`, & `tests/browser/boundaries.spec.ts`: Implements the Chromium E2E verification suite (`npm run test:browser`, 14/14 passing) testing multi-tab `navigator.locks` contention (`ReadWrite_Leader` vs `ReadOnly_Observer`), real IndexedDB/OPFS persistence across `page.reload()`, `<iframe sandbox="allow-scripts">` opaque-origin `postMessage` telemetry, immediate chat submission and Stop across inference/approval, mobile navigation and pane fullscreen, PWA manifest/install/wake-lock/fullscreen/update controls, Project archive round-trips and read-only import guards, protected worker/proxy boundaries, and live browser-only OpenAI `gpt-4o` + `gpt-6-luna` / TypeSafe System One execution.

## Subsystem verification matrix

| Subsystem | Present | Verification status |
| :--- | :--- | :--- |
| SYS-PROTO: Protocol | `src/protocol/types.ts`, `validation.ts`; passing `tests/protocol.test.ts` (5/5) | Complete for v0.1 baseline |
| SYS-KERNEL: Storage & Locks | `src/kernel/journal.ts`, `blobs.ts`, `lock.ts`, `idb-storage.ts`, `opfs-blobs.ts`; passing `tests/kernel-storage.test.ts` & `tests/browser/workbench.spec.ts` | Complete for v0.1 baseline (Node + Chromium E2E) |
| SYS-KERNEL & SYS-INFERENCE: Runtime & Sessions | `src/kernel/runtime.ts`, `src/kernel/abort.ts`, `src/kernel/run-cancellation.ts`, `src/kernel/harness-router.ts`, `src/kernel/agent-session.ts`, `src/inference/openai-compatible.ts`; passing `tests/kernel-runtime.test.ts` (5/5), `tests/multimodal-subagent.test.ts` (5/5), `tests/harness-slices.test.ts`, & `tests/run-control.test.ts` | Complete for v0.1 baseline + M4.2/M4.3 + In-Browser Harness |
| SYS-KERNEL & SYS-UI: Browser Tools & Preview | `src/kernel/tools.ts`, `resolveApproval` in `runtime.ts`, `src/ui/preview-sandbox.ts`; passing `tests/kernel-tools-preview.test.ts` (4/4), `tests/multimodal-subagent.test.ts` (5/5), `tests/harness-slices.test.ts`, & `tests/browser/boundaries.spec.ts` (4/4) | Complete for v0.1 baseline + M4.2/M4.3 + In-Browser Harness |
| SYS-GATEWAY: Ephemeral Gateway | `services/gateway/server.ts`, `src/kernel/gateway-client.ts`; passing `tests/gateway.test.ts` (4/4) | Complete for v0.1 baseline |
| SYS-UI & SYS-KERNEL: Worker Bridge & Workbench | `src/kernel/worker-host.ts`, `src/kernel/worker-entry.ts`, `src/ui/app-client.ts`, `src/ui/service-presets.ts`, `src/ui/pwa-device-session.ts`, `src/ui/chat-timeline.ts`, `src/ui/ChatTimeline.tsx`, `src/ui/WorkspaceBrowsers.tsx`, `src/ui/WorkbenchLayout.tsx`, `src/ui/VelesWorkbenchApp.tsx`, `src/ui/main.tsx`; passing `tests/worker-bridge-e2e.test.ts`, `tests/run-control.test.ts`, `tests/browser/workbench.spec.ts` (6/6), & `tests/browser/workbench-ui.spec.ts` (4/4) | Complete for v0.1 baseline (Node + Chromium E2E) |

## Acceptance scenarios

| Scenario | Required observation | Current evidence |
| :--- | :--- | :--- |
| 1 | Gateway loss during inference recovers deterministically | Verified in `tests/kernel-runtime.test.ts`, `tests/worker-bridge-e2e.test.ts`, & `tests/browser/workbench.spec.ts` (`interrupted:gateway_disconnected_safe_to_retry`) |
| 2 | Gateway loss during tool execution has a defined outcome | Verified in `tests/kernel-runtime.test.ts`, `tests/gateway.test.ts`, & `tests/worker-bridge-e2e.test.ts` |
| 3 | Reload preserves committed state and interrupts the active run | Verified in `tests/kernel-storage.test.ts`, `tests/kernel-runtime.test.ts`, `tests/worker-bridge-e2e.test.ts`, & `tests/browser/workbench.spec.ts` |
| 4 | Dispatched non-idempotent tools are never blindly replayed after gateway restart; reconnect reconciles buffered outcome | Verified in `tests/protocol.test.ts`, `tests/kernel-runtime.test.ts`, `tests/gateway.test.ts`, `tests/worker-bridge-e2e.test.ts`, & `tests/browser/workbench.spec.ts` |
| 5 | A second tab is a read-only observer and cannot mutate the workspace | Verified in `tests/kernel-storage.test.ts`, `tests/worker-bridge-e2e.test.ts`, & live multi-tab Chromium `tests/browser/workbench.spec.ts` |
| 6 | Quota failure preserves committed metadata and file mappings | Verified in `tests/kernel-storage.test.ts`, `tests/worker-bridge-e2e.test.ts`, & `tests/browser/workbench.spec.ts` |
| 7 | Corrupt archives are rejected without publishing invalid state | Verified in `tests/kernel-storage.test.ts` & `tests/worker-bridge-e2e.test.ts` |
| 8 | Preview origin isolation and gateway capability enforcement hold | Verified in `tests/protocol.test.ts`, `tests/kernel-tools-preview.test.ts`, `tests/gateway.test.ts`, `tests/worker-bridge-e2e.test.ts`, `tests/browser/workbench.spec.ts`, & `tests/browser/boundaries.spec.ts` |
| 9 | Provider/model switching preserves run isolation | Verified in `tests/kernel-runtime.test.ts`, `tests/worker-bridge-e2e.test.ts`, & `tests/browser/workbench.spec.ts` |
| 10 | Gateway expiry retains no user content and redacts secrets | Verified in `tests/gateway.test.ts` & `tests/worker-bridge-e2e.test.ts` |

## Review hardening verified

- One activation of `Auto-Repair (1x)` permits one repair; preview eligibility uses the mounted generation and file hashes, including after journal-only approval changes.
- Optional classifiers return deterministic fallback at the configured deadline even when cancellation is ignored, and each inference round records credential-free `harnessRouting` provenance (`DL-0006`).
- Run timing and cumulative request usage survive multiple approval pauses and runtime recreation through committed journal records.
- Explicit `unrestrictedTools` authority survives Worker updates and recovery, protected browser services (`/api/sandbox/worker.js` and `/api/proxy/fetch`) reject unvalidated fallbacks, restricted Node startup options block host-loading flags, and preview KV hydration preserves startup writes and deletion tombstones (`DL-0005`).
- Durable `JOURNAL_COMMITTED` streaming, ephemeral pending turn cards, session-tail run targeting, uncooperative Stop across inference/classifiers/tools/delegated children (`awaitWithAbort` + `uncertainRunIds`), the Files/Journal/Project browser, single Services overlay, and collapsible preview diagnostics are verified (`DL-0007`).
- Verification: `npm run check`, `npm run build` (PWA precache 600.68 KiB), `npm test` (113/113), and 15/15 offline Chromium cases pass (including nested folder tree, direct in-browser code editing, atomic `DELETE_WORKSPACE_FILE`, multi-file upload, preview entry selector, and standalone HTML page export). Live OpenAI/TypeSafe cases retain prior baseline evidence and were not rerun.

## Current decisions

- Keep `src/protocol/`, `src/kernel/`, and `src/inference/` seams until a second consumer justifies more packages.
- Preserve distinct `ToolIntentLogged` and `ToolDispatched` records for crash recovery.
- Archive handling uses Web-standard Base64 and Crypto; `IndexedDbJournalBackend` and `OpfsBlobBackend` are verified both against injected browser API contracts in Node (`tests/kernel-storage.test.ts`) and in real Chromium (`tests/browser/workbench.spec.ts`).

## Program runner and desktop shell

**Goal:** The workbench becomes a window manager. Chat, Files, Journal, Preview, generated workspace apps, and uploaded programs are apps in windows. A user uploads a `.wasm` file and runs it like an executable.

### Implemented (2026-12-11, branch `wasi-runner`, uncommitted)

Slices 1 and 2 are done: the byte-read request on the Worker port, and a user-launched WASI preview1 runner in the Inspector. Contract and invariants: `subsystems/browser-kernel.md` (`PROG-INV-01..03`, `PROG-SCAR-01..02`). Decision record: `DL-0011`.

- Verification: `npm run check` passes; `npm test` 133/133 (17 new); `npm run test:browser` 25/25 (4 new, `tests/browser/programs.spec.ts`).
- Production build: the 4 program cases and a Rust `wasm32-wasip1` binary (91 KiB; arguments, exit code 5, panic, 8 MiB allocation, 1 MiB output limit, stop of an infinite loop in about 120 ms) passed against `vite preview`.
- The Rust binary imports 14 preview1 functions; all are implemented. Unimplemented calls return `ENOSYS` and are named in the result.

Provisional limits (`PROGRAM_LIMITS`, not yet reviewed): 32 MiB program, 30 s run, 1 MiB output, 256 MiB memory.

Known limits of this slice:

- No file access and no keyboard input: `fd_read` on stdin returns end of file, and every path lookup fails.
- The memory limit is checked at start and on host calls only. A program that grows memory without calling the host is stopped by the time limit instead.
- Output sent in the last few milliseconds before a long silent computation can stay buffered until the next write or exit.
- Selecting another file ends a running program (its panel unmounts).
- A failed byte read also sets the client's global `lastError`.
- Verified in Chrome 158 only. Firefox, Safari, and mobile are untested.

### Decisions

| ID | Decision | Status |
| :--- | :--- | :--- |
| D1 | Runner inside the current Inspector before the window manager | Done |
| D2 | In-house preview1 subset, no third-party package | Done (`DL-0011`) |
| D3 | No stdin in the first slice; JSPI later, with an "unsupported browser" result | First part done; JSPI open |
| D4 | File access: read-only snapshot with writes staged until exit | Open (recommended) |
| D5 | Programs are user-launched only; no agent tool | Done (`DL-0011`) |
| D6 | Limit values | Provisional; needs review |
| D7 | `web.fetch_url` direct mode: an explicit, user-enabled setting for browser-direct fetching of cross-origin-readable URLs | Accepted by the user 2026-12-11; not implemented. Changes `DL-0005` and the proxy cases in `tests/browser/boundaries.spec.ts` |

### Next slices (each ends in a check)

3. File snapshot and staged writes, blocked for an observer tab and on a hash mismatch (D4).
4. Window manager with chat, files, preview, and programs as windows; mobile keeps the current layout.
5. Terminal with stdin through JSPI.
6. Emscripten and wasm-bindgen apps through the preview frame with binary assets.

Separate from the runner:

- `web.search` reports the real failure reason. Today every failure, including a provider without `web_search_preview`, becomes the generic offline text. The Pages build defaults to `veles-demo`, which cannot search.
- D7 direct fetch.

### Browser evidence for later slices (throwaway probe, Chrome 158, `http://127.0.0.1`, 2026-12-10)

Inside `<iframe sandbox="allow-scripts" srcdoc>` (origin `null`):

- JSPI was present: a wasm call awaited an async host import (`WebAssembly.Suspending` + `WebAssembly.promising`) without `SharedArrayBuffer`. Relevant to slice 5.
- With COOP and COEP on the page and `allow="cross-origin-isolated"` on the frame, the frame was isolated and a `blob:` Worker had `SharedArrayBuffer`; a `data:` Worker did not. GitHub Pages cannot set these headers.
- Under the program frame policy a `blob:` Worker is blocked; only the `data:` Worker loads.

### Open risks

- A program that exhausts memory may take the kernel Worker with it. Committed state is durable; an active run would be interrupted. Untested.
- Floating windows suit desktop screens; the current layout has mobile navigation that slice 4 must keep or replace.
- An opaque-origin frame cannot use OPFS, so every file a program sees must come from the host. Synchronous WASI file calls then need a snapshot, JSPI, or `SharedArrayBuffer`.
