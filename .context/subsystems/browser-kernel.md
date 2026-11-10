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
| `src/ui/WorkbenchLayout.tsx` | `WorkbenchLayout` & `ResizablePaneDivider` (two-pane CSS-variable resizable shell with pane expansion, mobile stacking, keyboard resizing, with pointer capture and `blur`/`pagehide`/`visibilitychange` release) |
| `src/ui/VelesWorkbenchApp.tsx` | `VelesWorkbenchApp` (workspace actions beside the selector, one Services editor with telemetry, Files/Journal popovers, chronological ChatTimeline with approval/uncertainty controls and Stop, exclusive file-or-record inspector, stable sandboxed preview) |
| `src/ui/main.tsx` | `mountVelesWorkbench` (main-thread Vite entrypoint spawning `worker-entry.ts` as a `MessagePort` Worker) |
| `tests/kernel-storage.test.ts` | Simulated reload, observer writes, quota rollback, corrupt archives, IndexedDB `tx.oncomplete` & OPFS staging rollback |
| `tests/kernel-runtime.test.ts` | SSE streaming, COMET tool loop (`KERN-INV-01`), Scenarios 1–4 crash recovery (`KERN-INV-02`), Scenario 9 provider isolation, 4-Layer Tiered `ContextBuilder`, `AgentSession` & `AgentManager` isolation |
| `tests/kernel-tools-preview.test.ts` | Browser workspace tools, path confinement, interactive approval/denial resumption (`RESOLVE_APPROVAL`), `PreviewSandboxHost` isolation (`SEC-INV-01`), and `compileMultiFileSrcdoc` |
| `tests/gateway.test.ts` | Ephemeral gateway 3-stage SSE execution, temp sandbox cleanup & secret redaction (Scenario 10), capability confinement (Scenario 8), reconnect reconciliation (Scenario 4) |
| `tests/worker-bridge-e2e.test.ts` | Full `MessagePort` release journey (`VelesAppClient` <-> `KernelWorkerHost`), all 10 acceptance scenarios, and `bootBrowserKernelWorker` + Chaos Simulator verification |
| `tests/multimodal-subagent.test.ts` | Multimodal `workspace.inspect_image` `image_url` wire serialization, `agent.delegate` / `agent.spawn` parent-to-child subagent spawning with custom model & recursion guard, `image.generate` / `image.transform` durable OPFS sprite generation, repeated-error loop guard (`LOOP_GUARD_TRIGGERED`), and `registerGatewayToolSpecs` merging |
| `tests/harness-slices.test.ts` | Multi-tool batch execution (`executeToolCallBatch` + mid-batch approval pause/resume), OPFS `sha256` `[DRIFT NOTE]` annotations, `VelesHarnessRouter` Tier-0/Tier-1 `"undecided"` fallback + `harnessRouting` provenance checkpoints, `workspace.edit_file`, and `(generation, workspaceSeq)` preview diagnostic fencing |
| `tests/browser/workbench.spec.ts` & `tests/browser/boundaries.spec.ts` | Playwright Chromium E2E suites verifying multi-tab `navigator.locks`, IndexedDB/OPFS persistence across `page.reload()`, `<iframe sandbox="allow-scripts">` isolation, immediate chat submission, Stop, mobile navigation and pane fullscreen, protected worker/proxy boundaries, and live OpenAI `gpt-4o` + TypeSafe System One execution |

All fifty kernel, inference, session, tool, preview, multimodal, harness, gateway, and E2E `MessagePort` tests across
`tests/protocol.test.ts` (5/5), `tests/kernel-storage.test.ts` (5/5), `tests/kernel-runtime.test.ts` (5/5),
`tests/kernel-tools-preview.test.ts` (4/4), `tests/multimodal-subagent.test.ts` (5/5), `tests/harness-slices.test.ts` (16/16), `tests/gateway.test.ts` (4/4), and
`tests/worker-bridge-e2e.test.ts` (6/6) and `tests/run-control.test.ts` (13/13) pass (63/63), alongside all 13 Chromium Playwright E2E tests in `tests/browser/workbench.spec.ts` (6/6), `tests/browser/workbench-ui.spec.ts` (3/3), and `tests/browser/boundaries.spec.ts` (4/4).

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

