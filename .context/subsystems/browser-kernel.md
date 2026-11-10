# Browser kernel
@META subsystem=SYS-KERNEL | globs=["src/kernel/**","src/inference/**","src/ui/**"] | specialist=".harness/specialists/typescript-browser-apps.md" | status=Verified

## Present source

| Source | Responsibility |
| :--- | :--- |
| `src/kernel/journal.ts` | `WorkspaceKernelStore`, journal/metadata/tree transactions, `listFiles`, `writeWorkspaceFile`, `deleteRun` (tombstone `deletedRunId` chat turn deletion without touching OPFS files), tombstone (`null`) file deletions, archives |
| `src/kernel/blobs.ts` | Content-addressed storage, SHA-256 verification, quota simulation |
| `src/kernel/lock.ts` | Memory leases and `BrowserNavigatorLockProvider` |
| `src/kernel/idb-storage.ts` | `IndexedDbJournalBackend` (`workspaces`, `journal`, `tree_manifests` stores, `tx.oncomplete` durability, version guard) |
| `src/kernel/opfs-blobs.ts` | `OpfsBlobBackend` (`opfs://blobs/<sha256>`, `.tmp` staging and quota cleanup) |
| `src/kernel/runtime.ts` | `AgentKernelRuntime` (COMET run loop, multi-tool batch execution with `remainingToolCalls` approval pause/resume, `resolveApproval`, `resolveUncertainTool`, boot recovery with gateway status reconciliation, deterministic repeated-error loop guard `recordRepeatedCallLoopGuard`, run `usage`/`durationMs` telemetry, Worker command validation) and 4-Layer Tiered `ContextBuilder` (live OPFS Workspace Tree header + Layer 2 specialist capsules + Chain-of-Draft folding + `observedFileHashes` `[DRIFT NOTE]` annotations + pair-safe & `imageDataUrls` budget compaction) |
| `src/kernel/harness-router.ts` | `VelesHarnessRouter` (Layer 2 in-browser specialist routing with Tier-0 deterministic keyword/path matching, Tier-1 optional `createDecisionClassifierAdapter` for `typesafe` Jev `jev-1.14.0`, `openai-decisions` `gpt-6-luna`, and `local-laya` `laya-latest`, `redactClassifierSecrets`, and `"undecided"` timeout fallback) |
| `src/kernel/agent-session.ts` | `AgentSession` & `AgentManager` (interleaved multi-agent session isolation, per-session `enqueueSessionExclusive` concurrency guard, `allowedTools` scoping, `SessionConfigured` journal persistence, and `recoverSessionsFromJournal`) |
| `src/kernel/tools.ts` | `BrowserToolRegistry` (`workspace.read_file`, `workspace.list_files`, `workspace.write_file`, `workspace.edit_file`, `workspace.run_script`, `workspace.delete_file`, `workspace.inspect_image`, `image.generate`, `image.transform`, `web.search` (`openai-responses` / `searxng` / `offline-disabled`), `web.fetch_url` with SSRF private-IP guard, `createSubagentTools` (`agent.delegate` + `agent.spawn`), path confinement, `registerGatewayToolSpecs`, fallback gateway `queryOperationStatus` delegation) |
| `src/kernel/gateway-client.ts` | `GatewayToolExecutionAdapter` (SSE `/v1/tools/execute` streaming, `validateStreamEvent` verification, `/v1/operations/:id` status queries, `/v1/capabilities` `fetchCapabilities` discovery) |
| `src/kernel/worker-host.ts` | `KernelWorkerHost` (bridges `WorkspaceKernelStore` & `AgentKernelRuntime` to `WorkerPortLike` `MessagePort`, forwards streaming/state events, builds multi-turn `WorkspaceStateSnapshot`, handles `UPDATE_SERVICE_CONFIG`, `SWITCH_SESSION`, `DELETE_RUN`, `RESOLVE_UNCERTAIN_TOOL`, and `SIMULATE_CHAOS`) |
| `src/kernel/worker-entry.ts` | `bootBrowserKernelWorker` (browser Web Worker entrypoint wiring `IndexedDbJournalBackend` / `OpfsBlobBackend` with fallback to in-memory backends, `multiTurnWorkspaceContext: true`, and `VelesHybridInferenceAdapter`) |
| `src/inference/openai-compatible.ts` | `OpenAICompatibleAdapter` (SSE chunk parser, `tool_calls` wire serialization, tool call delta accumulation, `AbortSignal`, provider/model snapshot isolation) |
| `src/ui/app-client.ts` | `VelesAppClient` (zero-kernel-import `MessagePort` UI client for workspace init, model selection, `selectServiceConfig`, run execution, approval resolution, uncertain tool resolution, chaos simulation, `preview/index.html`-aware preview mounting, and bundle export/import) |
| `src/ui/preview-sandbox.ts` | `PreviewSandboxHost` & `compileMultiFileSrcdoc` (`<iframe sandbox="allow-scripts">` without `allow-same-origin`, multi-file relative CSS/JS/SVG asset inlining including `scripts/` and basename fallback, `window.veles.kv`/`log`/`sensors` capability bridge, opt-in sensor forwarding, generation-fenced `postMessage` diagnostics, `dispose()` teardown) |
| `src/ui/WorkbenchLayout.tsx` | `WorkbenchLayout` & `ResizablePaneDivider` (3-pane CSS-variable resizable shell with pointer capture and `blur`/`pagehide`/`visibilitychange` release) |
| `src/ui/VelesWorkbenchApp.tsx` | `VelesWorkbenchApp` (Top Authority Bar + `ServiceConfigPanel`, Left OPFS File Tree + Monotonic Run Journal + Chaos Simulator, Center COMET Stream + 4-Stage Stepper + Approval/Uncertain-Outcome Gates, Right SHA-256 Code Inspector + Live Sandboxed Preview + `PreviewBridgeToolbar`) |
| `src/ui/main.tsx` | `mountVelesWorkbench` (main-thread Vite entrypoint spawning `worker-entry.ts` as a `MessagePort` Worker) |
| `tests/kernel-storage.test.ts` | Simulated reload, observer writes, quota rollback, corrupt archives, IndexedDB `tx.oncomplete` & OPFS staging rollback |
| `tests/kernel-runtime.test.ts` | SSE streaming, COMET tool loop (`KERN-INV-01`), Scenarios 1–4 crash recovery (`KERN-INV-02`), Scenario 9 provider isolation, 4-Layer Tiered `ContextBuilder`, `AgentSession` & `AgentManager` isolation |
| `tests/kernel-tools-preview.test.ts` | Browser workspace tools, path confinement, interactive approval/denial resumption (`RESOLVE_APPROVAL`), `PreviewSandboxHost` isolation (`SEC-INV-01`), and `compileMultiFileSrcdoc` |
| `tests/gateway.test.ts` | Ephemeral gateway 3-stage SSE execution, temp sandbox cleanup & secret redaction (Scenario 10), capability confinement (Scenario 8), reconnect reconciliation (Scenario 4) |
| `tests/worker-bridge-e2e.test.ts` | Full `MessagePort` release journey (`VelesAppClient` <-> `KernelWorkerHost`), all 10 acceptance scenarios, and `bootBrowserKernelWorker` + Chaos Simulator verification |
| `tests/multimodal-subagent.test.ts` | Multimodal `workspace.inspect_image` `image_url` wire serialization, `agent.delegate` / `agent.spawn` parent-to-child subagent spawning with custom model & recursion guard, `image.generate` / `image.transform` durable OPFS sprite generation, repeated-error loop guard (`LOOP_GUARD_TRIGGERED`), and `registerGatewayToolSpecs` merging |
| `tests/harness-slices.test.ts` | Multi-tool batch execution (`executeToolCallBatch` + mid-batch approval pause/resume), OPFS `sha256` `[DRIFT NOTE]` annotations, `VelesHarnessRouter` Tier-0/Tier-1 `"undecided"` fallback, and `(generation, workspaceSeq)` preview diagnostic fencing |
| `tests/browser/workbench.spec.ts` | Playwright Chromium E2E suite verifying multi-tab `navigator.locks`, IndexedDB/OPFS persistence across `page.reload()`, `<iframe sandbox="allow-scripts">` isolation, Chaos Simulator UI, and live OpenAI `gpt-4o` SSE tool execution |

