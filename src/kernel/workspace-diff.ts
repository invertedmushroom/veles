import { createTwoFilesPatch } from "diff";
import type { RunJournalRecord } from "../protocol/types.ts";
import { redactHistoryText, sessionHistory } from "./history.ts";
import type { WorkspaceKernelStore } from "./journal.ts";
import { assertSafeWorkspacePath, type RegisteredBrowserTool } from "./tools.ts";

const PAGE_FILES = 50;
const MAX_PATCH_CHARS = 8000;
const MAX_TEXT_BYTES = 512 * 1024;

interface FileChange {
  path: string;
  before: string | null;
  after: string | null;
}

function isHash(value: unknown): boolean {
  return value === null || (typeof value === "string" && /^[a-f0-9]{64}$/.test(value));
}

function pageOffset(value: unknown = 0): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid diff offset");
  return value;
}

function isFileChange(value: unknown): value is FileChange {
  if (typeof value !== "object" || value === null) return false;
  const change = value as Partial<FileChange>;
  return typeof change.path === "string" && assertSafeWorkspacePath(change.path) === change.path
    && isHash(change.before) && isHash(change.after);
}

interface Segment extends FileChange {
  firstSeq: number;
  lastSeq: number;
}

function addChange(files: Map<string, Segment[]>, change: FileChange, seq: number) {
  const segments = files.get(change.path) ?? [];
  const previous = segments.at(-1);
  // A different starting hash means another writer intervened. Its edits
  // must never appear in a single patch attributed to this run.
  if (previous && previous.after === change.before) {
    previous.after = change.after;
    previous.lastSeq = seq;
  } else {
    segments.push({ ...change, firstSeq: seq, lastSeq: seq });
  }
  files.set(change.path, segments);
}

function collectChanges(records: readonly RunJournalRecord[]) {
  const files = new Map<string, Segment[]>();
  let complete = true;
  for (const record of records) {
    if (record.type !== "ToolResultCommitted") continue;
    const changes = record.payload.fileChanges;
    if (!Array.isArray(changes)) {
      complete = false;
      continue;
    }
    for (const change of changes) {
      if (!isFileChange(change)) throw new Error("Invalid historical file change");
      addChange(files, change, record.seq);
    }
  }
  return { files, complete };
}

async function historicalText(store: WorkspaceKernelStore, workspaceId: string, hash: string | null) {
  if (hash === null) return { text: "" };
  const bytes = await store.readHistoricalBytes(workspaceId, hash);
  if (bytes.length > MAX_TEXT_BYTES) return { reason: "file too large" };
  if (bytes.includes(0)) return { reason: "binary content" };
  try {
    return { text: redactHistoryText(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)) };
  } catch {
    return { reason: "binary content" };
  }
}

async function renderSegment(store: WorkspaceKernelStore, workspaceId: string, segment: Segment) {
  const [before, after] = await Promise.all([
    historicalText(store, workspaceId, segment.before), historicalText(store, workspaceId, segment.after),
  ]);
  if (before.text === undefined || after.text === undefined) return { reason: before.reason ?? after.reason };
  const patch = createTwoFilesPatch(
    segment.before === null ? "/dev/null" : "a/" + segment.path,
    segment.after === null ? "/dev/null" : "b/" + segment.path,
    before.text, after.text, "", "", { context: 3, maxEditLength: 1500, timeout: 100 },
  );
  if (patch === undefined) return { reason: "diff exceeds computation budget" };
  return { patch: patch.slice(0, MAX_PATCH_CHARS), truncated: patch.length > MAX_PATCH_CHARS };
}

export const workspaceDiffTool: RegisteredBrowserTool = {
  spec: {
    name: "workspace.diff", effectClass: "pure_read", requiresApproval: false,
    description: "Look up what changed in a previous run. Use the runId from its history entry. Call with runId to list paths, then call again with the same runId and a listed path to read the exact removed and added lines at that time. Pass nextOffset for another page. complete=false means some change evidence is unavailable.",
    parametersSchema: {
      type: "object", required: ["runId"], properties: {
        runId: { type: "string" }, path: { type: "string" }, offset: { type: "integer", minimum: 0 },
      },
    },
  },
  async handler(args, store, _signal, caller) {
    const { runId } = args;
    if (typeof runId !== "string" || !runId) throw new Error("Expected a runId");
    const offset = pageOffset(args.offset);
    const records = (await sessionHistory(store, caller)).filter((r) => r.runId === runId);
    if (!records.length) throw new Error("Run unavailable");
    const { files, complete } = collectChanges(records);
    if (args.path === undefined) {
      const paths = [...files.keys()].sort();
      const end = offset + PAGE_FILES;
      return { outputText: JSON.stringify({
        runId, complete, paths: paths.slice(offset, end), nextOffset: end < paths.length ? end : null,
      }) };
    }
    const path = assertSafeWorkspacePath(args.path);
    const segments = files.get(path) ?? [];
    const segment = segments[offset];
    if (!segment) throw new Error(complete ? "No recorded change at this path and offset" : "Historical change evidence unavailable");
    const rendered = await renderSegment(store, records[0]!.workspaceId, segment);
    return { outputText: JSON.stringify({
      runId, complete, ...segment, ...rendered, nextOffset: offset + 1 < segments.length ? offset + 1 : null,
    }) };
  },
};
