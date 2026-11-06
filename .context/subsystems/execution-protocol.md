# Execution protocol and gateway contract
@META subsystem=SYS-PROTO | globs=["src/protocol/**","services/gateway/**"] | specialist=".harness/specialists/cmcts-solver.md" | status=Unit_Tested_Integration_Unverified

## Present source and boundary

- `src/protocol/types.ts`: version `1.0`, envelopes, states, tool effects, acknowledgements, journal records.
- `src/protocol/validation.ts`: `validateCommandRequest`, `validateStreamEvent`, `isValidStateTransition`, `resolveUnfinishedRunTail`.
- `tests/protocol.test.ts`: transitions, Stage-4 spoofing, lexical paths, recovery assertions.
- All five protocol unit tests pass; transport, gateway, and browser integration remain unverified.
- No gateway server, transport client, authentication, or executor exists.

## Versioned operation names

The draft names `inference.start`, `inference.cancel`, `tool.execute`,
`tool.cancel`, `execution.status`, and `capabilities.list`.
HTTP endpoints and SSE/NDJSON transport are target design.

Commands carry version, operation/run IDs, capability scope, limits, and payload.
Events carry operation/gateway IDs, sequence, stage, timestamp, and optional
output/error fields. Effects are `pure_read`, `idempotent_write`, or `non_idempotent`.

## Target acknowledgement contract

| Stage | Authority | Required meaning |
| :--- | :--- | :--- |
| ACCEPTED | Gateway | Envelope/capability checks passed; operation registered |
| STARTED | Gateway | Effect or inference started |
| COMPLETED | Gateway | Result available; browser durability not established |
| COMMITTED_BY_BROWSER | Browser kernel | Result durably published in browser storage |

Gateway events must never claim browser commitment. Validate events before
journaling or publishing them.

## Draft recovery policy and future enforcement

- `ToolIntentLogged`: no dispatch recorded; resolve interrupted with a retry decision.
- `ToolDispatched`, same non-null gateway instance: query status rather than replay.
- `ToolDispatched`, lost/restarted gateway, non-idempotent effect: interrupt with `uncertain_tool_outcome`; disable automatic retry.
- Other cases follow the resolver and project assertions; lost transport never implies success.

The future gateway independently enforces tool/network/path capabilities, limits,
and sandbox confinement. Browser approval alone is not gateway authorization.
Lexical path checks do not establish filesystem/symlink containment. Per-boot
identity, status reconciliation, bounded output, cancellation, and cleanup remain
integration work.

The target sandbox lifetime is at most 300,000 ms, with cleanup on completion,
cancellation, or expiry. Enforcement is pending the gateway implementation.

```sh
rtk proxy node --experimental-strip-types --test tests/protocol.test.ts
```

The command passes all five unit tests. Acceptance scenarios and remaining integration gaps are in
[the active plan](../plan.md).
