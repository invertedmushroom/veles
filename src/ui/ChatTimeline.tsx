import type { RunJournalRecord } from "../protocol/types.ts";
import type { PendingUserTurn } from "./app-client.ts";
import { firstToolRecord, projectChatRuns, type ChatRun } from "./chat-timeline.ts";

function ToolActivity({ record, records, onInspect }: {
  readonly record: RunJournalRecord;
  readonly records: readonly RunJournalRecord[];
  readonly onInspect: (record: RunJournalRecord) => void;
}) {
  const related = records.filter((r) => r.runId === record.runId && r.payload.toolCallId === record.payload.toolCallId);
  const result = related.find((r) => r.type === "ToolResultCommitted");
  const dispatched = related.some((r) => r.type === "ToolDispatched");
  const terminal = records.find((r) => r.runId === record.runId && ["RunCancelled", "RunInterrupted", "RunFailed"].includes(r.type));
  const denied = related.some((r) => r.type === "ToolDenied");
  const state = result ? "Saved" : denied ? "Denied" : terminal ? "Stopped" : dispatched ? "Running" : record.type === "ApprovalRequested" ? "Needs approval" : "Accepted";
  return <div className="tool-activity">
    {record.payload.assistantText ? <div className="chat-content">{String(record.payload.assistantText)}</div> : null}
    <details className="activity-details">
      <summary>🔧 {String(record.payload.toolName)} <span className="hash-badge">{state}</span></summary>
      <div className="activity-body">
        <div className="stage-stepper" aria-label="Tool progress">
          <span className="stage-pip">Accepted</span>
          <span className={dispatched ? "stage-pip" : "stage-pip pending"}>Started</span>
          <span className={result ? "stage-pip" : "stage-pip pending"}>Completed</span>
          <span className={result ? "stage-pip" : "stage-pip pending"}>Saved by browser</span>
        </div>
        <pre className="code-pre">{JSON.stringify(record.payload.args ?? {}, null, 2)}</pre>
        {result && <pre className="code-pre">{String(result.payload.outputText ?? "")}</pre>}
        {Array.isArray(result?.payload.imageDataUrls) && <div className="chat-images">{result.payload.imageDataUrls.map((url, index) =>
          typeof url === "string" ? <img key={index} src={url} alt={`Tool result ${index + 1}`} loading="lazy" /> : null,
        )}</div>}
        <button className="wb-btn" type="button" onClick={() => onInspect(result ?? record)}>Inspect journal record</button>
      </div>
    </details>
  </div>;
}

function RunEntry({ record, run, onInspect }: {
  readonly record: RunJournalRecord;
  readonly run: ChatRun;
  readonly onInspect: (record: RunJournalRecord) => void;
}) {
  if (record.runId !== run.runId) return null;
  if ((record.type === "ToolIntentLogged" || record.type === "ApprovalRequested") && firstToolRecord(run.records, record)) {
    return <ToolActivity record={record} records={run.records} onInspect={onInspect} />;
  }
  if (record.type === "RunCompleted") return <div className="msg-card assistant"><div className="msg-meta">VELES</div><div className="chat-content">{String(record.payload.assistantText ?? "")}</div></div>;
  if (record.type === "RunCancelled") return <div className="run-outcome">Stopped · Previously saved work is kept.</div>;
  if (record.type === "RunInterrupted") return <div className="run-outcome">{record.payload.interruptReason === "uncertain_tool_outcome" ? "Stopped with an unresolved tool outcome. Review it before retrying." : "Run interrupted. Saved work is kept."}</div>;
  if (record.type === "RunFailed") return <div className="run-outcome">Run failed · Open run details for the recorded error.</div>;
  return null;
}

function RunConversation({ run, isBusy, onDelete, onInspect }: {
  readonly run: ChatRun;
  readonly isBusy: boolean;
  readonly onDelete: (runId: string) => void;
  readonly onInspect: (record: RunJournalRecord) => void;
}) {
  return <article className="chat-run" data-run-id={run.runId}>
    <div className="msg-card user">
      <div className="msg-meta"><span>YOU</span><button className="wb-btn turn-delete" disabled={isBusy} type="button" title="Delete this conversation turn; keep workspace files" onClick={() => onDelete(run.runId)}>✕ Delete Turn</button></div>
      <div className="chat-content">{run.prompt}</div>
    </div>
    {run.records.map((record) => <RunEntry key={record.eventId} record={record} run={run} onInspect={onInspect} />)}
    <details className="activity-details run-details">
      <summary>Run details <span>{run.records.length} events</span></summary>
      <div className="activity-body">
        {run.records.map((record) => <button type="button" className="journal-link" key={record.eventId} onClick={() => onInspect(record)}>
          <span>#{record.seq} {record.type}</span><span className="hash-badge">{record.runId === run.runId ? record.committedState : "delegated"}</span>
        </button>)}
      </div>
    </details>
  </article>;
}

export function ChatTimeline({ journal, sessionId, pending, isBusy, onDelete, onInspect }: {
  readonly journal: readonly RunJournalRecord[];
  readonly sessionId: string;
  readonly pending: PendingUserTurn | null;
  readonly isBusy: boolean;
  readonly onDelete: (runId: string) => void;
  readonly onInspect: (record: RunJournalRecord) => void;
}) {
  const runs = projectChatRuns(journal, sessionId);
  return <>
    {runs.map((run) => <RunConversation key={run.runId} run={run} isBusy={isBusy} onDelete={onDelete} onInspect={onInspect} />)}
    {pending && pending.sessionId === sessionId && !runs.some((run) => run.runId === pending.runId) && <div className="msg-card user pending-submission">
      <div className="msg-meta">YOU · {pending.status === "failed" ? "Could not send — your message is kept here" : "Sending…"}</div>
      <div className="chat-content">{pending.prompt}</div>
    </div>}
    {runs.length === 0 && !pending && <div className="chat-empty"><strong>What shall we build?</strong><p>Chat with Veles. Your files and run details are a click away in the header.</p></div>}
  </>;
}
