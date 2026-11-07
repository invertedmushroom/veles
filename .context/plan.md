# Veles implementation frontier
@META tier=3 | status=IN_PROGRESS | current_milestone=M5b_Vite_Custom_UI

## Current frontier

- **Objective:** Browser-owned durable agent state with ephemeral remote execution.
- **Present baseline:** Protocol (`src/protocol/`), browser kernel + IndexedDB/OPFS storage adapters (`src/kernel/idb-storage.ts`, `src/kernel/opfs-blobs.ts`), Web Worker COMET runtime (`src/kernel/runtime.ts`), OpenAI-compatible SSE streaming adapter (`src/inference/openai-compatible.ts`), browser workspace tools (`src/kernel/tools.ts`), interactive approval resolution (`resolveApproval`), origin-isolated preview sandbox (`src/ui/preview-sandbox.ts`), Ephemeral Execution Gateway + client adapter (`services/gateway/server.ts`, `src/kernel/gateway-client.ts`), and the M5a Data-Coupled Worker `MessagePort` host & UI client (`src/kernel/worker-host.ts`, `src/ui/app-client.ts`) are implemented. Static validation, harness regressions (117 tests), and all six application suites (22 tests) pass.
- **Next task (Active Slice — M5b Vite + Custom UI Shell):**
  1. **M5b Vite & Custom UI Frontend:** Mount the custom visual UI directly on top of `VelesAppClient` (`src/ui/app-client.ts`) and `PreviewSandboxHost` (`src/ui/preview-sandbox.ts`) without modifying kernel or protocol modules.
  2. **M5b Live Browser Verification:** Run multi-tab Web Locks / BroadcastChannel observer checks and OPFS/IndexedDB persistence in Chromium.

```sh
rtk proxy uv run --locked python .autoresearch/prepare_and_eval.py --check-only
rtk proxy uv run --locked python -m unittest discover -s tests -v
rtk proxy node --experimental-strip-types --test tests/protocol.test.ts tests/kernel-m1.test.ts tests/kernel-m2.test.ts tests/kernel-m3.test.ts tests/gateway-m4.test.ts tests/e2e-m5.test.ts
```

Update this frontier, milestones, and verification results at handoff. Mark
completion only after the corresponding check executes successfully.

## Completed in M1.B, M2, M3, M4, & M5a

- `src/kernel/idb-storage.ts`: Implements `IndexedDbJournalBackend` (`commitAtomic` & `replaceWorkspaceAtomic` inside a single IndexedDB `readwrite` transaction across `workspaces`, `journal`, and `tree_manifests` object stores; resolves strictly on `tx.oncomplete` and guards against newer schema versions).
- `src/kernel/opfs-blobs.ts`: Implements `OpfsBlobBackend` (`opfs://blobs/<sha256>`) with `.tmp` staging and cleanup on quota/write errors.
- `src/kernel/runtime.ts`: Implements `AgentKernelRuntime` (`created -> preparing -> inferring -> awaiting_tool/approval -> executing_tool -> completed/cancelled/interrupted`), interactive `resolveApproval` resumption (`awaiting_approval -> ToolIntentLogged | ToolDenied -> inferring`), `ContextBuilder` (reconstructing LLM messages including `toolCalls` and `ToolDenied` strictly from committed `RunJournalRecord[]`), and boot recovery (`recoverUnfinishedRun` with live gateway status reconciliation via `tryReconcileGatewayStatus`).
- `src/inference/openai-compatible.ts`: Implements `OpenAICompatibleAdapter` normalizing SSE chunks into `{ deltaText, toolCalls, usage, finishReason }` with `AbortSignal`, `tool_calls` wire serialization, and per-run provider/model snapshot isolation.
- `src/kernel/tools.ts`: Implements `BrowserToolRegistry` with effect-classified workspace tools (`workspace.read_file`, `workspace.list_files`, `workspace.write_file`, `workspace.delete_file`), relative path confinement, and fallback gateway status delegation (`queryOperationStatus`).
- `src/ui/preview-sandbox.ts`: Implements `PreviewSandboxHost` enforcing `<iframe sandbox="allow-scripts">` without `allow-same-origin` (`SEC-INV-01`), opaque-origin `postMessage` validation, and deterministic `dispose()` cleanup.
- `services/gateway/server.ts` & `src/kernel/gateway-client.ts`: Implements `EphemeralExecutionGateway` (per-boot UUIDv4 `gatewayInstanceId`, bearer auth, `capabilityScope` enforcement, bounded subprocess execution in temp directories wiped in `finally`, `MAX_OPERATION_TTL_MS = 300_000` reaper, and secret redaction) and `GatewayToolExecutionAdapter` (SSE streaming with Stage-4 spoofing validation and `/v1/operations/:id` status reconciliation).
- `src/kernel/worker-host.ts` & `src/ui/app-client.ts`: Implements `KernelWorkerHost` and `VelesAppClient` communicating exclusively over `WorkerPortLike` (`MessagePort`) with zero storage/kernel imports in `src/ui/**` (`!INVARIANT [Coupling_Cohesion_Law]`).

