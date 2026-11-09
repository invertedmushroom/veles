import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  OpenAICompatibleAdapter,
  type FetchLike,
  type InferenceAdapter,
  type ProviderModelConfig,
} from "../src/inference/openai-compatible.ts";
import { AgentManager } from "../src/kernel/agent-session.ts";
import {
  ContentAddressedBlobStore,
  InMemoryBlobBackend,
} from "../src/kernel/blobs.ts";
import {
  InMemoryJournalBackend,
  WorkspaceKernelStore,
} from "../src/kernel/journal.ts";
import { InMemoryLockProvider } from "../src/kernel/lock.ts";
import { AgentKernelRuntime } from "../src/kernel/runtime.ts";
import {
  BrowserToolRegistry,
  createSubagentDelegationTool,
} from "../src/kernel/tools.ts";

const TEST_MODEL_CONFIG: ProviderModelConfig = {
  providerId: "openai",
  baseUrl: "https://api.example.test/v1",
  model: "gpt-4o",
};

async function createTestWorkspace(id = "ws-mm-sub") {
  const locks = new InMemoryLockProvider();
  const lease = await locks.acquireWorkspaceLease(id, "worker-mm");
  const journalBackend = new InMemoryJournalBackend();
  const blobBackend = new InMemoryBlobBackend();
  const store = new WorkspaceKernelStore(
    journalBackend,
    new ContentAddressedBlobStore(blobBackend),
    lease,
    locks,
  );
  await store.initWorkspace("Multimodal & Subagent Workspace");
  return { store, journalBackend, blobBackend };
}

