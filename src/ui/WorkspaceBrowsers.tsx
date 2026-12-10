import { useEffect, useMemo, useRef, useState } from "react";
import type { RunJournalRecord, WorkspaceStateSnapshot } from "../protocol/types.ts";
import {
  buildWorkspaceFileTree,
  inferFileIcon,
  inferUploadTargetPath,
  type WorkspaceTreeNode,
} from "./file-tree.ts";

export type BrowserPanel = "files" | "journal" | "project";

export interface FileUploadEntry {
  readonly path: string;
  readonly content: Uint8Array;
}

const PANEL_LABELS: Record<BrowserPanel, string> = {
  files: "Workspace files",
  journal: "Run journal",
  project: "Project archive",
};

async function readBrowserFiles(fileList: FileList | readonly File[]): Promise<FileUploadEntry[]> {
  const entries: FileUploadEntry[] = [];
  for (const file of Array.from(fileList)) {
    const buffer = await file.arrayBuffer();
    entries.push({
      path: inferUploadTargetPath(file.name),
      content: new Uint8Array(buffer),
    });
  }
  return entries;
}

function FileTreeBranch({
  nodes,
  depth,
  forceExpanded,
  collapsedFolders,
  selectedFile,
  fileHashes,
  onToggleFolder,
  onSelect,
}: {
  readonly nodes: readonly WorkspaceTreeNode[];
  readonly depth: number;
  readonly forceExpanded: boolean;
  readonly collapsedFolders: ReadonlySet<string>;
  readonly selectedFile: string | null;
  readonly fileHashes: Readonly<Record<string, string>>;
  readonly onToggleFolder: (folderPath: string) => void;
  readonly onSelect: (path: string) => void;
}) {
  return (
    <>
      {nodes.map((node) => {
        if (node.kind === "folder") {
          const isOpen = forceExpanded || !collapsedFolders.has(node.path);
          return (
            <li key={`dir:${node.path}`} className="tree-folder-item">
              <button
                type="button"
                className="folder-row"
                aria-expanded={isOpen}
                style={{ paddingLeft: 8 + depth * 14 }}
                onClick={() => onToggleFolder(node.path)}
              >
                <span className="folder-chevron" aria-hidden="true">
                  {isOpen ? "▾" : "▸"}
                </span>
                <span className="folder-name">📁 {node.name}</span>
                <span className="hash-badge">{node.fileCount}</span>
              </button>
              {isOpen && (
                <ul className="tree-children">
                  <FileTreeBranch
                    nodes={node.children}
                    depth={depth + 1}
                    forceExpanded={forceExpanded}
                    collapsedFolders={collapsedFolders}
                    selectedFile={selectedFile}
                    fileHashes={fileHashes}
                    onToggleFolder={onToggleFolder}
                    onSelect={onSelect}
                  />
                </ul>
              )}
            </li>
          );
        }
        return (
          <li key={node.path}>
            <button
              className={`item-row${selectedFile === node.path ? " active" : ""}`}
              type="button"
              data-file-path={node.path}
              title={node.path}
              style={{ paddingLeft: 8 + depth * 14 }}
              onClick={() => onSelect(node.path)}
            >
              <span className="file-row-name">
                <span className="file-row-icon" aria-hidden="true">
                  {inferFileIcon(node.path)}
                </span>
                <span>{node.name}</span>
              </span>
              <span className="hash-badge">{fileHashes[node.path]?.slice(0, 8)}</span>
            </button>
          </li>
        );
      })}
    </>
  );
}

