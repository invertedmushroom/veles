import type { RunJournalRecord } from "../protocol/types.ts";

export interface ChatRun {
  readonly runId: string;
  readonly prompt: string;
  readonly records: RunJournalRecord[];
}

/** A presentation projection only: the Worker journal remains authoritative. */
export function projectChatRuns(journal: readonly RunJournalRecord[], sessionId: string): ChatRun[] {
  const runs = new Map<string, ChatRun>();
  const ownersByRun = new Map<string, string>();
  const ownersBySession = new Map<string, string>();
  const deleted = new Set(journal.map((r) => r.payload.deletedRunId).filter((id): id is string => typeof id === "string"));
  for (const record of journal) {
    if (record.type === "RunCreated") {
      const session = String(record.payload.sessionId ?? "session-main");
      const parent = record.payload.parentSessionId;
      const owner = typeof parent === "string" ? ownersBySession.get(parent) : session === sessionId ? record.runId : undefined;
      if (owner) {
        ownersByRun.set(record.runId, owner);
        ownersBySession.set(session, owner);
        if (owner === record.runId) runs.set(owner, { runId: owner, prompt: String(record.payload.prompt ?? ""), records: [] });
      }
    }
    const owner = ownersByRun.get(record.runId);
    if (owner) runs.get(owner)?.records.push(record);
  }
  return [...runs.values()].filter((run) => !deleted.has(run.runId));
}

export function firstToolRecord(records: readonly RunJournalRecord[], record: RunJournalRecord): boolean {
  return records.find((r) => r.runId === record.runId && r.payload.toolCallId === record.payload.toolCallId &&
    (r.type === "ToolIntentLogged" || r.type === "ApprovalRequested")) === record;
}
