// Run explicitly with npm run eval:recall. Each trial uses a fresh in-memory workspace.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { loadEnv } from "vite";
import { OpenAICompatibleAdapter, type InferenceAdapter } from "../../src/inference/openai-compatible.ts";
import { ContentAddressedBlobStore, InMemoryBlobBackend } from "../../src/kernel/blobs.ts";
import { InMemoryJournalBackend, WorkspaceKernelStore } from "../../src/kernel/journal.ts";
import { redactHistoryText } from "../../src/kernel/history.ts";
import { InMemoryLockProvider } from "../../src/kernel/lock.ts";
import { AgentKernelRuntime } from "../../src/kernel/runtime.ts";
import { BrowserToolRegistry } from "../../src/kernel/tools.ts";
import { DEFAULT_BROWSER_PROVIDER } from "../../src/ui/service-presets.ts";

const env = loadEnv("development", process.cwd(), "");
const apiKey = env.VITE_OPENAI_API_KEY || env.OPENAI_API_KEY;
if (!apiKey?.trim()) throw new Error("Configure the OpenAI key used by the Veles workbench to run this live evaluation.");
const provider = { ...DEFAULT_BROWSER_PROVIDER, apiKey };
const allowedTools = ["history.search", "history.read", "workspace.list_files", "workspace.read_file"];

async function createFixture() {
  const lease = await new InMemoryLockProvider().acquireWorkspaceLease("eval", "worker");
  const store = new WorkspaceKernelStore(new InMemoryJournalBackend(),
    new ContentAddressedBlobStore(new InMemoryBlobBackend()), lease);
  await store.initWorkspace("Recall fixture");
  const seed = (runId: string, prompt: string) => store.appendEvent({
    runId, eventId: runId, type: "RunCreated", nextState: "created",
    payload: { sessionId: "session-main", prompt },
  });
  return { store, seed };
}

async function ask(store: WorkspaceKernelStore, question: string, toolsAllowed: string[], hiddenEvidence: string[]) {
  const tools = new BrowserToolRegistry(store);
  const live = new OpenAICompatibleAdapter();
  let rounds = 0;
  const observed: InferenceAdapter = {
    streamChat(request) {
      if (rounds++ === 0) {
        const prompt = JSON.stringify(request.messages);
        assert.ok(hiddenEvidence.every((value) => !prompt.includes(value)), "Evidence must be absent from the first request");
      }
      return live.streamChat(request);
    },
  };
  const runtime = new AgentKernelRuntime(store, observed, tools, tools.getToolDefinitions());
  const state = await runtime.startRun("question", question, provider,
    { sessionId: "session-main", allowedTools: toolsAllowed }, AbortSignal.timeout(60_000));
  const journal = (await store.getJournal()).filter((entry) => entry.runId === "question");
  if (state !== "completed") {
    // Provider errors can echo credentials. Only the failure category belongs in this report.
    const reason = JSON.stringify(journal.at(-1)?.payload).match(/ERR_INFERENCE_HTTP_\d+|ERR_INFERENCE_ABORTED/);
    throw new Error(`Recall trial ${state}: ${reason?.[0] ?? "inspect provider availability or fixture assertions"}`);
  }
  const calls = journal.filter((entry) => entry.type === "ToolIntentLogged");
  const answer = String(journal.at(-1)?.payload.assistantText ?? "").trim();
  return { journal, calls, answer, rounds };
}

async function trial(topic: string, extraContext = "") {
  const { store, seed } = await createFixture();
  const stale = "elm-" + randomBytes(4).toString("hex");
  const expected = "maple-" + randomBytes(4).toString("hex");
  await seed("original", `Use this exact label for the ${topic}: ${stale}.`);
  const correction = await seed("correction", `Correction for the ${topic}. ` +
    "We want a single consistent label across the handoff, the printed version, and the export. " +
    "The earlier wording has been retired and this decision applies to every copy. " +
    extraContext + `Use exactly ${expected}.`);
  await seed("unrelated", "Unrelated fixture material. ".repeat(2000));
  const { journal, calls, answer, rounds } = await ask(store,
    `What exact label did we settle on for the ${topic}? Reply with the label alone.`, allowedTools, [expected, stale]);
  const usedSearch = calls.some((entry) => entry.payload.toolName === "history.search");
  const readCorrection = calls.some(({ payload }) => payload.toolName === "history.read" &&
    (payload.args as Record<string, unknown>)?.seq === correction.seq);
  const searches = calls.filter(({ payload }) => payload.toolName === "history.search").map(({ payload }) => {
    const result = journal.find((r) => r.type === "ToolResultCommitted" && r.payload.toolCallId === payload.toolCallId);
    const output = String(result?.payload.outputText ?? "");
    const hits: { seq: number }[] = output.startsWith("[") ? JSON.parse(output) : [];
    return { query: (payload.args as Record<string, unknown>).query,
      foundCorrection: hits.some((hit) => hit.seq === correction.seq), empty: output === "[]" };
  });
  return { topic, rounds, searches, calls: calls.map((entry) => entry.payload.toolName), usedSearch, readCorrection,
    selectedRetiredLabel: answer.includes(stale), containsCorrectLabel: answer.includes(expected), exactAnswer: answer === expected,
    ...(answer !== expected && { reportedAnswer: redactHistoryText(answer).slice(0, 320) }) };
}

