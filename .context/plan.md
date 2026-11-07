# Veles implementation frontier
@META tier=3 | status=IN_PROGRESS | current_milestone=M4_Ephemeral_Gateway

## Current frontier

- **Objective:** Browser-owned durable agent state with ephemeral remote execution.
- **Present baseline:** Protocol (`src/protocol/`), browser kernel + IndexedDB/OPFS storage adapters (`src/kernel/idb-storage.ts`, `src/kernel/opfs-blobs.ts`), Web Worker COMET runtime (`src/kernel/runtime.ts`), OpenAI-compatible SSE streaming adapter (`src/inference/openai-compatible.ts`), browser workspace tools (`src/kernel/tools.ts`), interactive approval resolution (`resolveApproval`), and the origin-isolated preview sandbox (`src/ui/preview-sandbox.ts`) are implemented. Static validation, harness regressions (117 tests), and all four application suites (17 tests) pass.
- **Next task (Active Slice — M4 Ephemeral Gateway):**
  1. **M4 Gateway Server (`services/gateway/`):** Implement stateless HTTP/SSE tool execution and status querying (`queryOperationStatus`), enforcing `capabilityScope.writablePaths` confinement (`SEC-INV-02`, Scenario 8) and automatic session expiry cleanup (Scenario 10).
  2. **M5 Worker-Connected UI (`src/ui/`):** Connect main-thread UI state projections to `AgentKernelRuntime` over `MessagePort` and run live multi-tab browser verification.

```sh
rtk proxy uv run --locked python .autoresearch/prepare_and_eval.py --check-only
rtk proxy uv run --locked python -m unittest discover -s tests -v
rtk proxy node --experimental-strip-types --test tests/protocol.test.ts tests/kernel-m1.test.ts tests/kernel-m2.test.ts tests/kernel-m3.test.ts
```

Update this frontier, milestones, and verification results at handoff. Mark
completion only after the corresponding check executes successfully.

## Completed in M1.B, M2, & M3

- `src/kernel/idb-storage.ts`: Implements `IndexedDbJournalBackend` (`commitAtomic` & `replaceWorkspaceAtomic` inside a single IndexedDB `readwrite` transaction across `workspaces`, `journal`, and `tree_manifests` object stores; resolves strictly on `tx.oncomplete` and guards against newer schema versions).
- `src/kernel/opfs-blobs.ts`: Implements `OpfsBlobBackend` (`opfs://blobs/<sha256>`) with `.tmp` staging and cleanup on quota/write errors.
- `src/kernel/runtime.ts`: Implements `AgentKernelRuntime` (`created -> preparing -> inferring -> awaiting_tool/approval -> executing_tool -> completed/cancelled/interrupted`), interactive `resolveApproval` resumption (`awaiting_approval -> ToolIntentLogged | ToolDenied -> inferring`), `ContextBuilder` (reconstructing LLM messages including `toolCalls` and `ToolDenied` strictly from committed `RunJournalRecord[]`), and boot recovery (`recoverUnfinishedRun`).
- `src/inference/openai-compatible.ts`: Implements `OpenAICompatibleAdapter` normalizing SSE chunks into `{ deltaText, toolCalls, usage, finishReason }` with `AbortSignal`, `tool_calls` wire serialization, and per-run provider/model snapshot isolation.
- `src/kernel/tools.ts`: Implements `BrowserToolRegistry` with effect-classified workspace tools (`workspace.read_file`, `workspace.list_files`, `workspace.write_file`, `workspace.delete_file`) and relative path confinement.
- `src/ui/preview-sandbox.ts`: Implements `PreviewSandboxHost` enforcing `<iframe sandbox="allow-scripts">` without `allow-same-origin` (`SEC-INV-01`), opaque-origin `postMessage` validation, and deterministic `dispose()` cleanup.

## Milestones

| Milestone | Present | Remaining |
| :--- | :--- | :--- |
| M0: Protocol | `src/protocol/types.ts`, `validation.ts`; passing `tests/protocol.test.ts` (5/5) | Complete for v0.1 baseline |
| M1: Workspace | `src/kernel/journal.ts`, `blobs.ts`, `lock.ts`, `idb-storage.ts`, `opfs-blobs.ts`; passing `tests/kernel-m1.test.ts` (5/5) | Live multi-tab browser E2E check (M5) |
| M2: Agent loop | `src/kernel/runtime.ts`, `src/inference/openai-compatible.ts`; passing `tests/kernel-m2.test.ts` (4/4) | Live Worker MessagePort & gateway HTTP wiring (M4/M5) |
| M3: Tools/preview | `src/kernel/tools.ts`, `resolveApproval` in `runtime.ts`, `src/ui/preview-sandbox.ts`; passing `tests/kernel-m3.test.ts` (3/3) | Live DOM iframe integration in UI shell (M5) |
| M4: Gateway | Target protocol contract | Ephemeral HTTP/SSE streaming (`services/gateway/`), capability enforcement, bounded execution/cleanup |
| M5: UI/integration | `src/ui/preview-sandbox.ts` | Worker-connected UI shell (`src/ui/`) and end-to-end browser scenarios |

## Acceptance scenarios

| Scenario | Required observation | Current evidence |
| :--- | :--- | :--- |
| 1 | Gateway loss during inference recovers deterministically | Verified in `tests/kernel-m2.test.ts` (`interrupted:gateway_disconnected_safe_to_retry`) |
| 2 | Gateway loss during tool execution has a defined outcome | Verified in `tests/kernel-m2.test.ts` (`interrupted:uncertain_tool_outcome`) |
| 3 | Reload preserves committed state and interrupts the active run | Verified in `tests/kernel-m1.test.ts` & `tests/kernel-m2.test.ts` (`ContextBuilder` ignores uncommitted deltas) |
| 4 | Dispatched non-idempotent tools are never blindly replayed after gateway restart | Verified in `tests/protocol.test.ts` & `tests/kernel-m2.test.ts` (`canAutoRetry: false`) |
| 5 | A second tab is a read-only observer and cannot mutate the workspace | Verified with `InMemoryLockProvider` (`tests/kernel-m1.test.ts`); live browser check pending |
| 6 | Quota failure preserves committed metadata and file mappings | Verified for memory, `IndexedDbJournalBackend`, and `OpfsBlobBackend` (`tests/kernel-m1.test.ts`) |
| 7 | Corrupt archives are rejected without publishing invalid state | Verified with SHA-256 tamper & rollback test (`tests/kernel-m1.test.ts`) |
| 8 | Preview origin isolation and gateway capability enforcement hold | Local path confinement & `PreviewSandboxHost` (`sandbox="allow-scripts"`) verified (`tests/protocol.test.ts`, `tests/kernel-m3.test.ts`); gateway pending (M4) |
| 9 | Provider/model switching preserves run isolation | Verified in `tests/kernel-m2.test.ts` (`OpenAICompatibleAdapter` & `AgentKernelRuntime`) |
| 10 | Gateway expiry retains no user content | Not implemented (M4) |

## Current decisions and verification gaps

- Keep `src/protocol/`, `src/kernel/`, and `src/inference/` seams until a second consumer justifies more packages.
- Preserve distinct `ToolIntentLogged` and `ToolDispatched` records for crash recovery.
- Archive handling uses Web-standard Base64 and Crypto; `IndexedDbJournalBackend` and `OpfsBlobBackend` are verified against injected browser API contracts in Node.
- Live Chromium multi-tab Web Locks, OPFS, and gateway HTTP integration remain separate checks from Node unit/adapter tests.
