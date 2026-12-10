import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  InferenceAdapter,
  ProviderModelConfig,
} from "../src/inference/openai-compatible.ts";
import {
  ContentAddressedBlobStore,
  InMemoryBlobBackend,
} from "../src/kernel/blobs.ts";
import {
  InMemoryJournalBackend,
  WorkspaceKernelStore,
} from "../src/kernel/journal.ts";
import { InMemoryLockProvider } from "../src/kernel/lock.ts";
import { AgentManager } from "../src/kernel/agent-session.ts";
import { AgentKernelRuntime } from "../src/kernel/runtime.ts";
import {
  BrowserToolRegistry,
  createAgentDelegateTool,
} from "../src/kernel/tools.ts";
import {
  PreviewSandboxHost,
  assertIsolatedSandboxAttribute,
  compileMultiFileSrcdoc,
  compileStandaloneShareHtml,
  listPreviewEntries,
  type MessageEventLike,
  type PreviewRuntimeDiagnostic,
  type SandboxEnvironmentLike,
  type SandboxIframeLike,
} from "../src/ui/preview-sandbox.ts";
import {
  buildWorkspaceFileTree,
  inferUploadTargetPath,
  starterContentForPath,
} from "../src/ui/file-tree.ts";

const DEFAULT_CONFIG: ProviderModelConfig = {
  providerId: "openai",
  baseUrl: "https://api.example.test/v1",
  model: "gpt-4o",
};

async function setupToolsStore(workspaceId = "ws-tools") {
  const locks = new InMemoryLockProvider();
  const lease = await locks.acquireWorkspaceLease(workspaceId, "worker-tools");
  const journalBackend = new InMemoryJournalBackend();
  const blobBackend = new InMemoryBlobBackend();
  const blobs = new ContentAddressedBlobStore(blobBackend);
  const store = new WorkspaceKernelStore(journalBackend, blobs, lease);
  await store.initWorkspace("Tools Workspace");
  return { store, journalBackend, blobBackend, lease };
}

