import type { RunJournalRecord } from "../protocol/types.ts";
import { redactKnownTokens } from "./harness-router.ts";
import type { WorkspaceKernelStore } from "./journal.ts";
import { ContextBuilder } from "./runtime.ts";
import type { LocalToolExecutionContext, RegisteredBrowserTool } from "./tools.ts";

const PAGE_CHARS = 2400;
const MAX_HITS = 12;
const MAX_QUERY_CHARS = 160;
const CREDENTIAL_FIELD = /((?:["']?\b(?:api[_-]?key|password|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization)\b["']?)\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:basic|bearer)\s+[^\s,;}]+|[^\s,;}]+)/gi;

async function sessionHistory(store: WorkspaceKernelStore, caller?: LocalToolExecutionContext) {
  const records = await store.getJournal();
  const start = records.find((r) => r.type === "RunCreated" && r.runId === caller?.runId);
  if (!start) return [];
  const sessionId = start.payload.sessionId;
  const scope = typeof sessionId === "string" ? { sessionId } : { isolateToRunId: start.runId };
  const allowed = ContextBuilder.resolveAllowedSessionRuns(records, scope);
  if (!allowed.has(start.runId)) return [];
  return records.filter((r) => allowed.has(r.runId));
}

// Only conversation text and ordinary tool output can be quoted. Never serialize
// the payload: tool arguments, provider snapshots and attachments share this journal.
function historyText(record: RunJournalRecord): string | undefined {
  let text: unknown;
  switch (record.type) {
    case "RunCreated":
      text = record.payload.prompt;
      break;
    case "RunCompleted":
    case "CheckpointCommitted":
      text = record.payload.assistantText;
      break;
    case "ToolResultCommitted":
      if (String(record.payload.toolName).startsWith("history.")) return;
      text = record.payload.outputText;
      break;
  }
  if (typeof text !== "string") return;
  return redactKnownTokens(text.replace(CREDENTIAL_FIELD, "$1<REDACTED>"));
}

function identify(record: RunJournalRecord) {
  return { seq: record.seq, runId: record.runId, type: record.type };
}

const search: RegisteredBrowserTool = {
  spec: {
    name: "history.search", effectClass: "pure_read", requiresApproval: false,
    description: "Find earlier user instructions, assistant messages and tool output in this session by literal text. Returns up to 12 recent matches. Use history.read to expand a match.",
    parametersSchema: {
      type: "object", properties: { query: { type: "string", maxLength: MAX_QUERY_CHARS } }, required: ["query"],
    },
  },
  async handler(args, store, _signal, caller) {
    const query = typeof args.query === "string" ? args.query.trim() : "";
    if (!query || query.length > MAX_QUERY_CHARS) throw new Error("Expected a query of 1–160 characters");
    const records = await sessionHistory(store, caller);
    const hits = [];
    // A literal, case-insensitive match keeps offsets in the original UTF-16 string.
    const literal = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
    for (let i = records.length - 1; i >= 0 && hits.length < MAX_HITS; i--) {
      const record = records[i]!;
      const text = historyText(record);
      if (!text) continue;
      const at = text.search(literal);
      if (at < 0) continue;
      const offset = Math.max(0, at - 80);
      hits.push({ ...identify(record), offset, snippet: text.slice(offset, at + query.length + 80) });
    }
    return { outputText: JSON.stringify(hits) };
  },
};

const read: RegisteredBrowserTool = {
  spec: {
    name: "history.read", effectClass: "pure_read", requiresApproval: false,
    description: "Read a page of a cited session message or tool result. Pass nextOffset as offset for the following page.",
    parametersSchema: {
      type: "object", properties: { seq: { type: "integer", minimum: 1 }, offset: { type: "integer", minimum: 0 } },
      required: ["seq"],
    },
  },
  async handler(args, store, _signal, caller) {
    const { seq, offset = 0 } = args;
    if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 1) throw new Error("Expected a positive integer seq");
    if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) throw new Error("Expected a nonnegative integer offset");
    const record = (await sessionHistory(store, caller)).find((r) => r.seq === seq);
    const text = record && historyText(record);
    if (!record || text === undefined) throw new Error("History entry unavailable");
    const end = offset + PAGE_CHARS;
    return { outputText: JSON.stringify({
      ...identify(record), offset, text: text.slice(offset, end), nextOffset: end < text.length ? end : null,
    }) };
  },
};

export const historyTools = [search, read];
