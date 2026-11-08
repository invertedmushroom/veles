/**
 * @module SYS-UI/VelesWorkbenchApp
 * 3-Pane Browser Workbench + Top Authority Bar + Chaos Simulator.
 * Communicates with the Web Worker Kernel strictly via `VelesAppClient` (`MessagePort`)
 * and renders generated HTML/JS inside `PreviewSandboxHost` (`<iframe sandbox="allow-scripts">`).
 * Zero imports from `src/kernel/**`, `IndexedDB`, or `OPFS` (`!INVARIANT [Coupling_Cohesion_Law]`).
 * Cyclomatic complexity V(G) <= 10 per function.
 */
import { useEffect, useRef, useState } from "react";
import type {
  ChatTurnMessage,
  ProviderModelConfigSpec,
  RunJournalRecord,
  WorkspaceStateSnapshot,
} from "../protocol/types.ts";
import type { AppClientStateView, VelesAppClient } from "./app-client.ts";
import {
  PreviewSandboxHost,
  type MessageEventLike,
  type PreviewRuntimeDiagnostic,
  type SandboxEnvironmentLike,
  type SandboxIframeLike,
} from "./preview-sandbox.ts";
import { ThreePaneWorkbench } from "./WorkbenchLayout.tsx";
import "./workbench.css";

declare const __VELES_OPENAI_KEY__: string | undefined;
declare const __VELES_OPENROUTER_KEY__: string | undefined;

const ENV_OPENAI_KEY =
  typeof __VELES_OPENAI_KEY__ === "string" && __VELES_OPENAI_KEY__.length > 0
    ? __VELES_OPENAI_KEY__
    : undefined;

const ENV_OPENROUTER_KEY =
  typeof __VELES_OPENROUTER_KEY__ === "string" &&
  __VELES_OPENROUTER_KEY__.length > 0
    ? __VELES_OPENROUTER_KEY__
    : undefined;

const PROVIDER_PRESETS: readonly ProviderModelConfigSpec[] = [
  {
    providerId: "veles-demo",
    baseUrl: "local://demo-comet",
    model: "comet-counter-v1",
  },
  {
    providerId: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o",
    apiKey: ENV_OPENAI_KEY,
  },
  {
    providerId: "openrouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "anthropic/claude-3.7-sonnet",
    apiKey: ENV_OPENROUTER_KEY,
  },
  {
    providerId: "ollama",
    baseUrl: "http://localhost:11434/v1",
    model: "qwen2.5-coder:7b",
  },
];

function createDomSandboxEnvironment(
  container: HTMLElement,
): SandboxEnvironmentLike {
  return {
    createIframe(): SandboxIframeLike {
      const iframe = document.createElement("iframe");
      container.innerHTML = "";
      container.appendChild(iframe);
      return {
        get sandbox() {
          return iframe.getAttribute("sandbox") ?? "";
        },
        set sandbox(val: string) {
          iframe.setAttribute("sandbox", val);
        },
        get srcdoc() {
          return iframe.srcdoc;
        },
        set srcdoc(val: string) {
          iframe.srcdoc = val;
        },
        get onLoad() {
          return null;
        },
        set onLoad(fn: (() => void) | null | undefined) {
          iframe.onload = fn ? () => fn() : null;
        },
        get contentWindow() {
          return iframe.contentWindow;
        },
        remove() {
          iframe.remove();
        },
      };
    },
    addMessageListener(handler: (ev: MessageEventLike) => void) {
      const listener = (ev: MessageEvent) => {
        handler({ source: ev.source, origin: ev.origin, data: ev.data });
      };
      window.addEventListener("message", listener);
      return () => window.removeEventListener("message", listener);
    },
  };
}

