/**
 * @module SYS-UI/app-client
 * Framework-agnostic browser UI client communicating with the Web Worker Kernel
 * strictly over `WorkerPortLike` (`MessagePort` / `Worker`).
 *
 * Enforces !INVARIANT [Coupling_Cohesion_Law] (Data Coupling):
 * - Zero imports from `src/kernel/**`, `IndexedDB`, or `OPFS`.
 * - Coordinates the First Useful Release Flow: workspace init/load, provider/model
 *   selection, prompt execution, interactive tool approval (`RESOLVE_APPROVAL`),
 *   isolated `<iframe sandbox="allow-scripts">` preview mounting, and archive export/import.
 * Cyclomatic complexity V(G) <= 10 per function.
 */
import {
  DEFAULT_SERVICE_CAPABILITIES_CONFIG,
  type AgentSessionSpec,
  type GatewayInstanceId,
  type InterruptReason,
  type ProviderModelConfigSpec,
  type RunId,
  type RunState,
  type ServiceCapabilitiesConfigSpec,
  type UiToWorkerMessage,
  type UiToWorkerRequestPayload,
  type WorkerPortLike,
  type WorkerToUiMessage,
  type WorkspaceStateSnapshot,
} from "../protocol/types.ts";
import type { PreviewSandboxHost } from "./preview-sandbox.ts";

export interface AppClientStateView {
  readonly snapshot: WorkspaceStateSnapshot | null;
  readonly selectedProvider: ProviderModelConfigSpec;
  readonly serviceConfig: ServiceCapabilitiesConfigSpec;
  readonly streamingDraftText: string;
  readonly lastError: string | null;
}

interface PendingRpc {
  readonly resolve: (msg: Extract<WorkerToUiMessage, { kind: "RESPONSE" }>) => void;
  readonly reject: (err: Error) => void;
}

function bindClientPortListener(
  port: WorkerPortLike,
  handler: (ev: { readonly data: unknown }) => void,
): () => void {
  if (typeof port.addEventListener === "function") {
    port.addEventListener("message", handler);
    port.start?.();
    return () => {
      port.removeEventListener?.("message", handler);
    };
  }
  const fallbackPort = port as {
    onmessage?: ((ev: { readonly data: unknown }) => void) | null;
  };
  fallbackPort.onmessage = handler;
  port.start?.();
  return () => {
    if (fallbackPort.onmessage === handler) {
      fallbackPort.onmessage = null;
    }
  };
}

function isWorkerToUiMessage(raw: unknown): raw is WorkerToUiMessage {
  if (typeof raw !== "object" || raw === null) return false;
  const obj = raw as Record<string, unknown>;
  return (
    obj.channel === "veles:worker-port" &&
    (obj.kind === "RESPONSE" || obj.kind === "EVENT")
  );
}

export class VelesAppClient {
  private readonly port: WorkerPortLike;
  private detachPort: (() => void) | null = null;
  private readonly pendingRpcs = new Map<string, PendingRpc>();
  private readonly listeners = new Set<(view: AppClientStateView) => void>();
  private snapshot: WorkspaceStateSnapshot | null = null;
  private selectedProvider: ProviderModelConfigSpec;
  private serviceConfig: ServiceCapabilitiesConfigSpec;
  private streamingDraftText = "";
  private lastError: string | null = null;
  private inFlightRunId: RunId | null = null;
  private rpcCounter = 0;
  private disposed = false;

  constructor(
    port: WorkerPortLike,
    initialProvider: ProviderModelConfigSpec = {
      providerId: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o-mini",
    },
    initialServiceConfig: ServiceCapabilitiesConfigSpec = DEFAULT_SERVICE_CAPABILITIES_CONFIG,
  ) {
    this.port = port;
    this.selectedProvider = { ...initialProvider };
    this.serviceConfig = {
      ...initialServiceConfig,
      decision: { ...initialServiceConfig.decision },
    };
    this.detachPort = bindClientPortListener(this.port, (ev) => {
      this.handleWorkerMessage(ev.data);
    });
  }

  public get isDisposed(): boolean {
    return this.disposed;
  }

