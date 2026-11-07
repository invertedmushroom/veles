/**
 * @module SYS-KERNEL/worker-host
 * Web Worker host endpoint bridging `WorkspaceKernelStore` and `AgentKernelRuntime`
 * to the main-thread UI exclusively over a `MessagePort`-compatible boundary.
 * Enforces !INVARIANT [Coupling_Cohesion_Law] (Data Coupling) and Resource Lifetimes.
 * Cyclomatic complexity V(G) <= 10 per function.
 */
import {
  type PendingApprovalSummary,
  type RunJournalRecord,
  type ToolEffectClass,
  type UiToWorkerMessage,
  type UiToWorkerRequestPayload,
  type WorkerPortLike,
  type WorkerToUiMessage,
  type WorkspaceStateSnapshot,
} from "../protocol/types.ts";
import type { WorkspaceKernelStore } from "./journal.ts";
import {
  type AgentKernelRuntime,
  ContextBuilder,
  type WorkerRuntimeEvent,
} from "./runtime.ts";

function attachPortListener(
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
  port.onmessage = handler;
  port.start?.();
  return () => {
    if (port.onmessage === handler) {
      port.onmessage = null;
    }
  };
}

function isUiToWorkerMessage(raw: unknown): raw is UiToWorkerMessage {
  if (typeof raw !== "object" || raw === null) return false;
  const msg = raw as Record<string, unknown>;
  if (msg.channel !== "veles:worker-port" || typeof msg.requestId !== "string") {
    return false;
  }
  return typeof msg.request === "object" && msg.request !== null;
}

function extractPendingApproval(
  journal: readonly RunJournalRecord[],
  activeRunId: string | null,
  runState: string | null,
): PendingApprovalSummary | null {
  if (!activeRunId || runState !== "awaiting_approval") {
    return null;
  }
  const runRecords = journal.filter((r) => r.runId === activeRunId);
  const tail = runRecords[runRecords.length - 1];
  if (!tail || tail.type !== "ApprovalRequested") {
    return null;
  }
  const p = tail.payload;
  return {
    runId: activeRunId,
    operationId: tail.relatedOperationId,
    toolCallId: typeof p.toolCallId === "string" ? p.toolCallId : "call_0",
    toolName: String(p.toolName ?? ""),
    effectClass:
      (p.effectClass as ToolEffectClass | undefined) ?? "non_idempotent",
    args:
      typeof p.args === "object" && p.args !== null
        ? (p.args as Record<string, unknown>)
        : {},
    assistantText: typeof p.assistantText === "string" ? p.assistantText : "",
  };
}

export class KernelWorkerHost {
  private readonly store: WorkspaceKernelStore;
  private readonly runtime: AgentKernelRuntime;
  private readonly port: WorkerPortLike;
  private detachPort: (() => void) | null = null;
  private unsubscribeRuntime: (() => void) | null = null;
  private disposed = false;

  constructor(
    store: WorkspaceKernelStore,
    runtime: AgentKernelRuntime,
    port: WorkerPortLike,
  ) {
    this.store = store;
    this.runtime = runtime;
    this.port = port;

    this.unsubscribeRuntime = this.runtime.onEvent((ev) => {
      this.forwardRuntimeEvent(ev);
    });
    this.detachPort = attachPortListener(this.port, (ev) => {
      void this.handleIncomingMessage(ev.data);
    });
  }

  public get isDisposed(): boolean {
    return this.disposed;
  }

  private forwardRuntimeEvent(ev: WorkerRuntimeEvent): void {
    if (this.disposed) return;
    const msg: WorkerToUiMessage = {
      channel: "veles:worker-port",
      kind: "EVENT",
      eventType: ev.type,
      runId: ev.runId,
      state: ev.state,
      detail: ev.detail,
    };
    this.port.postMessage(msg);
  }

