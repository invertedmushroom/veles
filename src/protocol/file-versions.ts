import type { RunJournalRecord } from "./types.ts";

/** Revisions with evidence for this path, newest first. Older uploads only stored the resulting hash. */
export function fileVersions(journal: readonly RunJournalRecord[], path: string) {
  const revisions = new Map<string, { hash: string; seq: number; timestampMs: number; before: boolean }>();
  const remember = (hash: unknown, record: RunJournalRecord, before: boolean) => {
    if (typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash) && !revisions.has(hash)) {
      revisions.set(hash, { hash, seq: record.seq, timestampMs: record.timestampMs, before });
    }
  };
  for (let i = journal.length - 1; i >= 0; i--) {
    const record = journal[i]!;
    const { type, payload } = record;
    if (type !== "CheckpointCommitted" && type !== "ToolResultCommitted") continue;
    if (payload.uploadedPath === path) remember(payload.sha256, record, false);
    if (!Array.isArray(payload.fileChanges)) continue;
    for (const change of payload.fileChanges) {
      if (change?.path !== path) continue;
      remember(change.after, record, false);
      remember(change.before, record, true);
    }
  }
  return Array.from(revisions.values());
}
