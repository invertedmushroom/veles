# SUBSYSTEM SPEC: SYS-PROTO & SYS-GATEWAY (Versioned Execution Protocol & Ephemeral Gateway)
@META subsystem=SYS-PROTO | globs=["src/protocol/**","services/gateway/**"] | specialist=".harness/specialists/cmcts-solver.md" | coupling_target=Data_Coupled | max_cyclomatic_v=10

## 1. @AUTHORITY_AND_SEAM_CONTRACT (NPTEL Coupling & Cohesion Gate)
- **Protocol Authority:** `src/protocol/types.ts` & `src/protocol/validation.ts` (Pure TypeScript, zero browser or Node-specific imports).
- **Gateway Authority (`services/gateway/**`):** Ephemeral execution host. Generates a fresh random `gatewayInstanceId` (UUIDv4) in memory on process start. Owns zero durable user databases.
- **Public Seam Operations (`v1.0`):**
  - `inference.start` (`POST /v1/inference/start` -> SSE stream of `ExecutionStreamEvent`)
  - `inference.cancel` (`POST /v1/inference/cancel`)
  - `tool.execute` (`POST /v1/tools/execute` -> SSE stream of `ExecutionStreamEvent`)
  - `tool.cancel` (`POST /v1/tools/cancel`)
  - `execution.status` (`GET /v1/operations/:operationId?gatewayInstanceId=<id>`)
  - `capabilities.list` (`GET /v1/capabilities`)

---

## 2. @DYNAMIC_BEHAVIOR_MODEL (4-Stage Acknowledgement Contract)
Every `inference.start` and `tool.execute` operation progresses through four strictly ordered acknowledgement stages:

| Stage | Ack Code | Emitted By | Meaning & Durability Guarantee |
| :--- | :--- | :--- | :--- |
| **1** | `ACCEPTED` | Gateway | Request schema, auth token, and capability scope validated; operation registered in ephemeral gateway memory under `operationId`. |
| **2** | `STARTED` | Gateway | Subprocess spawned or upstream LLM stream opened. Side effects may now be in flight. |
| **3** | `COMPLETED` | Gateway | Execution finished (`exitCode`, `outputHash`, and payload delivered to browser). Gateway holds result in ephemeral ring buffer until TTL or Stage 4. |
| **4** | `COMMITTED_BY_BROWSER` | Browser Kernel | Browser has durably written the result to `OPFS` + `IndexedDB` journal. (Gateway never claims Stage 4). |

### Reconnect & Gateway Restart Resolution Matrix
```text
@FLOW [ResolveInFlightOperation]:
  Kernel::queryStatus(opId, savedInstanceId) -> Gateway::getStatus(opId)
    | [instanceId == savedInstanceId & state == RUNNING]   => reattachStream(opId)
    | [instanceId == savedInstanceId & state == COMPLETED] => commitBufferedResult(opId)
    | [instanceId != savedInstanceId & effect != non_idempotent] => transitionTo(interrupted:safe_to_retry)
    | [instanceId != savedInstanceId & effect == non_idempotent] => transitionTo(interrupted:uncertain_tool_outcome)
```

---

## 3. !SUBSYSTEM_INVARIANTS (`!INVARIANT`)
- **`!INVARIANT [PROTO-INV-01]` (Runtime Boundary Validation):**
  - **Rule:** Every command entering the Gateway and every event entering the Browser Kernel must pass `validateProtocolMessage()` before execution or journaling.
  - **Enforcement:** `src/protocol/validation.ts::validateCommandRequest()`, `validateStreamEvent()`
- **`!INVARIANT [PROTO-INV-02]` (Independent Gateway Enforcement):**
  - **Rule:** Browser UI approval is not a security boundary. The Gateway must independently verify `capabilityScope`, workspace path confinement (no `..` traversal or symlink escape), `timeoutMs`, and `maxOutputBytes`.
- **`!INVARIANT [PROTO-INV-03]` (Ephemeral Sandbox Reaper):**
  - **Rule:** Any temporary sandbox directory created for `tool.execute` must be wiped immediately upon operation completion, cancellation, or TTL expiry (`maxTtlMs <= 300_000`), and all secrets must be redacted from gateway logs.

---

## 4. @BASIS_PATH_VERIFICATION_SURFACE ($V(G)$ Coverage)
```bash
rtk proxy npx tsx --test tests/protocol.test.ts
```