  private async handleIncomingMessage(raw: unknown): Promise<void> {
    if (this.disposed || !isUiToWorkerMessage(raw)) return;
    const { requestId, request } = raw;
    try {
      const response = await this.dispatchRequest(requestId, request);
      if (!this.disposed) {
        this.port.postMessage(response);
      }
    } catch (err) {
      if (!this.disposed) {
        const errorMsg: WorkerToUiMessage = {
          channel: "veles:worker-port",
          kind: "RESPONSE",
          requestId,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
        this.port.postMessage(errorMsg);
      }
    }
  }

  private async dispatchRequest(
    requestId: string,
    req: UiToWorkerRequestPayload,
  ): Promise<WorkerToUiMessage> {
    if (req.type === "INIT_WORKSPACE") {
      await this.store.initWorkspace(req.title);
      return this.okSnapshotResponse(requestId);
    }
    if (req.type === "GET_SNAPSHOT") {
      return this.okSnapshotResponse(requestId);
    }
    if (req.type === "START_RUN") {
      await this.runtime.startRun(req.runId, req.prompt, req.providerConfig);
      return this.okSnapshotResponse(requestId);
    }
    if (req.type === "CANCEL_RUN") {
      await this.runtime.cancelActiveRun(req.runId);
      return this.okSnapshotResponse(requestId);
    }
    if (req.type === "RESOLVE_APPROVAL") {
      await this.runtime.resolveApproval(req.runId, req.approved);
      return this.okSnapshotResponse(requestId);
    }
    return this.dispatchRecoveryOrArchiveRequest(requestId, req);
  }

  private async dispatchRecoveryOrArchiveRequest(
    requestId: string,
    req: UiToWorkerRequestPayload,
  ): Promise<WorkerToUiMessage> {
    if (req.type === "RECOVER_BOOT") {
      const decision = await this.runtime.recoverUnfinishedRun(
        req.currentGatewayInstanceId,
      );
      const snapshot = await this.buildWorkspaceSnapshot();
      return {
        channel: "veles:worker-port",
        kind: "RESPONSE",
        requestId,
        ok: true,
        snapshot,
        recoveryDecision: decision,
      };
    }
    if (req.type === "EXPORT_BUNDLE") {
      const bundle = await this.store.exportWorkspaceBundle();
      return {
        channel: "veles:worker-port",
        kind: "RESPONSE",
        requestId,
        ok: true,
        bundle,
      };
    }
    if (req.type === "IMPORT_BUNDLE") {
      await this.store.importWorkspaceBundle(req.bundle);
      return this.okSnapshotResponse(requestId);
    }
    throw new Error("ERR_UNKNOWN_UI_REQUEST");
  }

  private async okSnapshotResponse(requestId: string): Promise<WorkerToUiMessage> {
    const snapshot = await this.buildWorkspaceSnapshot();
    return {
      channel: "veles:worker-port",
      kind: "RESPONSE",
      requestId,
      ok: true,
      snapshot,
    };
  }

  public async buildWorkspaceSnapshot(): Promise<WorkspaceStateSnapshot> {
    const meta = await this.store.getMetadata();
    if (!meta) {
      throw new Error("ERR_WORKSPACE_NOT_INITIALIZED");
    }
    const journal = await this.store.getJournal();
    const filePaths = await this.store.listFiles();
    const files: Record<string, string> = {};
    for (const relPath of filePaths) {
      files[relPath] = await this.store.readFileText(relPath);
    }
    const messages = ContextBuilder.buildMessages(
      journal,
      meta.activeRunId ?? undefined,
    );
    const pendingApproval = extractPendingApproval(
      journal,
      meta.activeRunId,
      meta.runState,
    );
    return {
      workspaceId: meta.workspaceId,
      title: meta.title,
      headSeq: meta.headSeq,
      activeRunId: meta.activeRunId,
      runState: meta.runState,
      updatedAtMs: meta.updatedAtMs,
      files,
      messages,
      pendingApproval,
      journal,
    };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.detachPort?.();
    this.detachPort = null;
    this.unsubscribeRuntime?.();
    this.unsubscribeRuntime = null;
  }
}
