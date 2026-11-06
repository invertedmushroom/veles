# Browser kernel
@META subsystem=SYS-KERNEL | globs=["src/kernel/**","src/inference/**","src/ui/**"] | specialist=".harness/specialists/typescript-browser-apps.md" | status=M1_M2_Adapter_Tested

## Present source

| Source | Responsibility |
| :--- | :--- |
| `src/kernel/journal.ts` | `WorkspaceKernelStore`, journal/metadata/tree transactions, archives |
| `src/kernel/blobs.ts` | Content-addressed storage, SHA-256 verification, quota simulation |
| `src/kernel/lock.ts` | Memory leases and `BrowserNavigatorLockProvider` |
| `src/kernel/idb-storage.ts` | `IndexedDbJournalBackend` (`workspaces`, `journal`, `tree_manifests` stores, `tx.oncomplete` durability, version guard) |
| `src/kernel/opfs-blobs.ts` | `OpfsBlobBackend` (`opfs://blobs/<sha256>`, `.tmp` staging and quota cleanup) |
| `src/kernel/runtime.ts` | `AgentKernelRuntime` (COMET run loop, boot recovery, Worker command validation) and `ContextBuilder` |
| `src/inference/openai-compatible.ts` | `OpenAICompatibleAdapter` (SSE chunk parser, tool call delta accumulation, `AbortSignal`, provider/model snapshot isolation) |
| `tests/kernel-m1.test.ts` | Simulated reload, observer writes, quota rollback, corrupt archives, IndexedDB `tx.oncomplete` & OPFS staging rollback |
| `tests/kernel-m2.test.ts` | SSE streaming, COMET tool loop (`KERN-INV-01`), Scenarios 1–4 crash recovery (`KERN-INV-02`), Scenario 9 provider isolation |

All nine kernel and inference tests across `tests/kernel-m1.test.ts` (5/5) and
`tests/kernel-m2.test.ts` (4/4) pass.

## Public seams

- `WorkspaceKernelStore` receives `JournalStorageBackend` (`InMemoryJournalBackend` or `IndexedDbJournalBackend`), `ContentAddressedBlobStore` (`InMemoryBlobBackend` or `OpfsBlobBackend`), and `WorkspaceLease`.
- Store methods: `initWorkspace`, `appendEvent`, `readFileText`, `getMetadata`, `getJournal`, `exportWorkspaceBundle`, `importWorkspaceBundle`.
- `IndexedDbJournalBackend`: opens `veles_kernel_v1` (schema version 1), rejects unknown newer database versions (`ERR_IDB_NEWER_VERSION`), and commits metadata, journal record, and tree manifest in a single `readwrite` transaction that resolves only on `tx.oncomplete`.
- `OpfsBlobBackend`: writes content-addressed blobs under `blobs/<sha256>` via `.tmp` staging so failed or quota-exceeded writes leave no partial files.
- `AgentKernelRuntime`: coordinates the COMET state machine (`created -> preparing -> inferring -> awaiting_tool/approval -> executing_tool -> completed/cancelled/interrupted`), reconstructs LLM prompt context strictly from committed `RunJournalRecord[]` via `ContextBuilder`, and resolves unfinished runs on boot via `recoverUnfinishedRun`.
- `OpenAICompatibleAdapter`: streams `/chat/completions` SSE responses with `AbortSignal` and freezes per-run `ProviderModelConfig`.

## Persistence and authority invariants

- Metadata tracks workspace identity, `headSeq`, active run/state, and update time.
- Protocol journal records use monotonic per-workspace `seq`.
- File trees map relative paths to immutable lowercase SHA-256 blobs.
- Archive version 1 carries metadata, journal, tree, and base64 blob data.
- Stage/verify blobs before atomically publishing metadata, journal, and file mappings; failed publication preserves the previous workspace.
- IndexedDB owns metadata/journal/manifests; OPFS owns blob bytes.
- Commit `ToolIntentLogged` (`awaiting_tool`) and `ToolDispatched` (`executing_tool`) before invoking `ToolExecutionAdapter.executeTool` (`KERN-INV-01`).
- Quota/denial cannot advance the committed head or report a successful save (`ERR_STORAGE_QUOTA_EXCEEDED`).

## Verification

```sh
rtk proxy node --experimental-strip-types --test tests/kernel-m1.test.ts tests/kernel-m2.test.ts
```

This passes all nine assertions across M1 and M2. Real multi-tab Chromium
execution and UI preview sandbox checks remain planned for M3 and M5.
