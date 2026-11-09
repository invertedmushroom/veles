/**
 * @module SYS-KERNEL/tools
 * Effect-classified browser tool registry and local workspace tools.
 * Enforces runtime input validation, relative path confinement (Scenario 8),
 * and atomic staging so failed tools never corrupt committed workspace state.
 * Cyclomatic complexity V(G) <= 10 per function.
 */
import type { ToolDefinitionSpec } from "../inference/openai-compatible.ts";
import type {
  GatewayInstanceId,
  OperationId,
  ToolEffectClass,
} from "../protocol/types.ts";
import type { AgentManager } from "./agent-session.ts";
import type { WorkspaceKernelStore } from "./journal.ts";
import type {
  ToolExecutionAdapter,
  ToolExecutionOutcome,
  ToolExecutionRequest,
} from "./runtime.ts";

export const LOCAL_BROWSER_INSTANCE_ID: GatewayInstanceId = "browser-local-v1";

export type LocalToolHandler = (
  args: Record<string, unknown>,
  store: WorkspaceKernelStore,
  signal?: AbortSignal,
) => Promise<{
  readonly outputText: string;
  readonly fileUpdates?: Readonly<Record<string, Uint8Array | string | null>>;
}>;

export interface RegisteredBrowserTool {
  readonly spec: ToolDefinitionSpec;
  readonly handler: LocalToolHandler;
}

export function assertSafeWorkspacePath(rawPath: unknown): string {
  if (typeof rawPath !== "string" || !rawPath.trim()) {
    throw new Error("ERR_TOOL_INVALID_PATH: Path must be a non-empty string");
  }
  const normalized = rawPath.trim();
  if (
    normalized.startsWith("/") ||
    normalized.includes("\\") ||
    normalized.split("/").some((part) => part === ".." || part === "." || part.length === 0)
  ) {
    throw new Error(
      `ERR_TOOL_UNSAFE_PATH: Path '${rawPath}' must be a clean relative workspace path`,
    );
  }
  return normalized;
}

const readWorkspaceFileTool: RegisteredBrowserTool = {
  spec: {
    name: "workspace.read_file",
    description: "Read a UTF-8 text file from the committed browser workspace.",
    effectClass: "pure_read",
    requiresApproval: false,
    parametersSchema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
    },
  },
  async handler(args, store) {
    const safePath = assertSafeWorkspacePath(args.path);
    const content = await store.readFileText(safePath);
    return { outputText: content };
  },
};

const listWorkspaceFilesTool: RegisteredBrowserTool = {
  spec: {
    name: "workspace.list_files",
    description: "List all file paths in the committed browser workspace.",
    effectClass: "pure_read",
    requiresApproval: false,
    parametersSchema: { type: "object", properties: {} },
  },
  async handler(_args, store) {
    const paths = await store.listFiles();
    return { outputText: JSON.stringify(paths) };
  },
};

const writeWorkspaceFileTool: RegisteredBrowserTool = {
  spec: {
    name: "workspace.write_file",
    description: "Create or overwrite a UTF-8 file in the browser workspace.",
    effectClass: "idempotent_write",
    requiresApproval: false,
    parametersSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        content: { type: "string" },
      },
      required: ["path", "content"],
    },
  },
  async handler(args) {
    const safePath = assertSafeWorkspacePath(args.path);
    if (typeof args.content !== "string") {
      throw new Error("ERR_TOOL_INVALID_ARGS: 'content' must be a string");
    }
    return {
      outputText: `Updated ${safePath} (${args.content.length} chars)`,
      fileUpdates: { [safePath]: args.content },
    };
  },
};

const deleteWorkspaceFileTool: RegisteredBrowserTool = {
  spec: {
    name: "workspace.delete_file",
    description: "Delete a file from the browser workspace (requires user approval).",
    effectClass: "non_idempotent",
    requiresApproval: true,
    parametersSchema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
    },
  },
  async handler(args, store) {
    const safePath = assertSafeWorkspacePath(args.path);
    const existing = await store.listFiles();
    if (!existing.includes(safePath)) {
      return {
        outputText: `File ${safePath} not found (already absent)`,
      };
    }
    return {
      outputText: `Deleted ${safePath}`,
      fileUpdates: { [safePath]: null },
    };
  },
};

const inspectWorkspaceImageTool: RegisteredBrowserTool = {
  spec: {
    name: "workspace.inspect_image",
    description:
      "Inspect a binary or SVG image asset in the workspace and return its MIME/data-URL metadata.",
    effectClass: "pure_read",
    requiresApproval: false,
    parametersSchema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
    },
  },
  async handler(args, store) {
    const safePath = assertSafeWorkspacePath(args.path);
    const bytes = await store.readFileBytes(safePath);
    const dataUrl = await store.readFileTextOrDataUrl(safePath);
    return {
      outputText: JSON.stringify({
        path: safePath,
        byteLength: bytes.byteLength,
        isDataUrl: dataUrl.startsWith("data:"),
        dataUrlPrefix: dataUrl.slice(0, 96),
      }),
    };
  },
};

