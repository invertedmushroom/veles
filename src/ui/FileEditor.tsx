/**
 * @module SYS-UI/FileEditor
 * Direct in-browser file editor with line-number gutter, Tab indent, Ctrl/Cmd+S save,
 * visual SVG/image preview, single-file download, and atomic deletion.
 * Zero kernel imports (`!INVARIANT [Coupling_Cohesion_Law]`).
 * Cyclomatic complexity V(G) <= 10 per function.
 */
import { useEffect, useRef, useState } from "react";
import type { fileVersions } from "../protocol/file-versions.ts";

export interface FileEditorProps {
  readonly workspaceId: string;
  readonly hidden: boolean;
  readonly filePath: string | null;
  readonly fileHash: string | null | undefined;
  readonly committedContent: string | null | undefined;
  readonly isObserver: boolean;
  readonly versions: ReturnType<typeof fileVersions>;
  readonly onRestore: (path: string, version: string, expectedHash: string) => Promise<void>;
  readonly onSave: (path: string, content: string, expectedHash: string) => Promise<void>;
  readonly onDelete: (path: string) => Promise<boolean>;
  readonly onDownload: (path: string, content: string) => void;
}

function detectLanguageLabel(path: string | null): string {
  if (!path) return "Empty";
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    html: "HTML",
    css: "CSS",
    js: "JavaScript",
    mjs: "JavaScript",
    ts: "TypeScript",
    tsx: "TSX",
    jsx: "JSX",
    json: "JSON",
    svg: "SVG",
    md: "Markdown",
    csv: "CSV",
    txt: "Text",
  };
  return map[ext] ?? (ext ? ext.toUpperCase() : "Text");
}

function estimateBase64Bytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return dataUrl.length;
  const payload = dataUrl.slice(comma + 1);
  return Math.round((payload.length * 3) / 4);
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function applyTabIndent(
  textarea: HTMLTextAreaElement,
  shiftKey: boolean,
): { readonly nextValue: string; readonly nextStart: number; readonly nextEnd: number } {
  const value = textarea.value;
  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  if (!shiftKey && start === end) {
    return {
      nextValue: `${value.slice(0, start)}  ${value.slice(end)}`,
      nextStart: start + 2,
      nextEnd: start + 2,
    };
  }
  const lineStart = value.lastIndexOf("\n", start - 1) + 1;
  const block = value.slice(lineStart, end);
  if (shiftKey) {
    const outdented = block.replace(/^ {1,2}/gm, "");
    const removed = block.length - outdented.length;
    return {
      nextValue: `${value.slice(0, lineStart)}${outdented}${value.slice(end)}`,
      nextStart: Math.max(lineStart, start - Math.min(2, removed)),
      nextEnd: Math.max(lineStart, end - removed),
    };
  }
  const indented = block.replace(/^/gm, "  ");
  return {
    nextValue: `${value.slice(0, lineStart)}${indented}${value.slice(end)}`,
    nextStart: start + 2,
    nextEnd: end + (indented.length - block.length),
  };
}

function ImagePreviewBanner({
  filePath,
  content,
  large,
}: {
  readonly filePath: string;
  readonly content: string;
  readonly large: boolean;
}) {
  const src = content.startsWith("data:")
    ? content
    : `data:image/svg+xml;utf8,${encodeURIComponent(content)}`;
  return (
    <div className={`editor-media-preview${large ? " large" : ""}`}>
      <img src={src} alt={filePath} />
    </div>
  );
}

function TextCodeEditorSurface({
  filePath,
  draft,
  isObserver,
  isDirty,
  saving,
  onChangeDraft,
  onTriggerSave,
}: {
  readonly filePath: string;
  readonly draft: string;
  readonly isObserver: boolean;
  readonly isDirty: boolean;
  readonly saving: boolean;
  readonly onChangeDraft: (next: string) => void;
  readonly onTriggerSave: () => void;
}) {
  const gutterRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const lineCount = draft.split("\n").length;
  const lineNumbers = Array.from({ length: lineCount }, (_, i) => i + 1).join("\n");

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (isDirty && !isObserver && !saving) onTriggerSave();
      return;
    }
    if (event.key === "Tab" && !isObserver && !saving) {
      event.preventDefault();
      const target = event.currentTarget;
      const updated = applyTabIndent(target, event.shiftKey);
      onChangeDraft(updated.nextValue);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = updated.nextStart;
          textareaRef.current.selectionEnd = updated.nextEnd;
        }
      });
    }
  };

  return (
    <>
      <div className="code-editor-shell">
        <div ref={gutterRef} className="code-editor-gutter" aria-hidden="true">
          {lineNumbers}
        </div>
        <textarea
          ref={textareaRef}
          className="code-editor-input"
          aria-label={`Edit ${filePath}`}
          spellCheck={false}
          wrap="off"
          readOnly={isObserver || saving}
          value={draft}
          onChange={(ev) => onChangeDraft(ev.target.value)}
          onKeyDown={handleKeyDown}
          onScroll={(ev) => {
            if (gutterRef.current) {
              gutterRef.current.scrollTop = ev.currentTarget.scrollTop;
            }
          }}
        />
      </div>
      <div className="code-editor-statusbar">
        <span>{detectLanguageLabel(filePath)}</span>
        <span>
          {lineCount} {lineCount === 1 ? "line" : "lines"} · {draft.length} chars
        </span>
        <span>{isObserver ? "Read-only observer" : "Ctrl/Cmd+S to save"}</span>
      </div>
    </>
  );
}

interface FileDraft {
  readonly text: string;
  readonly baseHash: string;
}

