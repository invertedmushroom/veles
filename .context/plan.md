# Veles implementation frontier
@META tier=3 | status=IN_PROGRESS | current_milestone=v0.1_Baseline_Verified

## Current frontier

- **Objective:** Browser-owned durable agent state with ephemeral remote execution.
- **Present baseline:** Protocol (`src/protocol/`), browser kernel + IndexedDB/OPFS storage adapters (`src/kernel/idb-storage.ts`, `src/kernel/opfs-blobs.ts`), Web Worker COMET runtime, 4-Layer Tiered `ContextBuilder`, `VelesHarnessRouter` (`src/kernel/harness-router.ts`, with 8 domain-separated specialist capsules and per-inference `harnessRouting` provenance checkpoints), multi-tool batch execution, OPFS `sha256` drift annotations, repeated-error loop guard (`recordRepeatedCallLoopGuard`), & integrated multi-agent session manager (`src/kernel/runtime.ts`, `src/kernel/agent-session.ts`, with explicit `unrestrictedTools` authority), OpenAI-compatible SSE streaming adapter (`src/inference/openai-compatible.ts`, including multimodal `ChatContentPart` `image_url` serialization), browser workspace tools (`src/kernel/tools.ts`, including `workspace.edit_file`, CSP-isolated `workspace.run_script`, proxy/DNS-validated `web.fetch_url`, `createSubagentTools` (`agent.delegate` + `agent.spawn`), `workspace.inspect_image`, `image.generate`, `image.transform`, and `registerGatewayToolSpecs`), interactive approval resolution (`resolveApproval`), origin-isolated multi-file preview sandbox (`src/ui/preview-sandbox.ts`, including CSS `url(...)` asset inlining, tombstone-aware `window.veles.kv` hydration, and `(generation, workspaceSeq)` diagnostic fencing), Ephemeral Execution Gateway + client adapter (`services/gateway/server.ts`, `src/kernel/gateway-client.ts`, including `/v1/capabilities` `toolDefinitions` discovery and safe Node startup-flag confinement), Data-Coupled Worker `MessagePort` host & UI client (`src/kernel/worker-host.ts`, `src/ui/app-client.ts`), and the Vite chat-and-inspector workbench UI & Worker entrypoint (`src/kernel/worker-entry.ts`, `src/ui/WorkbenchLayout.tsx`, `src/ui/VelesWorkbenchApp.tsx`, `src/ui/workbench.css`, `src/ui/main.tsx`) are implemented. Static validation, harness regressions (119 tests), Node application suites plus run-control regressions (63/63 tests), and all 13 Chromium Playwright E2E tests (`tests/browser/workbench.spec.ts`, `tests/browser/workbench-ui.spec.ts`, and `tests/browser/boundaries.spec.ts`, including live browser-only OpenAI `gpt-4o` SSE tool execution and TypeSafe System One specialist classification) pass.
- **Next tasks (Upcoming Roadmap):**
  1. **Collapsible OPFS Folder Tree & Preview Entry Selector:** Render nested workspace paths (`preview/`, `assets/`, `src/`) as collapsible folders in the Files popover with a dropdown in the inspector to select which `.html`/`.svg` entry file to mount.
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
- `src/ui/WorkbenchLayout.tsx`, `src/ui/VelesWorkbenchApp.tsx`, `src/ui/workbench.css`, & `src/ui/main.tsx`: Implements the responsive Chat/Inspector workbench with header Files/Journal browsers and pane fullscreen (`WorkbenchLayout`, `VelesWorkbenchApp`, `mountVelesWorkbench`), dark-teal palette (`#101c25` / `#15242e`), pointer-captured pane dividers releasing on `blur`/`pagehide`/`visibilitychange`, 4-stage COMET tool execution stepper, interactive approval gate, `uncertain_tool_outcome` operator resolution banner, and SHA-256 content-addressed file inspector + sandboxed live preview.
- `playwright.config.ts` & `tests/browser/workbench.spec.ts`: Implements the Chromium E2E verification suite (`npm run test:browser`, 5/5 passing) testing multi-tab `navigator.locks` contention (`ReadWrite_Leader` vs `ReadOnly_Observer`), real IndexedDB/OPFS persistence across `page.reload()`, `<iframe sandbox="allow-scripts">` opaque-origin `postMessage` telemetry, Stop and session recovery controls, and live browser-only OpenAI `gpt-4o` SSE tool execution.

