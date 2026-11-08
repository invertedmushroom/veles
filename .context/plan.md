# Veles implementation frontier
@META tier=3 | status=IN_PROGRESS | current_milestone=v0.1_Baseline_Verified

## Current frontier

- **Objective:** Browser-owned durable agent state with ephemeral remote execution.
- **Present baseline:** Protocol (`src/protocol/`), browser kernel + IndexedDB/OPFS storage adapters (`src/kernel/idb-storage.ts`, `src/kernel/opfs-blobs.ts`), Web Worker COMET runtime, 4-Layer Tiered `ContextBuilder`, & integrated multi-agent session manager (`src/kernel/runtime.ts`, `src/kernel/agent-session.ts`), OpenAI-compatible SSE streaming adapter (`src/inference/openai-compatible.ts`), browser workspace tools (`src/kernel/tools.ts`), interactive approval resolution (`resolveApproval`), origin-isolated multi-file preview sandbox (`src/ui/preview-sandbox.ts`), Ephemeral Execution Gateway + client adapter (`services/gateway/server.ts`, `src/kernel/gateway-client.ts`), Data-Coupled Worker `MessagePort` host & UI client (`src/kernel/worker-host.ts`, `src/ui/app-client.ts`), and the Vite + 3-Pane Workbench UI & Worker entrypoint (`src/kernel/worker-entry.ts`, `src/ui/WorkbenchLayout.tsx`, `src/ui/VelesWorkbenchApp.tsx`, `src/ui/workbench.css`, `src/ui/main.tsx`) are implemented. Milestone 4.1 (Integrated Session Runtime: `AgentManager` wired into `KernelWorkerHost`, serialized session run queue, idle session journal persistence, child-session `parentSessionId` context isolation, per-workspace lock re-acquisition on `switchWorkspace`, and binary `Uint8Array` / `data:image/*` artifact uploads) is verified. Static validation, harness regressions (117 tests), all six Node application suites (25 tests), and all three real-Chromium Playwright E2E tests (`tests/browser/workbench.spec.ts`, including live browser-only OpenAI `gpt-4o` SSE tool execution into OPFS and sandboxed iframe preview) pass.
- **Next tasks (Upcoming Roadmap):**
  1. **Milestone 4.2 — Single-Child `agent.spawn` Delegation & Preview Code-Repair Loop:** Wire an `agent.spawn` / `agent.delegate` tool to `AgentManager` so a parent session can delegate a bounded task (such as repairing a preview runtime error reported by `PreviewSandboxHost`) to an isolated child `AgentSession` and resume once the child's result commits.
  2. **Milestone 4.3 — Durable `image.generate` Adapter, Repeated-Error Guard, & Unified Tool Catalog:** Implement `image.generate` behind `ToolExecutionAdapter` with pre-dispatch journaling (`ToolDispatched` before calling the remote API/WanGP gateway), add a deterministic repeated-error loop guard (`TokenEconomizer` pattern), and merge `/v1/capabilities` tools.
  3. **Collapsible OPFS Folder Tree & Preview Entry Selector:** Render nested workspace paths (`preview/`, `assets/`, `src/`) as collapsible folders in the Left Pane with a dropdown in the Right Pane to select which `.html`/`.svg` entry file to mount.
  4. **Rust Ephemeral Execution Gateway (`services/gateway-rs/`):** Optional replacement of the Node reference gateway with a single-binary Rust (`axum` + `tokio`) gateway enforcing OS-level sandbox confinement.

