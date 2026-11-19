// Run explicitly with npm run eval:recall. Each trial uses a fresh in-memory workspace.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { loadEnv } from "vite";
import { OpenAICompatibleAdapter, type InferenceAdapter } from "../../src/inference/openai-compatible.ts";
import { ContentAddressedBlobStore, InMemoryBlobBackend } from "../../src/kernel/blobs.ts";
import { InMemoryJournalBackend, WorkspaceKernelStore } from "../../src/kernel/journal.ts";
import { InMemoryLockProvider } from "../../src/kernel/lock.ts";
import { AgentKernelRuntime } from "../../src/kernel/runtime.ts";
import { BrowserToolRegistry } from "../../src/kernel/tools.ts";
import { DEFAULT_BROWSER_PROVIDER } from "../../src/ui/service-presets.ts";

const env = loadEnv("development", process.cwd(), "");
const apiKey = env.VITE_OPENAI_API_KEY || env.OPENAI_API_KEY;
if (!apiKey?.trim()) throw new Error("Configure the OpenAI key used by the Veles workbench to run this live evaluation.");
const provider = { ...DEFAULT_BROWSER_PROVIDER, apiKey };
const allowedTools = ["history.search", "history.read", "workspace.list_files", "workspace.read_file"];

async function trial(topic: string, extraContext = "") {
  const lease = await new InMemoryLockProvider().acquireWorkspaceLease("eval", "worker");
  const store = new WorkspaceKernelStore(new InMemoryJournalBackend(),
    new ContentAddressedBlobStore(new InMemoryBlobBackend()), lease);
  await store.initWorkspace("Recall fixture");
  const tools = new BrowserToolRegistry(store);
  const stale = "elm-" + randomBytes(4).toString("hex");
  const expected = "maple-" + randomBytes(4).toString("hex");
  const seed = (runId: string, prompt: string) => store.appendEvent({
    runId, eventId: runId, type: "RunCreated", nextState: "created",
    payload: { sessionId: "session-main", prompt },
  });
  await seed("original", `Use this exact label for the ${topic}: ${stale}.`);
  const correction = await seed("correction", `Correction for the ${topic}. ` +
    "We want a single consistent label across the handoff, the printed version, and the export. " +
    "The earlier wording has been retired and this decision applies to every copy. " +
    extraContext + `Use exactly ${expected}.`);
  await seed("unrelated", "Unrelated fixture material. ".repeat(2000));

  const live = new OpenAICompatibleAdapter();
  let rounds = 0;
  const observed: InferenceAdapter = {
    streamChat(request) {
      if (rounds++ === 0) {
        const prompt = JSON.stringify(request.messages);
        assert.ok(!prompt.includes(expected) && !prompt.includes(stale), "Answers must be absent from the first request");
      }
      return live.streamChat(request);
    },
  };
  const runtime = new AgentKernelRuntime(store, observed, tools, tools.getToolDefinitions());
  const state = await runtime.startRun("question", `What exact label did we settle on for the ${topic}? Reply with the label alone.`,
    provider, { sessionId: "session-main", allowedTools }, AbortSignal.timeout(60_000));
  const journal = (await store.getJournal()).filter((entry) => entry.runId === "question");
  if (state !== "completed") {
    // Provider errors can echo credentials. Only the failure category belongs in this report.
    const reason = JSON.stringify(journal.at(-1)?.payload).match(/ERR_INFERENCE_HTTP_\d+|ERR_INFERENCE_ABORTED/);
    throw new Error(`Recall trial ${state}: ${reason?.[0] ?? "inspect provider availability or fixture assertions"}`);
  }
  const calls = journal.filter((entry) => entry.type === "ToolIntentLogged");
  const usedSearch = calls.some((entry) => entry.payload.toolName === "history.search");
  const readCorrection = calls.some(({ payload }) => payload.toolName === "history.read" &&
    (payload.args as Record<string, unknown>)?.seq === correction.seq);
  const answer = String(journal.at(-1)?.payload.assistantText ?? "").trim();
  const searches = calls.filter(({ payload }) => payload.toolName === "history.search").map(({ payload }) => {
    const result = journal.find((r) => r.type === "ToolResultCommitted" && r.payload.toolCallId === payload.toolCallId);
    const output = String(result?.payload.outputText ?? "");
    const hits: { seq: number }[] = output.startsWith("[") ? JSON.parse(output) : [];
    return { query: (payload.args as Record<string, unknown>).query,
      foundCorrection: hits.some((hit) => hit.seq === correction.seq), empty: output === "[]" };
  });
  return { topic, rounds, searches, calls: calls.map((entry) => entry.payload.toolName), usedSearch, readCorrection,
    selectedRetiredLabel: answer.includes(stale), exactAnswer: answer === expected };
}

let successes = 0;
const cases = [
  { topic: "packing slip" }, { topic: "release badge" }, { topic: "board column" },
  { topic: "shipment receipt", extraContext: "The warehouse team approved the wording after reviewing the paper and digital copies side by side. Keep the existing layout and barcode placement so the scanners continue to work. " },
];
for (const { topic, extraContext } of cases) {
  const result = await trial(topic, extraContext);
  console.log(JSON.stringify(result));
  if (result.usedSearch && result.exactAnswer) successes++;
}
console.log(`${provider.model}: ${successes}/${cases.length} trials recovered the exact corrected label through search.`);
if (successes !== cases.length) process.exitCode = 1;
