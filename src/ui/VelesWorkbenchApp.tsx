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
  DecisionServiceConfigSpec,
  DecisionServiceMode,
  ImageServiceMode,
  ProviderModelConfigSpec,
  RunJournalRecord,
  ServiceCapabilitiesConfigSpec,
  WebSearchServiceMode,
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
declare const __VELES_TYPESAFE_KEY__: string | undefined;
declare const __VELES_LAYA_URL__: string | undefined;

const ENV_OPENAI_KEY =
  typeof __VELES_OPENAI_KEY__ === "string" && __VELES_OPENAI_KEY__.length > 0
    ? __VELES_OPENAI_KEY__
    : undefined;

const ENV_OPENROUTER_KEY =
  typeof __VELES_OPENROUTER_KEY__ === "string" &&
  __VELES_OPENROUTER_KEY__.length > 0
    ? __VELES_OPENROUTER_KEY__
    : undefined;

const ENV_TYPESAFE_KEY =
  typeof __VELES_TYPESAFE_KEY__ === "string" &&
  __VELES_TYPESAFE_KEY__.length > 0
    ? __VELES_TYPESAFE_KEY__
    : undefined;

const ENV_LAYA_URL =
  typeof __VELES_LAYA_URL__ === "string" && __VELES_LAYA_URL__.length > 0
    ? __VELES_LAYA_URL__
    : "http://127.0.0.1:11434/v1/decisions";

const DECISION_MODE_PRESETS: Record<
  DecisionServiceMode,
  { readonly label: string; readonly endpointUrl: string; readonly model: string }
