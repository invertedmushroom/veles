# Active Implementation Plan & Cross-Harness Frontier (`plan.md`)
@META tier=3 | status=IN_PROGRESS | current_milestone=M1 | last_updated=2026-11-06

<!--
CROSS-HARNESS RESUMPTION RULE:
1. This file is the single source of truth for execution progress across sessions and harnesses.
2. `.context/architecture.l1-l3.md` and `.context/subsystems/*.md` define the target/implemented contracts.
3. Before ending a session or completing a milestone slice, update:
   - `@CURRENT_FRONTIER` (what is next + exact verification command)
   - `@MILESTONE_CHECKLIST` (`[x]` only when verified by an executable test)
   - `@DEVIATIONS_LOG` (any deliberate departure from the initial plan)
-->

## 1. @CURRENT_FRONTIER (Start Here in a Fresh Session)
- **Active Milestone:** `M1 — Browser-Owned Workspace & Single-Writer Kernel Store`
- **Last Completed Slice:** `M0` — Protocol types (`src/protocol/types.ts`), runtime validators (`src/protocol/validation.ts`), and crash-window unit tests (`tests/protocol.test.ts`).
- **First Command to Run on Resume:**
  ```bash
  rtk proxy python .autoresearch/prepare_and_eval.py --check-only && rtk proxy npx tsx --test tests/protocol.test.ts
  ```
- **Immediate Next Deliverable (`M1.1`):**
  Implement `src/kernel/journal.ts` and `src/kernel/opfs-blobs.ts` (Monotonic `RunJournal` + SHA-256 content-addressed blob store with an in-memory/IndexedDB adapter for Node/browser tests).

---

## 2. @MILESTONE_CHECKLIST (Grounded in Draft v0.1 + 10 Verification Scenarios)

### M0 — Repository Adoption & Protocol Contract `[COMPLETED]`
- [x] 3-Tier Notebook-Native harness (`CONSTITUTION.md`, `.harness/`, `.context/`, `.autoresearch/`).
- [x] Tier 3 specs for `SYS-KERNEL` (`.context/subsystems/browser-kernel.md`) and `SYS-PROTO` (`.context/subsystems/execution-protocol.md`).
- [x] Pure TypeScript wire protocol & COMET state transitions (`src/protocol/types.ts`, `src/protocol/validation.ts`).
- [x] Basis-path tests for state transitions, Stage-4 spoofing rejection, path confinement, and Scenario 4 crash-recovery matrix (`tests/protocol.test.ts`).

### M1 — Browser-Owned Workspace (`src/kernel/`) `[ACTIVE]`
- [ ] `M1.1`: Monotonic `RunJournal` store + schema validation (`src/kernel/journal.ts`).
- [ ] `M1.2`: Content-addressed SHA-256 blob store (`src/kernel/blobs.ts`) + tree manifest snapshots.
- [ ] `M1.3`: Multi-tab single-writer coordinator (`src/kernel/lock.ts` using `navigator.locks` + `BroadcastChannel` read-only observer fallback).
- [ ] `M1.4`: Atomic workspace export/import bundle (`src/kernel/archive.ts`).
- [ ] **Locked Acceptance Scenarios:**
  - [ ] **Scenario 5:** Opening the same workspace in two tabs forces Tab 2 into `ReadOnly_Observer` mode (`ERR_WORKSPACE_LOCKED_BY_OTHER_TAB` on writes).
  - [ ] **Scenario 6:** Storage quota exceeded / denied aborts transaction cleanly without corrupting `headSeq` or falsely reporting save success.
  - [ ] **Scenario 7:** Corrupted or schema-invalid workspace import bundle is rejected atomically.

### M2 — Browser-Native Agent Loop (`src/kernel/runtime.ts` & `src/inference/`) `[PENDING]`
- [ ] `M2.1`: Web Worker `BrowserKernel` command/event loop (`src/kernel/runtime.ts`).
- [ ] `M2.2`: `ContextBuilder` reconstructing LLM messages strictly from committed journal state.
- [ ] `M2.3`: `OpenAICompatibleAdapter` (`src/inference/openai-compatible.ts`) normalizing text deltas, tool calls, usage, and `AbortController` cancellation.
- [ ] **Locked Acceptance Scenarios:**
  - [ ] **Scenario 3:** Reloading browser mid-stream preserves committed messages and transitions the in-flight run to `interrupted`.
  - [ ] **Scenario 9:** Switching inference providers/models between runs works without state leakage.

### M3 — Local Tool Execution, Approvals, & Sandboxed Preview `[PENDING]`
- [ ] `M3.1`: Tool registry with `effectClass: "pure_read" | "idempotent_write" | "non_idempotent"` (`src/tools/`).
- [ ] `M3.2`: `awaiting_approval` state gate + `ToolIntentLogged` pre-effect checkpointing.
- [ ] `M3.3`: Isolated preview host (`<iframe sandbox="allow-scripts">` without `allow-same-origin`).
- [ ] **Locked Acceptance Scenarios:**
  - [ ] **Scenario 4 (Local):** Tab closure after `ToolIntentLogged` / `ToolDispatched` never auto-replays a `non_idempotent` tool.
  - [ ] **Scenario 8 (Local):** Preview iframe cannot access `indexedDB` or `navigator.storage` or bypass tool approval.

### M4 — Ephemeral Execution Gateway (`services/gateway/`) `[PENDING]`
- [ ] `M4.1`: Stateless HTTP/SSE gateway with per-boot `gatewayInstanceId` and capability scope enforcement.
- [ ] `M4.2`: Sandboxed subprocess execution with timeout, output byte cap, and ephemeral temp-dir reaper.
- [ ] **Locked Acceptance Scenarios:**
  - [ ] **Scenario 1 & 2:** Killing gateway during inference or tool execution recovers deterministically on reconnect.
  - [ ] **Scenario 4 (Gateway):** Browser crash before Stage-4 ack reconciles via `execution.status(opId)` if gateway is alive, or transitions to `uncertain_tool_outcome` if gateway restarted.
  - [ ] **Scenario 8 (Gateway) & 10:** Unauthorized tool scopes rejected; zero user content retained after operation expiry.

### M5 — End-to-End UI & Hardening `[PENDING]`
- [ ] Minimal web UI (`src/ui/`) connected via `MessagePort` to the Web Worker Kernel.
- [ ] Full 10-scenario regression drill wired into `.autoresearch/tasks.json`.

---

## 3. @DEVIATIONS_LOG (Deliberate Departures & Review Hardening)
- **`2026-11-06 [Module Layout]`:** Collapsed the 5 proposed packages (`agent`, `workspace`, `inference`, `tools`, `protocol`) into `src/protocol/` and `src/kernel/` for M0–M2 to minimize cross-package coupling and diff heterogeneity until a second consumer exists.
- **`2026-11-06 [State Machine]`:** Added explicit `ToolIntentLogged` vs. `ToolDispatched` journal events so Crash Scenario 4 can distinguish pre-dispatch crashes from in-flight gateway crashes.