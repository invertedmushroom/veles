# Browser kernel
@META subsystem=SYS-KERNEL | globs=["src/kernel/**","src/ui/**"] | specialist=".harness/specialists/typescript-browser-apps.md" | status=Memory_Tested_Browser_Unverified

## Present source

| Source | Draft responsibility |
| :--- | :--- |
| `src/kernel/journal.ts` | `WorkspaceKernelStore`, journal/metadata/tree transactions, archives |
| `src/kernel/blobs.ts` | Content-addressed storage, SHA-256 verification, quota simulation |
| `src/kernel/lock.ts` | Memory leases and `BrowserNavigatorLockProvider` |
| `tests/kernel-m1.test.ts` | Simulated reload, observer writes, quota rollback, corrupt archives |

All four memory-backed kernel tests pass. Concrete
storage backends are `InMemoryJournalBackend` and `InMemoryBlobBackend`;
IndexedDB/OPFS adapters and the browser Worker are not present.

## Draft public seams

- `WorkspaceKernelStore` receives `JournalStorageBackend`, `ContentAddressedBlobStore`, and `WorkspaceLease`.
- Store methods: `initWorkspace`, `appendEvent`, `readFileText`, `getMetadata`, `getJournal`, `exportWorkspaceBundle`, `importWorkspaceBundle`.
- Journal backend: metadata/journal/tree reads, `commitAtomic`, `replaceWorkspaceAtomic`.
- Blob backend: `readBytes`, `writeBytes`, `listHashes`.
- `LockProvider.acquireWorkspaceLease(workspaceId, holderId)` returns a leader/observer lease with `release()`.

## Target persistence and authority

- Metadata tracks workspace identity, `headSeq`, active run/state, and update time.
- Protocol journal records use monotonic per-workspace `seq`.
- File trees map relative paths to immutable lowercase SHA-256 blobs.
- Archive version 1 carries metadata, journal, tree, and base64 blob data.
- Stage/verify blobs before atomically publishing metadata, journal, and file mappings; failed publication preserves the previous workspace.
- IndexedDB owns metadata/journal/manifests; OPFS owns blob bytes.
- The Worker is the durable-state owner. UI communicates through typed messages.
- Web Locks use exclusive `workspace:<workspaceId>` acquisition with `ifAvailable: true`; observers cannot mutate.
- BroadcastChannel projection updates for observer tabs remain planned; no fan-out implementation exists yet.
- Commit tool intent/dispatched records before effect dispatch; apply [protocol recovery rules](execution-protocol.md).
- Quota/denial cannot advance the committed head or report a successful save; the draft quota error code is `ERR_STORAGE_QUOTA_EXCEEDED`.
- Validate archive schema, sequence, paths, references, and hashes before replacement.
- Future generated previews must preserve origin isolation.

## Verification gaps

Real browser reloads, cross-tab coordination, IndexedDB transaction completion,
OPFS failure windows, and archive portability are unverified. Archive encoding uses
Web-standard `btoa`/`atob`, and hashing uses Web Crypto. Snapshot intervals and latency
budgets are not implemented or measured.

```sh
rtk proxy node --experimental-strip-types --test tests/kernel-m1.test.ts
```

This passes all four assertions. It establishes memory-backed behavior only;
real browser persistence and cross-tab integration remain the next M1 checks.