function TopAuthorityBar({
  snap,
  provider,
  persisted,
  onSelectPreset,
  onExport,
  onImportJson,
}: {
  readonly snap: WorkspaceStateSnapshot | null;
  readonly provider: ProviderModelConfigSpec;
  readonly persisted: boolean;
  readonly onSelectPreset: (preset: ProviderModelConfigSpec) => void;
  readonly onExport: () => void;
  readonly onImportJson: () => void;
}) {
  const isLeader = snap?.leaseMode !== "ReadOnly_Observer";
  const gwId = snap?.gatewayInstanceId ?? "browser-local-v1";

  return (
    <header className="workspace-toolbar" aria-label="System Authority and Telemetry Bar">
      <span className="workspace-brand">VELES</span>
      <span className="telemetry-pill" title="Active Workspace">
        Workspace: <strong>{snap?.title ?? "Initializing..."}</strong>
      </span>
      <span
        className={`telemetry-pill ${isLeader ? "leader" : "observer"}`}
        title="Web Locks Multi-Tab Authority (Scenario 5)"
      >
        {isLeader ? "🟢 ReadWrite_Leader" : "🟠 ReadOnly_Observer (Locked by other tab)"}
      </span>
      <span className="telemetry-pill" title="Monotonic IndexedDB Journal Sequence">
        Head Seq: <strong>#{snap?.headSeq ?? 0}</strong> · {persisted ? "Persisted" : "Best-Effort"}
      </span>
      <span className="telemetry-pill gateway" title="Ephemeral Gateway Boot Identity">
        Gateway: <code>{gwId.slice(0, 18)}</code>
      </span>
      <div className="workspace-tool-actions">
        <label htmlFor="provider-select" style={{ color: "#90a8a0" }}>
          Provider/Model:
        </label>
        <select
          id="provider-select"
          value={`${provider.providerId}:${provider.model}`}
          onChange={(ev) => {
            const found = PROVIDER_PRESETS.find(
              (p) => `${p.providerId}:${p.model}` === ev.target.value,
            );
            if (found) {
              onSelectPreset({
                ...found,
                apiKey: found.apiKey ?? provider.apiKey,
              });
            }
          }}
        >
          {PROVIDER_PRESETS.map((p) => (
            <option key={`${p.providerId}:${p.model}`} value={`${p.providerId}:${p.model}`}>
              {p.providerId} / {p.model}
            </option>
          ))}
        </select>
        {provider.providerId !== "veles-demo" && (
          <input
            type="password"
            aria-label="Provider API Key"
            placeholder={
              provider.providerId === "ollama"
                ? "API Key (optional)"
                : "API Key (sk-...)"
            }
            value={provider.apiKey ?? ""}
            onChange={(ev) =>
              onSelectPreset({ ...provider, apiKey: ev.target.value })
            }
            style={{
              background: "#101c25",
              color: "#dbe5e4",
              border: "1px solid #30434b",
              borderRadius: "4px",
              padding: "4px 8px",
              fontSize: "12px",
              width: "145px",
            }}
          />
        )}
        <button type="button" onClick={onExport}>
          Export Bundle (.json)
        </button>
        <button type="button" onClick={onImportJson} disabled={!isLeader}>
          Import Bundle
        </button>
      </div>
    </header>
  );
}

