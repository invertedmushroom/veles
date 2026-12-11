/**
 * @module SYS-UI/ProgramRunner
 * Inspector panel for a `.wasm` workspace file: runs it as a WASI command in
 * `ProgramHost` and shows its output. Launching is a user action only.
 * Zero imports from `src/kernel/**` (`!INVARIANT [Coupling_Cohesion_Law]`).
 * Cyclomatic complexity V(G) <= 10 per function.
 */
import { useEffect, useRef, useState } from "react";
import {
  IDLE_PROGRAM_RUN,
  beginProgramRun,
  parseProgramArgs,
  reduceProgramRun,
  type ProgramEvent,
  type ProgramRunView,
} from "../protocol/program.ts";
import { ProgramHost, createBrowserProgramEnvironment } from "./program-host.ts";

export interface ProgramRunnerProps {
  readonly filePath: string;
  readonly fileHash: string | null | undefined;
  readonly hidden: boolean;
  readonly isObserver: boolean;
  readonly onReadBytes: (path: string, expectedHash: string) => Promise<Uint8Array>;
  readonly onDelete: (path: string) => Promise<boolean>;
}

const IDLE_HINT = "Not started. Programs run in an isolated sandbox with no file or network access.";

function describeReadFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("ERR_FILE_CHANGED")
    ? "The file changed after it was listed. Select it again and retry."
    : `Its bytes could not be read: ${message}`;
}

function isBusy(view: ProgramRunView): boolean {
  return view.status === "loading" || view.status === "running";
}

function downloadBytes(fileName: string, bytes: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/wasm" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

function useProgramRun({ filePath, fileHash, onReadBytes }: ProgramRunnerProps) {
  const [view, setView] = useState(IDLE_PROGRAM_RUN);
  const latest = useRef(IDLE_PROGRAM_RUN);
  const host = useRef<ProgramHost | null>(null);
  const paint = useRef<number | null>(null);
  // Identifies the newest run request; a byte read that resolves for an older one is dropped.
  const attempt = useRef(0);

  // Output can arrive faster than the display refreshes, so events fold into a
  // ref and render at most once per frame. Touches only refs and the setter,
  // so the instance captured by the mount effect stays valid.
  const apply = (event: ProgramEvent) => {
    latest.current = reduceProgramRun(latest.current, event);
    paint.current ??= requestAnimationFrame(() => {
      paint.current = null;
      setView(latest.current);
    });
  };

  useEffect(() => {
    const owned = new ProgramHost(createBrowserProgramEnvironment(), apply);
    host.current = owned;
    return () => {
      attempt.current += 1;
      owned.dispose();
      if (host.current === owned) host.current = null;
      if (paint.current !== null) cancelAnimationFrame(paint.current);
      paint.current = null;
    };
  }, []);

  const run = async (commandLine: string) => {
    const owned = host.current;
    if (!owned || !fileHash || isBusy(latest.current)) return;
    attempt.current += 1;
    const current = attempt.current;
    latest.current = beginProgramRun();
    setView(latest.current);
    let bytes: Uint8Array;
    try {
      bytes = await onReadBytes(filePath, fileHash);
    } catch (error) {
      if (current === attempt.current) apply({ type: "rejected", reason: describeReadFailure(error) });
      return;
    }
    if (current !== attempt.current || host.current !== owned) return;
    const fileName = filePath.split("/").pop() || filePath;
    owned.start({ bytes, args: [fileName, ...parseProgramArgs(commandLine)], env: {} });
  };

  const stop = () => {
    attempt.current += 1;
    host.current?.kill();
    // Covers a run still loading its bytes; ignored when the host already reported the stop.
    apply({ type: "killed", reason: "user" });
  };

  return { view, run, stop };
}

export function ProgramRunner(props: ProgramRunnerProps) {
  const { filePath, fileHash, hidden, isObserver, onReadBytes, onDelete } = props;
  const { view, run, stop } = useProgramRun(props);
  const [commandLine, setCommandLine] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const output = useRef<HTMLPreElement | null>(null);
  const busy = isBusy(view);

  useEffect(() => {
    if (output.current) output.current.scrollTop = output.current.scrollHeight;
  }, [view.segments]);

  const guarded = (action: () => Promise<unknown>) => {
    setActionError(null);
    void action().catch((error: unknown) => setActionError(error instanceof Error ? error.message : String(error)));
  };

  // Stays mounted while hidden so a running program is not stopped by inspecting a journal record.
  return (
    <div className="section-box file-editor-box program-runner" style={hidden ? { display: "none" } : undefined}>
      <div className="section-title file-editor-header">
        <div className="file-editor-title-group">
          <span>Program: {filePath}</span>
          <span className="hash-badge" title={fileHash ?? "n/a"}>
            SHA-256: {fileHash ? fileHash.slice(0, 12) : "n/a"}
          </span>
        </div>
        <div className="file-editor-actions">
          <button type="button" className="wb-btn editor-save-btn" disabled={busy || !fileHash} onClick={() => void run(commandLine)}>
            ▶ Run
          </button>
          <button type="button" className="wb-btn" disabled={!busy} onClick={stop}>
            ■ Stop
          </button>
          <button
            type="button"
            className="wb-btn"
            disabled={!fileHash}
            title="Download this file"
            onClick={() => guarded(async () => downloadBytes(filePath.split("/").pop() || "program.wasm", await onReadBytes(filePath, fileHash!)))}
          >
            ↧ Download
          </button>
          <button
            type="button"
            className="wb-btn"
            disabled={isObserver || busy}
            title="Delete this file from the workspace"
            onClick={() => guarded(() => onDelete(filePath))}
          >
            🗑 Delete
          </button>
        </div>
      </div>
      {actionError && <div className="editor-error-bar" role="alert">{actionError}</div>}
      <div className="program-controls">
        <label htmlFor="program-args">Arguments</label>
        <input
          id="program-args"
          type="text"
          value={commandLine}
          placeholder='e.g. --count 3 "two words"'
          spellCheck={false}
          autoComplete="off"
          disabled={busy}
          onChange={(event) => setCommandLine(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void run(commandLine);
          }}
        />
      </div>
      <div className="program-status" role="status" data-status={view.status}>
        {view.detail || IDLE_HINT}
      </div>
      <pre ref={output} className="code-pre program-output" role="log" aria-label="Program output" tabIndex={0}>
        {view.segments.map((segment, index) => (
          <span key={index} className={segment.stream === "stderr" ? "program-stderr" : undefined}>
            {segment.text}
          </span>
        ))}
      </pre>
      {view.truncated && <div className="program-status">Output beyond the display limit was dropped.</div>}
    </div>
  );
}
