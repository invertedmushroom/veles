# SUBSYSTEM SPEC:SYS-KERNEL (Browser Web Worker Kernel & Durable Store)
@META subsystem=SYS-KERNEL | globs=["src/kernel/**","src/ui/**"] | specialist=".harness/specialists/cmcts-solver.md" | coupling_target=Data_Coupled | max_cyclomatic_v=10

## 1. @AUTHORITY_AND_SEAM_CONTRACT (NPTEL Coupling & Cohesion Gate)
- **Single-Writer State Authority:** `src/kernel/worker.ts::BrowserKernel` running inside a dedicated Web Worker (`navigator.locks.request("workspace:<id>", { mode: "exclusive", ifAvailable: true })`).
- **UI Thread Restriction:** `src/ui/**` communicates with `SYS-KERNEL` exclusively via a typed `MessagePort` (`KernelCommand` -> `KernelEvent`). The UI thread must never open `IndexedDB` or `OPFS` directly (*Content/Common Coupling Forbidden*).
- **Public Seam Interface (`Data Coupled` Only):**
  - `dispatch(cmd: KernelCommand) -> AsyncIterable<KernelEvent>`
  - `exportWorkspace(workspaceId: WorkspaceId) -> Promise<WorkspaceArchiveBundle>`
  - `importWorkspace(bundle: Uint8Array) -> Promise<Result<WorkspaceId, ImportError>>`

---

## 2. @STORAGE_ARCHITECTURE (IndexedDB Journal + Content-Addressed OPFS)
- **IndexedDB (`WorkspaceDB` v1):**
  - `workspaces`: `{ workspaceId, title, headSeq, activeRunId, updatedAt }`
  - `journal`: `{ [workspaceId, seq], eventId, runId, type, schemaVersion, timestamp, relatedOpId, payload }` (Monotonic append-only per `workspaceId`).
  - `tree_manifests`: `{ [workspaceId, seq], paths: Record<RelativePath, Sha256Hex> }`
- **OPFS (`opfs://blobs/<sha256>`):**
  - Stores workspace file contents and large tool artifacts as immutable, content-addressed blobs keyed by their lowercase hex `SHA-256` digest.
  - **Atomic File Edits:** A tool modifying a file writes the new content to `opfs://blobs/<new_sha256>` first, then commits the updated path-to-hash mapping inside the `IndexedDB` `ToolResultCommitted` journal transaction. Failed or aborted tool runs never corrupt existing workspace files.
- **Multi-Tab Coordination:**
  - On boot, the Worker requests an exclusive Web Lock `workspace:<workspaceId>` with `ifAvailable: true`.
  - If granted -> tab enters `ReadWrite_Leader` mode and broadcasts state deltas over `BroadcastChannel("workspace:<workspaceId>")`.
  - If denied (lock held by another tab) -> tab enters `ReadOnly_Observer` mode; all mutating commands return `ErrCode.WORKSPACE_LOCKED_BY_OTHER_TAB`.

---

## 3. @DYNAMIC_BEHAVIOR_MODEL (COMET Statechart & Causal `@FLOW`)
Operators: `->` sync call, `=>` async emission/return, `::` state read/write, `|` fallback branch.

### Run State Machine (`State --event[guard] / journal_commit--> NextState`)
```text
[created]              --cmd_start[is_leader] / commit(RunPreparing)-->                 [preparing]
[preparing]            --ctx_built / commit(CheckpointCommitted)-->                     [inferring]
[inferring]            --tool_call[policy==auto] / commit(ToolIntentLogged)-->          [awaiting_tool]
[inferring]            --tool_call[policy==ask] / commit(ApprovalRequested)-->          [awaiting_approval]
[awaiting_approval]    --user_approve / commit(ToolIntentLogged)-->                     [awaiting_tool]
[awaiting_approval]    --user_deny / commit(ToolDenied)-->                              [inferring]
[awaiting_tool]        --dispatch_sent / commit(ToolDispatched)-->                      [executing_tool]
[executing_tool]       --ack_4_committed / commit(ToolResultCommitted)-->               [inferring]
[executing_tool]       --crash_or_lost[effect==non_idempotent] / commit(Uncertain)-->   [interrupted]
[executing_tool]       --crash_or_lost[effect!=non_idempotent] / commit(Interrupted)--> [interrupted]
[inferring]            --assistant_final / commit(RunCompleted)-->                      [completed]
[*]                    --user_cancel / commit(RunCancelled)-->                          [cancelled]
[*]                    --unrecoverable_err / commit(RunFailed)-->                       [failed]
```

### Critical Execution Flows (`<= 5 words/step`)
```text
@FLOW [DurableToolExecution]:
  Worker::onToolCall -> IDB::commit(ToolIntentLogged) -> IDB::commit(ToolDispatched) => Adapter::run() => OPFS::putBlob(sha256) -> IDB::commit(ToolResultCommitted)

@FLOW [BootRecovery]:
  Worker::boot -> WebLock::tryAcquire -> IDB::readUnfinishedRun -> Reconciler::checkTail(lastEvent) => Gateway::status(opId) | IDB::commit(Interrupted)
```

---

## 4. !SUBSYSTEM_INVARIANTS & SCAR TISSUE (`!INVARIANT`)
- **`!INVARIANT [KERN-INV-01]` (Journal Intent Before Side-Effect):**
  - **Rule:** When a tool call is ready to execute, `IDB::commit(ToolIntentLogged)` must complete its transaction before any local OPFS write or remote Gateway request is initiated.
  - **Verification:** `tests/protocol.test.ts` & `tests/scenarios/s04_crash_before_ack.test.ts`
- **`!INVARIANT [KERN-INV-02]` (Zero Blind Replay of Non-Idempotent Tools):**
  - **Rule:** When recovering a run whose tail event is `ToolDispatched` with `effectClass === "non_idempotent"`, if the gateway is unreachable or its `gatewayInstanceId` has changed, the Kernel must transition the run to `interrupted` with `interruptReason: "uncertain_tool_outcome"` and await human resolution.
- **`!INVARIANT [KERN-INV-03]` (Preview Origin Isolation):**
  - **Rule:** Generated HTML/JS previews must render inside `<iframe sandbox="allow-scripts">` without `allow-same-origin`. Workspace files are injected via `postMessage` from the host UI.
- **`!INVARIANT [KERN-INV-04]` (Explicit Storage Quota Failure):**
  - **Rule:** When `IndexedDB` or `OPFS` throws `QuotaExceededError` or `SecurityError`, the Kernel must abort the transaction, keep the prior `headSeq` intact, and emit `STORAGE_QUOTA_EXCEEDED`—never report a false save.

---

## 5. @ATAM_QUALITY_ATTRIBUTES (Sensitivity & Trade-off Points)
- **Sensitivity Point (`SP-KERN-01`):** Journal replay length on workspace boot. Keep snapshot interval $\le 100$ journal events so cold-start replay stays $< 25\text{ms}$.
- **Trade-off Point (`TP-KERN-01`):** *Single Active Writer vs. Multi-Tab CRDT Complexity* — Chose exclusive `navigator.locks` writer + read-only observer tabs (`DL-0002`) to guarantee strict serializability of the run journal in v0.1.

---

## 6. @BASIS_PATH_VERIFICATION_SURFACE ($V(G)$ Coverage)
```bash
rtk proxy npx tsx --test tests/protocol.test.ts
```