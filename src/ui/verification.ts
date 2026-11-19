import type { RunJournalRecord, WorkspaceStateSnapshot, WorkspaceVerificationResult } from "../protocol/types.ts";

function verificationFrom(record: RunJournalRecord): WorkspaceVerificationResult | null {
  if (record.type !== "ToolResultCommitted" || record.payload.toolName !== "workspace.verify") return null;
  try {
    const value = JSON.parse(String(record.payload.outputText));
    if (!["passed", "failed", "unavailable"].includes(value.status)) return null;
    if (![value.sourcePath, value.testPath, value.diagnostic].every(field => typeof field === "string")) return null;
    if (![value.sourceHash, value.testHash].every(hash => hash === null ? value.status === "unavailable"
      : typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash))) return null;
    return value;
  } catch {
    return null;
  }
}

function currentInputHash(snapshot: WorkspaceStateSnapshot, manifestSeq: number, path: string) {
  let hash: string | null = snapshot.fileHashes[path] ?? null;
  for (const record of snapshot.journal) {
    if (record.seq <= manifestSeq) continue;
    const changes = record.payload.fileChanges;
    if (Array.isArray(changes)) {
      for (const change of changes) {
        if (change?.path === path) hash = change.after;
      }
    }
  }
  return hash;
}

export function latestVerification(snapshot: WorkspaceStateSnapshot, manifestSeq: number) {
  const deleted = new Set(snapshot.journal.map(r => r.payload.deletedRunId));
  for (let i = snapshot.journal.length - 1; i >= 0; i--) {
    const record = snapshot.journal[i]!;
    if (deleted.has(record.runId)) continue;
    const result = verificationFrom(record);
    if (!result) continue;
    const stale = currentInputHash(snapshot, manifestSeq, result.sourcePath) !== result.sourceHash
      || currentInputHash(snapshot, manifestSeq, result.testPath) !== result.testHash;
    return { ...result, stale };
  }
  return null;
}
