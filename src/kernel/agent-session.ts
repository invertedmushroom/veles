/**
 * @module SYS-KERNEL/agent-session
 * Agent Session Isolation & Lifecycle Manager (`AgentSession` + `AgentManager`).
 * Ensures multiple independent agents can interleave journal events on shared browser storage,
 * enforce per-session `allowedTools` & `ProviderModelConfig`, reconstruct isolated session
 * contexts via `ContextBuilder`, and recover session state across worker restarts.
 * Cyclomatic complexity V(G) <= 10 per function.
 */
import type {
  ChatMessage,
  ProviderModelConfig,
} from "../inference/openai-compatible.ts";
import type {
  RunId,
  RunJournalRecord,
  RunState,
  WorkspaceId,
} from "../protocol/types.ts";
import type { WorkspaceKernelStore } from "./journal.ts";
import { type AgentKernelRuntime, ContextBuilder } from "./runtime.ts";

export type AgentSessionStatus = "idle" | "running" | "completed" | "failed";

export interface AgentSession {
  readonly id: string;
  readonly parentSessionId?: string;
  readonly workspaceId: WorkspaceId;
  readonly model: ProviderModelConfig;
  readonly allowedTools: readonly string[];
  readonly status: AgentSessionStatus;
}

export interface AgentManagerContract {
  createSession(config: AgentSession): Promise<void>;
  run(sessionId: string, prompt: string): Promise<string>;
  cancel(sessionId: string): Promise<void>;
  getSession(sessionId: string): AgentSession | undefined;
}

function mapRunStateToSessionStatus(state: RunState): AgentSessionStatus {
  if (state === "completed") return "completed";
  if (state === "failed" || state === "cancelled" || state === "interrupted") {
    return "failed";
  }
  return "running";
}

export class AgentManager implements AgentManagerContract {
  private readonly store: WorkspaceKernelStore;
  private readonly runtime: AgentKernelRuntime;
  private readonly sessions = new Map<string, AgentSession>();
  private readonly activeRunBySession = new Map<string, RunId>();
  private runSeq = 0;

  constructor(store: WorkspaceKernelStore, runtime: AgentKernelRuntime) {
    this.store = store;
    this.runtime = runtime;
  }

  public async createSession(config: AgentSession): Promise<void> {
    const cleanId = config.id.trim();
    if (!cleanId) {
      throw new Error("ERR_INVALID_SESSION_ID: Session ID must be non-empty");
    }
    this.sessions.set(cleanId, {
      id: cleanId,
      parentSessionId: config.parentSessionId,
      workspaceId: config.workspaceId,
      model: { ...config.model },
      allowedTools: [...config.allowedTools],
      status: config.status ?? "idle",
    });
  }

  public getSession(sessionId: string): AgentSession | undefined {
    const s = this.sessions.get(sessionId);
    if (!s) return undefined;
    return {
      ...s,
      model: { ...s.model },
      allowedTools: [...s.allowedTools],
    };
  }

  public listSessions(): AgentSession[] {
    return Array.from(this.sessions.values()).map((s) => ({
      ...s,
      model: { ...s.model },
      allowedTools: [...s.allowedTools],
    }));
  }

  public async run(sessionId: string, prompt: string): Promise<string> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new Error(`ERR_SESSION_NOT_FOUND: ${sessionId}`);
    }
    this.runSeq += 1;
    const runId = `${sessionId}-run-${this.runSeq}-${Date.now()}`;
    this.activeRunBySession.set(sessionId, runId);
    this.sessions.set(sessionId, { ...session, status: "running" });

    const finalState = await this.runtime.startRun(
      runId,
      prompt,
      session.model,
      {
        sessionId: session.id,
        parentSessionId: session.parentSessionId,
        allowedTools: session.allowedTools,
      },
    );

    const nextStatus = mapRunStateToSessionStatus(finalState);
    this.sessions.set(sessionId, { ...session, status: nextStatus });
    this.activeRunBySession.delete(sessionId);

    const journal = await this.store.getJournal();
    const completedRec = [...journal]
      .reverse()
      .find((r) => r.runId === runId && r.type === "RunCompleted");
    return typeof completedRec?.payload.assistantText === "string"
      ? completedRec.payload.assistantText
      : "";
  }

  public async cancel(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    const activeRunId = this.activeRunBySession.get(sessionId);
    if (activeRunId) {
      await this.runtime.cancelActiveRun(activeRunId);
      this.activeRunBySession.delete(sessionId);
    }
    this.sessions.set(sessionId, { ...session, status: "failed" });
  }

  public async getSessionMessages(
    sessionId: string,
    opts: { readonly hotRunWindow?: number; readonly maxCharBudget?: number } = {},
  ): Promise<ChatMessage[]> {
    const journal = await this.store.getJournal();
    return ContextBuilder.buildMessages(journal, {
      sessionId,
      hotRunWindow: opts.hotRunWindow ?? 2,
      maxCharBudget: opts.maxCharBudget,
    });
  }

  /**
   * Reconstructs all persisted `AgentSession` states and relationships from the
   * committed IndexedDB journal after a Web Worker restart.
   */
  public async recoverSessionsFromJournal(): Promise<void> {
    const journal = await this.store.getJournal();
    const runToSession = new Map<RunId, string>();
    for (const rec of journal) {
      this.applyJournalRecordToSessions(rec, runToSession);
    }
  }

  private applyJournalRecordToSessions(
    rec: RunJournalRecord,
    runToSession: Map<RunId, string>,
  ): void {
    const p = rec.payload;
    if (rec.type === "RunCreated" && typeof p.sessionId === "string") {
      const sessionId = p.sessionId;
      runToSession.set(rec.runId, sessionId);
      const allowedTools = Array.isArray(p.allowedTools)
        ? p.allowedTools.filter((t): t is string => typeof t === "string")
        : [];
      this.sessions.set(sessionId, {
        id: sessionId,
        parentSessionId:
          typeof p.parentSessionId === "string" ? p.parentSessionId : undefined,
        workspaceId: rec.workspaceId,
        model: {
          providerId: String(p.providerId ?? "openai"),
          baseUrl: String(p.baseUrl ?? "https://api.openai.com/v1"),
          model: String(p.model ?? "gpt-4o-mini"),
        },
        allowedTools,
        status: mapRunStateToSessionStatus(rec.committedState),
      });
      return;
    }

    const ownerSessionId = runToSession.get(rec.runId);
    if (!ownerSessionId) return;
    const existing = this.sessions.get(ownerSessionId);
    if (!existing) return;
    this.sessions.set(ownerSessionId, {
      ...existing,
      status: mapRunStateToSessionStatus(rec.committedState),
    });
  }
}

