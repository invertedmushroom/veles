# Veles implementation frontier
@META tier=3 | status=IN_PROGRESS | current_milestone=v0.1_Baseline_Verified

## Current frontier

- **Objective:** Browser-owned durable agent state with ephemeral remote execution.
- **Present baseline:** Protocol (`src/protocol/`), browser kernel + IndexedDB/OPFS storage adapters (`src/kernel/idb-storage.ts`, `src/kernel/opfs-blobs.ts`), Web Worker COMET runtime, 4-Layer Tiered `ContextBuilder`, `VelesHarnessRouter` (`src/kernel/harness-router.ts`), multi-tool batch execution, OPFS `sha256` drift annotations, repeated-error loop guard (`recordRepeatedCallLoopGuard`), & integrated multi-agent session manager (`src/kernel/runtime.ts`, `src/kernel/agent-session.ts`), OpenAI-compatible SSE streaming adapter (`src/inference/openai-compatible.ts`, including multimodal `ChatContentPart` `image_url` serialization), browser workspace tools (`src/kernel/tools.ts`, including `createSubagentTools` (`agent.delegate` + `agent.spawn`), `workspace.inspect_image`, `image.generate`, `image.transform`, and `registerGatewayToolSpecs`), interactive approval resolution (`resolveApproval`), origin-isolated multi-file preview sandbox (`src/ui/preview-sandbox.ts`, including CSS `url(...)` asset inlining and `(generation, workspaceSeq)` diagnostic fencing), Ephemeral Execution Gateway + client adapter (`services/gateway/server.ts`, `src/kernel/gateway-client.ts`, including `/v1/capabilities` `toolDefinitions` discovery), Data-Coupled Worker `MessagePort` host & UI client (`src/kernel/worker-host.ts`, `src/ui/app-client.ts`), and the Vite + 3-Pane Workbench UI & Worker entrypoint (`src/kernel/worker-entry.ts`, `src/ui/WorkbenchLayout.tsx`, `src/ui/VelesWorkbenchApp.tsx`, `src/ui/workbench.css`, `src/ui/main.tsx`) are implemented. Static validation, harness regressions (119 tests), all eight Node application suites (38/38 tests), and all five real-Chromium Playwright E2E tests (`tests/browser/workbench.spec.ts`, including live browser-only OpenAI `gpt-4o` SSE tool execution into OPFS and sandboxed iframe preview) pass.
- **Next tasks (Upcoming Roadmap):**
  1. **Collapsible OPFS Folder Tree & Preview Entry Selector:** Render nested workspace paths (`preview/`, `assets/`, `src/`) as collapsible folders in the Left Pane with a dropdown in the Right Pane to select which `.html`/`.svg` entry file to mount.
  2. **Rust Ephemeral Execution Gateway (`services/gateway-rs/`):** Optional replacement of the Node reference gateway with a single-binary Rust (`axum` + `tokio`) gateway enforcing OS-level sandbox confinement.

```sh
rtk proxy uv run --locked python .autoresearch/prepare_and_eval.py --check-only
rtk proxy uv run --locked python -m unittest discover -s tests -v
rtk proxy node --experimental-strip-types --test tests/protocol.test.ts tests/kernel-storage.test.ts tests/kernel-runtime.test.ts tests/kernel-tools-preview.test.ts tests/gateway.test.ts tests/worker-bridge-e2e.test.ts
rtk proxy npm run test:browser
```

Update this frontier, subsystem status, and verification results at handoff. Mark
completion only after the corresponding check executes successfully.

## Completed v0.1 Baseline Subsystems