- `DEFAULT_BROWSER_SPECIALISTS` separates general preview apps (`preview-app-builder`) from games (`canvas-game-builder`) and editable vector authoring (`svg-multimodal-designer`), technical topology diagrams (`diagram-design`), and interactive explanations (`concept-article`) from raster image services (`raster-image-designer`). Selection is bounded to at most two capsules per turn and never grants tool authority (`DL-0006`).
- Optional `InBrowserSpecialistProfile.routingHint` scopes provider classifier questions without sending full capsules. Tier-0 uses word-boundary keyword matching and explicitly mentioned workspace paths so unrelated workspace files or generic app/layout terms do not trigger game instructions.
- `VelesHarnessRouter.routeWithOptionalClassifier` races the optional adapter against its configured deadline (default 800 ms), aborts obsolete work, clears its timer, and returns `SpecialistRoutingResult` (`{ source, profiles, fallbackReason? }` where `fallbackReason` records `"timeout"`, adapter reason, `"classifier_error"`, `"not_configured"`, or `"unknown_specialist"`). Late adapter results cannot replace the fallback.
- Before each workspace-context inference request, `AgentKernelRuntime.buildRoundMessages` commits an `inferring` `CheckpointCommitted` record carrying credential-free `harnessRouting: { source, specialistIds, configuredMode, fallbackReason? }`. `ContextBuilder` omits these checkpoints from conversation messages while workspace archive export preserves them.
- The frontend TypeSafe classifier uses `POST https://api.typesafe.ai/v1/systemone` with `{ model, state, questions }`, one named `noul` question per specialist, and keyed `answers[id].noul` scores ([official System One contract](https://docs.typesafe.ai/api/system-one)). Browser calls route through `/api/proxy/typesafe`; legacy `/v1/jev/decide` URLs normalize automatically to System One.
- Common workspace context and app/game capsules state that `window.veles.kv.get(k)` returns a value or `null` synchronously (`await` is safe; `.then()` is invalid) and that `localStorage` is blocked by `origin === "null"`.
- `AgentKernelRuntime.commitInferenceUsage` commits `CheckpointCommitted` with `{ inferenceUsage: { promptTokens, completionTokens, totalTokens } }` after each completed tool-calling inference request and before dispatching its tools. Repeated usage chunks within one request count once, using the last reported cumulative totals.
- `AgentKernelRuntime.buildRunTelemetry` derives `durationMs` from the same run's committed `RunCreated.timestampMs`, clamped to zero on clock rollback. Elapsed time includes approval waits. Completion sums that run's valid usage checkpoints and final request usage; approval pauses and runtime recreation preserve prior totals.
- OpenAI requests opt into `stream_options.include_usage`; the adapter accepts the terminal usage chunk with empty `choices` ([official streaming usage contract](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)).
- `VelesWorkbenchApp` consumes `Auto-Repair (1x)` by clearing the checkbox before dispatch. Repair eligibility requires the active mounted generation and unchanged workspace/file-hash signature; journal-only advancement does not invalidate a preview of the same files.
- `web.fetch_url` (`src/kernel/tools.ts`) normalizes GitHub `/blob/` URLs to `raw.githubusercontent.com`. Browser requests route through `/api/proxy/fetch?url=...`, require `X-Veles-Fetch-Proxy: 1`, and reject missing/unidentified services without issuing a direct request. Node callers enforce DNS-validated public destination checks on every hop. Binary bytes, saved text, and compact 20-line output previews are preserved.
- `workspace.run_script` uses the protected HTTP `/api/sandbox/worker.js` service in browsers (`Content-Security-Policy: default-src 'none'; script-src 'unsafe-eval'; connect-src 'none'`); failure to start returns `ERR_SCRIPT_SANDBOX_UNAVAILABLE` without a blob fallback. Node callers use an isolated VM context that denies dynamic `import()`.
- `AgentSessionSpec`, Worker session creation/upserts, and `RunCreated` carry explicit `unrestrictedTools?: boolean`. Explicit `false` survives routine updates and journal recovery; child sessions cannot acquire unrestricted authority (`DL-0005`).
- Preview KV hydration tracks touched keys and removal tombstones (`_kvTouched`) so delayed `veles:host-init` messages cannot overwrite startup writes or restore deleted keys across reload.
- `AgentKernelRuntime.executeToolWithSafeFallback` (`src/kernel/runtime.ts`) converts non-abort errors from `pure_read` and `idempotent_write` tools into recoverable `ToolResultCommitted` (`ToolError: ...`) records so the agent self-corrects on the next turn instead of halting with `uncertain_tool_outcome` (which remains strictly reserved for `non_idempotent` tools per `KERN-INV-02`).

## Verification

```sh
rtk proxy npm test
rtk proxy npm run test:browser
```

Prior specialist-capsule milestone: 50/50 Node application tests and 10/10 Chromium tests across `tests/browser/workbench.spec.ts` and `tests/browser/boundaries.spec.ts` (8 offline regressions plus live OpenAI SSE/tool/OPFS/preview and TypeSafe System One specialist classification), alongside `npm run build` and static architecture validation (`DL-0004`, `DL-0005`, `DL-0006`).

## Interaction and cancellation contract (DL-0007, 2026-11-11)

- **Ownership:** Worker/store still own all durable state. `WorkspaceKernelStore.onCommit`
  emits only after `commitAtomic` succeeds. `KernelWorkerHost` forwards typed
  `JOURNAL_COMMITTED` records; UI listeners cannot turn a successful commit into a
  storage failure. Disposal removes the subscription.
- **Presentation:** `chat-timeline.ts` groups root turns by selected session,
  includes descendant records in expandable details, and honors deleted-run
  tombstones. `ChatTimeline.tsx` shows tools according to observed intent/dispatch/result
  records, rather than claiming every acknowledgement stage is already complete.
  `WorkspaceBrowsers.tsx` is a searchable, modeless Files/Journal popover with
  outside-click/Escape dismissal and focus restoration. Selecting a file clears
  journal selection; selecting a record replaces file contents in the inspector.
- **Submission:** `VelesAppClient.pendingUserTurn` is ephemeral and visibly pending;
  the committed RunCreated record replaces it. Failure keeps the text available
  without inventing durable history. Active requests prevent overlapping submissions.
  Live journal records do not replace the full file snapshot: later responses
  hydrate files while retaining newer journal events. Explicit archive restore
  resets this monotonic-response fence because restoring an older journal is valid.
- **Stop:** `abort.ts::awaitWithAbort` settles local waits even for an adapter that
  ignores abort and handles late rejection. The same signal reaches inference,
  optional routing/classifier transport, tools and delegated child runs.
  Guards before dispatch, subsequent batch calls, routing checkpoints and result
  commit prevent late continuations from creating new work. Previously committed
  files remain. A final transaction already committing when Stop arrives may win.
- **External outcomes:** `run-cancellation.ts::uncertainRunIds` follows chronological
  parent-session ownership within this turn. Dispatched non-idempotent parent or
  descendant effects produce `RunInterrupted:uncertain_tool_outcome` with affected
  run IDs. Resolution remains explicit. Stop cannot undo a remote side effect.
- **Run identity:** Displayed run state comes from the selected session's own
  journal tail, rather than `metadata.activeRunId` (which a child can overwrite).
  Worker tracks active run requests; workspace switches, deletion and import
  cancel and settle them before changing the store. Client view revisions reject
  old run responses after navigation. Uncertainty resolution validates the target
  run's journal tail, including when a child was the last metadata writer.
- **Lifetime:** Fullscreen means filling the work area while retaining the global
  header. Hidden panes and preview tabs remain mounted, preserving iframe state.
  Interactive chat cards are deferred and must have independent sandbox lifetimes.

Verification: `tests/run-control.test.ts` covers live MessagePort commits, failed
submission, session/child projection, quota notification ordering, uncooperative
inference/tools, classifier abort, delegated uncertainty, navigation and final-commit
races. `tests/browser/workbench-ui.spec.ts` exercises immediate submission/Stop,
approval cancellation, keyboard focus, mobile layout, exclusive inspection and
iframe preservation. Existing browser/provider, recovery, permissions and
storage tests remain in the release checks.

### Header, service defaults and preview sizing

`src/ui/service-presets.ts` owns browser provider presets and environment-derived
credentials. `main.tsx` explicitly starts with OpenAI `gpt-4o` and TypeSafe
`jev-1.14.0`; the protocol's non-UI defaults remain deterministic. Services has
the only provider/model/key editor, including the optional offline Demo preset.
Changing providers or router engines selects the corresponding service's credential
rather than forwarding another provider's key.

New/Delete/Export/Import are next to the workspace selector. The gear opens Services,
which also owns workspace telemetry. The Services overlay does not resize the preview.
The inspector's preview flex chain uses zero minimum height; the iframe fills its
container, and the console is collapsed until opened. Toggling diagnostics changes
available viewport size without remounting the iframe. Code/journal contents scroll
inside their own view. Chromium checks exercise mobile iframe height, console
expansion/state preservation, provider defaults, observer controls and workspace
creation/deletion through their new header positions.
