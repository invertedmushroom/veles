# SUBSYSTEM SPEC: [SUBSYSTEM_ID]
@META subsystem=[SUBSYSTEM_ID] | globs=["src/subsystem/**"] |specialist=".harness/specialists/cmcts-solver.md" | coupling_target=Data_Coupled | max_cyclomatic_v=10

<!--
Machine-Centric Authoring Rules (Codified Context Protocol):
1. Zero narrative prose. Use exact file paths, symbol signatures, wire schemas, and state transitions.
2. Scope strictly to ONE bounded subsystem so MCP `find_relevant_context()` loads zero irrelevant tokens.
3. Update this file in the same commit that alters any public seam, state transition, or invariant.
-->

## 1. @AUTHORITY_AND_SEAM_CONTRACT (NPTEL Coupling & Cohesion Gate)
- **Single-Writer State Authority:** `src/subsystem/store.ext::SubsystemStore` (No external module may mutate state directly — *Content Coupling Forbidden*).
- **Public Seam Interface (`Data Coupled` Only):**
  - `execute_action(req: ValidatedInput) -> Result<CommittedEvent, SubsystemError>`
  - `query_snapshot(id: DomainId) -> Option<ReadProjection>`
- **Forbidden Couplings:**
  - Do not pass boolean mode flags across the seam (*Control Coupling*).
  - Do not pass full upstream ORM/DTO aggregates when only primitive/newtype fields are read (*Stamp Coupling*).

---

## 2. @DYNAMIC_BEHAVIOR_MODEL (COMET Statechart & Causal `@FLOW`)
Operators: `->` sync call, `=>` async emission/return, `::` state read/write, `|` fallback branch, `&` parallel.

### State Machine (`Initial -> Event[Guard] / Action -> NextState`)
```text
[Idle] --cmd_received[schema_valid] / reserve_slot()--> [Reserved]
[Reserved] --provider_ack[tx_ok] / commit_ledger()--> [Settled]
[Reserved] --timeout_or_err[retry < 3] / backoff()--> [Reserved]
[Reserved] --timeout_or_err[retry >= 3] / release_slot()--> [Failed]
```

### Critical Execution Flows (`<= 5 words/step`)
```text
@FLOW [HappyPath]:
  api::handle(req) -> Boundary::parse(req) -> Store::reserve_slot :: [DB_TX] => Provider::dispatch() => Store::commit_ledger()

@FLOW [CrashWindowRecovery]:
  worker::boot() -> Store::scan_stale_reserved(ttl > 30s) -> Provider::reconcile_status() => Store::commit_ledger() | Store::release_slot()
```

---

## 3. !SUBSYSTEM_INVARIANTS & SCAR TISSUE (`!INVARIANT`)
- **`!INVARIANT [SUB-INV-01]` (Idempotency Before I/O):**
  - **Rule:** When `execute_action` is invoked, `Store::reserve_slot` must commit the idempotency key before any network/provider call is dispatched.
  - **Enforcement:** `src/subsystem/service.ext:42::execute_action()`
  - **Verification:** `tests/subsystem/test_crash_window.ext`
- **`!INVARIANT [SUB-SCAR-01]` (Rejected Simplification):**
  - **Condition:** Draining event callbacks into the synchronous worker loop.
  - **Forbidden Change:** Never replace `channel.try_send()` + ring-buffer drop policy with unbounded `send()`.
  - **Failure Consequence:** Producer thread deadlocks under burst load when consumer tick stalls.

---

## 4. @ATAM_QUALITY_ATTRIBUTES (Sensitivity & Trade-off Points)
- **Sensitivity Point (`SP-01`):** `MAX_BATCH_SIZE` (`src/subsystem/config.ext:12`). Raising above `256` increases lock hold time non-linearly, violating p99 latency.
- **Trade-off Point (`TP-01`, illustrative):** *Strict Serialization vs. Read Throughput* — Example: snapshot isolation for readers (`ReadProjection`) avoids reader-writer blocking; readers tolerate up to `50ms` staleness. Replace these values and add a real project entry to `design-lore-taxonomy.json`.

---

## 5. @BASIS_PATH_VERIFICATION_SURFACE ($V(G)$ Coverage)
```bash
# Fast subsystem check + basis-path unit suite
<insert exact test command for this subsystem>
```