export function createAgentDelegateTool(
  agentManager: AgentManager,
): RegisteredBrowserTool {
  return {
    spec: {
      name: "agent.delegate",
      description:
        "Spawn an isolated child AgentSession to execute a bounded subtask and return its compact summary.",
      effectClass: "idempotent_write",
      requiresApproval: false,
      parametersSchema: {
        type: "object",
        properties: {
          task: { type: "string" },
          sessionId: { type: "string" },
          parentSessionId: { type: "string" },
          allowedTools: { type: "array", items: { type: "string" } },
          model: { type: "string" },
        },
        required: ["task"],
      },
    },
    async handler(args, store) {
      if (typeof args.task !== "string" || !args.task.trim()) {
        throw new Error("ERR_TOOL_INVALID_ARGS: 'task' must be a non-empty string");
      }
      const parentId =
        typeof args.parentSessionId === "string" && args.parentSessionId.trim()
          ? args.parentSessionId.trim()
          : "session-main";
      const parentSession =
        agentManager.getSession(parentId) ?? agentManager.listSessions()[0];
      const childId =
        typeof args.sessionId === "string" && args.sessionId.trim()
          ? args.sessionId.trim()
          : `${parentId}:sub-${Date.now()}`;
      const allowedTools = Array.isArray(args.allowedTools)
        ? args.allowedTools.filter((t): t is string => typeof t === "string")
        : [
            "workspace.read_file",
            "workspace.list_files",
            "workspace.write_file",
            "workspace.inspect_image",
          ];
      const baseModel = parentSession?.model ?? {
        providerId: "veles-demo",
        baseUrl: "local://demo-comet",
        model: "comet-counter-v1",
      };
      const childModel =
        typeof args.model === "string" && args.model.trim()
          ? { ...baseModel, model: args.model.trim() }
          : { ...baseModel };

      await agentManager.createSession({
        id: childId,
        parentSessionId: parentId,
        workspaceId: store.getActiveWorkspaceId(),
        model: childModel,
        allowedTools,
        status: "idle",
      });
      const summary = await agentManager.run(childId, args.task.trim());
      return {
        outputText: JSON.stringify({
          childSessionId: childId,
          parentSessionId: parentId,
          status: agentManager.getSession(childId)?.status ?? "completed",
          summary,
        }),
      };
    },
  };
}

export function createDefaultWorkspaceTools(): RegisteredBrowserTool[] {
  return [
    readWorkspaceFileTool,
    listWorkspaceFilesTool,
    writeWorkspaceFileTool,
    deleteWorkspaceFileTool,
    inspectWorkspaceImageTool,
  ];
}

export class BrowserToolRegistry implements ToolExecutionAdapter {
  public readonly currentGatewayInstanceId: GatewayInstanceId =
    LOCAL_BROWSER_INSTANCE_ID;
  private readonly store: WorkspaceKernelStore;
  private readonly tools = new Map<string, RegisteredBrowserTool>();
  private readonly fallbackGateway: ToolExecutionAdapter | null;

  constructor(
    store: WorkspaceKernelStore,
    customTools: readonly RegisteredBrowserTool[] = createDefaultWorkspaceTools(),
    fallbackGateway: ToolExecutionAdapter | null = null,
  ) {
    this.store = store;
    this.fallbackGateway = fallbackGateway;
    for (const tool of customTools) {
      this.registerTool(tool);
    }
  }

  public registerTool(tool: RegisteredBrowserTool): void {
    if (!tool.spec.name.trim()) {
      throw new Error("ERR_TOOL_INVALID_NAME: Tool name cannot be empty");
    }
    this.tools.set(tool.spec.name, tool);
  }

  public getToolDefinitions(): ToolDefinitionSpec[] {
    return Array.from(this.tools.values()).map((t) => t.spec);
  }

  public getEffectClass(toolName: string): ToolEffectClass {
    return this.tools.get(toolName)?.spec.effectClass ?? "non_idempotent";
  }

  public async executeTool(
    request: ToolExecutionRequest,
  ): Promise<ToolExecutionOutcome> {
    if (request.signal?.aborted) {
      throw new Error("ERR_TOOL_ABORTED: Tool execution cancelled before start");
    }
    const localTool = this.tools.get(request.toolName);
    if (!localTool) {
      if (this.fallbackGateway) {
        return this.fallbackGateway.executeTool(request);
      }
      throw new Error(`ERR_TOOL_NOT_REGISTERED: ${request.toolName}`);
    }

    const result = await localTool.handler(
      request.args,
      this.store,
      request.signal,
    );
    return {
      gatewayInstanceId: this.currentGatewayInstanceId,
      outputText: result.outputText,
      fileUpdates: result.fileUpdates,
    };
  }

  public async queryOperationStatus(
    operationId: OperationId,
    gatewayInstanceId: GatewayInstanceId,
  ): Promise<{ readonly completed: boolean; readonly outcome?: ToolExecutionOutcome }> {
    if (!this.fallbackGateway?.queryOperationStatus) {
      return { completed: false };
    }
    return this.fallbackGateway.queryOperationStatus(
      operationId,
      gatewayInstanceId,
    );
  }
}