## Subsystem verification matrix

| Subsystem | Present | Verification status |
| :--- | :--- | :--- |
| SYS-PROTO: Protocol | `src/protocol/types.ts`, `validation.ts`; passing `tests/protocol.test.ts` (5/5) | Complete for v0.1 baseline |
| SYS-KERNEL: Storage & Locks | `src/kernel/journal.ts`, `blobs.ts`, `lock.ts`, `idb-storage.ts`, `opfs-blobs.ts`; passing `tests/kernel-storage.test.ts` (5/5) & `tests/browser/workbench.spec.ts` | Complete for v0.1 baseline (Node + Chromium E2E) |
| SYS-KERNEL & SYS-INFERENCE: Runtime & Sessions | `src/kernel/runtime.ts`, `src/kernel/harness-router.ts`, `src/kernel/agent-session.ts`, `src/inference/openai-compatible.ts`; passing `tests/kernel-runtime.test.ts` (5/5), `tests/multimodal-subagent.test.ts` (5/5), & `tests/harness-slices.test.ts` (16/16) | Complete for v0.1 baseline + M4.2/M4.3 + In-Browser Harness |
| SYS-KERNEL & SYS-UI: Browser Tools & Preview | `src/kernel/tools.ts`, `resolveApproval` in `runtime.ts`, `src/ui/preview-sandbox.ts`; passing `tests/kernel-tools-preview.test.ts` (4/4), `tests/multimodal-subagent.test.ts` (5/5), `tests/harness-slices.test.ts` (16/16), & `tests/browser/boundaries.spec.ts` (4/4) | Complete for v0.1 baseline + M4.2/M4.3 + In-Browser Harness |
| SYS-GATEWAY: Ephemeral Gateway | `services/gateway/server.ts`, `src/kernel/gateway-client.ts`; passing `tests/gateway.test.ts` (4/4) | Complete for v0.1 baseline |
| SYS-UI & SYS-KERNEL: Worker Bridge & Workbench | `src/kernel/worker-host.ts`, `src/kernel/worker-entry.ts`, `src/ui/app-client.ts`, `src/ui/WorkbenchLayout.tsx`, `src/ui/VelesWorkbenchApp.tsx`, `src/ui/main.tsx`; passing `tests/worker-bridge-e2e.test.ts` (6/6) & `tests/browser/workbench.spec.ts` (6/6) | Complete for v0.1 baseline (Node + Chromium E2E) |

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
- Verification: `npm run build`, `npm test` (50/50), Chromium (10/10 across `workbench.spec.ts` and `boundaries.spec.ts`, including live OpenAI and TypeSafe System One), static architecture checks, and Python harness regressions (119/119) pass.

## Current decisions

- Keep `src/protocol/`, `src/kernel/`, and `src/inference/` seams until a second consumer justifies more packages.
- Preserve distinct `ToolIntentLogged` and `ToolDispatched` records for crash recovery.
- Archive handling uses Web-standard Base64 and Crypto; `IndexedDbJournalBackend` and `OpfsBlobBackend` are verified both against injected browser API contracts in Node (`tests/kernel-storage.test.ts`) and in real Chromium (`tests/browser/workbench.spec.ts`).

## Workbench interaction slice (2026-11-11)

Implemented header Files/Journal browsers, exclusive file-or-record inspection,
responsive two-pane layout, per-pane work-area fullscreen with Escape, and a
journal-backed chronological chat with expandable tool/run details. Chaos remains
available to kernel tests but has no UI controls. Workspace New/Delete/Export/Import
actions sit beside the workspace selector; the header gear opens the single Services
editor, including workspace telemetry. Browser startup selects OpenAI GPT-4o and
TypeSafe/Jev using environment credentials, with Demo available explicitly.

Submission appears immediately as an explicitly pending user turn, then is replaced
by its committed RunCreated event. Stop covers inference, classifier, approval,
tool execution and delegated children; late chunks/results cannot become new work.
Non-idempotent effects already dispatched by a parent or child remain uncertain.
Preview iframe identity survives tab/fullscreen changes. Interactive chat cards
are deliberately deferred. Design decision: DL-0007.

The preview fills the remaining inspector height with an independently collapsible
console. Services floats above the workbench rather than shrinking the iframe.
The 13 Chromium cases pass with the new control locations and real browser defaults;
offline fixtures explicitly select Demo or a mocked provider and Tier-0 routing.
