// Run explicitly with npm run eval:recall. Each trial uses a fresh in-memory workspace.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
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
const { values } = parseArgs({ options: {
  provider: { type: "string", default: "openai" }, model: { type: "string" },
  case: { type: "string", default: "all" },
} });
if (!["all", "labels", "paraphrase", "patch", "cache"].includes(values.case!)) throw new Error("Choose all, labels, paraphrase, patch or cache.");
if (values.provider !== "openai" && values.provider !== "groq") throw new Error("Choose openai or groq.");
const provider = values.provider === "groq"
  ? { providerId: "groq", baseUrl: "https://api.groq.com/openai/v1", model: values.model ?? "openai/gpt-oss-20b", apiKey: env.GROQ_API_KEY }
  : { ...DEFAULT_BROWSER_PROVIDER, model: values.model ?? DEFAULT_BROWSER_PROVIDER.model, apiKey: env.VITE_OPENAI_API_KEY || env.OPENAI_API_KEY };
if (!provider.apiKey?.trim()) throw new Error(`Configure the ${provider.providerId} key to run this live evaluation.`);
const allowedTools = ["history.search", "history.read", "history.recent", "workspace.list_files", "workspace.read_file"];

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
  const toolEvidence = new Set<string>();
  const observed: InferenceAdapter = {
    streamChat(request) {
      if (rounds++ === 0) {
        const prompt = JSON.stringify(request.messages);
        assert.ok(hiddenEvidence.every((value) => !prompt.includes(value)), "Evidence must be absent from the first request");
      }
      for (const message of request.messages) {
        if (message.role !== "tool") continue;
        for (const value of hiddenEvidence) if (message.content.includes(value)) toolEvidence.add(value);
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
    const reason = JSON.stringify(journal.at(-1)?.payload).match(/ERR_INFERENCE_[A-Z_0-9]+/);
    throw new Error(`Recall trial ${state}: ${reason?.[0] ?? "inspect provider availability or fixture assertions"}`);
  }
  const calls = journal.filter((entry) => entry.type === "ToolIntentLogged");
  const answer = String(journal.at(-1)?.payload.assistantText ?? "").trim();
  return { journal, calls, answer, rounds, toolEvidence };
}

function containsHistoryEvidence(payload: Record<string, unknown>, seq: number, expected: string) {
  if (!String(payload.toolName).startsWith("history.")) return false;
  const output = String(payload.outputText);
  if (!output.includes(expected) || !/^[{\[]/.test(output)) return false;
  const page = JSON.parse(output);
  if (payload.toolName === "history.read") return page.seq === seq && page.text.includes(expected);
  const hits = payload.toolName === "history.recent" ? page.entries : page;
  return Array.isArray(hits) && hits.some(hit => hit.seq === seq && hit.snippet?.includes(expected));
}

async function trial(topic: string, extraContext = "", question?: string) {
  const { store, seed } = await createFixture();
  const instruction = (prompt: string) => seed(randomBytes(5).toString("hex"), prompt);
  const stale = "elm-" + randomBytes(4).toString("hex");
  const expected = "maple-" + randomBytes(4).toString("hex");
  await instruction(`Use this exact label for the ${topic}: ${stale}.`);
  const correction = await instruction(`Correction for the ${topic}. ` +
    "We want a single consistent label across the handoff, the printed version, and the export. " +
    "The earlier wording has been retired and this decision applies to every copy. " +
    extraContext + `Use exactly ${expected}.`);
  if (question) {
    await instruction("The adhesive shipping label on the outside of each parcel uses exterior-" + randomBytes(4).toString("hex") + ".");
    await instruction("The invoice emailed to the purchaser uses invoice-" + randomBytes(4).toString("hex") + ".");
  }
  await seed("unrelated", "Unrelated fixture material. ".repeat(2000));
  const { journal, calls, answer, rounds, toolEvidence } = await ask(store,
    question ?? `What exact label did we settle on for the ${topic}? Reply with the label alone.`, allowedTools, [expected, stale]);
  const usedSearch = calls.some((entry) => entry.payload.toolName === "history.search");
  const readCorrection = calls.some(({ payload }) => payload.toolName === "history.read" &&
    (payload.args as Record<string, unknown>)?.seq === correction.seq);
  const searches = calls.filter(({ payload }) => payload.toolName === "history.search").map(({ payload }) => {
    const result = journal.find((r) => r.type === "ToolResultCommitted" && r.payload.toolCallId === payload.toolCallId);
    const output = String(result?.payload.outputText ?? "");
    const hits: { seq: number; match?: string }[] = output.startsWith("[") ? JSON.parse(output) : [];
    const args = payload.args as Record<string, unknown>;
    return { query: args.query, alternatives: args.alternatives,
      literalCorrection: hits.some(hit => hit.seq === correction.seq && hit.match !== "recent_instruction"),
      suggestedCorrection: hits.some(hit => hit.seq === correction.seq && hit.match === "recent_instruction"), empty: output === "[]" };
  });
  const sawCorrection = journal.some(({ type, payload }) =>
    type === "ToolResultCommitted" && containsHistoryEvidence(payload, correction.seq, expected));
  const recentCursors = calls.filter(r => r.payload.toolName === "history.recent")
    .map(r => (r.payload.args as { beforeSeq?: number }).beforeSeq ?? null);
  return { topic, rounds, searches, recentCursors, usage: journal.at(-1)?.payload.usage, calls: calls.map((entry) => entry.payload.toolName), usedSearch, readCorrection, sawCorrection,
    correctionInRequest: toolEvidence.has(expected),
    selectedRetiredLabel: answer.includes(stale), containsCorrectLabel: answer.includes(expected), exactAnswer: answer === expected,
    ...(answer !== expected && { reportedAnswer: answer.startsWith("[Reasoning truncated") ? "(no final answer)" : redactHistoryText(answer).slice(0, 320) }) };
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

  const { journal, calls, answer, rounds, toolEvidence } = await ask(store,
    "Why did I originally ask to change the receipt printer selection, and what exact line changed in that run? " +
    "Reply as JSON with seq (the original user instruction's journal number), reason (quote the sentence after 'Reason:'), " +
    "removed and added (the two source lines without diff prefixes).",
    [...allowedTools, "workspace.diff"], [reason, oldId, changedId, instruction.runId]);

  const results = journal.filter((record) => record.type === "ToolResultCommitted");
  const foundInstruction = results.some(({ payload }) => containsHistoryEvidence(payload, instruction.seq, reason));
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
  return { rounds, usage: journal.at(-1)?.payload.usage, calls: calls.map(({ payload }) => payload.toolName), foundInstruction, usedHistoricalPatch,
    citedInstruction, quotedReason, exactPatch, usedLaterVersion,
    ...(!quotedReason && { reportedReason: redactHistoryText(String(cited.reason)).slice(0, 320), expectedReason: reason }),
    passed: foundInstruction && usedHistoricalPatch && [reason, oldId, changedId].every(v => toolEvidence.has(v))
      && citedInstruction && quotedReason && exactPatch && !usedLaterVersion };
}

async function cacheTrial() {
  const { store } = await createFixture();
  const tools = new BrowserToolRegistry(store);
  type WireMessage = { role: string; name?: string; content: string };
  const requests: WireMessage[][] = [];
  const adapter = new OpenAICompatibleAdapter((url, init) => {
    requests.push(JSON.parse(init.body).messages);
    return fetch(url, init);
  });
  const runtime = new AgentKernelRuntime(store, adapter, tools, tools.getToolDefinitions());
  const tag = randomBytes(6).toString("hex");
  const rows = Array.from({ length: 140 }, (_, i) => `Bin ${i + 1} contains ${i % 7 + 1} sealed sample cartons.`);
  const reference = [`Inventory for batch ${tag}`, ...rows, "Acknowledge this list by replying OK."].join("\n");
  const reports = [];
  for (const [runId, prompt] of [["first", reference], ["second", "Acknowledge the previous list again by replying OK."]] as const) {
    await store.writeWorkspaceFile("inventory.txt", runId);
    const state = await runtime.startRun(runId, prompt, provider,
      { sessionId: "session-main", allowedTools: [] }, AbortSignal.timeout(60_000));
    assert.equal(state, "completed", `Cache trial failed on the ${runId} turn`);
    const done = (await store.getJournal()).find(r => r.runId === runId && r.type === "RunCompleted");
    reports.push(done?.payload.usage ?? null);
  }
  assert.equal(requests.length, 2);
  const [first, second] = requests as [WireMessage[], WireMessage[]];
  assert.ok(first.some(m => m.role === "user" && m.content === reference));
  assert.equal(first.at(-1)?.name, "veles_workspace");
  assert.equal(second.at(-1)?.name, "veles_workspace");
  assert.notDeepEqual(first.at(-1), second.at(-1), "Each turn must see its own committed tree");
  const prefix = first.slice(0, -1);
  assert.deepEqual(second.slice(0, prefix.length), prefix, "The retained wire messages must be identical");
  return { model: provider.model, stableMessages: prefix.length, stableContentChars: prefix.reduce((n, m) => n + m.content.length, 0), usageByTurn: reports };
}

const cases: { topic: string; extraContext?: string; question?: string }[] = [
  { topic: "packing slip" }, { topic: "release badge" }, { topic: "board column" },
  { topic: "shipment receipt", extraContext: "The warehouse team approved the wording after reviewing the paper and digital copies side by side. Keep the existing layout and barcode placement so the scanners continue to work. " },
];
const paraphrase = { topic: "packing slip", question: "What exact wording did we finally pick for the paperwork tucked inside each box? Reply with the wording alone." };
const selected: typeof cases = [];
if (values.case === "all" || values.case === "labels") selected.push(...cases);
if (values.case === "all" || values.case === "paraphrase") selected.push(paraphrase);
let successes = 0;
let recovered = 0;
for (const { topic, extraContext, question } of selected) {
  const result = await trial(topic, extraContext, question);
  console.log(JSON.stringify(result));
  const receivedCorrection = result.sawCorrection && result.correctionInRequest;
  if (receivedCorrection && result.containsCorrectLabel && !result.selectedRetiredLabel) recovered++;
  if (receivedCorrection && result.exactAnswer) successes++;
}
if (selected.length) console.log(`${provider.model}: ${recovered}/${selected.length} recovered the correction; ${successes}/${selected.length} returned the label alone with evidence.`);
if (successes !== selected.length) process.exitCode = 1;
if (values.case === "all" || values.case === "patch") {
  const historical = await historicalPatchTrial();
  console.log(JSON.stringify({ trial: "historical patch attribution", ...historical }));
  if (!historical.passed) process.exitCode = 1;
}
if (values.case === "all" || values.case === "cache") {
  console.log(JSON.stringify({ trial: "two-turn prompt cache", ...await cacheTrial() }));
}