All thirty-three kernel, inference, session, tool, preview, multimodal, harness, gateway, and E2E `MessagePort` tests across
`tests/kernel-storage.test.ts` (5/5), `tests/kernel-runtime.test.ts` (5/5),
`tests/kernel-tools-preview.test.ts` (4/4), `tests/multimodal-subagent.test.ts` (5/5), `tests/harness-slices.test.ts` (6/6), `tests/gateway.test.ts` (3/3), and
`tests/worker-bridge-e2e.test.ts` (5/5) pass (38/38 including `tests/protocol.test.ts` 5/5), alongside all five Chromium Playwright E2E tests in `tests/browser/workbench.spec.ts` (5/5).

## Public seams

- `WorkspaceKernelStore` receives `JournalStorageBackend` (`InMemoryJournalBackend` or `IndexedDbJournalBackend`), `ContentAddressedBlobStore` (`InMemoryBlobBackend` or `OpfsBlobBackend`), and `WorkspaceLease`.
- Store methods: `initWorkspace`, `appendEvent` (supporting `Uint8Array | string | null` tombstone file updates), `readFileText`, `listFiles`, `getMetadata`, `getJournal`, `exportWorkspaceBundle`, `importWorkspaceBundle`.
- `IndexedDbJournalBackend`: opens `veles_kernel_v1` (schema version 1), rejects unknown newer database versions (`ERR_IDB_NEWER_VERSION`), and commits metadata, journal record, and tree manifest in a single `readwrite` transaction that resolves only on `tx.oncomplete`.
- `OpfsBlobBackend`: writes content-addressed blobs under `blobs/<sha256>` via `.tmp` staging so failed or quota-exceeded writes leave no partial files.
- `AgentKernelRuntime`: coordinates the COMET state machine (`created -> preparing -> inferring -> awaiting_tool/approval -> executing_tool -> completed/cancelled/interrupted`), resolves interactive approvals via `resolveApproval`, reconstructs LLM prompt context strictly from committed `RunJournalRecord[]` via `ContextBuilder`, and resolves unfinished runs on boot via `recoverUnfinishedRun`.
- `BrowserToolRegistry`: dispatches local workspace tools (`pure_read`, `idempotent_write`, `non_idempotent` with `requiresApproval`) or delegates to an optional fallback gateway adapter.
- `OpenAICompatibleAdapter`: streams `/chat/completions` SSE responses with `AbortSignal`, serializes assistant `tool_calls`, and freezes per-run `ProviderModelConfig`.
- `PreviewSandboxHost`: mounts generated HTML/JS inside an opaque-origin `<iframe sandbox="allow-scripts">`, validates `veles:preview` diagnostics from `origin === "null"` for the active generation, and detaches listeners/DOM on `dispose()`.

