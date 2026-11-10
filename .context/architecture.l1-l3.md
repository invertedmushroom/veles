# Veles architecture
@META tier=3 | primary_lang=TypeScript | status=v0.1_Baseline_Implemented

## L1: Purpose and observed status

**Target:** A browser Worker owns durable workspace and agent state in IndexedDB
and OPFS. UI code consumes typed projections. Remote inference/tool execution is
ephemeral and cannot become the authority for committed state.

**Priorities:** Crash/recovery integrity, origin/capability isolation, provider
independence, then latency.

TypeScript/TSX source modules implement protocol validation, workspace
journal and content-addressed blob stores, concrete IndexedDB and OPFS storage
adapters, the Web Worker COMET runtime (`AgentKernelRuntime` + `ContextBuilder`),
multi-agent session orchestration (`AgentSession` + `AgentManager`),
the OpenAI-compatible SSE streaming adapter, the effect-classified browser tool
registry (`BrowserToolRegistry`), the origin-isolated preview sandbox host
(`PreviewSandboxHost` + `compileMultiFileSrcdoc`), the Ephemeral Execution Gateway (`EphemeralExecutionGateway`),
its browser client adapter (`GatewayToolExecutionAdapter`), the Data-Coupled
Worker `MessagePort` host, Worker entrypoint, and UI client (`KernelWorkerHost` +
`bootBrowserKernelWorker` + `VelesAppClient`), and the chat-and-inspector workbench UI
(`WorkbenchLayout` + `VelesWorkbenchApp` + `main.tsx`).
The Node application suites and run-control regressions pass (63 tests), alongside 13
Chromium tests across the workbench and boundary suites (11 offline plus live OpenAI and TypeSafe).

```sh
rtk proxy uv run --locked python .autoresearch/prepare_and_eval.py --check-only
rtk proxy uv run --locked python -m unittest discover -s tests -v
rtk proxy node --experimental-strip-types --test tests/protocol.test.ts tests/kernel-storage.test.ts tests/kernel-runtime.test.ts tests/kernel-tools-preview.test.ts tests/gateway.test.ts tests/worker-bridge-e2e.test.ts
```

## L2: Subsystem seams

Workbench interaction contract (verified, `DL-0007`): chat
and the artifact inspector are primary panes; files and journal are header
popovers. The inspector selects a file or one journal record, and each primary
pane can fill the work area. The UI owns pending submissions and view state;
durable journal commits stream over the typed Worker port. Stop aborts current
work and delegated children, fences late results, and preserves uncertainty for
already dispatched non-idempotent effects. Stopping is not rollback. The selected session's own journal tail controls the displayed
run and Stop target; a child writing workspace metadata cannot replace that target.
Workspace switches/imports cancel and settle active requests before changing the store.
Interactive isolated chat cards remain a separate, deferred feature. Workspace actions
sit beside the selector; Services consolidates provider configuration and telemetry.
Browser defaults are GPT-4o and TypeSafe/Jev, defined in `src/ui/service-presets.ts`.
The preview fills remaining pane space with diagnostics collapsed by default.

| Subsystem | Present source / seam | Authority | Status / reference |
| :--- | :--- | :--- | :--- |
| SYS-PROTO | `src/protocol/types.ts`, `validation.ts`; validation, transitions, recovery, `MessagePort` envelopes | Stateless | Verified; [protocol](subsystems/execution-protocol.md) |
| SYS-KERNEL | `src/kernel/journal.ts`, `blobs.ts`, `lock.ts`, `idb-storage.ts`, `opfs-blobs.ts`, `runtime.ts`, `agent-session.ts`, `tools.ts`, `gateway-client.ts`, `worker-host.ts`, `worker-entry.ts` | Injected backends and workspace lease | Verified; [kernel](subsystems/browser-kernel.md) |
| SYS-INFERENCE | `src/inference/openai-compatible.ts`; SSE streaming and provider isolation | Stateless per-run stream | Verified; [kernel](subsystems/browser-kernel.md) |
| SYS-GATEWAY | `services/gateway/server.ts`; ephemeral HTTP/SSE execution, status reconciliation, sandbox cleanup | Ephemeral process (`gw-<uuid>`) | Verified; [protocol](subsystems/execution-protocol.md) |
| SYS-UI | `src/ui/app-client.ts`, `src/ui/preview-sandbox.ts`, `src/ui/WorkbenchLayout.tsx`, `src/ui/VelesWorkbenchApp.tsx`, `src/ui/main.tsx`; `MessagePort` client, chat-and-inspector workbench, and isolated preview | Ephemeral view / opaque-origin iframe | Verified; [kernel](subsystems/browser-kernel.md) |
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
- **Run telemetry:** Elapsed time starts at committed `RunCreated`; per-request usage checkpoints survive approval pauses and Worker restarts. Completion sums those checkpoints with the final request's usage.
- **Preview repair:** Each checkbox activation permits one repair. The mounted generation and workspace file hashes identify the rendered revision independently of journal-only head advancement.
- **Classifier deadline & routing provenance:** Routing falls back at its deadline even when the optional adapter ignores cancellation; each inference round checkpoints credential-free `harnessRouting` metadata (`source`, `specialistIds` $\le 2$, `configuredMode`, `fallbackReason?`) without granting tool authority (`DL-0006`).
- **Explicit authority:** Session and run records preserve explicit unrestricted-tool authority, including denial, through Worker updates and recovery.
- **Protected browser services:** Local script computation and public fetching use the Vite dev/preview protected worker and validating proxy. Missing services return errors without less-restricted fallback execution. See `DL-0005`.

See [the active plan](plan.md) for current milestone progress and acceptance scenarios.