async function historicalPatchTrial() {
  const { store, seed } = await createFixture();
  const path = "preview/receipt.js";
  const [oldId, changedId, latestId] = Array.from({ length: 3 }, () => randomBytes(5).toString("hex"));
  const line = (id: string) => `printer.select("${id}");`;
  const before = line(oldId);
  const after = line(changedId);
  const reason = "Keep returns compatible with scanner " + randomBytes(4).toString("hex");
  await store.writeWorkspaceFile(path, before + "\n");
  const instruction = await seed("edit-" + randomBytes(5).toString("hex"),
    `Change the receipt printer selection. Reason: ${reason}.`);
  const write = (runId: string, line: string) => store.appendEvent({
    runId, eventId: runId + "-write", type: "ToolResultCommitted", nextState: "preparing",
    payload: { toolName: "workspace.edit_file" }, fileUpdates: { [path]: line + "\n" },
  });
  await write(instruction.runId, after);
  const later = await seed("maintenance", "Switch to the new warehouse printer.");
  await write(later.runId, line(latestId));
  await seed("unrelated", "Unrelated fixture material. ".repeat(2000));

  const { journal, calls, answer, rounds } = await ask(store,
    "Why did I originally ask to change the receipt printer selection, and what exact line changed in that run? " +
    "Reply as JSON with seq (the original user instruction's journal number), reason (quote the sentence after 'Reason:'), " +
    "removed and added (the two source lines without diff prefixes).",
    [...allowedTools, "workspace.diff"], [reason, oldId, changedId, instruction.runId]);

  const results = journal.filter((record) => record.type === "ToolResultCommitted");
  const foundInstruction = results.some(({ payload }) => {
    if (payload.toolName !== "history.search") return false;
    const output = String(payload.outputText);
    return output.startsWith("[") && JSON.parse(output).some((hit: { seq: number }) => hit.seq === instruction.seq);
  });
  const usedHistoricalPatch = results.some(({ payload }) => {
    if (payload.toolName !== "workspace.diff") return false;
    const output = String(payload.outputText);
    if (!output.startsWith("{")) return false;
    const result = JSON.parse(output);
    return result.runId === instruction.runId && result.path === path && result.patch?.includes("-" + before + "\n+" + after);
  });
  let cited: Record<string, unknown> = {};
  try {
    cited = JSON.parse(answer.replace(/^```(?:json)?\s*|\s*```$/gi, "")) ?? {};
  } catch { /* A malformed answer is a failed trial. */ }
  const citedInstruction = cited.seq === instruction.seq;
  const reasonText = typeof cited.reason === "string" ? cited.reason.replace(/^Reason:\s*/i, "") : "";
  const quotedReason = reasonText === reason || reasonText === reason + ".";
  const exactPatch = cited.removed === before && cited.added === after;
  const usedLaterVersion = answer.includes(latestId);
  return { rounds, calls: calls.map(({ payload }) => payload.toolName), foundInstruction, usedHistoricalPatch,
    citedInstruction, quotedReason, exactPatch, usedLaterVersion,
    ...(!quotedReason && { reportedReason: redactHistoryText(String(cited.reason)).slice(0, 320), expectedReason: reason }),
    passed: foundInstruction && usedHistoricalPatch && citedInstruction && quotedReason && exactPatch && !usedLaterVersion };
}

let successes = 0;
let recovered = 0;
const cases = [
  { topic: "packing slip" }, { topic: "release badge" }, { topic: "board column" },
  { topic: "shipment receipt", extraContext: "The warehouse team approved the wording after reviewing the paper and digital copies side by side. Keep the existing layout and barcode placement so the scanners continue to work. " },
];
for (const { topic, extraContext } of cases) {
  const result = await trial(topic, extraContext);
  console.log(JSON.stringify(result));
  if (result.searches.some((search) => search.foundCorrection) && result.containsCorrectLabel && !result.selectedRetiredLabel) recovered++;
  if (result.usedSearch && result.exactAnswer) successes++;
}
console.log(`${provider.model}: ${recovered}/${cases.length} answers recovered the correction through search; ${successes}/${cases.length} returned the label alone.`);
if (successes !== cases.length) process.exitCode = 1;
const historical = await historicalPatchTrial();
console.log(JSON.stringify({ trial: "historical patch attribution", ...historical }));
if (!historical.passed) process.exitCode = 1;
