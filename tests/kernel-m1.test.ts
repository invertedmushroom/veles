import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ContentAddressedBlobStore,
  InMemoryBlobBackend,
  StorageQuotaError,
} from "../src/kernel/blobs.ts";
import {
  InMemoryJournalBackend,
  WorkspaceKernelStore,
} from "../src/kernel/journal.ts";
import { InMemoryLockProvider } from "../src/kernel/lock.ts";

describe("SYS-KERNEL Milestone 1 (Workspace Store & Scenarios 5, 6, 7)", () => {
  it("persists workspace files and monotonic journal across simulated browser reload", async () => {
    const locks = new InMemoryLockProvider();
    const journalBackend = new InMemoryJournalBackend();
    const blobBackend = new InMemoryBlobBackend();
    const blobs = new ContentAddressedBlobStore(blobBackend);

    // Session 1: Create workspace, start run, commit file via tool result
    const lease1 = await locks.acquireWorkspaceLease("ws-alpha", "tab-1");
    assert.equal(lease1.mode, "ReadWrite_Leader");
    const store1 = new WorkspaceKernelStore(journalBackend, blobs, lease1);

    await store1.initWorkspace("Alpha Project");
    await store1.appendEvent({
      eventId: "ev-1",
      runId: "run-100",
      type: "RunCreated",
      nextState: "created",
      payload: { prompt: "Build a counter app" },
    });
    await store1.appendEvent({
      eventId: "ev-2",
      runId: "run-100",
      type: "RunPreparing",
      nextState: "preparing",
      payload: {},
    });
    await store1.appendEvent({
      eventId: "ev-3",
      runId: "run-100",
      type: "CheckpointCommitted",
      nextState: "inferring",
      payload: {},
      fileUpdates: { "src/app.ts": "export const count = 1;\n" },
    });

    await lease1.release();

    // Session 2 (Browser Reload): Re-open against same durable backends
    const lease2 = await locks.acquireWorkspaceLease("ws-alpha", "tab-2");
    assert.equal(lease2.mode, "ReadWrite_Leader");
    const store2 = new WorkspaceKernelStore(journalBackend, blobs, lease2);

    const meta = await store2.getMetadata();
    assert.equal(meta?.headSeq, 3);
    assert.equal(meta?.runState, "inferring");
    assert.equal(await store2.readFileText("src/app.ts"), "export const count = 1;\n");
    await lease2.release();
  });

  it("Scenario 5: prevents two tabs from concurrently mutating the same workspace", async () => {
    const locks = new InMemoryLockProvider();
    const journalBackend = new InMemoryJournalBackend();
    const blobs = new ContentAddressedBlobStore(new InMemoryBlobBackend());

    const tab1Lease = await locks.acquireWorkspaceLease("ws-shared", "tab-1");
    const tab2Lease = await locks.acquireWorkspaceLease("ws-shared", "tab-2");

    assert.equal(tab1Lease.mode, "ReadWrite_Leader");
    assert.equal(tab2Lease.mode, "ReadOnly_Observer");

    const tab1Store = new WorkspaceKernelStore(journalBackend, blobs, tab1Lease);
    const tab2Store = new WorkspaceKernelStore(journalBackend, blobs, tab2Lease);

    await tab1Store.initWorkspace("Shared Workspace");

    // Tab 2 (Observer) can read metadata, but any write attempt is deterministically blocked
    const observerMeta = await tab2Store.getMetadata();
    assert.equal(observerMeta?.title, "Shared Workspace");

    await assert.rejects(
      async () => {
        await tab2Store.appendEvent({
          eventId: "ev-tab2-illegal",
          runId: "run-tab2",
          type: "RunCreated",
          nextState: "created",
          payload: {},
        });
      },
      /ERR_WORKSPACE_LOCKED_BY_OTHER_TAB/,
    );

    await tab1Lease.release();
  });

  it("Scenario 6: surfaces storage quota errors without corrupting committed state or headSeq", async () => {
    const locks = new InMemoryLockProvider();
    const journalBackend = new InMemoryJournalBackend();
    // Allow only 64 bytes of OPFS blob storage
    const blobBackend = new InMemoryBlobBackend(64);
    const blobs = new ContentAddressedBlobStore(blobBackend);

    const lease = await locks.acquireWorkspaceLease("ws-quota", "tab-1");
    const store = new WorkspaceKernelStore(journalBackend, blobs, lease);
    await store.initWorkspace("Quota Test");

    await store.appendEvent({
      eventId: "ev-1",
      runId: "run-1",
      type: "RunCreated",
      nextState: "created",
      payload: {},
      fileUpdates: { "small.txt": "ok" },
    });

    // Attempt to write a file larger than the 64-byte OPFS quota
    await assert.rejects(
      async () => {
        await store.appendEvent({
          eventId: "ev-2",
          runId: "run-1",
          type: "RunPreparing",
          nextState: "preparing",
          payload: {},
          fileUpdates: { "huge.txt": "x".repeat(256) },
        });
      },
      (err: unknown) => err instanceof StorageQuotaError,
    );

    // Verify headSeq and runState did NOT advance and small.txt is untouched
    const metaAfterBlobFail = await store.getMetadata();
    assert.equal(metaAfterBlobFail?.headSeq, 1);
    assert.equal(metaAfterBlobFail?.runState, "created");
    assert.equal(await store.readFileText("small.txt"), "ok");

    // Also test IndexedDB journal quota failure mid-commit
    journalBackend.simulateQuotaFailureOnNextCommit(true);
    await assert.rejects(
      async () => {
        await store.appendEvent({
          eventId: "ev-2-retry",
          runId: "run-1",
          type: "RunPreparing",
          nextState: "preparing",
          payload: {},
        });
      },
      (err: unknown) => err instanceof StorageQuotaError,
    );
    assert.equal((await store.getMetadata())?.headSeq, 1);
  });

  it("Scenario 7: exports a complete workspace and rejects corrupted/tampered imports atomically", async () => {
    const locks = new InMemoryLockProvider();
    const journalBackend1 = new InMemoryJournalBackend();
    const blobs1 = new ContentAddressedBlobStore(new InMemoryBlobBackend());
    const lease1 = await locks.acquireWorkspaceLease("ws-source", "tab-1");
    const store1 = new WorkspaceKernelStore(journalBackend1, blobs1, lease1);

    await store1.initWorkspace("Exportable App");
    await store1.appendEvent({
      eventId: "ev-1",
      runId: "run-1",
      type: "RunCreated",
      nextState: "created",
      payload: {},
      fileUpdates: { "index.html": "<h1>Hello</h1>" },
    });

    const bundle = await store1.exportWorkspaceBundle();

    // Tamper with the base64 blob payload in a cloned bundle
    const tamperedBundle = structuredClone(bundle);
    const [firstHash] = Object.keys(tamperedBundle.blobsBase64);
    assert.ok(firstHash);
    (tamperedBundle.blobsBase64 as Record<string, string>)[firstHash] =
      Buffer.from("<h1>Tampered!</h1>").toString("base64");

    // Target workspace should reject tampered import and preserve its existing state
    const journalBackend2 = new InMemoryJournalBackend();
    const blobs2 = new ContentAddressedBlobStore(new InMemoryBlobBackend());
    const lease2 = await locks.acquireWorkspaceLease("ws-dest", "tab-1");
    const store2 = new WorkspaceKernelStore(journalBackend2, blobs2, lease2);
    await store2.initWorkspace("Clean Destination");

    await assert.rejects(
      async () => {
        await store2.importWorkspaceBundle(tamperedBundle);
      },
      /ERR_IMPORT_HASH_MISMATCH/,
    );
    assert.equal((await store2.getMetadata())?.title, "Clean Destination");

    // Valid bundle imports cleanly and reconstructs all files and journal history
    await store2.importWorkspaceBundle(bundle);
    assert.equal((await store2.getMetadata())?.title, "Exportable App");
    assert.equal((await store2.getMetadata())?.headSeq, 1);
    assert.equal(await store2.readFileText("index.html"), "<h1>Hello</h1>");
  });
});