function FileList({
  snapshot,
  selectedFile,
  onSelect,
  onCreateFile,
  onUploadFiles,
}: {
  readonly snapshot: WorkspaceStateSnapshot | null;
  readonly selectedFile: string | null;
  readonly onSelect: (path: string) => void;
  readonly onCreateFile: (path: string) => void;
  readonly onUploadFiles: (uploads: readonly FileUploadEntry[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [newPath, setNewPath] = useState("");
  const pathExists = Object.hasOwn(snapshot?.files ?? {}, newPath.trim().replace(/^\/+/, ""));
  const [dragActive, setDragActive] = useState(false);
  const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const isObserver = snapshot?.leaseMode === "ReadOnly_Observer";
  const input = useRef<HTMLInputElement>(null);

  const paths = useMemo(() => {
    const q = query.trim().toLowerCase();
    return Object.keys(snapshot?.files ?? {})
      .sort()
      .filter((path) => !q || path.toLowerCase().includes(q));
  }, [snapshot?.files, query]);

  const treeNodes = useMemo(() => buildWorkspaceFileTree(paths), [paths]);

  const toggleFolder = (folderPath: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) next.delete(folderPath);
      else next.add(folderPath);
      return next;
    });
  };

  const handleSubmitNewFile = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = newPath.trim();
    if (!trimmed || isObserver || pathExists) return;
    onCreateFile(trimmed);
    setNewPath("");
    setCreating(false);
  };

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setDragActive(false);
    if (isObserver || !event.dataTransfer.files?.length) return;
    void readBrowserFiles(event.dataTransfer.files).then((uploads) => {
      if (uploads.length > 0) onUploadFiles(uploads);
    });
  };

  return (
    <div
      className={`browser-files-dropzone${dragActive ? " is-dragover" : ""}`}
      onDragOver={(ev) => {
        if (isObserver) return;
        ev.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={(ev) => {
        if (ev.currentTarget.contains(ev.relatedTarget as Node | null)) return;
        setDragActive(false);
      }}
      onDrop={handleDrop}
    >
      <div className="browser-actions">
        <input
          autoFocus
          aria-label="Find file"
          placeholder="Find a file…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button
          type="button"
          className="wb-btn"
          disabled={isObserver}
          aria-expanded={creating}
          onClick={() => setCreating((open) => !open)}
        >
          + New File
        </button>
        <button
          type="button"
          className="wb-btn"
          disabled={isObserver}
          onClick={() => input.current?.click()}
        >
          + Upload
        </button>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            const files = event.target.files;
            if (files && files.length > 0) {
              void readBrowserFiles(files).then((uploads) => {
                if (uploads.length > 0) onUploadFiles(uploads);
              });
            }
            event.target.value = "";
          }}
        />
      </div>
      {creating && (
        <form className="browser-new-file-form" onSubmit={handleSubmitNewFile}>
          <input
            aria-label="New file path"
            placeholder="e.g. notes.md or preview/about.html"
            value={newPath}
            disabled={isObserver}
            autoFocus
            onChange={(ev) => setNewPath(ev.target.value)}
          />
          <button
            type="submit"
            className="wb-btn"
            disabled={isObserver || !newPath.trim() || pathExists}
          >
            Create
          </button>
          {pathExists && <span role="status">A file already exists at that path.</span>}
        </form>
      )}
      {dragActive && (
        <div className="browser-drop-hint">Drop files here to import into workspace</div>
      )}
      <ul className="item-list browser-list file-tree-root">
        <FileTreeBranch
          nodes={treeNodes}
          depth={0}
          forceExpanded={query.trim().length > 0}
          collapsedFolders={collapsedFolders}
          selectedFile={selectedFile}
          fileHashes={snapshot?.fileHashes ?? {}}
          onToggleFolder={toggleFolder}
          onSelect={onSelect}
        />
      </ul>
      {paths.length === 0 && <p className="browser-empty">No files match.</p>}
    </div>
  );
}

function JournalList({
  journal,
  selectedId,
  onSelect,
}: {
  readonly journal: readonly RunJournalRecord[];
  readonly selectedId: string | undefined;
  readonly onSelect: (record: RunJournalRecord) => void;
}) {
  const [query, setQuery] = useState("");
  const records = [...journal]
    .reverse()
    .filter((record) =>
      `${record.seq} ${record.type} ${record.runId}`
        .toLowerCase()
        .includes(query.toLowerCase()),
    );
  return (
    <>
      <div className="browser-actions">
        <input
          autoFocus
          aria-label="Find journal record"
          placeholder="Find event, run, or sequence…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <ul className="item-list browser-list">
        {records.map((record) => (
          <li key={record.eventId}>
            <button
              type="button"
              className={`item-row${selectedId === record.eventId ? " active" : ""}`}
              onClick={() => onSelect(record)}
            >
              <span>
                <strong>#{record.seq}</strong> {record.type}
              </span>
              <span className="hash-badge">{record.committedState}</span>
            </button>
          </li>
        ))}
      </ul>
      {records.length === 0 && (
        <p className="browser-empty">No journal records match.</p>
      )}
    </>
  );
}