- `src/kernel/idb-storage.ts`: Implements `IndexedDbJournalBackend` (`commitAtomic` & `replaceWorkspaceAtomic` inside a single IndexedDB `readwrite` transaction across `workspaces`, `journal`, and `tree_manifests` object stores; resolves strictly on `tx.oncomplete` and guards against newer schema versions).
- `src/kernel/opfs-blobs.ts`: Implements `OpfsBlobBackend` (`opfs://blobs/<sha256>`) with `.tmp` staging and cleanup on quota/write errors.
- `src/kernel/runtime.ts` & `src/kernel/agent-session.ts`: Implements `AgentKernelRuntime` (`created -> preparing -> inferring -> awaiting_tool/approval -> executing_tool -> completed/cancelled/interrupted`), interactive `resolveApproval` resumption (`awaiting_approval -> ToolIntentLogged | ToolDenied -> inferring`), 4-Layer Tiered `ContextBuilder` (reconstructing LLM messages from committed `RunJournalRecord[]` with live OPFS file tree injection, Chain-of-Draft folding for runs older than `hotRunWindow`, and pair-safe token compaction), `AgentManager` multi-session isolation, and boot recovery (`recoverUnfinishedRun` with live gateway status reconciliation via `tryReconcileGatewayStatus`).
- `src/inference/openai-compatible.ts`: Implements `OpenAICompatibleAdapter` normalizing SSE chunks into `{ deltaText, toolCalls, usage, finishReason }` with `AbortSignal`, OpenAI wire tool-name normalization (`workspace.write_file` <-> `workspace__write_file`), and per-run provider/model snapshot isolation.
- `src/kernel/tools.ts`: Implements `BrowserToolRegistry` with effect-classified workspace tools (`workspace.read_file`, `workspace.list_files`, `workspace.write_file`, `workspace.delete_file`), relative path confinement, and fallback gateway status delegation (`queryOperationStatus`).
- `src/ui/preview-sandbox.ts`: Implements `PreviewSandboxHost` and `compileMultiFileSrcdoc` enforcing `<iframe sandbox="allow-scripts">` without `allow-same-origin` (`SEC-INV-01`), inlining relative workspace CSS/JS/SVG assets, injecting a runtime error bridge, validating opaque-origin `postMessage` diagnostics, and executing deterministic `dispose()` cleanup.
- `services/gateway/server.ts` & `src/kernel/gateway-client.ts`: Implements `EphemeralExecutionGateway` (per-boot UUIDv4 `gatewayInstanceId`, bearer auth, `capabilityScope` enforcement, bounded subprocess execution in temp directories wiped in `finally`, `MAX_OPERATION_TTL_MS = 300_000` reaper, and secret redaction) and `GatewayToolExecutionAdapter` (SSE streaming with Stage-4 spoofing validation and `/v1/operations/:id` status reconciliation).
- `src/kernel/worker-host.ts`, `src/kernel/worker-entry.ts`, & `src/ui/app-client.ts`: Implements `KernelWorkerHost`, `bootBrowserKernelWorker`, and `VelesAppClient` communicating exclusively over `WorkerPortLike` (`MessagePort`) with zero storage/kernel imports in `src/ui/**` (`!INVARIANT [Coupling_Cohesion_Law]`), supporting `resolveUncertainTool` and `simulateChaos`.
- `src/ui/WorkbenchLayout.tsx`, `src/ui/VelesWorkbenchApp.tsx`, `src/ui/workbench.css`, & `src/ui/main.tsx`: Implements the 3-Pane Resizable Workbench UI + Top Authority Bar + Chaos Simulator (`WorkbenchLayout`, `VelesWorkbenchApp`, `mountVelesWorkbench`), dark-teal palette (`#101c25` / `#15242e`), pointer-captured pane dividers releasing on `blur`/`pagehide`/`visibilitychange`, 4-stage COMET tool execution stepper, interactive approval gate, `uncertain_tool_outcome` operator resolution banner, and SHA-256 content-addressed file inspector + sandboxed live preview.
- `playwright.config.ts` & `tests/browser/workbench.spec.ts`: Implements the Chromium E2E verification suite (`npm run test:browser`, 5/5 passing) testing multi-tab `navigator.locks` contention (`ReadWrite_Leader` vs `ReadOnly_Observer`), real IndexedDB/OPFS persistence across `page.reload()`, `<iframe sandbox="allow-scripts">` opaque-origin `postMessage` telemetry, Chaos Simulator recovery UI, and live browser-only OpenAI `gpt-4o` SSE tool execution.

## Subsystem verification matrix