describe("Multimodal Vision (workspace.inspect_image), Subagent Delegation (agent.delegate), & Gateway Tool Catalog", () => {
  it("workspace.inspect_image loads OPFS PNG/SVG into multimodal image_url content parts for vision LLMs", async () => {
    const { store } = await createTestWorkspace("ws-vision");
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await store.writeWorkspaceFile("assets/horse.png", pngBytes);

    const tools = new BrowserToolRegistry(store);
    const capturedWireBodies: Array<Record<string, unknown>> = [];
    let callCount = 0;

    const fakeFetch: FetchLike = async (_url, init) => {
      callCount += 1;
      capturedWireBodies.push(JSON.parse(init.body) as Record<string, unknown>);
      const encoder = new TextEncoder();
      const ssePayload =
        callCount === 1
          ? 'data: {"choices":[{"delta":{"content":"Inspecting horse.png...","tool_calls":[{"index":0,"id":"call_img_1","function":{"name":"workspace__inspect_image","arguments":"{\\"path\\":\\"assets/horse.png\\"}"}}]},"finish_reason":"tool_calls"}]}\n\ndata: [DONE]\n\n'
          : 'data: {"choices":[{"delta":{"content":"The image shows a horse sprite."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
      return {
        ok: true,
        status: 200,
        body: new ReadableStream<Uint8Array>({
          start(ctrl) {
            ctrl.enqueue(encoder.encode(ssePayload));
            ctrl.close();
          },
        }),
      };
    };

    const adapter = new OpenAICompatibleAdapter(fakeFetch);
    const runtime = new AgentKernelRuntime(
      store,
      adapter,
      tools,
      tools.getToolDefinitions(),
      { multiTurnWorkspaceContext: true },
    );

    const state = await runtime.startRun(
      "run-vision-1",
      "Take assets/horse.png in our workspace and describe it",
      TEST_MODEL_CONFIG,
    );
    assert.equal(state, "completed");
    assert.equal(capturedWireBodies.length, 2);

    // Verify Turn 2 wire request contains a multimodal user message with type: "image_url"
    const turn2Messages = capturedWireBodies[1]!.messages as Array<
      Record<string, unknown>
    >;
    const visionMsg = turn2Messages.find((m) => Array.isArray(m.content));
    assert.ok(visionMsg, "Expected multimodal content array in Turn 2 wire payload");
    assert.equal(visionMsg.role, "user");
    const parts = visionMsg.content as Array<Record<string, unknown>>;
    const imagePart = parts.find((p) => p.type === "image_url") as
      | { image_url?: { url?: string } }
      | undefined;
    assert.ok(imagePart?.image_url?.url?.startsWith("data:image/png;base64,"));
  });

  it("agent.delegate spawns an isolated child AgentSession with custom model & scoped tools without deadlocking parent", async () => {
    const { store } = await createTestWorkspace("ws-delegate");
    const tools = new BrowserToolRegistry(store);

    const observedModels: string[] = [];
    const inference: InferenceAdapter = {
      async *streamChat(req) {
        observedModels.push(`${req.config.providerId}:${req.config.model}`);
        const lastMsg = req.messages[req.messages.length - 1];

        // 1. Parent turn 1: delegates physics implementation to child subagent
        if (
          req.config.model === "gpt-4o" &&
          lastMsg?.role === "user" &&
          lastMsg.content.includes("Build Mario game")
        ) {
          yield {
            providerId: req.config.providerId,
            model: req.config.model,
            deltaText: "Delegating physics script to specialist...",
            toolCalls: [
              {
                id: "call_del_sub_1",
                name: "agent.delegate",
                argumentsJson: JSON.stringify({
                  role: "physics-coder",
                  task: "Write preview/script.js with jump=42",
                  model: "qwen2.5-coder:7b",
                  providerId: "ollama",
                  allowedTools: ["workspace.write_file", "agent.delegate"],
                }),
              },
            ],
            usage: null,
            finishReason: "tool_calls",
          };
          return;
        }

        // 2. Child session turn 1: verifies agent.delegate was stripped from its tools, writes file
        if (req.config.model === "qwen2.5-coder:7b") {
          const childToolNames = (req.tools ?? []).map((t) => t.name);
          assert.equal(
            childToolNames.includes("agent.delegate"),
            false,
            "Child session must not receive agent.delegate (recursion guard)",
          );
          if (lastMsg?.role === "user") {
            yield {
              providerId: req.config.providerId,
              model: req.config.model,
              deltaText: "Child writing preview/script.js...",
              toolCalls: [
                {
                  id: "call_child_write",
                  name: "workspace.write_file",
                  argumentsJson: JSON.stringify({
                    path: "preview/script.js",
                    content: "window.jumpVelocity = 42;",
                  }),
                },
              ],
              usage: null,
              finishReason: "tool_calls",
            };
            return;
          }
          yield {
            providerId: req.config.providerId,
            model: req.config.model,
            deltaText: "Physics module written to preview/script.js.",
            toolCalls: [],
            usage: null,
            finishReason: "stop",
          };
          return;
        }

        // 3. Parent turn 2: receives child summary and finishes
        yield {
          providerId: req.config.providerId,
          model: req.config.model,
          deltaText: "Parent verified child completion!",
          toolCalls: [],
          usage: null,
          finishReason: "stop",
        };
      },
    };

    const runtime = new AgentKernelRuntime(
      store,
      inference,
      tools,
      tools.getToolDefinitions(),
      { multiTurnWorkspaceContext: true },
    );
    const manager = new AgentManager(store, runtime);
    const delegateTool = createSubagentDelegationTool(manager);
    tools.registerTool(delegateTool);
    runtime.registerToolDefinition(delegateTool.spec);

    await manager.createSession({
      id: "session-main",
      workspaceId: "ws-delegate",
      model: TEST_MODEL_CONFIG,
      allowedTools: [],
      status: "idle",
    });

    const finalReply = await manager.run("session-main", "Build Mario game");
    assert.equal(finalReply, "Parent verified child completion!");
    assert.equal(
      await store.readFileText("preview/script.js"),
      "window.jumpVelocity = 42;",
    );
    assert.deepEqual(observedModels, [
      "openai:gpt-4o",
      "ollama:qwen2.5-coder:7b",
      "ollama:qwen2.5-coder:7b",
      "openai:gpt-4o",
    ]);

    // Verify child session was recorded with parentSessionId = "session-main"
    const allSessions = manager.listSessions();
    const childSession = allSessions.find((s) => s.id.startsWith("sub-physics-coder-"));
    assert.ok(childSession);
    assert.equal(childSession.parentSessionId, "session-main");
    assert.equal(childSession.status, "completed");

    // Verify BrowserToolRegistry merges discovered gateway tool specs without overwriting local tools
    tools.registerGatewayToolSpecs([
      {
        name: "image.transform_flux",
        description: "Transform workspace image using Flux 4B LoRA on gateway",
        effectClass: "idempotent_write",
      },
    ]);
    assert.equal(
      tools.getToolDefinitions().some((t) => t.name === "image.transform_flux"),
      true,
    );
  });
});

