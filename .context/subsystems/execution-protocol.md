# Execution protocol and gateway contract
@META subsystem=SYS-PROTO | globs=["src/protocol/**","services/gateway/**"] | specialist=".harness/specialists/cmcts-solver.md" | status=Verified

## Present source and boundary

- `src/protocol/types.ts`: version `1.0`, envelopes, states, tool effects, acknowledgements, journal records.
- `src/protocol/validation.ts`: `validateCommandRequest`, `validateStreamEvent`, `isValidStateTransition`, `resolveUnfinishedRunTail`.
- `services/gateway/server.ts`: `EphemeralExecutionGateway` (per-boot `gw-<uuid>` identity, bearer token check, `capabilityScope` and `ResourceLimits` enforcement, ephemeral temp-directory subprocess execution with immediate `rm(..., { recursive: true, force: true })` cleanup, `MAX_OPERATION_TTL_MS = 300_000` expiry reaper, and `redactGatewayOutput` secret scrubbing).
- `src/kernel/gateway-client.ts`: `GatewayToolExecutionAdapter` (SSE stream consumer enforcing `validateStreamEvent` and `/v1/operations/:id` reconnect status queries).
- `tests/protocol.test.ts` & `tests/gateway.test.ts`: transitions, Stage-4 spoofing, lexical and runtime sandbox path confinement, secret redaction, temp sandbox cleanup, and Scenario 4 reconnect vs. restart reconciliation (8 passing tests across both suites).

## Versioned operation names and HTTP endpoints

The protocol defines `inference.start`, `inference.cancel`, `tool.execute`,
`tool.cancel`, `execution.status`, and `capabilities.list`.
`EphemeralExecutionGateway` serves:
- `GET /v1/capabilities` — returns protocol version, `gatewayInstanceId`, `supportedTools`, and `maxTtlMs`.
- `POST /v1/tools/execute` — validates `ProtocolCommandRequest<ToolExecutePayload>` and streams Stages 1 (`ACCEPTED`), 2 (`STARTED`), and 3 (`COMPLETED`) over SSE (`text/event-stream`).
- `GET /v1/operations/:id` — returns buffered status and outcome for reconnect reconciliation until `maxTtlMs` (`<= 300,000 ms`) expires.

Commands carry version, operation/run IDs, capability scope, limits, and payload.
Events carry operation/gateway IDs, sequence, stage, timestamp, and optional
output/error fields. Effects are `pure_read`, `idempotent_write`, or `non_idempotent`.

## Four-stage acknowledgement contract

| Stage | Authority | Required meaning |
| :--- | :--- | :--- |
| ACCEPTED | Gateway | Envelope/capability checks passed; operation registered |
| STARTED | Gateway | Effect or inference started |
| COMPLETED | Gateway | Result available; browser durability not established |
| COMMITTED_BY_BROWSER | Browser kernel | Result durably published in browser storage |

Gateway events must never claim browser commitment. `GatewayToolExecutionAdapter`
validates every incoming event with `validateStreamEvent` before returning outcomes
to the kernel.

## Recovery policy and capability enforcement

- `ToolIntentLogged`: no dispatch recorded; resolve interrupted with a retry decision.
- `ToolDispatched`, same non-null gateway instance: `AgentKernelRuntime.recoverUnfinishedRun` queries `toolAdapter.queryOperationStatus(operationId, currentGatewayInstanceId)`; if completed, commits `ToolResultCommitted` and resumes `inferring` without re-executing the effect.
- `ToolDispatched`, lost/restarted gateway (`currentGatewayInstanceId !== dispatchedGatewayInstanceId`), non-idempotent effect: interrupt with `uncertain_tool_outcome`; disable automatic retry.
- `EphemeralExecutionGateway` independently enforces `capabilityScope.allowedTools`, `capabilityScope.writablePaths` (confining resolved paths strictly inside the temporary sandbox directory), `limits.timeoutMs`, and `limits.maxOutputBytes`.
- Restricted Node execution accepts file entrypoints, eval/print code, module/commonjs input, type stripping/transformation, and warning suppression. Other Node startup flags (including host-loading `--env-file`, preload, and OpenSSL configuration flags) require the explicit `allowUnrestrictedExec` option. Node options are checked until the entrypoint or `--`; subsequent application arguments retain their normal meaning. The existing authorized networking policy remains independent.
- Every sandbox directory (`mkdtemp`) is deleted unconditionally in `finally`, and buffered operation metadata is purged by `reapExpiredOperations()` after at most 300,000 ms (`SEC-INV-02`, Scenario 10).

```sh
rtk proxy node --experimental-strip-types --test tests/protocol.test.ts tests/gateway.test.ts
```

The command passes all nine protocol and gateway tests, including startup-flag denial, ordinary eval execution, application argument handling, and explicit trusted-host execution. Upcoming tasks are tracked in
[the active plan](../plan.md).
