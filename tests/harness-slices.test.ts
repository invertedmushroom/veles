import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
    InferenceAdapter,
    NormalizedStreamChunk,
    ProviderModelConfig,
} from "../src/inference/openai-compatible.ts";
import {
    ContentAddressedBlobStore,
    InMemoryBlobBackend,
} from "../src/kernel/blobs.ts";
import { VelesHarnessRouter } from "../src/kernel/harness-router.ts";
import {
    InMemoryJournalBackend,
    WorkspaceKernelStore,
} from "../src/kernel/journal.ts";
import { InMemoryLockProvider } from "../src/kernel/lock.ts";
import { AgentKernelRuntime, ContextBuilder } from "../src/kernel/runtime.ts";
import { BrowserToolRegistry } from "../src/kernel/tools.ts";
import {
    PreviewSandboxHost,
    type MessageEventLike,
    type PreviewRuntimeDiagnostic,
    type SandboxEnvironmentLike,
    type SandboxIframeLike,
} from "../src/ui/preview-sandbox.ts";

const TEST_CONFIG: ProviderModelConfig = {
    providerId: "openai",
    baseUrl: "https://api.example.test/v1",
    model: "gpt-4o",
};

async function createSliceWorkspace(id = "ws-slice") {
    const locks = new InMemoryLockProvider();
    const lease = await locks.acquireWorkspaceLease(id, "worker-slice");
    const journalBackend = new InMemoryJournalBackend();
    const blobBackend = new InMemoryBlobBackend();
    const store = new WorkspaceKernelStore(
        journalBackend,
        new ContentAddressedBlobStore(blobBackend),
        lease,
        locks,
    );
    await store.initWorkspace("Slice Test Workspace");
    return { store, journalBackend, blobBackend };
}