| Subsystem | Present | Verification status |
| :--- | :--- | :--- |
| SYS-PROTO: Protocol | `src/protocol/types.ts`, `validation.ts`; passing `tests/protocol.test.ts` (5/5) | Complete for v0.1 baseline |
| SYS-KERNEL: Storage & Locks | `src/kernel/journal.ts`, `blobs.ts`, `lock.ts`, `idb-storage.ts`, `opfs-blobs.ts`; passing `tests/kernel-storage.test.ts` (5/5) & `tests/browser/workbench.spec.ts` | Complete for v0.1 baseline (Node + Chromium E2E) |
| SYS-KERNEL & SYS-INFERENCE: Runtime & Sessions | `src/kernel/runtime.ts`, `src/kernel/harness-router.ts`, `src/kernel/agent-session.ts`, `src/inference/openai-compatible.ts`; passing `tests/kernel-runtime.test.ts` (5/5), `tests/multimodal-subagent.test.ts` (5/5), & `tests/harness-slices.test.ts` (6/6) | Complete for v0.1 baseline + M4.2/M4.3 + In-Browser Harness |
| SYS-KERNEL & SYS-UI: Browser Tools & Preview | `src/kernel/tools.ts`, `resolveApproval` in `runtime.ts`, `src/ui/preview-sandbox.ts`; passing `tests/kernel-tools-preview.test.ts` (4/4), `tests/multimodal-subagent.test.ts` (5/5), & `tests/harness-slices.test.ts` (6/6) | Complete for v0.1 baseline + M4.2/M4.3 + In-Browser Harness |
| SYS-GATEWAY: Ephemeral Gateway | `services/gateway/server.ts`, `src/kernel/gateway-client.ts`; passing `tests/gateway.test.ts` (3/3) | Complete for v0.1 baseline |
| SYS-UI & SYS-KERNEL: Worker Bridge & Workbench | `src/kernel/worker-host.ts`, `src/kernel/worker-entry.ts`, `src/ui/app-client.ts`, `src/ui/WorkbenchLayout.tsx`, `src/ui/VelesWorkbenchApp.tsx`, `src/ui/main.tsx`; passing `tests/worker-bridge-e2e.test.ts` (5/5) & `tests/browser/workbench.spec.ts` (5/5) | Complete for v0.1 baseline (Node + Chromium E2E) |

## Acceptance scenarios

| Scenario | Required observation | Current evidence |
| :--- | :--- | :--- |
| 1 | Gateway loss during inference recovers deterministically | Verified in `tests/kernel-runtime.test.ts`, `tests/worker-bridge-e2e.test.ts`, & `tests/browser/workbench.spec.ts` (`interrupted:gateway_disconnected_safe_to_retry`) |
| 2 | Gateway loss during tool execution has a defined outcome | Verified in `tests/kernel-runtime.test.ts`, `tests/gateway.test.ts`, & `tests/worker-bridge-e2e.test.ts` |
| 3 | Reload preserves committed state and interrupts the active run | Verified in `tests/kernel-storage.test.ts`, `tests/kernel-runtime.test.ts`, `tests/worker-bridge-e2e.test.ts`, & `tests/browser/workbench.spec.ts` |
| 4 | Dispatched non-idempotent tools are never blindly replayed after gateway restart; reconnect reconciles buffered outcome | Verified in `tests/protocol.test.ts`, `tests/kernel-runtime.test.ts`, `tests/gateway.test.ts`, `tests/worker-bridge-e2e.test.ts`, & `tests/browser/workbench.spec.ts` |
| 5 | A second tab is a read-only observer and cannot mutate the workspace | Verified in `tests/kernel-storage.test.ts`, `tests/worker-bridge-e2e.test.ts`, & live multi-tab Chromium `tests/browser/workbench.spec.ts` |
| 6 | Quota failure preserves committed metadata and file mappings | Verified in `tests/kernel-storage.test.ts`, `tests/worker-bridge-e2e.test.ts`, & `tests/browser/workbench.spec.ts` |
| 7 | Corrupt archives are rejected without publishing invalid state | Verified in `tests/kernel-storage.test.ts` & `tests/worker-bridge-e2e.test.ts` |
| 8 | Preview origin isolation and gateway capability enforcement hold | Verified in `tests/protocol.test.ts`, `tests/kernel-tools-preview.test.ts`, `tests/gateway.test.ts`, `tests/worker-bridge-e2e.test.ts`, & `tests/browser/workbench.spec.ts` |
| 9 | Provider/model switching preserves run isolation | Verified in `tests/kernel-runtime.test.ts`, `tests/worker-bridge-e2e.test.ts`, & `tests/browser/workbench.spec.ts` |
| 10 | Gateway expiry retains no user content and redacts secrets | Verified in `tests/gateway.test.ts` & `tests/worker-bridge-e2e.test.ts` |

## Review hardening verified

- One activation of `Auto-Repair (1x)` permits one repair; preview eligibility uses the mounted generation and file hashes, including after journal-only approval changes.
- Optional classifiers return deterministic fallback at the configured deadline even when cancellation is ignored.
- Run timing and cumulative request usage survive multiple approval pauses and runtime recreation through committed journal records. OpenAI streaming usage is requested and verified in the live browser test.
- Verification: `npm run build`, `npm test` (38/38), Chromium (5/5 across the live-provider and offline runs), static architecture checks, and Python harness regressions (119/119) pass.

## Current decisions

