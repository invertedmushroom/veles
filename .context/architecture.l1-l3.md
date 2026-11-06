# Living Architecture: Browser-Native Agent Harness
@META tier=3 | standard=ISO_42010_COMET | foundation=invertedmushroom/three | primary_lang=TypeScript

## LEVEL 1: System Context & Authority Invariant
- **System Purpose:** Browser-native AI agent harness with browser-owned durable state (`IndexedDB` + `OPFS`) and stateless, ephemeral remote execution (`Gateway`).
- **Core Authority Law:** The browser Web Worker is the single durable authority for conversations, workspace files, checkpoints, approvals, and the run journal. The gateway is strictly ephemeral and must never be required to reconstruct a committed workspace.
- **Quality Attribute Priority (ATAM):** `1. Crash/Recovery Integrity > 2. Origin & Capability Security > 3. Provider/Model Independence > 4. Latency`
- **Verification Gate Commands:**
  - `Static Harness Check`: `rtk proxy python .autoresearch/prepare_and_eval.py --check-only`
  - `Type & Lint Check`: `rtk pnpm typecheck`
  - `Scenario Suite`: `rtk pnpm test:scenarios`

---

## LEVEL 2: Deep Module Seam Map (Coupling Target: `Data Coupled` Only)

| Subsystem ID | Path Glob | Runtime Host | Public Seam / Port | Single-Writer Authority | Detailed Spec |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `SYS-KERNEL` | `src/kernel/**` | Browser Web Worker | `dispatch(cmd: KernelCmd) -> AsyncIterable<KernelEvent>` | `navigator.locks("ws:<id>")` -> `IndexedDB` + `OPFS` | `subsystems/browser-kernel.md` |
| `SYS-PROTO` | `src/protocol/**` | Shared (Pure TS) | `validateCmd()`, `validateEvent()`, `ProtocolEnvelope` | Stateless Pure Schema | `subsystems/execution-protocol.md` |
| `SYS-GATEWAY` | `services/gateway/**` | Ephemeral Node/Bun/Rust | `POST /v1/inference`, `POST /v1/tools/execute`, `GET /v1/operations/:id` | Ephemeral Process Memory (`gatewayInstanceId`) | `subsystems/execution-protocol.md` |
| `SYS-UI` | `src/ui/**` | Browser Main Thread | `MessagePort` to Worker + `<iframe sandbox="allow-scripts">` | Ephemeral View Projection | `subsystems/browser-kernel.md` |

---

## LEVEL 3: COMET Run Statechart & Crash-Window Flows (`@FLOW` & `!INV`)

### Run Lifecycle Statechart (`State --event[guard] / journal_action--> NextState`)
```text
[created] --start[lock_acquired] / append(RunPreparing)--> [preparing]
[preparing] --ctx_ready / append(CheckpointCommitted)--> [inferring]
[inferring] --tool_call[policy==auto] / append(ToolIntentLogged)--> [executing_tool]
[inferring] --tool_call[policy==ask] / append(ApprovalRequested)--> [awaiting_approval]
[awaiting_approval] --approved / append(ToolIntentLogged)--> [executing_tool]
[awaiting_approval] --denied / append(ToolDenied)--> [inferring]
[executing_tool] --result_ok / append_atomic(BlobHash + ToolResultCommitted)--> [inferring]
[executing_tool] --crash_or_disconnect[effect==non_idempotent] / append(OutcomeUncertain)--> [interrupted]
[inferring] --final_text / append(RunCompleted)--> [completed]
```

### Critical Causal Flows (`<= 5 words/step`)
```text
@FLOW [ToolExecutionWithCrashGuard]:
  Worker::onToolCall -> Journal::commit(IntentLogged) [IDB_TX] -> Gateway::execute(opId) => OPFS::writeBlob(sha256) -> Journal::commit(ResultCommitted) => Worker::nextTurn

@FLOW [ReconnectRecovery]:
  Worker::boot -> Lock::acquireExclusive -> Journal::readTail -> Gateway::checkStatus(opId, instanceId) => resumeRun() | transitionTo(interrupted:uncertain_outcome)
```

### Cross-Cutting Invariants (`!INVARIANT`)
- `!INVARIANT [KERN-INV-01]` (**Checkpoint Before Side-Effect**): `Journal::commit(ToolIntentLogged)` must flush to `IndexedDB` before any `Gateway` or `OPFS` mutation is invoked.
- `!INVARIANT [KERN-INV-02]` (**No Blind Replay of Non-Idempotent Tools**): On recovery, any unresolved `ToolIntentLogged` with `effectClass == "non_idempotent"` and a mismatched `gatewayInstanceId` must transition to `interrupted` (`uncertain_outcome`), never auto-re-execute.
- `!INVARIANT [SEC-INV-01]` (**Preview Origin Isolation**): Generated code previews must execute inside `<iframe sandbox="allow-scripts">` without `allow-same-origin` so `IndexedDB` and `OPFS` remain unreachable.
- `!INVARIANT [SEC-INV-02]` (**Zero Gateway Durability**): `services/gateway/` must never persist conversation history, workspace blobs, or unredacted provider keys to disk after process exit or operation expiry.