> = {
  "tier0-only": {
    label: "Tier-0 Deterministic Rules (0ms, $0)",
    endpointUrl: "local://tier0-deterministic",
    model: "deterministic-rules",
  },
  typesafe: {
    label: "TypeSafe / Jev Decision API (jev-1.14.0)",
    endpointUrl: "https://api.typesafe.ai/v1/jev/decide",
    model: "jev-1.14.0",
  },
  "openai-decisions": {
    label: "OpenAI Decisions API (gpt-6-luna)",
    endpointUrl: "https://api.openai.com/v1/decisions",
    model: "gpt-6-luna",
  },
  "local-laya": {
    label: "Local Laya Decision Server (laya-latest)",
    endpointUrl: ENV_LAYA_URL,
    model: "laya-latest",
  },
};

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
  getContainer: () => HTMLElement | null,
): SandboxEnvironmentLike {
  return {
    createIframe(): SandboxIframeLike {
      const iframe = document.createElement("iframe");
      const container = getContainer();
      if (container) {
        container.innerHTML = "";
        container.appendChild(iframe);
      }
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

function classifyFolderGroup(relPath: string): string {
  if (relPath.startsWith("preview/") || relPath.endsWith(".html")) {
    return "🎨 preview/";
  }
  if (
    relPath.startsWith("assets/") ||
    /\.(svg|png|jpg|jpeg|webp|gif|css)$/i.test(relPath)
  ) {
    return "🖼️ assets/";
  }
  if (relPath.startsWith("scripts/") || /\.(js|ts|mjs)$/i.test(relPath)) {
    return "⚙️ scripts/";
  }
  if (relPath.startsWith("notes/") || /\.(md|txt|json)$/i.test(relPath)) {
    return "📋 notes/";
  }
  return "📁 workspace/";
}

function ChatServiceCard({
  provider,
  isObserver,
  onChangeProvider,
}: {
  readonly provider: ProviderModelConfigSpec;
  readonly isObserver: boolean;
  readonly onChangeProvider: (next: ProviderModelConfigSpec) => void;
}) {
  return (
    <div className="service-card" aria-label="Chat Reasoning LLM Service">
      <div className="service-card-title">
        <span>🧠 1. Chat / Reasoning LLM</span>
        <span className="hash-badge">{provider.providerId}</span>
      </div>
      <div className="service-field-row">
        <label className="service-label" htmlFor="svc-chat-base-url">
          Base URL
        </label>
        <input
          id="svc-chat-base-url"
          className="service-input"
          type="text"
          disabled={isObserver}
          value={provider.baseUrl}
          onChange={(ev) =>
            onChangeProvider({ ...provider, baseUrl: ev.target.value })
          }
        />
      </div>
      <div className="service-field-row">
        <label className="service-label" htmlFor="svc-chat-model">
          Model ID
        </label>
        <input
          id="svc-chat-model"
          className="service-input"
          type="text"
          disabled={isObserver}
          value={provider.model}
          onChange={(ev) =>
            onChangeProvider({ ...provider, model: ev.target.value })
          }
        />
      </div>
      <div className="service-field-row">
        <label className="service-label" htmlFor="svc-chat-key">
          API Key
        </label>
        <input
          id="svc-chat-key"
          className="service-input"
          type="password"
          disabled={isObserver}
          placeholder="sk-..."
          value={provider.apiKey ?? ""}
          onChange={(ev) =>
            onChangeProvider({ ...provider, apiKey: ev.target.value })
          }
        />
      </div>
    </div>
  );
}

function DecisionServiceCard({
  decision,
  isObserver,
  onChangeDecision,
}: {
  readonly decision: DecisionServiceConfigSpec;
  readonly isObserver: boolean;
  readonly onChangeDecision: (next: DecisionServiceConfigSpec) => void;
}) {
  const handleModeChange = (mode: DecisionServiceMode) => {
    const preset = DECISION_MODE_PRESETS[mode];
    const nextKey =
      mode === "typesafe" ? decision.apiKey || ENV_TYPESAFE_KEY : decision.apiKey;
    onChangeDecision({
      ...decision,
      mode,
      endpointUrl: preset.endpointUrl,
      model: preset.model,
      apiKey: nextKey,
    });
  };

  return (
    <div className="service-card" aria-label="Decision Classifier API Service">
      <div className="service-card-title">
        <span>⚡ 2. System-1 Decision API (Router)</span>
        <span className="hash-badge">{decision.mode}</span>
      </div>
      <div className="service-field-row">
        <label className="service-label" htmlFor="svc-decision-mode">
          Engine Mode
        </label>
        <select
          id="svc-decision-mode"
          aria-label="Decision API Mode"
          className="service-input"
          disabled={isObserver}
          value={decision.mode}
          onChange={(ev) => handleModeChange(ev.target.value as DecisionServiceMode)}
        >
          {(Object.keys(DECISION_MODE_PRESETS) as DecisionServiceMode[]).map(
            (mode) => (
              <option key={mode} value={mode}>
                {DECISION_MODE_PRESETS[mode].label}
              </option>
            ),
          )}
        </select>
      </div>
      <div className="service-field-row">
        <label className="service-label" htmlFor="svc-decision-url">
          Endpoint URL
        </label>
        <input
          id="svc-decision-url"
          className="service-input"
          type="text"
          disabled={isObserver || decision.mode === "tier0-only"}
          value={decision.endpointUrl}
          onChange={(ev) =>
            onChangeDecision({ ...decision, endpointUrl: ev.target.value })
          }
        />
      </div>
      <div className="service-field-row">
        <label className="service-label" htmlFor="svc-decision-model">
          Model / Policy
        </label>
        <input
          id="svc-decision-model"
          className="service-input"
          type="text"
          disabled={isObserver || decision.mode === "tier0-only"}
          value={decision.model}
          onChange={(ev) =>
            onChangeDecision({ ...decision, model: ev.target.value })
          }
        />
      </div>
      <div className="service-field-row">
        <label className="service-label" htmlFor="svc-decision-key">
          Decision Key
        </label>
        <input
          id="svc-decision-key"
          className="service-input"
          type="password"
          disabled={isObserver || decision.mode === "tier0-only"}
          placeholder={
            decision.mode === "openai-decisions"
              ? "Uses Chat OpenAI Key if blank"
              : "TYPESAFE_API_KEY / JEV_API_KEY"
          }
          value={decision.apiKey ?? ""}
          onChange={(ev) =>
            onChangeDecision({ ...decision, apiKey: ev.target.value })
          }
        />
      </div>
    </div>
  );
}

function MediaAndSearchServiceCard({
  serviceConfig,
  isObserver,
  onChangeServiceConfig,
}: {
  readonly serviceConfig: ServiceCapabilitiesConfigSpec;
  readonly isObserver: boolean;
  readonly onChangeServiceConfig: (next: ServiceCapabilitiesConfigSpec) => void;
}) {
  return (
    <div className="service-card" aria-label="Image and Web Search Services">
      <div className="service-card-title">
        <span>🎨 3. Image Generation &amp; Web Search</span>
        <span className="hash-badge">{serviceConfig.imageMode}</span>
      </div>
      <div className="service-field-row">
        <label className="service-label" htmlFor="svc-image-mode">
          Image Engine
        </label>
        <select
          id="svc-image-mode"
          aria-label="Image Service Mode"
          className="service-input"
          disabled={isObserver}
          value={serviceConfig.imageMode}
          onChange={(ev) =>
            onChangeServiceConfig({
              ...serviceConfig,
              imageMode: ev.target.value as ImageServiceMode,
            })
          }
        >
          <option value="openai-auto">
            OpenAI Auto (Responses + DALL-E 3 + GPT-Image-1)
          </option>
          <option value="openai-dalle3">
            OpenAI DALL-E 3 + Vision Edit Synthesis
          </option>
          <option value="openai-gpt-svg">
            OpenAI GPT-4o Vector &lt;svg&gt; Illustration
          </option>
          <option value="local-deterministic-svg">
            Offline Deterministic SVG (0-cost)
          </option>
        </select>
      </div>
      <div className="service-field-row">
        <label className="service-label" htmlFor="svc-search-mode">
          Web Search
        </label>
        <select
          id="svc-search-mode"
          aria-label="Web Search Mode"
          className="service-input"
          disabled={isObserver}
          value={serviceConfig.webSearchMode}
          onChange={(ev) =>
            onChangeServiceConfig({
              ...serviceConfig,
              webSearchMode: ev.target.value as WebSearchServiceMode,
            })
          }
        >
          <option value="openai-responses">
            OpenAI web_search_preview (Live Web)
          </option>
          <option value="searxng">SearXNG (Self-Hosted JSON API)</option>
          <option value="offline-disabled">Offline / Disabled</option>
        </select>
      </div>
      {serviceConfig.webSearchMode === "searxng" && (
        <div className="service-field-row">
          <label className="service-label" htmlFor="svc-searxng-url">
            SearXNG URL
          </label>
          <input
            id="svc-searxng-url"
            className="service-input"
            type="text"
            disabled={isObserver}
            value={serviceConfig.searxngUrl ?? "http://127.0.0.1:8080/search"}
            onChange={(ev) =>
              onChangeServiceConfig({
                ...serviceConfig,
                searxngUrl: ev.target.value,
              })
            }
          />
        </div>
      )}
      <div className="service-field-row">
        <label className="service-label" htmlFor="svc-decision-timeout">
          Router Timeout
        </label>
        <input
          id="svc-decision-timeout"
          className="service-input"
          type="number"
          min={100}
          max={5000}
          step={100}
          disabled={isObserver}
          value={serviceConfig.decision.timeoutMs ?? 800}
          onChange={(ev) =>
            onChangeServiceConfig({
              ...serviceConfig,
              decision: {
                ...serviceConfig.decision,
                timeoutMs: Number(ev.target.value) || 800,
              },
            })
          }
        />
      </div>
    </div>
  );
}

function ServiceConfigPanel({
  provider,
  serviceConfig,
  isObserver,
  onChangeProvider,
  onChangeServiceConfig,
  onClose,
}: {
  readonly provider: ProviderModelConfigSpec;
  readonly serviceConfig: ServiceCapabilitiesConfigSpec;
  readonly isObserver: boolean;
  readonly onChangeProvider: (next: ProviderModelConfigSpec) => void;
  readonly onChangeServiceConfig: (next: ServiceCapabilitiesConfigSpec) => void;
  readonly onClose: () => void;
}) {
  return (
    <section
      className="service-config-drawer"
      aria-label="Veles Service Configuration Panel"
    >
      <div className="service-config-header">
        <div>
          <strong>⚙️ Veles Capability &amp; Service Configuration</strong>{" "}
          <span style={{ color: "#90a8a0", marginLeft: 8 }}>
            Configure Chat LLM, System-1 Decision API (TypeSafe Jev / OpenAI / Local Laya),
            Image Generation, and Live Web Search.
          </span>
        </div>
        <button type="button" className="wb-btn" onClick={onClose}>
          ✕ Close Services
        </button>
      </div>
      <div className="service-config-grid">
        <ChatServiceCard
          provider={provider}
          isObserver={isObserver}
          onChangeProvider={onChangeProvider}
        />
        <DecisionServiceCard
          decision={serviceConfig.decision}
          isObserver={isObserver}
          onChangeDecision={(decision) =>
            onChangeServiceConfig({ ...serviceConfig, decision })
          }
        />
        <MediaAndSearchServiceCard
          serviceConfig={serviceConfig}
          isObserver={isObserver}
          onChangeServiceConfig={onChangeServiceConfig}
        />
      </div>
    </section>
  );
}

function TopAuthorityProviderActions({
  provider,
  isLeader,
  showServicesPanel,
  onSelectPreset,
  onToggleServicesPanel,
  onExport,
  onImportJson,
}: {
  readonly provider: ProviderModelConfigSpec;
  readonly isLeader: boolean;
  readonly showServicesPanel: boolean;
  readonly onSelectPreset: (preset: ProviderModelConfigSpec) => void;
  readonly onToggleServicesPanel: () => void;
  readonly onExport: () => void;
  readonly onImportJson: () => void;
}) {
  return (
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
          <option
            key={`${p.providerId}:${p.model}`}
            value={`${p.providerId}:${p.model}`}
          >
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
      <button
        type="button"
        className="wb-btn"
        onClick={onToggleServicesPanel}
        aria-expanded={showServicesPanel}
        title="Configure Chat LLM, Decision API (TypeSafe / OpenAI / Laya), Image Service, and Web Search"
      >
        ⚙️ Services
      </button>
      <button type="button" onClick={onExport}>
        Export Bundle (.json)
      </button>
      <button type="button" onClick={onImportJson} disabled={!isLeader}>
        Import Bundle
      </button>
    </div>
  );
}

function TopAuthorityBar({
  snap,
  provider,
  persisted,
  newWorkspaceName,
  showServicesPanel,
  onChangeNewWorkspaceName,
  onSelectPreset,
  onToggleServicesPanel,
  onSwitchWorkspace,
  onCreateWorkspace,
  onDeleteWorkspace,
  onExport,
  onImportJson,
}: {
  readonly snap: WorkspaceStateSnapshot | null;
  readonly provider: ProviderModelConfigSpec;
  readonly persisted: boolean;
  readonly newWorkspaceName: string;
  readonly showServicesPanel: boolean;
  readonly onChangeNewWorkspaceName: (val: string) => void;
  readonly onSelectPreset: (preset: ProviderModelConfigSpec) => void;
  readonly onToggleServicesPanel: () => void;
  readonly onSwitchWorkspace: (workspaceId: string, title?: string) => void;
  readonly onCreateWorkspace: () => void;
  readonly onDeleteWorkspace: () => void;
  readonly onExport: () => void;
  readonly onImportJson: () => void;
}) {
  const isLeader = snap?.leaseMode !== "ReadOnly_Observer";
  const gwId = snap?.gatewayInstanceId ?? "browser-local-v1";
  const workspaces = snap?.workspaces ?? [];

  return (
    <header className="workspace-toolbar" aria-label="System Authority and Telemetry Bar">
      <span className="workspace-brand">VELES</span>
      <span className="telemetry-pill" title="Active User Workspace">
        Workspace: <strong>{snap?.title ?? "Initializing..."}</strong>
      </span>
      <select
        aria-label="Switch Workspace"
        value={snap?.workspaceId ?? "ws-alpha"}
        disabled={!isLeader}
        onChange={(ev) => {
          const found = workspaces.find((w) => w.workspaceId === ev.target.value);
          onSwitchWorkspace(ev.target.value, found?.title);
        }}
        style={{
          background: "#101c25",
          color: "#dbe5e4",
          border: "1px solid #30434b",
          borderRadius: "4px",
          padding: "3px 6px",
          fontSize: "12px",
        }}
      >
        {workspaces.length === 0 && (
          <option value={snap?.workspaceId ?? "ws-alpha"}>
            {snap?.title ?? "Alpha"}
          </option>
        )}
        {workspaces.map((w) => (
          <option key={w.workspaceId} value={w.workspaceId}>
            {w.title}
          </option>
        ))}
      </select>
      <input
        type="text"
        aria-label="New Workspace Name"
        placeholder="New workspace name..."
        value={newWorkspaceName}
        disabled={!isLeader}
        onChange={(ev) => onChangeNewWorkspaceName(ev.target.value)}
        onKeyDown={(ev) => {
          if (ev.key === "Enter") {
            ev.preventDefault();
            onCreateWorkspace();
          }
        }}
        style={{
          background: "#101c25",
          color: "#dbe5e4",
          border: "1px solid #30434b",
          borderRadius: "4px",
          padding: "3px 6px",
          fontSize: "12px",
          width: "130px",
        }}
      />
      <button
        type="button"
        className="wb-btn"
        disabled={!isLeader}
        onClick={onCreateWorkspace}
        title="Create a brand-new isolated user workspace"
      >
        + New Workspace
      </button>
      <button
        type="button"
        className="wb-btn"
        disabled={!isLeader}
        onClick={onDeleteWorkspace}
        title="Delete current workspace"
      >
        🗑 Delete
      </button>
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
      <TopAuthorityProviderActions
        provider={provider}
        isLeader={isLeader}
        showServicesPanel={showServicesPanel}
        onSelectPreset={onSelectPreset}
        onToggleServicesPanel={onToggleServicesPanel}
        onExport={onExport}
        onImportJson={onImportJson}
      />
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
  onUploadFile,
  onTriggerChaos,
}: {
  readonly snap: WorkspaceStateSnapshot | null;
  readonly selectedFile: string | null;
  readonly selectedRecord: RunJournalRecord | null;
  readonly isObserver: boolean;
  readonly onSelectFile: (path: string) => void;
  readonly onSelectRecord: (rec: RunJournalRecord) => void;
  readonly onUploadFile: (path: string, content: string | Uint8Array) => void;
  readonly onTriggerChaos: (
    scenario: "quota_exceeded" | "drop_stream_mid_inference" | "uncertain_tool_outcome",
  ) => void;
}) {
  const filePaths = Object.keys(snap?.files ?? {}).sort();
  const journal = [...(snap?.journal ?? [])].reverse();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input
                ref={fileInputRef}
                type="file"
                style={{ display: "none" }}
                onChange={(ev) => {
                  const file = ev.target.files?.[0];
                  if (!file) return;
                  const targetPath = `assets/${file.name}`;
                  if (/\.(png|jpe?g|webp|gif|ico|woff2?|wasm|bin)$/i.test(file.name)) {
                    void file.arrayBuffer().then((buf) => {
                      onUploadFile(targetPath, new Uint8Array(buf));
                    });
                  } else {
                    void file.text().then((txt) => {
                      onUploadFile(targetPath, txt);
                    });
                  }
                  ev.target.value = "";
                }}
              />
              <button
                type="button"
                className="wb-btn"
                disabled={isObserver}
                onClick={() => fileInputRef.current?.click()}
                style={{ padding: "2px 6px", fontSize: "11px" }}
              >
                + Upload File
              </button>
              <span>SHA-256</span>
            </div>
          </div>
          <ul className="item-list">
            {filePaths.length === 0 && (
              <li className="item-row" style={{ color: "#7f9992" }}>
                No committed files yet
              </li>
            )}
            {filePaths.map((path) => {
              const hash = snap?.fileHashes[path] ?? "";
              const groupBadge = classifyFolderGroup(path);
              return (
                <li
                  key={path}
                  className={`item-row${selectedFile === path ? " active" : ""}`}
                  onClick={() => onSelectFile(path)}
                >
                  <span>
                    <small style={{ color: "#7f9992", marginRight: 6 }}>
                      {groupBadge}
                    </small>
                    {path}
                  </span>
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

function ChatSessionSelectorBar({
  snap,
  isObserver,
  onSwitchChat,
  onCreateChat,
}: {
  readonly snap: WorkspaceStateSnapshot | null;
  readonly isObserver: boolean;
  readonly onSwitchChat: (sessionId: string, title?: string) => void;
  readonly onCreateChat: () => void;
}) {
  const activeSessionId = snap?.activeSessionId ?? "session-main";
  const extraChats = (snap?.sessions ?? []).filter(
    (s) => !s.parentSessionId && s.id !== "session-main",
  );

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <select
        aria-label="Switch Chat Session"
        value={activeSessionId}
        disabled={isObserver}
        onChange={(ev) => {
          const found = extraChats.find((c) => c.id === ev.target.value);
          onSwitchChat(ev.target.value, found?.title);
        }}
        style={{
          background: "#101c25",
          color: "#dbe5e4",
          border: "1px solid #30434b",
          borderRadius: "4px",
          padding: "2px 6px",
          fontSize: "11px",
        }}
      >
        <option value="session-main">Main Chat</option>
        {extraChats.map((c) => (
          <option key={c.id} value={c.id}>
            {c.title ?? c.id}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="wb-btn"
        disabled={isObserver}
        onClick={onCreateChat}
        style={{ padding: "2px 6px", fontSize: "11px" }}
        title="Start a new chat in this workspace (shares workspace files)"
      >
        + New Chat
      </button>
      <span className="hash-badge">State: {snap?.runState ?? "idle"}</span>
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
  onSwitchChat,
  onCreateChat,
  onDeleteRun,
  onApprove,
  onResolveUncertain,
}: {
  readonly snap: WorkspaceStateSnapshot | null;
  readonly draftText: string;
  readonly promptInput: string;
  readonly isObserver: boolean;
  readonly onChangePrompt: (val: string) => void;
  readonly onSubmitPrompt: () => void;
  readonly onSwitchChat: (sessionId: string, title?: string) => void;
  readonly onCreateChat: () => void;
  readonly onDeleteRun: (runId: string) => void;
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
        <ChatSessionSelectorBar
          snap={snap}
          isObserver={isObserver}
          onSwitchChat={onSwitchChat}
          onCreateChat={onCreateChat}
        />
      </div>
      <div className="pane-body">
        {messages.map((m, idx) => (
          <div key={idx} className={`msg-card ${m.role}`}>
            <div className="msg-meta">
              <span>{m.role.toUpperCase()} · Committed in IndexedDB</span>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                {m.toolCallId && <code>{m.toolCallId}</code>}
                {m.role === "user" && m.runId && (
                  <button
                    type="button"
                    className="wb-btn"
                    disabled={isObserver}
                    onClick={() => m.runId && onDeleteRun(m.runId)}
                    style={{ padding: "1px 5px", fontSize: "10px" }}
                    title="Delete this user message and its assistant response/tool calls (keeps workspace files untouched)"
                  >
                    ✕ Delete Turn
                  </button>
                )}
              </div>
            </div>
            <div>{m.content}</div>
            {m.imageDataUrls && m.imageDataUrls.length > 0 && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                {m.imageDataUrls.map((url, imgIdx) => (
                  <img
                    key={imgIdx}
                    src={url}
                    alt={`Attached image ${imgIdx + 1}`}
                    style={{
                      maxWidth: 260,
                      maxHeight: 200,
                      objectFit: "contain",
                      borderRadius: 6,
                      border: "1px solid #2b414c",
                      background: "#0d171f",
                    }}
                  />
                ))}
              </div>
            )}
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

function PreviewBridgeToolbar({
  roomInput,
  activeRoomId,
  sensorsEnabled,
  onChangeRoomInput,
  onToggleRoom,
  onToggleSensors,
  onMountPreviewNow,
}: {
  readonly roomInput: string;
  readonly activeRoomId: string | null;
  readonly sensorsEnabled: boolean;
  readonly onChangeRoomInput: (val: string) => void;
  readonly onToggleRoom: () => void;
  readonly onToggleSensors: (enabled: boolean) => void;
  readonly onMountPreviewNow: () => void;
}) {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: 6,
        flexWrap: "wrap",
      }}
    >
      <span className="telemetry-pill leader">
        🔒 Origin: null (&lt;iframe sandbox=&quot;allow-scripts&quot;&gt; · IndexedDB/OPFS Blocked)
      </span>
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        <input
          type="text"
          className="wb-input"
          aria-label="Preview Room ID"
          value={roomInput}
          onChange={(ev) => onChangeRoomInput(ev.target.value)}
          placeholder="Room ID"
          style={{ width: 90, padding: "2px 6px", fontSize: 11 }}
        />
        <button
          type="button"
          className="wb-btn"
          onClick={onToggleRoom}
          style={{ padding: "2px 8px", fontSize: 11 }}
        >
          {activeRoomId ? `Leave (${activeRoomId})` : "🎮 Join Room"}
        </button>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11 }}>
          <input
            type="checkbox"
            checked={sensorsEnabled}
            onChange={(ev) => onToggleSensors(ev.target.checked)}
          />
          📡 Sensors
        </label>
        <button type="button" className="wb-btn" onClick={onMountPreviewNow}>
          Remount Preview
        </button>
      </div>
    </div>
  );
}

function usePreviewSensorBridge(
  sandboxHostRef: React.RefObject<PreviewSandboxHost | null>,
  sensorsEnabled: boolean,
): void {
  useEffect(() => {
    sandboxHostRef.current?.setSensorsEnabled(sensorsEnabled);
    if (!sensorsEnabled || typeof window === "undefined") {
      return;
    }
    const lastState = { tiltX: 0, tiltY: 0, pointerX: 0, pointerY: 0 };
    const onOrientation = (ev: DeviceOrientationEvent) => {
      lastState.tiltX = typeof ev.gamma === "number" ? ev.gamma : 0;
      lastState.tiltY = typeof ev.beta === "number" ? ev.beta : 0;
      sandboxHostRef.current?.pushSensorSample({
        ...lastState,
        timestampMs: Date.now(),
      });
    };
    const onPointerMove = (ev: PointerEvent) => {
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      lastState.pointerX = Number(((ev.clientX / w) * 2 - 1).toFixed(3));
      lastState.pointerY = Number(((ev.clientY / h) * 2 - 1).toFixed(3));
      sandboxHostRef.current?.pushSensorSample({
        ...lastState,
        timestampMs: Date.now(),
      });
    };
    window.addEventListener("deviceorientation", onOrientation);
    window.addEventListener("pointermove", onPointerMove);
    return () => {
      window.removeEventListener("deviceorientation", onOrientation);
      window.removeEventListener("pointermove", onPointerMove);
    };
  }, [sandboxHostRef, sensorsEnabled]);
}

function RightArtifactAndPreviewPane({
  rightTab,
  previewGen,
  activeFilePath,
  activeFileHash,
  activeFileContent,
  selectedRecord,
  isObserver,
  autoRepairEnabled,
  roomInput,
  activeRoomId,
  sensorsEnabled,
  latestPreviewError,
  diagnostics,
  iframeHostContainerRef,
  onSelectRightTab,
  onMountPreviewNow,
  onChangeRoomInput,
  onToggleRoom,
  onToggleSensors,
  onToggleAutoRepair,
  onFixPreviewError,
}: {
  readonly rightTab: "code" | "preview";
  readonly previewGen: number;
  readonly activeFilePath: string | null;
  readonly activeFileHash: string | null | undefined;
  readonly activeFileContent: string | null | undefined;
  readonly selectedRecord: RunJournalRecord | null;
  readonly isObserver: boolean;
  readonly autoRepairEnabled: boolean;
  readonly roomInput: string;
  readonly activeRoomId: string | null;
  readonly sensorsEnabled: boolean;
  readonly latestPreviewError: PreviewRuntimeDiagnostic | undefined;
  readonly diagnostics: readonly PreviewRuntimeDiagnostic[];
  readonly iframeHostContainerRef: React.RefObject<HTMLDivElement | null>;
  readonly onSelectRightTab: (tab: "code" | "preview") => void;
  readonly onMountPreviewNow: () => void;
  readonly onChangeRoomInput: (val: string) => void;
  readonly onToggleRoom: () => void;
  readonly onToggleSensors: (enabled: boolean) => void;
  readonly onToggleAutoRepair: (enabled: boolean) => void;
  readonly onFixPreviewError: () => void;
}) {
  return (
    <>
      <div className="pane-header">
        <span>3. ARTIFACT INSPECTOR &amp; ISOLATED PREVIEW (SEC-INV-01)</span>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            type="button"
            className="wb-btn"
            onClick={() => onSelectRightTab("code")}
          >
            Code / Journal
          </button>
          <button
            type="button"
            className="wb-btn"
            onClick={() => onSelectRightTab("preview")}
          >
            Live Preview 🔒 (Gen #{previewGen})
          </button>
        </div>
      </div>
      <div className="pane-body">
        <div
          style={{
            display: rightTab === "code" ? "flex" : "none",
            flexDirection: "column",
            gap: 10,
            flex: 1,
          }}
        >
          <div className="section-box">
            <div className="section-title">
              <span>File: {activeFilePath ?? "(none)"}</span>
              <span className="hash-badge">
                SHA-256: {activeFileHash ?? "n/a"}
              </span>
            </div>
            {activeFileContent &&
              (activeFileContent.startsWith("data:image/") ||
                activeFilePath?.endsWith(".svg")) && (
                <div
                  style={{
                    padding: 12,
                    background: "#0d171f",
                    borderBottom: "1px solid #24353d",
                    display: "flex",
                    justifyContent: "center",
                  }}
                >
                  <img
                    src={
                      activeFileContent.startsWith("data:")
                        ? activeFileContent
                        : `data:image/svg+xml;utf8,${encodeURIComponent(activeFileContent)}`
                    }
                    alt={activeFilePath ?? "Artifact preview"}
                    style={{ maxWidth: "100%", maxHeight: 240, objectFit: "contain" }}
                  />
                </div>
              )}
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
        </div>
        <div
          style={{
            display: rightTab === "preview" ? "flex" : "none",
            flexDirection: "column",
            gap: 10,
            flex: 1,
          }}
        >
          <PreviewBridgeToolbar
            roomInput={roomInput}
            activeRoomId={activeRoomId}
            sensorsEnabled={sensorsEnabled}
            onChangeRoomInput={onChangeRoomInput}
            onToggleRoom={onToggleRoom}
            onToggleSensors={onToggleSensors}
            onMountPreviewNow={onMountPreviewNow}
          />
          <div ref={iframeHostContainerRef} className="preview-frame-container" />
          <div className="section-box">
            <div className="section-title">
              <span>Preview postMessage Console (veles:preview)</span>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10 }}>
                  <input
                    type="checkbox"
                    checked={autoRepairEnabled}
                    disabled={isObserver}
                    onChange={(ev) => onToggleAutoRepair(ev.target.checked)}
                  />
                  Auto-Repair (1x)
                </label>
                {latestPreviewError && (
                  <button
                    type="button"
                    className="wb-btn"
                    disabled={isObserver}
                    onClick={onFixPreviewError}
                    style={{ padding: "2px 6px", fontSize: "11px" }}
                  >
                    🔧 Fix Error with Agent
                  </button>
                )}
                <span>Generation #{previewGen}</span>
              </div>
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
        </div>
      </div>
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
  const [newWorkspaceName, setNewWorkspaceName] = useState("");
  const [autoRepairEnabled, setAutoRepairEnabled] = useState(false);
  const [showServicesPanel, setShowServicesPanel] = useState(false);
  const [roomInput, setRoomInput] = useState("lobby-1");
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [sensorsEnabled, setSensorsEnabled] = useState(false);
  const mountedPreviewRef = useRef<{
    readonly generation: number;
    readonly assetsSignature: string;
  } | null>(null);

  const iframeHostContainerRef = useRef<HTMLDivElement | null>(null);
  const sandboxHostRef = useRef<PreviewSandboxHost | null>(null);

  usePreviewSensorBridge(sandboxHostRef, sensorsEnabled);

  const resetLocalWorkspaceView = (nextSnap?: WorkspaceStateSnapshot) => {
    const firstFile = nextSnap ? (Object.keys(nextSnap.files)[0] ?? null) : null;
    setSelectedFile(firstFile);
    setSelectedRecord(null);
    setDiagnostics([]);
    setPreviewGen(0);
    mountedPreviewRef.current = null;
    if (!firstFile && iframeHostContainerRef.current) {
      iframeHostContainerRef.current.innerHTML = "";
    }
  };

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
        createDomSandboxEnvironment(() => iframeHostContainerRef.current),
        (diag) => setDiagnostics((prev) => [...prev, diag]),
      );
      sandboxHostRef.current.setSensorsEnabled(sensorsEnabled);
      if (activeRoomId) {
        sandboxHostRef.current.joinRoom(activeRoomId);
      }
    }
    const isPreviewable = (p: string) =>
      /\.(html|svg|png|jpe?g|webp|gif)$/i.test(p);
    const candidateEntry =
      selectedFile &&
      isPreviewable(selectedFile) &&
      view.snapshot.files[selectedFile] !== undefined
        ? selectedFile
        : "index.html";
    setDiagnostics([]);
    const gen = client.mountWorkspacePreview(
      sandboxHostRef.current,
      candidateEntry,
    );
    mountedPreviewRef.current = { generation: gen, assetsSignature: workspaceAssetsSignature };
    setPreviewGen(gen);
  };

  const hasRenderableEntry = Object.keys(view.snapshot?.files ?? {}).some(
    (p) => /\.(html|svg|png|jpe?g|webp|gif)$/i.test(p),
  );
  const workspaceAssetsSignature = `${view.snapshot?.workspaceId ?? ""}|${Object.entries(
    view.snapshot?.fileHashes ?? {},
  )
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}:${v}`)
    .join("|")}`;
  useEffect(() => {
    if (hasRenderableEntry && workspaceAssetsSignature) {
      mountPreviewNow();
    } else if (iframeHostContainerRef.current) {
      mountedPreviewRef.current = null;
      iframeHostContainerRef.current.innerHTML = "";
    }
  }, [hasRenderableEntry, workspaceAssetsSignature, selectedFile]);

  const snap = view.snapshot;
  const isObserver = snap?.leaseMode === "ReadOnly_Observer";
  const activeFilePath = selectedFile ?? Object.keys(snap?.files ?? {})[0] ?? null;
  const activeFileContent = activeFilePath ? snap?.files[activeFilePath] : null;
  const activeFileHash = activeFilePath ? snap?.fileHashes[activeFilePath] : null;
  const latestPreviewError = [...diagnostics]
    .reverse()
    .find((d) => d.type === "preview_error");

  useEffect(() => {
    if (
      !autoRepairEnabled ||
      isObserver ||
      !snap ||
      snap.runState !== "completed" ||
      !latestPreviewError
    ) {
      return;
    }
    const mounted = mountedPreviewRef.current;
    if (
      latestPreviewError.generation !== mounted?.generation ||
      mounted.assetsSignature !== workspaceAssetsSignature
    ) {
      return;
    }
    // Consume the activation before dispatch; failed repairs require a new opt-in.
    setAutoRepairEnabled(false);
    void client.startRun(
      `run-autorepair-${Date.now()}`,
      `Delegate a preview-repair child agent via agent.delegate to inspect and fix this runtime error in the preview files: ${latestPreviewError.message}`,
    );
  }, [autoRepairEnabled, isObserver, snap, latestPreviewError, workspaceAssetsSignature, client]);

  const handleRunPrompt = () => {
    if (isObserver) return;
    const trimmed = promptInput.trim();
    const fallbackPrompt =
      [...(snap?.messages ?? [])].reverse().find((m) => m.role === "user")
        ?.content ?? "";
    const effectivePrompt = trimmed || fallbackPrompt;
    if (!effectivePrompt) return;
    setPromptInput("");
    void client.startRun(`run-${Date.now()}`, effectivePrompt);
  };

  const handleCreateWorkspace = () => {
    if (isObserver) return;
    const existingCount = snap?.workspaces?.length ?? 1;
    const cleanTitle =
      newWorkspaceName.trim() || `Workspace ${existingCount + 1}`;
    const slug =
      cleanTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "workspace";
    const id = `ws-${slug}-${Date.now().toString(36).slice(-4)}`;
    setNewWorkspaceName("");
    setPromptInput("");
    void client
      .switchWorkspace(id, cleanTitle)
      .then((nextSnap) => {
        resetLocalWorkspaceView(nextSnap);
      })
      .catch(() => {});
  };

  const handleSwitchWorkspace = (id: string, title?: string) => {
    if (isObserver) return;
    void client
      .switchWorkspace(id, title)
      .then((nextSnap) => {
        resetLocalWorkspaceView(nextSnap);
      })
      .catch(() => {});
  };

  const handleDeleteWorkspace = () => {
    if (!snap || isObserver) return;
    void client
      .deleteWorkspace(snap.workspaceId)
      .then((nextSnap) => {
        resetLocalWorkspaceView(nextSnap);
      })
      .catch(() => {});
  };

  const handleExport = () => {
    void client
      .exportWorkspace()
      .then((bundle) => {
        const json = JSON.stringify(bundle, null, 2);
        const blob = new Blob([json], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `veles-${snap?.workspaceId ?? "workspace"}-seq-${snap?.headSeq ?? 0}.json`;
        a.click();
        URL.revokeObjectURL(url);
      })
      .catch(() => {});
  };

  const handleImportPrompt = () => {
    const raw = window.prompt("Paste exported Veles WorkspaceArchiveBundle JSON:");
    if (!raw) return;
    try {
      const parsed: unknown = JSON.parse(raw);
      void client.importWorkspace(parsed).catch(() => {});
    } catch (err) {
      window.alert(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <ThreePaneWorkbench
      topBar={
        <TopAuthorityBar
          snap={snap}
          provider={view.selectedProvider}
          persisted={persisted}
          newWorkspaceName={newWorkspaceName}
          showServicesPanel={showServicesPanel}
          onChangeNewWorkspaceName={setNewWorkspaceName}
          onSelectPreset={(p) => client.selectProviderModel(p)}
          onToggleServicesPanel={() => setShowServicesPanel((prev) => !prev)}
          onSwitchWorkspace={handleSwitchWorkspace}
          onCreateWorkspace={handleCreateWorkspace}
          onDeleteWorkspace={handleDeleteWorkspace}
          onExport={handleExport}
          onImportJson={handleImportPrompt}
        />
      }
      banner={
        <>
          {showServicesPanel && (
            <ServiceConfigPanel
              provider={view.selectedProvider}
              serviceConfig={view.serviceConfig}
              isObserver={Boolean(isObserver)}
              onChangeProvider={(p) => client.selectProviderModel(p)}
              onChangeServiceConfig={(cfg) => client.selectServiceConfig(cfg)}
              onClose={() => setShowServicesPanel(false)}
            />
          )}
          {view.lastError && (
            <div className="quota-error-banner" role="alert">
              <span>⚠️ Kernel / Storage Alert: {view.lastError}</span>
            </div>
          )}
        </>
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
          onUploadFile={(path, content) => {
            void client.uploadWorkspaceFile(path, content).catch(() => {});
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
          onSwitchChat={(sessionId, title) => {
            void client.switchChatSession(sessionId, title).catch(() => {});
          }}
          onCreateChat={() => {
            const topChatCount =
              (snap?.sessions ?? []).filter(
                (s) => !s.parentSessionId && s.id !== "session-main",
              ).length + 2;
            const chatId = `chat-${Date.now().toString(36).slice(-4)}`;
            void client
              .switchChatSession(chatId, `Chat ${topChatCount}`)
              .catch(() => {});
          }}
          onDeleteRun={(runId) => {
            void client.deleteChatRun(runId).catch(() => {});
          }}
          onApprove={(approved) => {
            if (snap?.activeRunId) {
              void client.resolveApproval(snap.activeRunId, approved).catch(() => {});
            }
          }}
          onResolveUncertain={(res) => {
            if (snap?.activeRunId) {
              void client.resolveUncertainTool(snap.activeRunId, res).catch(() => {});
            }
          }}
        />
      }
      rightPane={
        <RightArtifactAndPreviewPane
          rightTab={rightTab}
          previewGen={previewGen}
          activeFilePath={activeFilePath}
          activeFileHash={activeFileHash}
          activeFileContent={activeFileContent}
          selectedRecord={selectedRecord}
          isObserver={Boolean(isObserver)}
          autoRepairEnabled={autoRepairEnabled}
          roomInput={roomInput}
          activeRoomId={activeRoomId}
          sensorsEnabled={sensorsEnabled}
          latestPreviewError={latestPreviewError}
          diagnostics={diagnostics}
          iframeHostContainerRef={iframeHostContainerRef}
          onSelectRightTab={setRightTab}
          onMountPreviewNow={mountPreviewNow}
          onChangeRoomInput={setRoomInput}
          onToggleRoom={() => {
            const host = sandboxHostRef.current;
            if (activeRoomId) {
              host?.leaveRoom();
              setActiveRoomId(null);
            } else {
              const joined = host ? host.joinRoom(roomInput) : roomInput.trim() || "lobby-1";
              setActiveRoomId(joined);
            }
          }}
          onToggleSensors={(enabled) => {
            setSensorsEnabled(enabled);
            sandboxHostRef.current?.setSensorsEnabled(enabled);
          }}
          onToggleAutoRepair={setAutoRepairEnabled}
          onFixPreviewError={() => {
            if (latestPreviewError) {
              void client.startRun(
                `run-fix-${Date.now()}`,
                `Delegate a preview-repair child agent via agent.delegate to inspect and fix this runtime error in the preview files: ${latestPreviewError.message}`,
              );
            }
          }}
        />
      }
    />
  );
}
