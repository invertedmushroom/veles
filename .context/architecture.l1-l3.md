# Veles architecture
@META tier=3 | primary_lang=TypeScript | status=Draft_Implementation

## L1: Purpose and observed status

**Target:** A browser Worker owns durable workspace and agent state in IndexedDB
and OPFS. UI code consumes typed projections. Remote inference/tool execution is
ephemeral and cannot become the authority for committed state.

**Priorities:** Crash/recovery integrity, origin/capability isolation, provider
independence, then latency.

Five TypeScript files contain protocol/kernel drafts. Both application suites
execute and pass (nine tests), using memory-backed kernel storage. Browser storage
adapters, a Worker loop, gateway, and UI are not implemented. Harness validation
and regressions are separate from application integration checks.

```sh
rtk proxy python .autoresearch/prepare_and_eval.py --check-only
rtk proxy python -m unittest discover -s tests -v
rtk proxy node --experimental-strip-types --test tests/protocol.test.ts tests/kernel-m1.test.ts
```

## L2: Subsystem seams

| Subsystem | Present source / seam | Authority | Status / reference |
| :--- | :--- | :--- | :--- |
| SYS-PROTO | `src/protocol/types.ts`, `validation.ts`; validation, transitions, recovery | Stateless | Draft; [protocol](subsystems/execution-protocol.md) |
| SYS-KERNEL | `src/kernel/journal.ts`, `blobs.ts`, `lock.ts`; store, blob and lease ports | Injected backends and workspace lease | Draft; [kernel](subsystems/browser-kernel.md) |
| SYS-GATEWAY | Future inference/tool streaming and status operations | Ephemeral process | Planned; [protocol](subsystems/execution-protocol.md) |
| SYS-UI | Future typed MessagePort client and isolated preview | Ephemeral view | Planned; [kernel](subsystems/browser-kernel.md) |
| DEV-HARNESS | `.harness/`, context server, evaluator | Versioned instructions/configuration | [Tooling](subsystems/tooling.md), [gates](subsystems/decision-gates.md) |

Domain reference pages describe conditional guidance, not implemented features.
Optional skill evaluations connect task argv to isolated fixture workspaces,
snapshotted guidance, headless runners, and external grading. The evaluator
records per-task scores; `.autoresearch/task_process.py` bounds subprocesses and
retains raw output. This harness flow is separate from application verification.

## L3: Target integration flows and invariants

```text
@FLOW [ToolExecution]:
  journal::commitIntent -> journal::commitDispatched -> adapter::execute
    => blobs::stageResult -> journal::commitResult

@FLOW [Recovery]:
  worker::boot -> lease::acquire -> journal::readTail
    => gateway::queryStatus | interruptWithKnownReason
```

- **KERN-INV-01:** Commit tool intent before its effect; stage result blobs before publishing hashes in the journal transaction.
- **KERN-INV-02:** A dispatched non-idempotent effect with a lost/restarted gateway becomes `interrupted:uncertain_tool_outcome`; never auto-replay it.
- **SEC-INV-01:** Preview frames use `sandbox="allow-scripts"` without `allow-same-origin`.
- **SEC-INV-02:** The gateway owns no durable workspace/conversation store.
- **Data coupling:** UI accesses durable stores through typed kernel ports.

These are target rules. Current drafts and memory tests do not establish
end-to-end enforcement. See [the active plan](plan.md).