  public getStateView(): AppClientStateView {
    return {
      snapshot: this.snapshot,
      selectedProvider: { ...this.selectedProvider },
      serviceConfig: {
        ...this.serviceConfig,
        decision: { ...this.serviceConfig.decision },
      },
      streamingDraftText: this.streamingDraftText,
      lastError: this.lastError,
    };
  }

  public onStateChange(listener: (view: AppClientStateView) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyListeners(): void {
    if (this.disposed) return;
    const view = this.getStateView();
    for (const listener of this.listeners) {
      listener(view);
    }
  }

  public selectProviderModel(config: ProviderModelConfigSpec): void {
    this.assertNotDisposed();
    this.selectedProvider = { ...config };
    this.notifyListeners();
  }

  public selectServiceConfig(config: ServiceCapabilitiesConfigSpec): void {
    this.assertNotDisposed();
    this.serviceConfig = {
      ...config,
      decision: { ...config.decision },
    };
    this.notifyListeners();
    void this.sendRequest({
      type: "UPDATE_SERVICE_CONFIG",
      serviceConfig: this.serviceConfig,
    }).catch(() => {});
  }

  public async updateServiceConfig(
    config: ServiceCapabilitiesConfigSpec,
  ): Promise<WorkspaceStateSnapshot> {
    this.assertNotDisposed();
    this.serviceConfig = {
      ...config,
      decision: { ...config.decision },
    };
    const res = await this.sendRequest({
      type: "UPDATE_SERVICE_CONFIG",
      serviceConfig: this.serviceConfig,
    });
    return this.applySnapshotFromResponse(res);
  }

  public async initWorkspace(title: string): Promise<WorkspaceStateSnapshot> {
    const res = await this.sendRequest({ type: "INIT_WORKSPACE", title });
    return this.applySnapshotFromResponse(res);
  }

  public async refreshSnapshot(): Promise<WorkspaceStateSnapshot> {
    const res = await this.sendRequest({ type: "GET_SNAPSHOT" });
    return this.applySnapshotFromResponse(res);
  }

  public async createSession(
    session: AgentSessionSpec,
  ): Promise<WorkspaceStateSnapshot> {
    const res = await this.sendRequest({
      type: "CREATE_SESSION",
      session,
    });
    return this.applySnapshotFromResponse(res);
  }

  public async startRun(
    runId: RunId,
    prompt: string,
    overrideConfig?: ProviderModelConfigSpec,
    sessionId?: string,
  ): Promise<WorkspaceStateSnapshot> {
    this.streamingDraftText = "";
    this.lastError = null;
    this.inFlightRunId = runId;
    if (this.snapshot) {
      this.snapshot = {
        ...this.snapshot,
        activeRunId: runId,
        runState: "preparing",
        pendingApproval: null,
      };
      this.notifyListeners();
    }
    const providerConfig = overrideConfig
      ? { ...overrideConfig }
      : { ...this.selectedProvider };
    const effectiveSessionId =
      sessionId ?? this.snapshot?.activeSessionId ?? "session-main";
    try {
      const res = await this.sendRequest({
        type: "START_RUN",
        runId,
        prompt,
        providerConfig,
        sessionId: effectiveSessionId,
        serviceConfig: {
          ...this.serviceConfig,
          decision: { ...this.serviceConfig.decision },
        },
      });
      this.streamingDraftText = "";
      return this.applySnapshotFromResponse(res);
    } finally {
      this.inFlightRunId = null;
    }
  }

  public async switchChatSession(
    sessionId: string,
    title?: string,
  ): Promise<WorkspaceStateSnapshot> {
    this.streamingDraftText = "";
    this.lastError = null;
    const res = await this.sendRequest({
      type: "SWITCH_SESSION",
      sessionId,
      title,
    });
    return this.applySnapshotFromResponse(res);
  }

  public async deleteChatRun(runId: RunId): Promise<WorkspaceStateSnapshot> {
    this.streamingDraftText = "";
    this.lastError = null;
    const res = await this.sendRequest({
      type: "DELETE_RUN",
      runId,
    });
    return this.applySnapshotFromResponse(res);
  }

  public async cancelRun(runId: RunId): Promise<WorkspaceStateSnapshot> {
    const res = await this.sendRequest({ type: "CANCEL_RUN", runId });
    this.streamingDraftText = "";
    return this.applySnapshotFromResponse(res);
  }

  public async resolveApproval(
    runId: RunId,
    approved: boolean,
  ): Promise<WorkspaceStateSnapshot> {
    this.lastError = null;
    this.inFlightRunId = runId;
    if (this.snapshot) {
      this.snapshot = {
        ...this.snapshot,
        pendingApproval: null,
        runState: approved ? "executing_tool" : "inferring",
      };
      this.notifyListeners();
    }
    try {
      const res = await this.sendRequest({
        type: "RESOLVE_APPROVAL",
        runId,
        approved,
      });
      this.streamingDraftText = "";
      return this.applySnapshotFromResponse(res);
    } finally {
      if (this.inFlightRunId === runId) {
        this.inFlightRunId = null;
      }
    }
  }

  public async resolveUncertainTool(
    runId: RunId,
    resolution: "mark_succeeded" | "retry_anyway" | "cancel_run",
  ): Promise<WorkspaceStateSnapshot> {
    this.lastError = null;
    this.inFlightRunId = runId;
    if (this.snapshot) {
      this.snapshot = {
        ...this.snapshot,
        interruptReason: null,
        runState: resolution === "cancel_run" ? "cancelled" : "inferring",
      };
      this.notifyListeners();
    }
    try {
      const res = await this.sendRequest({
        type: "RESOLVE_UNCERTAIN_TOOL",
        runId,
        resolution,
      });
      this.streamingDraftText = "";
      return this.applySnapshotFromResponse(res);
    } finally {
      if (this.inFlightRunId === runId) {
        this.inFlightRunId = null;
      }
    }
  }

  public async simulateChaos(
    scenario:
      | "quota_exceeded"
      | "drop_stream_mid_inference"
      | "uncertain_tool_outcome",
  ): Promise<WorkspaceStateSnapshot> {
    const res = await this.sendRequest({
      type: "SIMULATE_CHAOS",
      scenario,
    });
    this.streamingDraftText = "";
    return this.applySnapshotFromResponse(res);
  }

  public async recoverBoot(
    currentGatewayInstanceId: GatewayInstanceId | null,
  ): Promise<{
    readonly decision: {
      readonly nextState: RunState;
      readonly interruptReason?: InterruptReason;
      readonly canAutoRetry: boolean;
      readonly queryGatewayStatus: boolean;
    } | null;
    readonly snapshot: WorkspaceStateSnapshot;
  }> {
    const res = await this.sendRequest({
      type: "RECOVER_BOOT",
      currentGatewayInstanceId,
    });
    this.streamingDraftText = "";
    const snapshot = this.applySnapshotFromResponse(res);
    return {
      decision: res.recoveryDecision ?? null,
      snapshot,
    };
  }

  public async exportWorkspace(): Promise<unknown> {
    const res = await this.sendRequest({ type: "EXPORT_BUNDLE" });
    return res.bundle;
  }

  public async importWorkspace(bundle: unknown): Promise<WorkspaceStateSnapshot> {
    const res = await this.sendRequest({ type: "IMPORT_BUNDLE", bundle });
    return this.applySnapshotFromResponse(res);
  }

  public async switchWorkspace(
    workspaceId: string,
    title?: string,
  ): Promise<WorkspaceStateSnapshot> {
    this.streamingDraftText = "";
    this.lastError = null;
    const res = await this.sendRequest({
      type: "SWITCH_WORKSPACE",
      workspaceId,
      title,
    });
    return this.applySnapshotFromResponse(res);
  }

  public async deleteWorkspace(
    workspaceId: string,
  ): Promise<WorkspaceStateSnapshot> {
    this.streamingDraftText = "";
    this.lastError = null;
    const res = await this.sendRequest({
      type: "DELETE_WORKSPACE",
      workspaceId,
    });
    return this.applySnapshotFromResponse(res);
  }

  public async uploadWorkspaceFile(
    path: string,
    content: string | Uint8Array,
  ): Promise<WorkspaceStateSnapshot> {
    const res = await this.sendRequest({
      type: "WRITE_WORKSPACE_FILE",
      path,
      content,
    });
    return this.applySnapshotFromResponse(res);
  }

  /**
   * Mounts the committed workspace files into the isolated `<iframe sandbox="allow-scripts">`
   * preview host (`!INVARIANT [SEC-INV-01]`).
   */
  public mountWorkspacePreview(
    sandboxHost: PreviewSandboxHost,
    entryHtmlPath = "index.html",
  ): number {
    this.assertNotDisposed();
    if (!this.snapshot) {
      throw new Error("ERR_NO_WORKSPACE_SNAPSHOT: Initialize or refresh workspace first");
    }
    const files = this.snapshot.files;
    const isPreviewablePath = (p: string) =>
      /\.(html|svg|png|jpe?g|webp|gif)$/i.test(p);
    const resolvedPath =
      files[entryHtmlPath] !== undefined
        ? entryHtmlPath
        : files["preview/index.html"] !== undefined
          ? "preview/index.html"
          : files["index.html"] !== undefined
            ? "index.html"
            : Object.keys(files).find(isPreviewablePath) ?? entryHtmlPath;
    const entryHtml =
      files[resolvedPath] ??
      "<!doctype html><html><body><div id=\"app\">Veles Preview</div></body></html>";
    return sandboxHost.mountPreview({
      workspaceId: this.snapshot.workspaceId,
      entryHtml,
      entryPath: resolvedPath,
      workspaceSeq: this.snapshot.headSeq,
      files,
    });
  }

  private applySnapshotFromResponse(
    res: Extract<WorkerToUiMessage, { kind: "RESPONSE" }>,
  ): WorkspaceStateSnapshot {
    if (!res.snapshot) {
      throw new Error("ERR_MISSING_SNAPSHOT_IN_WORKER_RESPONSE");
    }
    this.snapshot = res.snapshot;
    this.notifyListeners();
    return res.snapshot;
  }

  private sendRequest(
    request: UiToWorkerRequestPayload,
  ): Promise<Extract<WorkerToUiMessage, { kind: "RESPONSE" }>> {
    this.assertNotDisposed();
    this.rpcCounter += 1;
    const requestId = `rpc-${this.rpcCounter}`;
    const envelope: UiToWorkerMessage = {
      channel: "veles:worker-port",
      requestId,
      request,
    };

    return new Promise((resolve, reject) => {
      this.pendingRpcs.set(requestId, { resolve, reject });
      this.port.postMessage(envelope);
    });
  }

  private handleWorkerMessage(raw: unknown): void {
    if (this.disposed || !isWorkerToUiMessage(raw)) return;
    if (raw.kind === "RESPONSE") {
      const pending = this.pendingRpcs.get(raw.requestId);
      if (!pending) return;
      this.pendingRpcs.delete(raw.requestId);
      if (!raw.ok) {
        const errText = raw.error ?? "ERR_WORKER_RPC_FAILED";
        this.lastError = errText;
        this.notifyListeners();
        pending.reject(new Error(errText));
        return;
      }
      pending.resolve(raw);
      return;
    }

    this.applyWorkerEvent(raw);
    this.notifyListeners();
  }

  private applyWorkerEvent(
    raw: Extract<WorkerToUiMessage, { kind: "EVENT" }>,
  ): void {
    if (raw.eventType === "STREAM_DELTA") {
      const delta =
        typeof raw.detail?.deltaText === "string" ? raw.detail.deltaText : "";
      this.streamingDraftText += delta;
      return;
    }
    if (raw.eventType === "STATE_CHANGED" && this.snapshot && raw.state) {
      const targetRunId = this.inFlightRunId ?? this.snapshot.activeRunId;
      if (
        (raw.runId && targetRunId && raw.runId !== targetRunId) ||
        (this.inFlightRunId !== null && raw.state === "completed")
      ) {
        return;
      }
      this.snapshot = {
        ...this.snapshot,
        runState: raw.state,
        ...(raw.state !== "awaiting_approval" ? { pendingApproval: null } : {}),
      };
    }
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw new Error("ERR_CLIENT_DISPOSED: VelesAppClient has been disposed");
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.detachPort?.();
    this.detachPort = null;
    for (const [, pending] of this.pendingRpcs) {
      pending.reject(new Error("ERR_CLIENT_DISPOSED"));
    }
    this.pendingRpcs.clear();
    this.listeners.clear();
  }
}