describe("SYS-KERNEL & SYS-UI Browser Tools, Approval Flow, & Preview Sandbox Isolation", () => {
  it("verifies committed JS inputs with a strict verdict and reports unavailable revisions", async () => {
    const { store } = await setupToolsStore();
    const registry = new BrowserToolRegistry(store);
    const testPath = "checks/double.js";
    const sourcePath = "preview/double.js";
    const check = async () => JSON.parse((await registry.executeTool({
      runId: "checks", operationId: "verify", toolName: "workspace.verify", effectClass: "pure_read", args: { sourcePath, testPath },
    })).outputText);
    await store.writeWorkspaceFile(sourcePath, "exports.double = n => 2 * n;");
    const missing = await check();
    assert.equal(missing.status, "unavailable");
    assert.equal(missing.testHash, null);
    for (const body of ["", "return false;", "return Promise.reject(new Error('async test'));"]) {
      await store.writeWorkspaceFile(testPath, body);
      assert.equal((await check()).status, "failed");
    }
    await store.writeWorkspaceFile(testPath, "return typeof fetchUrl === 'undefined' && typeof writeFile === 'undefined' && subject.double(3) === 6;");
    const tree = await store.getFileTree();
    const passed = await check();
    assert.deepEqual(passed, { sourcePath, testPath, sourceHash: tree[sourcePath], testHash: tree[testPath], status: "passed", diagnostic: "" });
    assert.deepEqual(await store.getFileTree(), tree);
  });
  it("recovers an evicted user correction through search and a cited history read", async () => {
    const { store } = await setupToolsStore("ws-recall");
    const registry = new BrowserToolRegistry(store);
    const correction = "Preserve card IDs when dragging.";
    const path = "preview/drag.js";
    await store.writeWorkspaceFile(path, "copy(card)\n");
    const old = await store.appendEvent({
      runId: "early", eventId: "early-prompt", type: "RunCreated", nextState: "created",
      payload: { prompt: correction }, // Legacy main-session turn
    });
    await store.appendEvent({
      runId: "early", eventId: "drag-edit", type: "ToolResultCommitted", nextState: "preparing",
      payload: { toolName: "workspace.edit_file" }, fileUpdates: { [path]: "move(card)\n" },
    });
    await store.appendEvent({
      runId: "filler", eventId: "filler-prompt", type: "RunCreated", nextState: "created",
      payload: { sessionId: "session-main", prompt: "x".repeat(50_000) },
    });
    await store.appendEvent({
      runId: "filler", eventId: "later-edit", type: "ToolResultCommitted", nextState: "preparing",
      payload: { toolName: "workspace.write_file" }, fileUpdates: { [path]: "animate(card)\n" },
    });
    let round = 0;
    const runtime = new AgentKernelRuntime(store, {
      async *streamChat(req) {
        round++;
        const common = { providerId: req.config.providerId, model: req.config.model, usage: null };
        if (round === 1) {
          assert.ok(req.tools?.some((t) => t.name === "history.search"));
          assert.ok(!req.messages.some((m) => m.content.includes(correction)));
          yield { ...common, deltaText: "", finishReason: "tool_calls",
            toolCalls: [{ id: "s", name: "history.search", argumentsJson: '{"query":"card IDs"}' }] };
        } else if (round === 2) {
          const [hit] = JSON.parse(req.messages.find((m) => m.toolCallId === "s")!.content);
          assert.equal(hit.seq, old.seq);
          yield { ...common, deltaText: "", finishReason: "tool_calls",
            toolCalls: [{ id: "r", name: "history.read", argumentsJson: JSON.stringify({ seq: hit.seq }) }] };
        } else if (round === 3) {
          const entry = JSON.parse(req.messages.find((m) => m.toolCallId === "r")!.content);
          assert.equal(entry.text, correction);
          yield { ...common, deltaText: "", finishReason: "tool_calls",
            toolCalls: [{ id: "diff", name: "workspace.diff", argumentsJson: JSON.stringify({ runId: entry.runId, path }) }] };
        } else {
          const entry = JSON.parse(req.messages.find((m) => m.toolCallId === "r")!.content);
          const result = JSON.parse(req.messages.find((m) => m.toolCallId === "diff")!.content);
          assert.equal(result.complete, true);
          assert.match(result.patch, /-copy\(card\)\n\+move\(card\)/);
          assert.doesNotMatch(result.patch, /animate/);
          yield { ...common, deltaText: `${entry.text} (seq ${entry.seq})`, finishReason: "stop", toolCalls: [] };
        }
      },
    }, registry, registry.getToolDefinitions());
    assert.equal(await runtime.startRun("recall", "What was my earlier constraint?", DEFAULT_CONFIG,
      { sessionId: "session-main" }), "completed");
    assert.equal((await store.getJournal()).at(-1)?.payload.assistantText, `${correction} (seq ${old.seq})`);
  });

  it("isolates historical patches, splits interleaved writes and reports unavailable evidence", async () => {
    const { store } = await setupToolsStore();
    const registry = new BrowserToolRegistry(store);
    const start = (runId: string, sessionId: string) => store.appendEvent({
      runId, eventId: runId, type: "RunCreated", nextState: "created", payload: { sessionId },
    });
    const change = (runId: string, eventId: string, fileUpdates: Record<string, string | Uint8Array | null>) =>
      store.appendEvent({ runId, eventId, type: "ToolResultCommitted", nextState: "preparing", payload: {}, fileUpdates });
    const diff = async (caller: string, runId: string, args: Record<string, unknown> = {}) =>
      JSON.parse((await registry.executeTool({ runId: caller, operationId: "diff", toolName: "workspace.diff",
        effectClass: "pure_read", args: { runId, ...args } })).outputText);
    await start("one", "session-main");
    await start("other", "sibling");
    await change("one", "create", { "a.txt": "password=private", "binary": new Uint8Array([0, 1]) });
    await change("other", "interleave", { "a.txt": "second version" });
    await change("one", "delete", { "a.txt": null });
    assert.deepEqual((await diff("one", "one")).paths, ["a.txt", "binary"]);
    const first = await diff("one", "one", { path: "a.txt" });
    assert.match(first.patch, /--- \/dev\/null/);
    assert.match(first.patch, /password=<REDACTED>/);
    assert.doesNotMatch(first.patch, /private|second version/);
    const last = await diff("one", "one", { path: "a.txt", offset: first.nextOffset });
    assert.match(last.patch, /-second version/);
    assert.match(last.patch, /\+\+\+ \/dev\/null/);
    assert.equal(last.nextOffset, null);
    assert.equal((await diff("one", "one", { path: "binary" })).reason, "binary content");
    await assert.rejects(diff("other", "one"), /unavailable/);
    await assert.rejects(diff("one", "other"), /unavailable/);
    await assert.rejects(diff("one", "one", { path: "../a.txt" }), /UNSAFE_PATH/);
    await start("reader", "session-main");
    const bundle = await store.exportWorkspaceBundle();
    const legacy = structuredClone(bundle);
    for (const rec of legacy.journal) delete rec.payload.fileChanges;
    await store.importWorkspaceBundle(legacy);
    assert.equal((await diff("reader", "one")).complete, false);
    await assert.rejects(diff("reader", "one", { path: "a.txt" }), /unavailable/);
    await store.importWorkspaceBundle(bundle);
    assert.equal((await diff("reader", "one", { path: "a.txt" })).patch, first.patch);
    const missingBytes = structuredClone(bundle);
    delete (missingBytes.blobsBase64 as Record<string, string>)[first.after];
    await store.importWorkspaceBundle(missingBytes);
    await assert.rejects(diff("reader", "one", { path: "a.txt" }), /history unavailable/);
    await store.deleteRun("one");
    await assert.rejects(diff("reader", "one"), /unavailable/);
  });

  it("combines consecutive changes and bounds historical text patches", async () => {
    const { store } = await setupToolsStore();
    const registry = new BrowserToolRegistry(store);
    await store.appendEvent({ runId: "writer", eventId: "start", type: "RunCreated", nextState: "created", payload: {} });
    for (const [index, text] of ["draft", "x".repeat(9000)].entries()) {
      await store.appendEvent({ runId: "writer", eventId: "write-" + index, type: "ToolResultCommitted",
        nextState: "preparing", payload: {}, fileUpdates: { "story.txt": text } });
    }
    const args = { runId: "writer", path: "story.txt" };
    const result = await registry.executeTool({ runId: "writer", operationId: "diff", toolName: "workspace.diff",
      effectClass: "pure_read", args });
    const patch = JSON.parse(result.outputText);
    assert.equal(patch.nextOffset, null);
    assert.equal(patch.truncated, true);
    assert.equal(patch.patch.length, 8000);
    assert.equal(patch.firstSeq, 2);
    assert.equal(patch.lastSeq, 3);
    assert.doesNotMatch(patch.patch, /draft/);
  });

  it("applies session visibility and redaction before searching or paging history", async () => {
    const { store } = await setupToolsStore("ws-recall-visibility");
    const registry = new BrowserToolRegistry(store);
    const start = (runId: string, payload: Record<string, unknown>) => store.appendEvent({
      runId, eventId: runId, type: "RunCreated", nextState: "created", payload,
    });
    await start("main", { sessionId: "session-main", prompt: "question" });
    await start("child", { sessionId: "child-session", parentSessionId: "session-main", prompt: "child-only" });
    await start("other", { sessionId: "other-session", prompt: "sibling-only" });
    const legacy = await start("legacy", { prompt: "legacy-only" });
    const decisionText = "packing slip. " + "Details. ".repeat(20) + "Use the blue label.";
    await start("decision", { sessionId: "session-main", prompt: decisionText });
    const hidden = await start("removed", { sessionId: "session-main", prompt: "deleted-only" });
    const result = await store.appendEvent({
      runId: "main", type: "ToolResultCommitted", nextState: "preparing", eventId: "long",
      payload: { outputText: 'password="private value" ' + "a".repeat(2600) + " tail.[x]", args: { private: "argument-only" } },
    });
    await store.deleteRun("removed");
    const call = async (runId: string, toolName: string, args: Record<string, unknown>) => JSON.parse((await registry.executeTool({
      runId, operationId: "test-history", toolName, effectClass: "pure_read", args,
    })).outputText);
    for (const query of ["deleted-only", "child-only", "sibling-only", "argument-only", "private value"]) {
      assert.deepEqual(await call("main", "history.search", { query, sessionId: "other-session" }), []);
    }
    assert.deepEqual(await call("main", "history.search", { query: "question" }), [], "the current question is not evidence for its own answer");
    for (const runId of ["child", "other", "removed", "missing"]) {
      await assert.rejects(call(runId, "history.read", { seq: legacy.seq }), /unavailable/);
    }
    await assert.rejects(call("main", "history.read", { seq: hidden.seq }), /unavailable/);
    assert.equal((await call("main", "history.read", { seq: legacy.seq })).text, "legacy-only");
    const page = await call("main", "history.read", { seq: result.seq });
    assert.match(page.text, /<REDACTED>/);
    assert.equal(page.nextOffset, page.text.length);
    const next = await call("main", "history.read", { seq: result.seq, offset: page.nextOffset });
    assert.match(next.text, /tail\.\[x\]$/);
    assert.equal(next.nextOffset, null);
    const [hit] = await call("main", "history.search", { query: "TAIL.[x]" });
    assert.equal(hit.seq, result.seq);
    assert.equal(hit.truncated, true, "a match near the end omits the beginning");
    const [prefix] = await call("main", "history.search", { query: "password" });
    assert.equal(prefix.truncated, true, "a match at the beginning omits the end");
    const [whole] = await call("main", "history.search", { query: "legacy-only" });
    assert.equal(whole.truncated, false, "a short complete entry needs no expansion");
    const [decision] = await call("main", "history.search", { query: "packing slip" });
    assert.equal(decision.snippet, decisionText, "a decision within the per-hit budget is returned in full");
    const [reordered] = await call("main", "history.search", { query: "TAIL.[x] password" });
    assert.equal(reordered?.seq, result.seq, "all terms may occur in a different order");
    assert.deepEqual(await call("main", "history.search", { query: "TAIL.[x] missing" }), []);
    const alternatives = await call("main", "history.search", {
      query: "inside the parcel", alternatives: ["slip packing", "packing slip", "sibling-only"],
    });
    assert.deepEqual(alternatives.map((entry: {seq: number}) => entry.seq), [decision.seq]);
    await assert.rejects(call("main", "history.search", { query: "a", alternatives: ["b", "c", "d", "e"] }), /alternatives/);
    assert.ok((await call("main", "history.read", { seq: hit.seq, offset: hit.offset })).text.includes("tail.[x]"));
    await assert.rejects(call("main", "history.search", { query: " " }), /query/);
    await assert.rejects(call("main", "history.read", { seq: result.seq, offset: -1 }), /offset/);
  });

  it("pages prior user instructions without query words and honors recall visibility and redaction", async () => {
    const { store } = await setupToolsStore();
    const tools = new BrowserToolRegistry(store);
    const start = (runId: string, sessionId: string, prompt: string) => store.appendEvent({
      runId, eventId: runId, type: "RunCreated", nextState: "created", payload: { sessionId, prompt },
    });
    const original = await start("decision", "main", 'password="private value" Packing slip approved. ' + "Details. ".repeat(120));
    for (let i = 0; i < 8; i++) await start(`other-${i}`, "main", `Prior instruction ${i}`);
    await start("separate", "other", "private sibling instruction");
    await start("deleted", "main", "removed instruction");
    await store.appendEvent({ runId: "deleted", eventId: "stop-deleted", type: "RunCancelled", nextState: "cancelled", payload: {} });
    await store.deleteRun("deleted");
    await start("question", "main", "paperwork tucked inside each box");
    await start("later", "main", "arrived after the question");
    const recent = async (args: Record<string, unknown>, runId = "question") => JSON.parse((await tools.executeTool({
      runId, operationId: "recent-page", toolName: "history.recent", effectClass: "pure_read", args,
    })).outputText);
    const first = await recent({});
    assert.deepEqual(first.entries.map((entry: { runId: string }) => entry.runId),
      ["other-7", "other-6", "other-5", "other-4", "other-3", "other-2", "other-1", "other-0"]);
    const search = async (args: Record<string, unknown>) => JSON.parse((await tools.executeTool({
      runId: "question", operationId: "search-page", toolName: "history.search", effectClass: "pure_read", args,
    })).outputText);
    assert.deepEqual(await search({ query: "carton insert" }), []);
    const suggestions = await search({ query: "carton insert", alternatives: ["leaflet"] });
    assert.deepEqual(suggestions, first.entries.map((entry: object) => ({ ...entry, offset: 0, match: "recent_instruction" })));
    assert.equal(first.nextBeforeSeq, first.entries.at(-1).seq);
    const last = await recent({ beforeSeq: first.nextBeforeSeq });
    assert.equal(last.entries.length, 1);
    assert.equal(last.entries[0].seq, original.seq);
    assert.match(last.entries[0].snippet, /<REDACTED>.*Packing slip/);
    assert.doesNotMatch(last.entries[0].snippet, /private value/);
    assert.ok(last.entries[0].snippet.length <= 240 && last.entries[0].truncated);
    assert.equal(last.nextBeforeSeq, null);
    assert.deepEqual(await recent({}, "missing"), { entries: [], nextBeforeSeq: null });
    await assert.rejects(recent({ beforeSeq: 0 }), /beforeSeq/);
  });

  it("gives recent history matches more space within the combined snippet budget", async () => {
    const { store } = await setupToolsStore();
    const registry = new BrowserToolRegistry(store);
    const prompt = "receipt ".padEnd(2000, "x");
    for (let i = 0; i <= 12; i++) {
      await store.appendEvent({
        runId: String(i), eventId: String(i), type: "RunCreated", nextState: "created",
        payload: { sessionId: "session-main", prompt },
      });
    }
    const result = await registry.executeTool({
      runId: "12", operationId: "budget", toolName: "history.search", effectClass: "pure_read", args: { query: "receipt" },
    });
    const hits: { runId: string; truncated: boolean; snippet: string }[] = JSON.parse(result.outputText);
    assert.equal(hits[0].runId, "11");
    assert.equal(hits[0].snippet, prompt);
    assert.ok(hits.some((hit) => hit.truncated));
    assert.ok(hits.reduce((length, hit) => length + hit.snippet.length, 0) <= 3840);
  });

  it("executes browser workspace tools (write, list, read) and blocks path traversal", async () => {
    const { store } = await setupToolsStore("ws-tools-basic");
    const registry = new BrowserToolRegistry(store);
    let step = 0;

    const inference: InferenceAdapter = {
      async *streamChat(req) {
        step += 1;
        if (step === 1) {
          yield {
            providerId: req.config.providerId,
            model: req.config.model,
            deltaText: "Creating src/main.ts",
            toolCalls: [
              {
                id: "call_write",
                name: "workspace.write_file",
                argumentsJson: JSON.stringify({
                  path: "src/main.ts",
                  content: "export const v = 42;",
                }),
              },
            ],
            usage: null,
            finishReason: "tool_calls",
          };
          return;
        }
        if (step === 2) {
          // Verify ContextBuilder reconstructed the assistant tool_calls + tool result
          assert.equal(
            req.messages.some(
              (m) => m.role === "assistant" && m.toolCalls?.[0]?.name === "workspace.write_file",
            ),
            true,
          );
          yield {
            providerId: req.config.providerId,
            model: req.config.model,
            deltaText: "Reading src/main.ts",
            toolCalls: [
              {
                id: "call_read",
                name: "workspace.read_file",
                argumentsJson: JSON.stringify({ path: "src/main.ts" }),
              },
            ],
            usage: null,
            finishReason: "tool_calls",
          };
          return;
        }
        assert.equal(
          req.messages.some(
            (m) => m.role === "tool" && m.content === "export const v = 42;",
          ),
          true,
        );
        yield {
          providerId: req.config.providerId,
          model: req.config.model,
          deltaText: "Verified file content!",
          toolCalls: [],
          usage: null,
          finishReason: "stop",
        };
      },
    };

    const runtime = new AgentKernelRuntime(
      store,
      inference,
      registry,
      registry.getToolDefinitions(),
    );

    const state = await runtime.startRun("run-tools-1", "Write and read file", DEFAULT_CONFIG);
    assert.equal(state, "completed");
    assert.deepEqual(await store.listFiles(), ["src/main.ts"]);

    // Verify path traversal is deterministically rejected without corrupting workspace
    await assert.rejects(
      async () => {
        await registry.executeTool({
          runId: "run-tools-1",
          operationId: "op-bad",
          toolName: "workspace.write_file",
          effectClass: "idempotent_write",
          args: { path: "../escape.txt", content: "hack" },
        });
      },
      /ERR_TOOL_UNSAFE_PATH/,
    );
    assert.deepEqual(await store.listFiles(), ["src/main.ts"]);
  });

  it("pauses on requiresApproval tools (workspace.delete_file) and resumes on approve or deny", async () => {
    const { store } = await setupToolsStore("ws-approval");
    const registry = new BrowserToolRegistry(store);

    // Seed an existing file to delete
    await store.appendEvent({
      eventId: "seed-1",
      runId: "run-seed",
      type: "RunCreated",
      nextState: "created",
      payload: { prompt: "seed" },
      fileUpdates: { "obsolete.txt": "remove me", "keep.txt": "stay" },
    });

    let turn = 0;
    const inference: InferenceAdapter = {
      async *streamChat(req) {
        turn += 1;
        if (turn === 1 || turn === 2) {
          yield {
            providerId: req.config.providerId,
            model: req.config.model,
            deltaText: "Requesting deletion of obsolete.txt",
            toolCalls: [
              {
                id: `call_del_${turn}`,
                name: "workspace.delete_file",
                argumentsJson: JSON.stringify({ path: "obsolete.txt" }),
              },
            ],
            usage: null,
            finishReason: "tool_calls",
          };
          return;
        }
        yield {
          providerId: req.config.providerId,
          model: req.config.model,
          deltaText: "Deletion flow finished.",
          toolCalls: [],
          usage: null,
          finishReason: "stop",
        };
      },
    };

    const runtime = new AgentKernelRuntime(
      store,
      inference,
      registry,
      registry.getToolDefinitions(),
    );

    // Turn 1: Agent requests deletion -> pauses in awaiting_approval; file still exists
    const pausedState = await runtime.startRun(
      "run-del",
      "Delete obsolete.txt",
      DEFAULT_CONFIG,
    );
    assert.equal(pausedState, "awaiting_approval");
    assert.deepEqual(await store.listFiles(), ["keep.txt", "obsolete.txt"]);

    // User denies first request -> transitions to inferring (Turn 2), which asks again
    const afterDenyState = await runtime.handleWorkerCommand({
      type: "RESOLVE_APPROVAL",
      runId: "run-del",
      approved: false,
    });
    assert.equal(afterDenyState, "awaiting_approval");
    assert.deepEqual(await store.listFiles(), ["keep.txt", "obsolete.txt"]);

    // User approves second request -> executes deletion and completes in Turn 3
    const finalState = await runtime.handleWorkerCommand({
      type: "RESOLVE_APPROVAL",
      runId: "run-del",
      approved: true,
    });
    assert.equal(finalState, "completed");
    assert.deepEqual(await store.listFiles(), ["keep.txt"]);
  });

  it("Scenario 8 (Local): PreviewSandboxHost enforces opaque origin isolation and cleans up on dispose()", () => {
    // Reject any sandbox string that includes allow-same-origin or omits allow-scripts
    assert.throws(
      () => assertIsolatedSandboxAttribute("allow-scripts allow-same-origin"),
      /ERR_SANDBOX_ORIGIN_VIOLATION/,
    );
    assert.throws(
      () => assertIsolatedSandboxAttribute(""),
      /ERR_SANDBOX_MISSING_ALLOW_SCRIPTS/,
    );

    let messageListener = null as ((ev: MessageEventLike) => void) | null;
    const postedMessages: unknown[] = [];
    let removedCount = 0;

    const fakeContentWindow = {
      postMessage(msg: unknown) {
        postedMessages.push(msg);
      },
    };

    const fakeEnv: SandboxEnvironmentLike = {
      createIframe(): SandboxIframeLike {
        return {
          sandbox: "",
          srcdoc: "",
          contentWindow: fakeContentWindow,
          remove() {
            removedCount += 1;
          },
        };
      },
      addMessageListener(handler) {
        messageListener = handler;
        return () => {
          if (messageListener === handler) {
            messageListener = null;
          }
        };
      },
    };

    const diagnostics: PreviewRuntimeDiagnostic[] = [];
    const host = new PreviewSandboxHost(fakeEnv, (d) => diagnostics.push(d));

    const gen1 = host.mountPreview({
      entryHtml: "<!doctype html><script>console.log('hi')</script>",
      files: { "index.js": "console.log('hi')" },
    });
    assert.equal(gen1, 1);
    assert.equal(postedMessages.length, 1);

    // Valid diagnostic from opaque ("null") origin and matching generation is accepted
    messageListener?.({
      source: fakeContentWindow,
      origin: "null",
      data: {
        channel: "veles:preview",
        generation: 1,
        type: "preview_ready",
        message: "Mounted",
      },
    });
    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0]!.message, "Mounted");

    // Spoofed non-null origin or stale generation is ignored
    messageListener?.({
      source: fakeContentWindow,
      origin: "https://evil.example.com",
      data: {
        channel: "veles:preview",
        generation: 1,
        type: "preview_error",
        message: "Spoofed",
      },
    });
    assert.equal(diagnostics.length, 1);

    // Disposing the host removes the iframe, detaches listeners, and is idempotent
    host.dispose();
    host.dispose();
    assert.equal(removedCount, 1);
    assert.equal(messageListener, null);
    assert.throws(
      () => host.mountPreview({ entryHtml: "", files: {} }),
      /ERR_PREVIEW_DISPOSED/,
    );

    // Multi-file preview bundler (compileMultiFileSrcdoc) resolves relative CSS, CSS url(...), JS, and SVG assets
    const bundled = compileMultiFileSrcdoc(
      {
        entryPath: "preview/index.html",
        entryHtml:
          '<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><img src="../assets/mario.svg"><script src="script.js"></script></body></html>',
        files: {
          "preview/style.css":
            "body { background: #101c25; background-image: url('../assets/mario.svg'); }",
          "preview/script.js": "window.marioJump = 42;",
          "assets/mario.svg": '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>',
        },
      },
      2,
    );
    assert.ok(bundled.includes('data-veles-path="preview/style.css"'));
    assert.ok(bundled.includes('url("data:image/svg+xml;utf8,'));
    assert.ok(bundled.includes('data-veles-path="preview/script.js"'));
    assert.ok(bundled.includes("window.marioJump = 42;"));
    assert.ok(bundled.includes("data:image/svg+xml;utf8,"));
    assert.ok(bundled.includes('data-veles-error-bridge="true"'));
  });

  it("delegates synchronous parent-to-child subtask via agent.delegate without deadlock and inspects binary images via workspace.inspect_image", async () => {
    const { store } = await setupToolsStore("ws-delegate");
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await store.writeWorkspaceFile("assets/hero.png", pngBytes);

    const registry = new BrowserToolRegistry(store);
    let parentRound = 0;
    let childRound = 0;

    const inference: InferenceAdapter = {
      async *streamChat(req) {
        if (req.config.model === "child-repair-specialist") {
          childRound += 1;
          if (childRound === 1) {
            yield {
              providerId: req.config.providerId,
              model: req.config.model,
              deltaText: "Repairing preview/script.js...",
              toolCalls: [
                {
                  id: "call_child_write",
                  name: "workspace.write_file",
                  argumentsJson: JSON.stringify({
                    path: "preview/script.js",
                    content: "window.repaired = true;",
                  }),
                },
              ],
              usage: null,
              finishReason: "tool_calls",
            };
            return;
          }
          yield {
            providerId: req.config.providerId,
            model: req.config.model,
            deltaText: "Child repair completed: fixed preview/script.js.",
            toolCalls: [],
            usage: null,
            finishReason: "stop",
          };
          return;
        }

        parentRound += 1;
        if (parentRound === 1) {
          yield {
            providerId: req.config.providerId,
            model: req.config.model,
            deltaText: "Inspecting hero.png before delegating repair...",
            toolCalls: [
              {
                id: "call_inspect_img",
                name: "workspace.inspect_image",
                argumentsJson: JSON.stringify({ path: "assets/hero.png" }),
              },
            ],
            usage: null,
            finishReason: "tool_calls",
          };
          return;
        }
        if (parentRound === 2) {
          yield {
            providerId: req.config.providerId,
            model: req.config.model,
            deltaText: "Delegating script repair to child session...",
            toolCalls: [
              {
                id: "call_delegate_repair",
                name: "agent.delegate",
                argumentsJson: JSON.stringify({
                  task: "Fix ReferenceError in preview/script.js",
                  sessionId: "session-main:repair-1",
                  parentSessionId: "session-main",
                  model: "child-repair-specialist",
                  allowedTools: ["workspace.write_file"],
                }),
              },
            ],
            usage: null,
            finishReason: "tool_calls",
          };
          return;
        }
        yield {
          providerId: req.config.providerId,
          model: req.config.model,
          deltaText: "Parent verified child repair and image inspection.",
          toolCalls: [],
          usage: null,
          finishReason: "stop",
        };
      },
    };

    const runtime = new AgentKernelRuntime(
      store,
      inference,
      registry,
      registry.getToolDefinitions(),
    );
    const manager = new AgentManager(store, runtime);
    const delegateTool = createAgentDelegateTool(manager);
    registry.registerTool(delegateTool);
    runtime.registerToolDefinition(delegateTool.spec);

    await manager.createSession({
      id: "session-main",
      workspaceId: "ws-delegate",
      model: DEFAULT_CONFIG,
      allowedTools: [
        "workspace.inspect_image",
        "agent.delegate",
        "workspace.read_file",
      ],
      delegatableTools: ["workspace.write_file"],
      status: "idle",
    });

    const parentOutput = await manager.run(
      "session-main",
      "Inspect assets/hero.png and delegate preview/script.js repair",
    );
    assert.equal(
      parentOutput,
      "Parent verified child repair and image inspection.",
    );
    assert.equal(
      await store.readFileText("preview/script.js"),
      "window.repaired = true;",
    );
    assert.equal(manager.getSession("session-main:repair-1")?.status, "completed");
    assert.equal(
      manager.getSession("session-main:repair-1")?.parentSessionId,
      "session-main",
    );
  });

  it("compiles standalone shareable HTML without host bridge or chat data and builds nested file trees", () => {
    const entries = listPreviewEntries({
      "assets/logo.svg": "<svg/>",
      "preview/about.html": "<h1>About</h1>",
      "preview/index.html": "<h1>Main</h1>",
      "index.html": "<h1>Root</h1>",
      "styles.css": "body{}",
    });
    assert.deepEqual(entries, [
      "preview/index.html",
      "index.html",
      "preview/about.html",
      "assets/logo.svg",
    ]);

    const standalone = compileStandaloneShareHtml({
      workspaceId: "ws-share-1",
      entryPath: "preview/index.html",
      entryHtml:
        '<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><img src="../assets/badge.svg"><script src="app.js"></script></body></html>',
      files: {
        "preview/style.css": "body { color: #d7e7e4; }",
        "preview/app.js": "const saved = window.veles.kv.get('score');",
        "assets/badge.svg": '<svg viewBox="0 0 10 10"><circle r="4"/></svg>',
        "data/items.json": '{"ok":true}',
        "notes.txt": "PRIVATE-WORKSPACE-NOTE",
      },
    });
    assert.ok(standalone.includes("body { color: #d7e7e4; }"));
    assert.ok(standalone.includes("window.veles.kv.get('score')"));
    assert.ok(standalone.includes("data:image/svg+xml;utf8,"));
    assert.ok(standalone.includes('data-veles-standalone-shim="true"'));
    assert.ok(!standalone.includes('data-veles-error-bridge="true"'));
    assert.ok(!standalone.includes("parent.postMessage"));
    assert.ok(!standalone.includes("PRIVATE-WORKSPACE-NOTE"));
    assert.ok(!standalone.includes("ws-share-1"));

    const tree = buildWorkspaceFileTree([
      "index.html",
      "preview/about.html",
      "preview/index.html",
      "assets/sprites/hero.png",
    ]);
    assert.equal(tree[0]?.kind, "folder");
    assert.equal(tree[0]?.name, "assets");
    assert.equal(tree[0]?.kind === "folder" ? tree[0].fileCount : 0, 1);
    assert.equal(tree[1]?.kind, "folder");
    assert.equal(tree[1]?.name, "preview");
    assert.equal(tree[1]?.kind === "folder" ? tree[1].fileCount : 0, 2);
    assert.equal(tree[2]?.kind, "file");
    assert.equal(tree[2]?.name, "index.html");

    assert.equal(inferUploadTargetPath("photo.png"), "assets/photo.png");
    assert.equal(inferUploadTargetPath("notes.md"), "notes.md");
    assert.equal(inferUploadTargetPath("app.js", "scripts"), "scripts/app.js");
    assert.ok(starterContentForPath("preview/page.html").includes("<title>page</title>"));
  });
});