function LeftWorkspaceAndJournalPane({
  snap,
  selectedFile,
  selectedRecord,
  isObserver,
  onSelectFile,
  onSelectRecord,
  onTriggerChaos,
}: {
  readonly snap: WorkspaceStateSnapshot | null;
  readonly selectedFile: string | null;
  readonly selectedRecord: RunJournalRecord | null;
  readonly isObserver: boolean;
  readonly onSelectFile: (path: string) => void;
  readonly onSelectRecord: (rec: RunJournalRecord) => void;
  readonly onTriggerChaos: (
    scenario: "quota_exceeded" | "drop_stream_mid_inference" | "uncertain_tool_outcome",
  ) => void;
}) {
  const filePaths = Object.keys(snap?.files ?? {}).sort();
  const journal = [...(snap?.journal ?? [])].reverse();

  return (
    <>
      <div className="pane-header">
        <span>1. WORKSPACE (OPFS) &amp; RUN JOURNAL (IDB)</span>
        <span>{filePaths.length} files</span>
      </div>
      <div className="pane-body">
        <div className="section-box">
          <div className="section-title">
            <span>📁 Content-Addressed Files (OPFS)</span>
            <span>SHA-256</span>
          </div>
          <ul className="item-list">
            {filePaths.length === 0 && (
              <li className="item-row" style={{ color: "#7f9992" }}>
                No committed files yet
              </li>
            )}
            {filePaths.map((path) => {
              const hash = snap?.fileHashes[path] ?? "";
              return (
                <li
                  key={path}
                  className={`item-row${selectedFile === path ? " active" : ""}`}
                  onClick={() => onSelectFile(path)}
                >
                  <span>{path}</span>
                  <span className="hash-badge">{hash.slice(0, 8)}…</span>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="section-box" style={{ flex: 1, minHeight: 140 }}>
          <div className="section-title">
            <span>📜 Monotonic Run Journal (IndexedDB)</span>
            <span>KERN-INV-01</span>
          </div>
          <ul className="item-list" style={{ maxHeight: 260 }}>
            {journal.map((rec) => (
              <li
                key={rec.eventId}
                className={`item-row${selectedRecord?.eventId === rec.eventId ? " active" : ""}`}
                onClick={() => onSelectRecord(rec)}
              >
                <span>
                  <strong>#{rec.seq}</strong> {rec.type}
                </span>
                <span className="hash-badge">{rec.committedState}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="section-box">
          <div className="section-title">
            <span>💥 Chaos &amp; Resilience Simulator</span>
            <span>Scenarios 1–6</span>
          </div>
          <div className="chaos-grid">
            <button
              type="button"
              className="wb-btn"
              disabled={isObserver}
              onClick={() => onTriggerChaos("quota_exceeded")}
            >
              Simulate Quota Full (Scenario 6)
            </button>
            <button
              type="button"
              className="wb-btn"
              disabled={isObserver}
              onClick={() => onTriggerChaos("drop_stream_mid_inference")}
            >
              Drop Stream Mid-Inference (Scenarios 1 &amp; 3)
            </button>
            <button
              type="button"
              className="wb-btn"
              disabled={isObserver}
              onClick={() => onTriggerChaos("uncertain_tool_outcome")}
            >
              Gateway Restart Mid-Tool (Scenario 4)
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

function ToolCallFourStageCard({
  msg,
}: {
  readonly msg: ChatTurnMessage;
}) {
  return (
    <div>
      {msg.toolCalls?.map((tc) => (
        <div key={tc.id} style={{ marginTop: 6 }}>
          <div>
            🔧 <strong>{tc.name}</strong> <code>{tc.argumentsJson}</code>
          </div>
          <div className="stage-stepper" aria-label="4-Stage Acknowledgement Progress">
            <span className="stage-pip">1: ACCEPTED</span>
            <span className="stage-pip">2: STARTED</span>
            <span className="stage-pip">3: COMPLETED</span>
            <span className="stage-pip">4: 💾 COMMITTED_BY_BROWSER</span>
          </div>
        </div>
      ))}
    </div>
  );
}

function CenterRunStreamPane({
  snap,
  draftText,
  promptInput,
  isObserver,
  onChangePrompt,
  onSubmitPrompt,
  onApprove,
  onResolveUncertain,
}: {
  readonly snap: WorkspaceStateSnapshot | null;
  readonly draftText: string;
  readonly promptInput: string;
  readonly isObserver: boolean;
  readonly onChangePrompt: (val: string) => void;
  readonly onSubmitPrompt: () => void;
  readonly onApprove: (approved: boolean) => void;
  readonly onResolveUncertain: (
    res: "mark_succeeded" | "retry_anyway" | "cancel_run",
  ) => void;
}) {
  const messages = snap?.messages ?? [];
  const pendingApproval = snap?.pendingApproval ?? null;
  const isUncertain =
    snap?.runState === "interrupted" &&
    snap.interruptReason === "uncertain_tool_outcome";
  const isSafeInterrupt =
    snap?.runState === "interrupted" && !isUncertain;

  return (
    <>
      <div className="pane-header">
        <span>2. COMET AGENT RUN &amp; 4-STAGE STREAM</span>
        <span className="hash-badge">State: {snap?.runState ?? "idle"}</span>
      </div>
      <div className="pane-body">
        {messages.map((m, idx) => (
          <div key={idx} className={`msg-card ${m.role}`}>
            <div className="msg-meta">
              <span>{m.role.toUpperCase()} · Committed in IndexedDB</span>
              {m.toolCallId && <code>{m.toolCallId}</code>}
            </div>
            <div>{m.content}</div>
            {m.toolCalls && m.toolCalls.length > 0 && <ToolCallFourStageCard msg={m} />}
          </div>
        ))}

        {draftText && (
          <div className="msg-card uncommitted">
            <div className="msg-meta">
              <span>⚡ UNCOMMITTED STREAM DELTA (Dropped on reload — Scenario 3)</span>
            </div>
            <div>{draftText}</div>
          </div>
        )}

        {pendingApproval && (
          <div className="approval-gate-card" role="region" aria-label="Tool Approval Gate">
            <div>
              ⚠️ <strong>[awaiting_approval]</strong> Tool{" "}
              <code>{pendingApproval.toolName}</code> (
              <span className="hash-badge">{pendingApproval.effectClass}</span>)
            </div>
            <pre className="code-pre" style={{ marginTop: 6, marginBottom: 8 }}>
              {JSON.stringify(pendingApproval.args, null, 2)}
            </pre>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className="wb-btn"
                disabled={isObserver}
                onClick={() => onApprove(true)}
              >
                ✓ Approve Execution
              </button>
              <button
                type="button"
                className="wb-btn"
                disabled={isObserver}
                onClick={() => onApprove(false)}
              >
                ✕ Deny Tool
              </button>
            </div>
          </div>
        )}

        {isUncertain && snap?.activeRunId && (
          <div className="interrupt-banner" role="alert">
            <strong>
              ⚠️ Interrupted: <code>uncertain_tool_outcome</code> (Scenario 4 · KERN-INV-02)
            </strong>
            <p style={{ margin: "6px 0" }}>
              Gateway restarted while a <code>non_idempotent</code> tool was in flight.
              Automatic replay is strictly blocked to prevent duplicate side effects.
            </p>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className="wb-btn"
                disabled={isObserver}
                onClick={() => onResolveUncertain("mark_succeeded")}
              >
                Mark Succeeded
              </button>
              <button
                type="button"
                className="wb-btn"
                disabled={isObserver}
                onClick={() => onResolveUncertain("retry_anyway")}
              >
                Retry Anyway
              </button>
              <button
                type="button"
                className="wb-btn"
                disabled={isObserver}
                onClick={() => onResolveUncertain("cancel_run")}
              >
                Cancel Run
              </button>
            </div>
          </div>
        )}

        {isSafeInterrupt && (
          <div className="interrupt-banner" role="alert">
            <strong>
              ⚡ Interrupted: <code>{snap?.interruptReason ?? "gateway_disconnected_safe_to_retry"}</code>
            </strong>
            {typeof snap?.journal[snap.journal.length - 1]?.payload.error ===
              "string" && (
              <pre className="code-pre" style={{ marginTop: 6, marginBottom: 4 }}>
                {String(snap.journal[snap.journal.length - 1]?.payload.error)}
              </pre>
            )}
            <p style={{ margin: "6px 0" }}>
              Uncommitted stream tokens were discarded cleanly. Safe to resume or start a new run.
            </p>
            <button
              type="button"
              className="wb-btn"
              disabled={isObserver}
              onClick={onSubmitPrompt}
            >
              Resume / Retry Run
            </button>
          </div>
        )}
      </div>

      <form
        className="prompt-bar"
        onSubmit={(ev) => {
          ev.preventDefault();
          onSubmitPrompt();
        }}
      >
        <input
          type="text"
          value={promptInput}
          disabled={isObserver}
          onChange={(ev) => onChangePrompt(ev.target.value)}
          placeholder={
            isObserver
              ? "Read-only observer tab (locked by leader)"
              : "Ask Veles (or click Run Demo to build & preview Counter App)..."
          }
        />
        <button type="submit" className="wb-btn" disabled={isObserver}>
          Run Prompt
        </button>
      </form>
    </>
  );
}

export function VelesWorkbenchApp({ client }: { readonly client: VelesAppClient }) {
  const [view, setView] = useState<AppClientStateView>(() => client.getStateView());
  const [selectedFile, setSelectedFile] = useState<string | null>("index.html");
  const [selectedRecord, setSelectedRecord] = useState<RunJournalRecord | null>(null);
  const [rightTab, setRightTab] = useState<"code" | "preview">("preview");
  const [promptInput, setPromptInput] = useState(
    "Build a sandboxed Counter App in index.html and clean up obsolete.txt",
  );
  const [diagnostics, setDiagnostics] = useState<PreviewRuntimeDiagnostic[]>([]);
  const [previewGen, setPreviewGen] = useState(0);
  const [persisted, setPersisted] = useState(false);

  const iframeHostContainerRef = useRef<HTMLDivElement | null>(null);
  const sandboxHostRef = useRef<PreviewSandboxHost | null>(null);

  useEffect(() => {
    const unsub = client.onStateChange((nextView) => {
      setView({ ...nextView });
    });
    void client.initWorkspace("Alpha").then((snap) => {
      if (Object.keys(snap.files).length > 0 && !selectedFile) {
        setSelectedFile(Object.keys(snap.files)[0] ?? null);
      }
    });
    void navigator.storage?.persisted?.().then(setPersisted).catch(() => {});
    return () => {
      unsub();
      sandboxHostRef.current?.dispose();
    };
  }, [client]);

  const mountPreviewNow = () => {
    const container = iframeHostContainerRef.current;
    if (!container || !view.snapshot) return;
    if (!sandboxHostRef.current) {
      sandboxHostRef.current = new PreviewSandboxHost(
        createDomSandboxEnvironment(container),
        (diag) => setDiagnostics((prev) => [...prev, diag]),
      );
    }
    const candidateEntry =
      selectedFile &&
      (selectedFile.endsWith(".html") || selectedFile.endsWith(".svg")) &&
      view.snapshot.files[selectedFile] !== undefined
        ? selectedFile
        : "index.html";
    const gen = client.mountWorkspacePreview(
      sandboxHostRef.current,
      candidateEntry,
    );
    setPreviewGen(gen);
  };

  const hasRenderableEntry = Object.keys(view.snapshot?.files ?? {}).some(
    (p) => p.endsWith(".html") || p.endsWith(".svg"),
  );
  const workspaceAssetsSignature = Object.entries(view.snapshot?.fileHashes ?? {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}:${v}`)
    .join("|");
  useEffect(() => {
    if (rightTab === "preview" && hasRenderableEntry && workspaceAssetsSignature) {
      mountPreviewNow();
    }
  }, [rightTab, hasRenderableEntry, workspaceAssetsSignature, selectedFile]);

  const snap = view.snapshot;
  const isObserver = snap?.leaseMode === "ReadOnly_Observer";
  const activeFilePath = selectedFile ?? Object.keys(snap?.files ?? {})[0] ?? null;
  const activeFileContent = activeFilePath ? snap?.files[activeFilePath] : null;
  const activeFileHash = activeFilePath ? snap?.fileHashes[activeFilePath] : null;

  const handleRunPrompt = () => {
    if (!promptInput.trim() || isObserver) return;
    void client.startRun(`run-${Date.now()}`, promptInput.trim());
  };

  const handleExport = () => {
    void client.exportWorkspace().then((bundle) => {
      const json = JSON.stringify(bundle, null, 2);
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `veles-${snap?.workspaceId ?? "workspace"}-seq-${snap?.headSeq ?? 0}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });
  };

  const handleImportPrompt = () => {
    const raw = window.prompt("Paste exported Veles WorkspaceArchiveBundle JSON:");
    if (!raw) return;
    try {
      const parsed: unknown = JSON.parse(raw);
      void client.importWorkspace(parsed);
    } catch (err) {
      window.alert(err instanceof Error ? err.message : String(err));
    }
  };

  const rightPane = (
    <>
      <div className="pane-header">
        <span>3. ARTIFACT INSPECTOR &amp; ISOLATED PREVIEW (SEC-INV-01)</span>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            className="wb-btn"
            onClick={() => setRightTab("code")}
          >
            Code / Journal
          </button>
          <button
            type="button"
            className="wb-btn"
            onClick={() => setRightTab("preview")}
          >
            Live Preview 🔒 (Gen #{previewGen})
          </button>
        </div>
      </div>
      <div className="pane-body">
        {rightTab === "code" ? (
          <>
            <div className="section-box">
              <div className="section-title">
                <span>File: {activeFilePath ?? "(none)"}</span>
                <span className="hash-badge">
                  SHA-256: {activeFileHash ?? "n/a"}
                </span>
              </div>
              <pre className="code-pre">
                {activeFileContent ?? "// Run prompt to generate OPFS files"}
              </pre>
            </div>
            {selectedRecord && (
              <div className="section-box">
                <div className="section-title">
                  <span>
                    Journal Record #{selectedRecord.seq} ({selectedRecord.type})
                  </span>
                  <span className="hash-badge">{selectedRecord.committedState}</span>
                </div>
                <pre className="code-pre">
                  {JSON.stringify(selectedRecord, null, 2)}
                </pre>
              </div>
            )}
          </>
        ) : (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span className="telemetry-pill leader">
                🔒 Origin: null (&lt;iframe sandbox=&quot;allow-scripts&quot;&gt; · IndexedDB/OPFS Blocked)
              </span>
              <button type="button" className="wb-btn" onClick={mountPreviewNow}>
                Remount Preview
              </button>
            </div>
            <div ref={iframeHostContainerRef} className="preview-frame-container" />
            <div className="section-box">
              <div className="section-title">
                <span>Preview postMessage Console (veles:preview)</span>
                <span>Generation #{previewGen}</span>
              </div>
              <div className="console-box">
                {diagnostics.length === 0 && (
                  <div>Waiting for opaque-origin postMessage diagnostics...</div>
                )}
                {diagnostics.map((d, i) => (
                  <div key={i}>
                    [{d.type} · gen #{d.generation}] {d.message}
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );

  return (
    <ThreePaneWorkbench
      topBar={
        <TopAuthorityBar
          snap={snap}
          provider={view.selectedProvider}
          persisted={persisted}
          onSelectPreset={(p) => client.selectProviderModel(p)}
          onExport={handleExport}
          onImportJson={handleImportPrompt}
        />
      }
      banner={
        view.lastError ? (
          <div className="quota-error-banner" role="alert">
            <span>⚠️ Kernel / Storage Alert: {view.lastError}</span>
          </div>
        ) : undefined
      }
      leftPane={
        <LeftWorkspaceAndJournalPane
          snap={snap}
          selectedFile={activeFilePath}
          selectedRecord={selectedRecord}
          isObserver={isObserver}
          onSelectFile={(path) => {
            setSelectedFile(path);
            setRightTab("code");
          }}
          onSelectRecord={(rec) => {
            setSelectedRecord(rec);
            setRightTab("code");
          }}
          onTriggerChaos={(scenario) => {
            void client.simulateChaos(scenario).catch(() => {});
          }}
        />
      }
      centerPane={
        <CenterRunStreamPane
          snap={snap}
          draftText={view.streamingDraftText}
          promptInput={promptInput}
          isObserver={isObserver}
          onChangePrompt={setPromptInput}
          onSubmitPrompt={handleRunPrompt}
          onApprove={(approved) => {
            if (snap?.activeRunId) {
              void client.resolveApproval(snap.activeRunId, approved);
            }
          }}
          onResolveUncertain={(res) => {
            if (snap?.activeRunId) {
              void client.resolveUncertainTool(snap.activeRunId, res);
            }
          }}
        />
      }
      rightPane={rightPane}
    />
  );
}