## Milestones

| Milestone | Present | Remaining |
| :--- | :--- | :--- |
| M0: Protocol | `src/protocol/types.ts`, `validation.ts`; passing `tests/protocol.test.ts` (5/5) | Complete for v0.1 baseline |
| M1: Workspace | `src/kernel/journal.ts`, `blobs.ts`, `lock.ts`, `idb-storage.ts`, `opfs-blobs.ts`; passing `tests/kernel-m1.test.ts` (5/5) | Live multi-tab browser E2E check (M5b) |
| M2: Agent loop | `src/kernel/runtime.ts`, `src/inference/openai-compatible.ts`; passing `tests/kernel-m2.test.ts` (4/4) | Complete for v0.1 baseline |
| M3: Tools/preview | `src/kernel/tools.ts`, `resolveApproval` in `runtime.ts`, `src/ui/preview-sandbox.ts`; passing `tests/kernel-m3.test.ts` (3/3) | Complete for v0.1 baseline |
| M4: Gateway | `services/gateway/server.ts`, `src/kernel/gateway-client.ts`; passing `tests/gateway-m4.test.ts` (3/3) | Complete for v0.1 baseline |
| M5a: Worker-UI Bridge | `src/kernel/worker-host.ts`, `src/ui/app-client.ts`; passing `tests/e2e-m5.test.ts` (2/2) | M5b Vite + custom visual UI shell & live Chromium verification |

## Acceptance scenarios

| Scenario | Required observation | Current evidence |
| :--- | :--- | :--- |
| 1 | Gateway loss during inference recovers deterministically | Verified in `tests/kernel-m2.test.ts` & `tests/e2e-m5.test.ts` (`interrupted:gateway_disconnected_safe_to_retry`) |
| 2 | Gateway loss during tool execution has a defined outcome | Verified in `tests/kernel-m2.test.ts`, `tests/gateway-m4.test.ts`, & `tests/e2e-m5.test.ts` |
| 3 | Reload preserves committed state and interrupts the active run | Verified in `tests/kernel-m1.test.ts`, `tests/kernel-m2.test.ts`, & `tests/e2e-m5.test.ts` |
| 4 | Dispatched non-idempotent tools are never blindly replayed after gateway restart; reconnect reconciles buffered outcome | Verified in `tests/protocol.test.ts`, `tests/kernel-m2.test.ts`, `tests/gateway-m4.test.ts`, & `tests/e2e-m5.test.ts` |
| 5 | A second tab is a read-only observer and cannot mutate the workspace | Verified over `MessagePort` in `tests/e2e-m5.test.ts` & `tests/kernel-m1.test.ts`; live browser check pending (M5b) |
| 6 | Quota failure preserves committed metadata and file mappings | Verified over `MessagePort` in `tests/e2e-m5.test.ts` & `tests/kernel-m1.test.ts` |
| 7 | Corrupt archives are rejected without publishing invalid state | Verified over `MessagePort` in `tests/e2e-m5.test.ts` & `tests/kernel-m1.test.ts` |
| 8 | Preview origin isolation and gateway capability enforcement hold | Verified in `tests/protocol.test.ts`, `tests/kernel-m3.test.ts`, `tests/gateway-m4.test.ts`, & `tests/e2e-m5.test.ts` |
| 9 | Provider/model switching preserves run isolation | Verified in `tests/kernel-m2.test.ts` & `tests/e2e-m5.test.ts` |
| 10 | Gateway expiry retains no user content and redacts secrets | Verified in `tests/gateway-m4.test.ts` & `tests/e2e-m5.test.ts` |

## Current decisions and verification gaps

- Keep `src/protocol/`, `src/kernel/`, and `src/inference/` seams until a second consumer justifies more packages.
- Preserve distinct `ToolIntentLogged` and `ToolDispatched` records for crash recovery.
- Archive handling uses Web-standard Base64 and Crypto; `IndexedDbJournalBackend` and `OpfsBlobBackend` are verified against injected browser API contracts in Node.
- Live Chromium multi-tab Web Locks, OPFS, and gateway HTTP integration remain separate checks from Node unit/adapter tests.