```sh
rtk proxy uv run --locked python .autoresearch/prepare_and_eval.py --check-only
rtk proxy uv run --locked python -m unittest discover -s tests -v
rtk proxy node --experimental-strip-types --test tests/protocol.test.ts tests/kernel-storage.test.ts tests/kernel-runtime.test.ts tests/kernel-tools-preview.test.ts tests/gateway.test.ts tests/worker-bridge-e2e.test.ts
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
- `src/ui/WorkbenchLayout.tsx`, `src/ui/VelesWorkbenchApp.tsx`, `src/ui/workbench.css`, & `src/ui/main.tsx`: Implements the 3-Pane Resizable Workbench UI + Top Authority Bar + Chaos Simulator (`WorkbenchLayout`, `VelesWorkbenchApp`, `mountVelesWorkbench`), dark-teal palette (`#101c25` / `#15242e`), pointer-captured pane dividers releasing on `blur`/`pagehide`/`visibilitychange`, 4-stage COMET tool execution stepper, interactive approval gate, `uncertain_tool_outcome` operator resolution banner, and SHA-256 content-addressed file inspector + sandboxed live preview.
- `playwright.config.ts` & `tests/browser/workbench.spec.ts`: Implements the Chromium E2E verification suite (`npm run test:browser`, 3/3 passing) testing multi-tab `navigator.locks` contention (`ReadWrite_Leader` vs `ReadOnly_Observer`), real IndexedDB/OPFS persistence across `page.reload()`, `<iframe sandbox="allow-scripts">` opaque-origin `postMessage` telemetry, Chaos Simulator recovery UI, and live browser-only OpenAI `gpt-4o` SSE tool execution.

## Subsystem verification matrix

| Subsystem | Present | Verification status |
| :--- | :--- | :--- |
| SYS-PROTO: Protocol | `src/protocol/types.ts`, `validation.ts`; passing `tests/protocol.test.ts` (5/5) | Complete for v0.1 baseline |
| SYS-KERNEL: Storage & Locks | `src/kernel/journal.ts`, `blobs.ts`, `lock.ts`, `idb-storage.ts`, `opfs-blobs.ts`; passing `tests/kernel-storage.test.ts` (5/5) & `tests/browser/workbench.spec.ts` | Complete for v0.1 baseline (Node + Chromium E2E) |
| SYS-KERNEL & SYS-INFERENCE: Runtime & Sessions | `src/kernel/runtime.ts`, `src/kernel/agent-session.ts`, `src/inference/openai-compatible.ts`; passing `tests/kernel-runtime.test.ts` (5/5) | Complete for v0.1 baseline (Node + live OpenAI E2E) |
| SYS-KERNEL & SYS-UI: Browser Tools & Preview | `src/kernel/tools.ts`, `resolveApproval` in `runtime.ts`, `src/ui/preview-sandbox.ts`; passing `tests/kernel-tools-preview.test.ts` (3/3) | Complete for v0.1 baseline |
| SYS-GATEWAY: Ephemeral Gateway | `services/gateway/server.ts`, `src/kernel/gateway-client.ts`; passing `tests/gateway.test.ts` (3/3) | Complete for v0.1 baseline |
| SYS-UI & SYS-KERNEL: Worker Bridge & Workbench | `src/kernel/worker-host.ts`, `src/kernel/worker-entry.ts`, `src/ui/app-client.ts`, `src/ui/WorkbenchLayout.tsx`, `src/ui/VelesWorkbenchApp.tsx`, `src/ui/main.tsx`; passing `tests/worker-bridge-e2e.test.ts` (3/3) & `tests/browser/workbench.spec.ts` (3/3) | Complete for v0.1 baseline (Node + Chromium E2E) |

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
| 8 | Preview origin isolation and gateway capability enforcement hold | Verified in `tests/protocol.test.ts`, `tests/kernel-tools-preview.test.ts`, `tests/gateway.test.ts`, `tests/worker-bridge-e2e.test.ts`, & `tests/browser/workbench.spec.ts` |
| 9 | Provider/model switching preserves run isolation | Verified in `tests/kernel-runtime.test.ts`, `tests/worker-bridge-e2e.test.ts`, & `tests/browser/workbench.spec.ts` |
| 10 | Gateway expiry retains no user content and redacts secrets | Verified in `tests/gateway.test.ts` & `tests/worker-bridge-e2e.test.ts` |

## Current decisions

- Keep `src/protocol/`, `src/kernel/`, and `src/inference/` seams until a second consumer justifies more packages.
- Preserve distinct `ToolIntentLogged` and `ToolDispatched` records for crash recovery.
- Archive handling uses Web-standard Base64 and Crypto; `IndexedDbJournalBackend` and `OpfsBlobBackend` are verified both against injected browser API contracts in Node (`tests/kernel-storage.test.ts`) and in real Chromium (`tests/browser/workbench.spec.ts`).