## Persistence and authority invariants

- Metadata tracks workspace identity, `headSeq`, active run/state, and update time.
- Protocol journal records use monotonic per-workspace `seq`.
- File trees map relative paths to immutable lowercase SHA-256 blobs; `null` updates delete the path entry atomically in the journal commit.
- Archive version 1 carries metadata, journal, tree, and base64 blob data.
- Stage/verify blobs before atomically publishing metadata, journal, and file mappings; failed publication preserves the previous workspace.
- IndexedDB owns metadata/journal/manifests; OPFS owns blob bytes.
- Commit `ToolIntentLogged` (`awaiting_tool`) and `ToolDispatched` (`executing_tool`) before invoking `ToolExecutionAdapter.executeTool` (`KERN-INV-01`).
- Preview frames must include `allow-scripts` and strictly exclude `allow-same-origin`, `allow-top-navigation`, and `allow-popups-to-escape-sandbox` (`SEC-INV-01`).
- Quota/denial cannot advance the committed head or report a successful save (`ERR_STORAGE_QUOTA_EXCEEDED`).

## Harness bounds and telemetry recovery

- `VelesHarnessRouter.routeWithOptionalClassifier` races the optional adapter against its configured deadline (default 800 ms), returns deterministic Tier-0 guidance on timeout/error/undecided, aborts obsolete adapter work, and clears its timer. A late adapter result cannot replace the fallback. The deadline bounds waiting even if the adapter ignores its signal.
- The frontend TypeSafe classifier uses `POST https://api.typesafe.ai/v1/systemone` with `{ model, state, questions }`, one named `noul` question per specialist, and keyed `answers[id].noul` scores. See the [official System One contract](https://docs.typesafe.ai/api/system-one). Browser calls use `/api/proxy/typesafe`; saved `/v1/jev/decide` endpoints are normalized to System One. Probability maps and named answer arrays remain supported for the other classifier adapters, including numeric-string compatibility. Scores outside `[0, 1]` are ignored.
- `AgentKernelRuntime.commitInferenceUsage` commits `CheckpointCommitted` with `{ inferenceUsage: { promptTokens, completionTokens, totalTokens } }` after each completed tool-calling inference request and before dispatching its tools. Repeated usage chunks within one request count once, using the last reported cumulative totals.
- `AgentKernelRuntime.buildRunTelemetry` derives `durationMs` from the same run's committed `RunCreated.timestampMs`, clamped to zero on clock rollback. Elapsed time includes approval waits. Completion sums that run's valid usage checkpoints and final request usage; approval pauses and runtime recreation preserve prior totals. Other runs and missing usage reports do not contribute estimated tokens.
- OpenAI requests opt into `stream_options.include_usage`; the adapter accepts the terminal usage chunk with empty `choices`. See the [official streaming usage contract](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create). Interrupted streams may omit usage, so these totals describe successfully reported usage rather than a billing ledger.
- `VelesWorkbenchApp` consumes `Auto-Repair (1x)` by clearing the checkbox before dispatch. A failed repair cannot rearm itself; another attempt requires an explicit activation.
- Repair eligibility requires the active mounted generation and unchanged workspace/file-hash signature. Journal-only advancement (including approval denial) does not invalidate a preview of the same files. Replacing files or switching workspace invalidates old diagnostics before another repair can start. `PreviewSandboxHost` retains its per-mount `(generation, workspaceSeq)` message fence.
- `web.fetch_url` (`src/kernel/tools.ts`) normalizes GitHub `/blob/` URLs to `raw.githubusercontent.com`. Browser requests always use `/api/proxy/fetch?url=...`, require `X-Veles-Fetch-Proxy: 1`, and reject missing/unidentified services without issuing a direct request. The Vite dev/preview proxy validates public destinations and redirects. Node callers retain DNS-validated direct fetching. Binary bytes, saved text, and compact output previews are preserved.
- `workspace.run_script` uses the protected HTTP `/api/sandbox/worker.js` service in browsers. Its CSP denies network/module loads; failure to start returns `ERR_SCRIPT_SANDBOX_UNAVAILABLE` without a blob or Node fallback. Node callers retain the VM execution path. Worker completion, failure, timeout, and abort terminate the worker and remove its abort listener.
- `AgentSessionSpec`, Worker session creation/upserts, and `RunCreated` carry `unrestrictedTools`. Explicit `false` survives routine updates and journal recovery; malformed non-boolean values fail before session mutation. Legacy root inference applies only when no explicit or existing authority exists. Child sessions cannot acquire unrestricted authority.
- Preview KV hydration retains keys written after startup and tombstones for removed keys. A delayed `veles:host-init` cannot overwrite those changes; workspace-scoped `window.name` snapshots preserve removals across reload.
- `AgentKernelRuntime.executeToolWithSafeFallback` (`src/kernel/runtime.ts`) converts non-abort errors from `pure_read` and `idempotent_write` tools into recoverable `ToolResultCommitted` (`ToolError: ...`) records so the agent self-corrects on the next turn instead of halting with `uncertain_tool_outcome` (which remains strictly reserved for `non_idempotent` tools per `KERN-INV-02`).
- Regression evidence: `tests/harness-slices.test.ts` exercises ignored classifier cancellation, two approval pauses with runtime recreation, GitHub `/blob/` normalization, binary image `web.fetch_url`, and `OldFaithful.csv` calculation via `workspace.run_script` + `window.veles.kv`; `tests/browser/workbench.spec.ts` exercises one-shot repair, explicit retry, journal-only approval completion, and live OpenAI token aggregation through the journal inspector. Decision: `DL-0004`.


## Verification

```sh
rtk proxy npm test
rtk proxy npm run test:browser
```

Verified after the fixes: 48/48 Node application tests and 10/10 Chromium tests across the offline and live runs (8 offline regressions plus live OpenAI SSE/tool/OPFS/preview and TypeSafe specialist classification). The first TypeSafe probe returned 404 at the legacy endpoint; the corrected frontend integration returned HTTP 200 and selected the dataset specialist. Production build/type-check, static architecture validation, and diff whitespace checks pass. Decision: `DL-0005`.