- Keep `src/protocol/`, `src/kernel/`, and `src/inference/` seams until a second consumer justifies more packages.
- Preserve distinct `ToolIntentLogged` and `ToolDispatched` records for crash recovery.
- Archive handling uses Web-standard Base64 and Crypto; `IndexedDbJournalBackend` and `OpfsBlobBackend` are verified both against injected browser API contracts in Node (`tests/kernel-storage.test.ts`) and in real Chromium (`tests/browser/workbench.spec.ts`).



## Historical review gaps (2026-11-10)

`[KNOWLEDGE_GAP_DETECTED]` Historical review of `5eb1adb..b50872e`. These observations describe that baseline; follow-up fixes and current contracts are recorded in `subsystems/browser-kernel.md` and `symptom-cause-fix.md`.

| Boundary | Reproduced behavior | Required correction |
| :--- | :--- | :--- |
| Delegation identity (`tools.ts`, `agent-session.ts`) | A caller with `delegatableTools: []` chooses child `sessionId: "session-main"`. The computed child tool list is empty, but `executeSessionRun` interprets that reserved identity plus an empty list as unrestricted. An actual child run wrote `policy-bypass.txt`. | Reject reserved/occupied child identities and represent unrestricted authority explicitly; an empty child policy must remain empty. |
| Browser script execution (`tools.ts`) | Chromium executes `import/**/(url)` despite the import regex; the global `Function` constructor also remains usable. A module request carried a dummy workspace marker even though `fetch`, `indexedDB`, and `navigator` were scrubbed. | Enforce network/module restrictions at the execution boundary; source-text filtering and deleting globals do not establish isolation. |
| Public URL fetching (`tools.ts`, `vite.config.ts`) | Only the proxy validates resolved addresses. With a test hostname mapped to loopback through Chromium's resolver rules, successful direct `web.fetch_url` returned a private server marker without consulting the proxy. | Validate the resolved destination on every fetching path, including redirects, while keeping explicitly configured private service endpoints separate. |
| Hot context selection (`runtime.ts`, `agent-session.ts`, `worker-entry.ts`) | The new tool-bearing retention branch runs only when `hotRunWindow` is undefined. Production callers supply `2`; a real three-run create/chat/edit probe still sent `<folded 596 chars; read from OPFS if needed>` to inference. | Wire the retention policy through runtime/session callers and verify the actual inference request across chat-only turns. |
| Gateway network capability (`services/gateway/server.ts`) | On Node 26.12.1, the default runner denied a loopback HTTP request with both `allowNetwork: false` and `allowNetwork: true`; generated permission flags never grant networking. | Honor an explicitly authorized network scope while retaining denial for disabled scopes and supporting the declared Node version. |
| Approval-resumed child events (`ui/app-client.ts`) | `inFlightRunId` is cleared after the initial approval pause and is not restored by `resolveApproval`. A real MessagePort/runtime probe published parent `runState: "completed"` from a child's completion while the parent's approval RPC was still pending. | Fence child state events throughout approval/uncertain-outcome resumption and publish parent completion with its authoritative snapshot. |
| Preview KV reload (`ui/preview-sandbox.ts`) | Chromium reproduced `OLD_VALUE -> remove() -> null -> location.reload() -> OLD_VALUE`. Reload merges saved `window.name` values into the original inline KV snapshot, so absent/deleted keys survive from that snapshot. | Restore a complete saved snapshot or explicit tombstones instead of merging away deletion information. |

Review checks: 46/46 Node tests, 4/4 offline Chromium tests, production build/type-check, and diff whitespace validation passed. Live-provider tests were not run in this review. Boundary probes used dummy data and local services; no application code was changed.

## Latest hardening verification (2026-11-10)

The five findings against `2dfee1e` are fixed: explicit authority survives Worker updates/recovery, protected browser services have no unvalidated fallback, restricted Node startup options cannot load host files, and preview KV hydration preserves new writes/deletions. Explicit coordinator policy, authorized networking, and trusted-host execution remain available. Browser script/public-fetch hosting requires the supplied Vite dev/preview services or equivalent protected endpoints.

Verified: 48 Node tests, eight offline Chromium tests, live OpenAI SSE/tool/OPFS/preview and TypeSafe frontend classifier tests, production build/type-check, and static architecture validation. The live TypeSafe probe exposed an obsolete application endpoint/wire contract; the corrected System One integration and legacy-configuration migration pass. Auto-repair activation tests now use clicks to avoid asserting a transient checked state. See `DL-0005` and the browser-kernel contract for the regression cases.
