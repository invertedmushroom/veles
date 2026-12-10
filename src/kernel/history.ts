import type { RunJournalRecord } from "../protocol/types.ts";
import { redactKnownTokens } from "./harness-router.ts";
import type { WorkspaceKernelStore } from "./journal.ts";
import { ContextBuilder } from "./runtime.ts";
import type { LocalToolExecutionContext, RegisteredBrowserTool } from "./tools.ts";

const PAGE_CHARS = 2400;
const MAX_HITS = 12;
const MAX_QUERY_CHARS = 160;
const MAX_ALTERNATIVES = 3;
const SNIPPET_CHARS = 320;
const SEARCH_TEXT_BUDGET = MAX_HITS * SNIPPET_CHARS;
const RECENT_PAGE_SIZE = 8;
const RECENT_PREVIEW_CHARS = 240;
const CREDENTIAL_FIELD = /((?:["']?\b(?:api[_-]?key|password|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization)\b["']?)\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:basic|bearer)\s+[^\s,;}]+|[^\s,;}]+)/gi;

export async function sessionHistory(store: WorkspaceKernelStore, caller?: LocalToolExecutionContext) {
  const records = await store.getJournal();
  const start = records.find((r) => r.type === "RunCreated" && r.runId === caller?.runId);
  if (!start) return [];
  const sessionId = start.payload.sessionId;
  const scope = typeof sessionId === "string" ? { sessionId } : { isolateToRunId: start.runId };
  const allowed = ContextBuilder.resolveAllowedSessionRuns(records, scope);
  if (!allowed.has(start.runId)) return [];
  return records.filter((r) => allowed.has(r.runId));
}

export function redactHistoryText(text: string): string {
  return redactKnownTokens(text.replace(CREDENTIAL_FIELD, "$1<REDACTED>"));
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
      if (String(record.payload.toolName).startsWith("history.") || record.payload.toolName === "workspace.diff") return;
      text = record.payload.outputText;
      break;
  }
  if (typeof text !== "string") return;
  return redactHistoryText(text);
}

function identify(record: RunJournalRecord) {
  return { seq: record.seq, runId: record.runId, type: record.type };
}

// Match each term literally and keep offsets in the original UTF-16 string.
function literalPattern(term: string): RegExp {
  return new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
}

function locateMatch(text: string, phrase: RegExp, terms: RegExp[]): number {
  const exact = text.search(phrase);
  if (exact >= 0 || terms.length < 2) return exact;
  let first = text.length;
  for (const term of terms) {
    const at = text.search(term);
    if (at < 0) return -1;
    first = Math.min(first, at);
  }
  return first;
}

function compileQuery(value: unknown) {
  const query = typeof value === "string" ? value.trim() : "";
  if (!query || query.length > MAX_QUERY_CHARS) throw new Error("Expected a query of 1–160 characters");
  const phrase = literalPattern(query);
  const terms = query.split(/\s+/).map(literalPattern);
  return (text: string) => locateMatch(text, phrase, terms);
}

function historyMatcher(query: unknown, alternatives: unknown = []) {
  if (!Array.isArray(alternatives) || alternatives.length > MAX_ALTERNATIVES) {
    throw new Error("Expected at most three alternative queries in alternatives");
  }
  const matches = [query, ...alternatives].map(compileQuery);
  return (text: string) => {
    for (const match of matches) {
      const offset = match(text);
      if (offset >= 0) return offset;
    }
    return -1;
  };
}

function excerpt(text: string, at: number, remaining: number) {
  const size = text.length <= Math.min(PAGE_CHARS, remaining) ? text.length : SNIPPET_CHARS;
  const offset = Math.max(0, Math.min(at - 80, text.length - size));
  return { offset, snippet: text.slice(offset, offset + size), truncated: size < text.length };
}

function recentInstructions(records: RunJournalRecord[], runId?: string, before = Infinity) {
  const question = records.find(r => r.type === "RunCreated" && r.runId === runId);
  const limit = Math.min(before, question?.seq ?? 0);
  const entries = [];
  for (let i = records.length - 1; i >= 0; i--) {
    const record = records[i]!;
    if (record.seq >= limit || record.type !== "RunCreated") continue;
    const text = historyText(record);
    if (!text) continue;
    if (entries.length === RECENT_PAGE_SIZE) return { entries, nextBeforeSeq: entries.at(-1)!.seq };
    const snippet = text.slice(0, RECENT_PREVIEW_CHARS);
    entries.push({ ...identify(record), snippet, truncated: snippet.length < text.length });
  }
  return { entries, nextBeforeSeq: null };
}

function literalHits(records: RunJournalRecord[], match: (text: string) => number, runId?: string) {
  const hits = [];
  let remaining = SEARCH_TEXT_BUDGET;
  for (let i = records.length - 1; i >= 0 && hits.length < MAX_HITS; i--) {
    const record = records[i]!;
    if (record.type === "RunCreated" && record.runId === runId) continue;
    const text = historyText(record);
    if (!text) continue;
    const at = match(text);
    if (at < 0) continue;
    const hit = excerpt(text, at, remaining);
    hits.push({ ...identify(record), ...hit });
    remaining -= hit.snippet.length;
    if (remaining < SNIPPET_CHARS) break;
  }
  return hits;
}

const search: RegisteredBrowserTool = {
  spec: {
    name: "history.search", effectClass: "pure_read", requiresApproval: false,
    description: "Find earlier conversation and tool output. Highest seq is newest. Use the latest relevant correction verbatim. For a paraphrase, supply alternative names the original author might have used. All words within one query must occur. If all alternatives miss, inspect the recent user messages marked recent_instruction for the same meaning. Read clipped entries with history.read(seq).",
    parametersSchema: {
      type: "object", properties: {
        query: { type: "string", minLength: 1, maxLength: MAX_QUERY_CHARS },
        alternatives: { type: "array", maxItems: MAX_ALTERNATIVES,
          description: "Synonyms or short alternate phrasings for the topic, independently matched.",
          items: { type: "string", minLength: 1, maxLength: MAX_QUERY_CHARS } },
      }, required: ["query"],
    },
  },
  async handler(args, store, _signal, caller) {
    const match = historyMatcher(args.query, args.alternatives);
    const records = await sessionHistory(store, caller);
    const hits = literalHits(records, match, caller?.runId);
    if (!hits.length && Array.isArray(args.alternatives) && args.alternatives.length) {
      const { entries } = recentInstructions(records, caller?.runId);
      return { outputText: JSON.stringify(entries.map(entry => ({ ...entry, offset: 0, match: "recent_instruction" }))) };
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

const recent: RegisteredBrowserTool = {
  spec: {
    name: "history.recent", effectClass: "pure_read", requiresApproval: false,
    description: "Browse earlier user instructions newest first when you lack a search term. Call with {} for the latest page. Read a clipped instruction with history.read(seq).",
    parametersSchema: {
      type: "object", properties: { beforeSeq: { type: "integer", minimum: 1,
        description: "Omit on the first call. For older entries use the nextBeforeSeq returned by the preceding page." } },
    },
  },
  async handler(args, store, _signal, caller) {
    const before = args.beforeSeq;
    if (before !== undefined && (typeof before !== "number" || !Number.isSafeInteger(before) || before < 1)) {
      throw new Error("Expected a positive integer beforeSeq");
    }
    const records = await sessionHistory(store, caller);
    return { outputText: JSON.stringify(recentInstructions(records, caller?.runId, before)) };
  },
};

export const historyTools = [search, read, recent];