function ProjectActions({
  snapshot,
  canExportPage,
  onExportPage,
  onImport,
  onExport,
}: {
  readonly snapshot: WorkspaceStateSnapshot | null;
  readonly canExportPage: boolean;
  readonly onExportPage: (dataPaths: readonly string[]) => void;
  readonly onImport: () => void;
  readonly onExport: () => void;
}) {
  const [dataPaths, setDataPaths] = useState<string[]>([]);
  const files = snapshot?.files ?? {};
  const textPaths = Object.keys(files).filter(path => !files[path]!.startsWith("data:")).sort();
  return (
    <section className="browser-project" aria-label="Project actions">
      <div className="project-export-card">
        <strong>Share generated page</strong>
        <p>
          Download the selected page with its linked workspace styles, scripts, and images.
        </p>
        {textPaths.length > 0 && <details>
          <summary>Additional data files ({dataPaths.length})</summary>
          <p>Include files this page reads through fetch or veles.files.</p>
          {textPaths.map(path => <label key={path} className="export-data-file">
            <input type="checkbox" checked={dataPaths.includes(path)} onChange={event => {
              const checked = event.target.checked;
              setDataPaths(paths => checked ? [...paths, path] : paths.filter(p => p !== path));
            }} /> {path}
          </label>)}
        </details>}
        <div className="project-actions">
          <button
            type="button"
            className="wb-btn"
            disabled={!canExportPage}
            onClick={() => onExportPage(dataPaths)}
          >
            ↥ Export standalone HTML
          </button>
        </div>
      </div>
      <div className="project-export-card">
        <strong>{snapshot?.title ?? "Project"} archive</strong>
        <p>
          Export this whole workspace (files, chat, and journal) as a JSON archive, or
          import a saved archive.
        </p>
        <div className="project-actions">
          <button
            type="button"
            className="wb-btn"
            disabled={!snapshot || snapshot.leaseMode === "ReadOnly_Observer"}
            onClick={onImport}
          >
            ↧ Import project
          </button>
          <button
            type="button"
            className="wb-btn"
            disabled={!snapshot}
            onClick={onExport}
          >
            ↥ Export project
          </button>
        </div>
      </div>
    </section>
  );
}

export function WorkspaceBrowser({
  panel,
  snapshot,
  selectedFile,
  selectedRecord,
  canExportPage,
  onClose,
  onChangePanel,
  onSelectFile,
  onSelectRecord,
  onCreateFile,
  onUploadFiles,
  onExportPage,
  onImport,
  onExport,
}: {
  readonly panel: BrowserPanel;
  readonly snapshot: WorkspaceStateSnapshot | null;
  readonly selectedFile: string | null;
  readonly selectedRecord: RunJournalRecord | null;
  readonly canExportPage: boolean;
  readonly onClose: () => void;
  readonly onChangePanel: (panel: BrowserPanel) => void;
  readonly onSelectFile: (path: string) => void;
  readonly onSelectRecord: (record: RunJournalRecord) => void;
  readonly onCreateFile: (path: string) => void;
  readonly onUploadFiles: (uploads: readonly FileUploadEntry[]) => void;
  readonly onExportPage: (dataPaths: readonly string[]) => void;
  readonly onImport: () => void;
  readonly onExport: () => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const previousFocus = useRef(document.activeElement);
  useEffect(() => {
    const previous = previousFocus.current;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        !container.current?.contains(target) &&
        !target.closest("[data-browser-toggle]")
      ) {
        onClose();
      }
    };
    document.addEventListener("keydown", escape);
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("pointerdown", outside);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [onClose]);
  return (
    <div
      id="workspace-browser"
      className="workspace-browser"
      ref={container}
      role="dialog"
      aria-label={PANEL_LABELS[panel]}
    >
      <div className="pane-header">
        <div className="browser-tabs">
          <button
            className="wb-btn"
            type="button"
            aria-pressed={panel === "files"}
            onClick={() => onChangePanel("files")}
          >
            📁 Files ({Object.keys(snapshot?.files ?? {}).length})
          </button>
          <button
            className="wb-btn"
            type="button"
            aria-pressed={panel === "journal"}
            onClick={() => onChangePanel("journal")}
          >
            📜 Journal ({snapshot?.journal.length ?? 0})
          </button>
          <button
            className="wb-btn"
            type="button"
            aria-pressed={panel === "project"}
            onClick={() => onChangePanel("project")}
          >
            Project
          </button>
        </div>
        <button
          className="wb-btn"
          type="button"
          aria-label="Close browser"
          onClick={onClose}
        >
          ✕
        </button>
      </div>
      {panel === "files" && (
        <FileList
          snapshot={snapshot}
          selectedFile={selectedFile}
          onSelect={onSelectFile}
          onCreateFile={onCreateFile}
          onUploadFiles={onUploadFiles}
        />
      )}
      {panel === "journal" && (
        <JournalList
          journal={snapshot?.journal ?? []}
          selectedId={selectedRecord?.eventId}
          onSelect={onSelectRecord}
        />
      )}
      {panel === "project" && (
        <ProjectActions
          key={snapshot?.workspaceId}
          snapshot={snapshot}
          canExportPage={canExportPage}
          onExportPage={onExportPage}
          onImport={onImport}
          onExport={onExport}
        />
      )}
    </div>
  );
}