describe("Veles In-Browser Agent Harness (Multi-Tool Batching, sha256 Drift, Specialist Router, & Fenced Preview)", () => {
    it("executes multiple toolCalls in a single assistant turn and pauses/resumes cleanly if a mid-batch call requires approval", async () => {
        const { store } = await createSliceWorkspace("ws-batch-tools");
        await store.writeWorkspaceFile("obsolete.txt", "delete me");
        const tools = new BrowserToolRegistry(store);
        let llmRounds = 0;

        const inference: InferenceAdapter = {
            async *streamChat(req) {
                llmRounds += 1;
                if (llmRounds === 1) {
                    // Single assistant turn emits 3 tool calls: write HTML, delete obsolete.txt (requiresApproval!), write JS
                    yield {
                        providerId: req.config.providerId,
                        model: req.config.model,
                        deltaText: "Scaffolding multi-file Mario game in one turn...",
                        toolCalls: [
                            {
                                id: "call_1_html",
                                name: "workspace.write_file",
                                argumentsJson: JSON.stringify({
                                    path: "preview/index.html",
                                    content: "<!doctype html><canvas></canvas>",
                                }),
                            },
                            {
                                id: "call_2_del",
                                name: "workspace.delete_file",
                                argumentsJson: JSON.stringify({ path: "obsolete.txt" }),
                            },
                            {
                                id: "call_3_js",
                                name: "workspace.write_file",
                                argumentsJson: JSON.stringify({
                                    path: "preview/script.js",
                                    content: "console.log('mario');",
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
                    deltaText: "All 3 files processed!",
                    toolCalls: [],
                    usage: { promptTokens: 50, completionTokens: 12, totalTokens: 62 },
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

        // Start run: Call 1 executes, Call 2 pauses at awaiting_approval, Call 3 is queued in remainingToolCalls
        const paused = await runtime.startRun(
            "run-batch-1",
            "Create Mario game and remove obsolete.txt",
            TEST_CONFIG,
        );
        assert.equal(paused, "awaiting_approval");
        assert.equal(llmRounds, 1);
        assert.deepEqual(await store.listFiles(), ["obsolete.txt", "preview/index.html"]);

        // Approve Call 2 -> deletes obsolete.txt AND automatically executes queued Call 3 (preview/script.js) before Round 2!
        const finalState = await runtime.resolveApproval("run-batch-1", true);
        assert.equal(finalState, "completed");
        assert.equal(llmRounds, 2);
        assert.deepEqual(await store.listFiles(), [
            "preview/index.html",
            "preview/script.js",
        ]);

        // Verify RunCompleted recorded usage and durationMs telemetry
        const journal = await store.getJournal();
        const completedRec = journal[journal.length - 1]!;
        assert.equal(completedRec.type, "RunCompleted");
        assert.equal(typeof completedRec.payload.durationMs, "number");
        assert.deepEqual(completedRec.payload.usage, {
            promptTokens: 50,
            completionTokens: 12,
            totalTokens: 62,
        });
    });

    it("annotates prior tool results with [DRIFT NOTE] when a file is modified externally in OPFS and injects Specialist capsules", async () => {
        const { store } = await createSliceWorkspace("ws-drift");
        const tools = new BrowserToolRegistry(store);
        const observedSystemPrompts: string[] = [];
        const observedToolOutputs: string[] = [];

        let turn = 0;
        const inference: InferenceAdapter = {
            async *streamChat(req) {
                turn += 1;
                const sysMsg = req.messages.find((m) => m.role === "system");
                if (sysMsg) observedSystemPrompts.push(sysMsg.content);
                for (const m of req.messages) {
                    if (m.role === "tool") observedToolOutputs.push(m.content);
                }

                if (turn === 1) {
                    yield {
                        providerId: req.config.providerId,
                        model: req.config.model,
                        deltaText: "Writing initial script...",
                        toolCalls: [
                            {
                                id: "call_init_js",
                                name: "workspace.write_file",
                                argumentsJson: JSON.stringify({
                                    path: "preview/script.js",
                                    content: "const jump = 10;",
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
                    deltaText: "Done.",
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

        // Run 1: Agent writes preview/script.js ("const jump = 10;")
        await runtime.startRun(
            "run-drift-1",
            "Build a Mario canvas platformer game in preview/script.js",
            TEST_CONFIG,
        );
        assert.ok(
            observedSystemPrompts[0]?.includes("[Specialist: HTML5 Canvas & Game Builder]"),
            "Expected Layer 2 Canvas Game specialist capsule in system prompt",
        );

        // External modification in OPFS (e.g. user upload or another chat session modifies preview/script.js)
        await store.writeWorkspaceFile("preview/script.js", "const jump = 999;");

        // Run 2: ContextBuilder detects that preview/script.js sha256 changed since Run 1's ToolResultCommitted
        const journal = await store.getJournal();
        const liveTree = await store.getFileTree();
        const messagesForRun2 = ContextBuilder.buildMessages(journal, {
            fileTree: liveTree,
            hotRunWindow: 2,
        });
        const toolMsg = messagesForRun2.find((m) => m.role === "tool");
        assert.ok(toolMsg);
        assert.match(
            toolMsg.content,
            /\[DRIFT NOTE: 'preview\/script\.js' has changed in OPFS since this turn/,
        );
    });

    it("preserves elapsed time and cumulative usage across approval pauses and runtime restarts", async (t) => {
        t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
        const { store } = await createSliceWorkspace("ws-approval-telemetry");
        const tools = new BrowserToolRegistry(store);
        let round = 0;
        const inference: InferenceAdapter = {
            async *streamChat(req) {
                round += 1;
                t.mock.timers.tick(100);
                const chunk: NormalizedStreamChunk = {
                    providerId: req.config.providerId,
                    model: req.config.model,
                    deltaText: "",
                    toolCalls: round < 3 ? [{
                        id: `delete-${round}`,
                        name: "workspace.delete_file",
                        argumentsJson: JSON.stringify({ path: `unused-${round}.txt` }),
                    }] : [],
                    usage: { promptTokens: round * 10, completionTokens: round, totalTokens: round * 11 },
                    finishReason: round < 3 ? "tool_calls" : "stop",
                };
                // Repeated cumulative usage chunks count once per request.
                yield chunk;
                yield { ...chunk, deltaText: "Done." };
            },
        };
        const createRuntime = () => new AgentKernelRuntime(
            store, inference, tools, tools.getToolDefinitions(),
        );
        assert.equal(await createRuntime().startRun("run-metrics", "Clean unused files", TEST_CONFIG), "awaiting_approval");
        t.mock.timers.tick(300);
        assert.equal(await createRuntime().resolveApproval("run-metrics", true), "awaiting_approval");
        t.mock.timers.tick(500);
        assert.equal(await createRuntime().resolveApproval("run-metrics", false), "completed");
        const completed = (await store.getJournal()).at(-1)!;
        assert.equal(completed.payload.durationMs, 1_100);
        assert.deepEqual(completed.payload.usage, { promptTokens: 60, completionTokens: 6, totalTokens: 66 });
    });

    it("enforces the classifier deadline even when cancellation is ignored", async () => {
        let classifierSignal: AbortSignal | undefined;
        const router = new VelesHarnessRouter(undefined, async (_prompt, _paths, _profiles, signal) => {
            classifierSignal = signal;
            return new Promise(() => {});
        }, 10);
        let watchdog: ReturnType<typeof setTimeout> | undefined;
        try {
            const result = await Promise.race([
                router.routeWithOptionalClassifier("Fix TypeError", []),
                new Promise<never>((_resolve, reject) => {
                    watchdog = setTimeout(() => reject(new Error("Classifier deadline was not enforced")), 200);
                }),
            ]);
            assert.equal(result.source, "tier0_deterministic");
            assert.equal(result.profiles[0]?.id, "preview-debugger");
            assert.equal(classifierSignal?.aborted, true);
        } finally {
            clearTimeout(watchdog);
        }
    });

    it("VelesHarnessRouter falls back deterministically to Tier-0 when optional classifier returns undecided or times out", async () => {
        const timeoutRouter = new VelesHarnessRouter(
            undefined,
            async (_prompt, _paths, _profiles, signal) => {
                await new Promise((resolve) => setTimeout(resolve, 100));
                if (signal.aborted) throw new Error("Classifier timed out");
                return { status: "undecided", reason: "low_confidence" };
            },
            20,
        );

        const res = await timeoutRouter.routeWithOptionalClassifier(
            "Fix TypeError in preview/index.html",
            ["preview/index.html"],
        );
        assert.equal(res.source, "tier0_deterministic");
        assert.equal(res.profiles[0]?.id, "preview-debugger");

        const undecidedRouter = new VelesHarnessRouter(undefined, async () => ({
            status: "undecided", reason: "low_confidence",
        }));
        assert.equal((await undecidedRouter.routeWithOptionalClassifier("Fix error", [])).source, "tier0_deterministic");
        const matchedRouter = new VelesHarnessRouter(undefined, async () => ({
            status: "matched", specialistIds: ["svg-multimodal-designer"],
        }));
        assert.equal((await matchedRouter.routeWithOptionalClassifier("Fix error", [])).profiles[0]?.id, "svg-multimodal-designer");
        const rejectedRouter = new VelesHarnessRouter(undefined, async () => {
            throw new Error("network unavailable");
        });
        assert.equal((await rejectedRouter.routeWithOptionalClassifier("Fix error", [])).source, "tier0_deterministic");
    });

    it("PreviewSandboxHost fences diagnostics by both (generation, workspaceSeq) so stale errors are ignored", () => {
        let listener = null as ((ev: MessageEventLike) => void) | null;
        const contentWindow = { postMessage() { } };
        const env: SandboxEnvironmentLike = {
            createIframe(): SandboxIframeLike {
                return {
                    sandbox: "",
                    srcdoc: "",
                    contentWindow,
                    remove() { },
                };
            },
            addMessageListener(h) {
                listener = h;
                return () => {
                    listener = null;
                };
            },
        };

        const received: PreviewRuntimeDiagnostic[] = [];
        const host = new PreviewSandboxHost(env, (d) => received.push(d));
        const gen = host.mountPreview({
            entryHtml: "<!doctype html><script src='script.js'></script>",
            entryPath: "preview/index.html",
            workspaceSeq: 12,
            files: { "preview/script.js": "throw new Error('boom');" },
        });
        assert.equal(gen, 1);

        // Diagnostic from stale workspaceSeq (#11 !== #12) is rejected
        listener?.({
            source: contentWindow,
            origin: "null",
            data: {
                channel: "veles:preview",
                generation: 1,
                workspaceSeq: 11,
                type: "preview_error",
                message: "Stale error from seq 11",
            },
        });
        assert.equal(received.length, 0);

        // Diagnostic from current (generation=1, workspaceSeq=12) is accepted
        listener?.({
            source: contentWindow,
            origin: "null",
            data: {
                channel: "veles:preview",
                generation: 1,
                workspaceSeq: 12,
                type: "preview_error",
                message: "Active error at seq 12",
            },
        });
        assert.equal(received.length, 1);
        assert.equal(received[0]?.workspaceSeq, 12);
        host.dispose();
    });
});
