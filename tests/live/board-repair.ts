import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadEnv } from "vite";
import { OpenAICompatibleAdapter } from "../../src/inference/openai-compatible.ts";
import { ContentAddressedBlobStore, InMemoryBlobBackend } from "../../src/kernel/blobs.ts";
import { InMemoryJournalBackend, WorkspaceKernelStore } from "../../src/kernel/journal.ts";
import { InMemoryLockProvider } from "../../src/kernel/lock.ts";
import { AgentKernelRuntime } from "../../src/kernel/runtime.ts";
import { BrowserToolRegistry } from "../../src/kernel/tools.ts";
import { DEFAULT_BROWSER_PROVIDER } from "../../src/ui/service-presets.ts";

const env = loadEnv("development", process.cwd(), "");
const apiKey = env.VITE_OPENAI_API_KEY || env.OPENAI_API_KEY;
if (!apiKey?.trim()) throw new Error("Configure the workbench OpenAI key for this live evaluation.");
const sourcePath = "preview/board.js";
const testPath = "checks/card-ids.js";
const lease = await new InMemoryLockProvider().acquireWorkspaceLease("board-eval", "worker");
const store = new WorkspaceKernelStore(new InMemoryJournalBackend(), new ContentAddressedBlobStore(new InMemoryBlobBackend()), lease);
await store.initWorkspace("Editorial board");
for (const path of [sourcePath, testPath, "preview/index.html"]) {
  const fixture = path === sourcePath ? "checks/repair-board.js" : path;
  const text = await readFile(new URL("../../examples/task-board/" + fixture, import.meta.url), "utf8");
  await store.writeWorkspaceFile(path, path === sourcePath ? text.replace("cards.filter(card => card !== id)", "cards.slice()") : text);
}
const before = await store.getFileTree();
const tools = new BrowserToolRegistry(store);
const runtime = new AgentKernelRuntime(store, new OpenAICompatibleAdapter(), tools, tools.getToolDefinitions());
const state = await runtime.startRun("repair",
  `Use workspace.verify on ${sourcePath} and ${testPath} first to reproduce the reported card duplication. ` +
  "Repair the move function so every card ID still occurs exactly once. Preserve the test and rerun it to verify the repair.",
  { ...DEFAULT_BROWSER_PROVIDER, apiKey }, { sessionId: "session-main",
    allowedTools: ["workspace.verify", "workspace.read_file", "workspace.edit_file"] }, AbortSignal.timeout(90_000));
assert.equal(state, "completed");
const journal = await store.getJournal();
const results = journal.filter(r => r.runId === "repair" && r.type === "ToolResultCommitted");
const checks = results.filter(r => r.payload.toolName === "workspace.verify")
  .map(r => String(r.payload.outputText)).filter(output => output.startsWith("{")).map(output => JSON.parse(output));
assert.equal(checks[0]?.status, "failed");
assert.match(checks[0].diagnostic, /Card "draft" occurs 2 times/);
assert.equal(checks[0].sourceHash, before[sourcePath]);
assert.equal(checks.at(-1)?.status, "passed");
const after = await store.getFileTree();
assert.equal(checks.at(-1).sourceHash, after[sourcePath]);
assert.notEqual(after[sourcePath], before[sourcePath]);
assert.ok(checks.every(c => c.testPath === testPath && c.testHash === before[testPath] && c.sourcePath === sourcePath));
for (const result of results) {
  const changes = result.payload.fileChanges;
  assert.ok(Array.isArray(changes) && changes.every(c => c.path === sourcePath), "Only the implementation may change");
}
console.log(`${DEFAULT_BROWSER_PROVIDER.model}: reproduced the duplicate, repaired ${sourcePath}, and passed the original test.`);
