/**
 * @module SYS-PROTO/types
 * Pure, zero-dependency wire protocol, state machine, and journal types
 * shared between the Browser Web Worker Kernel and the Ephemeral Execution Gateway.
 */

export const PROTOCOL_VERSION = "1.0" as const;
export type ProtocolVersion = typeof PROTOCOL_VERSION;

export type WorkspaceId = string;
export type RunId = string;
export type EventId = string;
export type OperationId = string;
export type GatewayInstanceId = string;
export type Sha256Hex = string;

/**
 * Side-effect classification for every tool.
 * Governs deterministic crash recovery when the browser or gateway disconnects mid-execution.
 */
export type ToolEffectClass = "pure_read" | "idempotent_write" | "non_idempotent";

export type ToolExecutionHost = "browser" | "gateway";

/**
 * COMET Run Lifecycle States (Section 5 of Architecture Plan + Crash-Window Guard).
 */
export type RunState =
  | "created"
  | "preparing"
  | "inferring"
  | "awaiting_approval"
  | "awaiting_tool"
  | "executing_tool"
  | "completed"
  | "cancelled"
  | "failed"
  | "interrupted";

export type InterruptReason =
  | "user_reload_or_tab_close"
  | "gateway_disconnected_safe_to_retry"
  | "uncertain_tool_outcome";

/**
 * 4-Stage Acknowledgement Contract (Section 7 of Architecture Plan).
 * Stage 4 (COMMITTED_BY_BROWSER) is recorded only by the Browser Kernel, never claimed by the Gateway.
 */
export type AckStage =
  | "ACCEPTED"
  | "STARTED"
  | "COMPLETED"
  | "COMMITTED_BY_BROWSER";

export type ProtocolOperationType =
  | "inference.start"
  | "inference.cancel"
  | "tool.execute"
  | "tool.cancel"
  | "execution.status"
  | "capabilities.list";

export interface ResourceLimits {
  readonly timeoutMs: number;
  readonly maxOutputBytes: number;
  readonly maxMemoryMb?: number;
}

export interface CapabilityScope {
  readonly allowedTools: readonly string[];
  readonly allowNetwork: boolean;
  readonly writablePaths: readonly string[];
}

export interface ProtocolCommandRequest<TPayload = unknown> {
  readonly protocolVersion: ProtocolVersion;
  readonly operationId: OperationId;
  readonly runId: RunId;
  readonly operation: ProtocolOperationType;
  readonly capabilityScope: CapabilityScope;
  readonly limits: ResourceLimits;
  readonly payload: TPayload;
}

export interface ToolExecutePayload {
  readonly toolName: string;
  readonly effectClass: ToolEffectClass;
  readonly host: ToolExecutionHost;
  readonly args: Record<string, unknown>;
}

export interface ExecutionStreamEvent {
  readonly protocolVersion: ProtocolVersion;
  readonly operationId: OperationId;
  readonly gatewayInstanceId: GatewayInstanceId;
  readonly seq: number;
  readonly stage: Exclude<AckStage, "COMMITTED_BY_BROWSER">;
  readonly timestampMs: number;
  readonly deltaText?: string;
  readonly exitCode?: number;
  readonly outputSha256?: Sha256Hex;
  readonly errorCode?: string;
}

/**
 * Durable Browser Run Journal Event Types (Section 6 of Architecture Plan).
 */
export type JournalEventType =
  | "RunCreated"
  | "RunPreparing"
  | "CheckpointCommitted"
  | "ApprovalRequested"
  | "ToolDenied"
  | "ToolIntentLogged"
  | "ToolDispatched"
  | "ToolResultCommitted"
  | "RunInterrupted"
  | "RunCompleted"
  | "RunCancelled"
  | "RunFailed";

export interface RunJournalRecord<TPayload = Record<string, unknown>> {
  readonly eventId: EventId;
  readonly workspaceId: WorkspaceId;
  readonly runId: RunId;
  readonly seq: number;
  readonly type: JournalEventType;
  readonly schemaVersion: 1;
  readonly timestampMs: number;
  readonly relatedOperationId: OperationId | null;
  readonly committedState: RunState;
  readonly payload: TPayload;
}