export function FileEditor(props: FileEditorProps) {
  const [drafts, setDrafts] = useState(() => new Map<string, FileDraft>());
  const hasDrafts = drafts.size > 0;
  useEffect(() => {
    if (!hasDrafts) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasDrafts]);
  const key = JSON.stringify([props.workspaceId, props.filePath]);
  const draft = drafts.get(key);
  const update = (text?: string) => setDrafts(current => {
    if (text === undefined && current.get(key) !== draft) return current;
    const next = new Map(current);
    if (text === undefined || text === props.committedContent) next.delete(key);
    else if (props.fileHash) next.set(key, { text, baseHash: current.get(key)?.baseHash ?? props.fileHash });
    return next;
  });
  return props.hidden ? null : <EditorDocument key={key} {...props} pending={draft} update={update} />;
}

function EditorDocument({
  filePath,
  fileHash,
  committedContent,
  isObserver,
  onSave,
  versions,
  onRestore,
  pending,
  update,
  onDelete,
  onDownload,
}: FileEditorProps & { pending?: FileDraft; update: (text?: string) => void }) {
  const draft = pending?.text ?? committedContent ?? "";
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [chosenVersion, setChosenVersion] = useState("");
  const selectedVersion = versions.find(v => v.hash === chosenVersion) ?? versions[0];
  const conflicted = Boolean(pending && pending.baseHash !== fileHash && pending.text !== committedContent);

  const isBinaryImage = Boolean(
    committedContent && committedContent.startsWith("data:image/"),
  );
  const isSvg = Boolean(filePath && /\.svg$/i.test(filePath));
  const isDirty = Boolean(
    filePath && !isBinaryImage && draft !== (committedContent ?? ""),
  );

  const perform = async (action: () => Promise<void>) => {
    setSaving(true);
    setSaveError(null);
    try {
      await action();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSave = () => {
    if (!filePath || !pending || isObserver || !isDirty || conflicted || saving) return;
    void perform(async () => {
      await onSave(filePath, draft, pending.baseHash);
      update();
    });
  };

  return (
    <div className="section-box file-editor-box">
      <div className="section-title file-editor-header">
        <div className="file-editor-title-group">
          <span>File: {filePath ?? "(none)"}</span>
          {isDirty && <span className="editor-dirty-badge">Unsaved</span>}
          <span className="hash-badge" title={fileHash ?? "n/a"}>
            SHA-256: {fileHash ? fileHash.slice(0, 12) : "n/a"}
          </span>
        </div>
        {filePath && (
          <div className="file-editor-actions">
            {!isBinaryImage && (
              <>
                <button
                  type="button"
                  className="wb-btn editor-save-btn"
                  disabled={isObserver || !isDirty || conflicted || saving}
                  onClick={() => void handleSave()}
                >
                  {saving ? "Saving…" : "Save"}
                </button>
                {isDirty && (
                  <button
                    type="button"
                    className="wb-btn"
                    disabled={saving}
                    onClick={() => {
                      update();
                      setSaveError(null);
                    }}
                  >
                    Discard draft
                  </button>
                )}
              </>
            )}
            {selectedVersion && fileHash && !isDirty && (
              <>
                <select aria-label="Saved file versions" value={selectedVersion.hash}
                  onChange={event => setChosenVersion(event.target.value)}>
                  {versions.map(v => <option key={v.hash} value={v.hash}>
                    {v.before ? "Before" : "At"} change #{v.seq} · {new Date(v.timestampMs).toLocaleString()}
                  </option>)}
                </select>
                <button type="button" className="wb-btn" disabled={saving || isObserver}
                  onClick={() => void perform(() => onRestore(filePath, selectedVersion.hash, fileHash))}>
                  Restore version
                </button>
              </>
            )}
            <button
              type="button"
              className="wb-btn"
              onClick={() => onDownload(filePath, isBinaryImage ? (committedContent ?? "") : draft)}
              title="Download this file"
            >
              ↧ Download
            </button>
            <button
              type="button"
              className="wb-btn"
              disabled={isObserver || saving || conflicted}
              onClick={() => void perform(async () => { if (await onDelete(filePath)) update(); })}
              title="Delete this file from the workspace"
            >
              🗑 Delete
            </button>
          </div>
        )}
      </div>
      {saveError && (
        <div className="editor-error-bar" role="alert">
          {saveError}
        </div>
      )}
      {conflicted && <div className="editor-error-bar" role="alert">
        This file changed while you were editing. Download your draft to keep a copy, or discard it to load the saved file.
      </div>}
      {!filePath && (
        <pre className="code-pre">
          {"// Run a prompt, or open 📁 Files to create or import a file"}
        </pre>
      )}
      {filePath && committedContent && (isBinaryImage || isSvg) && (
        <ImagePreviewBanner
          filePath={filePath}
          content={isSvg ? draft : committedContent}
          large={isBinaryImage}
        />
      )}
      {filePath && isBinaryImage && committedContent && (
        <div className="editor-binary-meta">
          <span>
            Binary image · {formatByteSize(estimateBase64Bytes(committedContent))}
          </span>
          <details>
            <summary>Inspect data URL</summary>
            <pre className="code-pre">{committedContent.slice(0, 4000)}</pre>
          </details>
        </div>
      )}
      {filePath && !isBinaryImage && (
        <TextCodeEditorSurface
          filePath={filePath}
          draft={draft}
          isObserver={isObserver}
          isDirty={isDirty}
          saving={saving}
          onChangeDraft={update}
          onTriggerSave={() => void handleSave()}
        />
      )}
    </div>
  );
}
