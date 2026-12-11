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
`bootBrowserKernelWorker` + `VelesAppClient`), the PWA & device session controller
(`usePwaDeviceSession`), and the chat-and-inspector workbench UI
(`WorkbenchLayout` + `VelesWorkbenchApp` + `main.tsx`).
The Node application suites and run-control regressions pass (102 tests), alongside 14
offline Chromium tests across the workbench and boundary suites. Live OpenAI and TypeSafe
cases retain prior baseline evidence and are excluded from offline checks.

```sh
rtk proxy uv run --locked python .autoresearch/prepare_and_eval.py --check-only
rtk proxy uv run --locked python -m unittest discover -s tests -v
rtk proxy npm test
```

## L2: Subsystem seams

| Subsystem | Present source / seam | Authority | Status / reference |
| :--- | :--- | :--- | :--- |
| SYS-PROTO | `src/protocol/types.ts`, `validation.ts`; validation, transitions, recovery, `MessagePort` envelopes | Stateless | Verified; [protocol](subsystems/execution-protocol.md) |
| SYS-KERNEL | `src/kernel/journal.ts`, `blobs.ts`, `lock.ts`, `idb-storage.ts`, `opfs-blobs.ts`, `abort.ts`, `run-cancellation.ts`, `runtime.ts`, `harness-router.ts`, `workspace-intelligence.ts`, `agent-session.ts`, `tools.ts`, `gateway-client.ts`, `worker-host.ts`, `worker-entry.ts` | Injected backends and workspace lease | Verified; [kernel](subsystems/browser-kernel.md) |
| SYS-INFERENCE | `src/inference/openai-compatible.ts`; SSE streaming and provider isolation | Stateless per-run stream | Verified; [kernel](subsystems/browser-kernel.md) |
| SYS-GATEWAY | `services/gateway/server.ts`; ephemeral HTTP/SSE execution, status reconciliation, sandbox cleanup | Ephemeral process (`gw-<uuid>`) | Verified; [protocol](subsystems/execution-protocol.md) |
| SYS-UI | `src/ui/app-client.ts`, `src/ui/service-presets.ts`, `src/ui/pwa-device-session.ts`, `src/ui/preview-sandbox.ts`, `src/ui/program-host.ts`, `src/ui/wasi-worker.ts`, `src/ui/ProgramRunner.tsx`, `src/ui/chat-timeline.ts`, `src/ui/ChatTimeline.tsx`, `src/ui/WorkspaceBrowsers.tsx`, `src/ui/WorkbenchLayout.tsx`, `src/ui/VelesWorkbenchApp.tsx`, `src/ui/main.tsx`; `MessagePort` client, PWA/device session controls, chat-and-inspector workbench, isolated preview, and isolated WASI program runner | Ephemeral view / opaque-origin iframe | Verified; [kernel](subsystems/browser-kernel.md) |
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
- **Program isolation:** Uploaded `.wasm` programs run only as user-launched WASI preview1 commands in a `SEC-INV-01` frame with no network policy; a run is ephemeral UI state and the host alone stops it. See `DL-0011` and the [kernel contract](subsystems/browser-kernel.md) (`PROG-INV-01..03`).
- **Data coupling:** UI accesses durable stores through typed kernel ports.
- **Run telemetry:** Elapsed time starts at committed `RunCreated`; per-request usage checkpoints survive approval pauses and Worker restarts. Completion sums those checkpoints with the final request's usage.
- **Workspace context:** Inference appends live workspace evidence after the retained journal conversation. Structural summaries are bounded, runtime-owned hash caches are disposable, and folding telemetry describes retained messages. See `DL-0008` and the [kernel contract](subsystems/browser-kernel.md).
- **File history authority:** Revert targets require canonical workspace paths and workspace-owned, verified blob bytes. Archive import derives history authority from its verified blob map, never from supplied journal hashes or metadata (`DL-0010`).
- **Preview repair:** Each checkbox activation permits one repair. The mounted generation and workspace file hashes identify the rendered revision independently of journal-only head advancement.
- **Classifier deadline & routing provenance:** Routing falls back at its deadline even when the optional adapter ignores cancellation. A timeout permits one retry on the next round for unchanged context; decision-setting changes invalidate reuse and fence obsolete in-flight cache writes. Each inference round checkpoints credential-free `harnessRouting` metadata (`source`, `specialistIds` $\le 2$, `configuredMode`, `fallbackReason?`, `cacheHit`, `attemptCount`) without granting tool authority (`DL-0006`).
- **Explicit authority:** Session and run records preserve explicit unrestricted-tool authority, including denial, through Worker updates and recovery.
- **Protected browser services:** Local script computation and public fetching use the Vite dev/preview protected worker and validating proxy. Missing services return errors without less-restricted fallback execution. See `DL-0005`.
- **Session-scoped run control & live journal projection:** Durable journal commits stream over the typed Worker port (`JOURNAL_COMMITTED`) only after `commitAtomic` succeeds. Workspace navigation preserves background runs; mutating requests retain their originating workspace lease and provider credentials. Client cleanup and responses remain scoped to their originating workspace (`DL-0007`, `DL-0009`).

See [the active plan](plan.md) for current milestone progress and acceptance scenarios.
