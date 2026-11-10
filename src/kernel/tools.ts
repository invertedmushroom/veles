/**
 * @module SYS-KERNEL/tools
 * Effect-classified browser tool registry, local OPFS workspace tools,
 * multimodal image inspection (`workspace.inspect_image`), and parent-to-child
 * subagent session delegation (`agent.delegate`).
 * Enforces runtime input validation, relative path confinement (Scenario 8),
 * and atomic staging so failed tools never corrupt committed workspace state.
 * Cyclomatic complexity V(G) <= 10 per function.
 */
import type {
  ProviderModelConfig,
  ToolDefinitionSpec,
} from "../inference/openai-compatible.ts";
import type {
  GatewayInstanceId,
  ImageServiceMode,
  OperationId,
  ServiceCapabilitiesConfigSpec,
  ToolEffectClass,
  WebSearchServiceMode,
} from "../protocol/types.ts";
import type { AgentManager, AgentSession } from "./agent-session.ts";
import { base64ToBytes } from "./blobs.ts";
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
  readonly imageDataUrls?: readonly string[];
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

const inspectWorkspaceImageTool: RegisteredBrowserTool = {
  spec: {
    name: "workspace.inspect_image",
    description:
      "Load an image (.png, .jpg, .webp, .gif, .svg) from the browser workspace into multimodal vision context so you can see and describe or analyze it.",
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
    const rawOrDataUrl = await store.readFileTextOrDataUrl(safePath);
    const isSvg =
      safePath.toLowerCase().endsWith(".svg") ||
      rawOrDataUrl.trim().startsWith("<svg");
    const dataUrl = rawOrDataUrl.startsWith("data:image/")
      ? rawOrDataUrl
      : isSvg
        ? `data:image/svg+xml;utf8,${encodeURIComponent(rawOrDataUrl)}`
        : null;
    if (!dataUrl) {
      throw new Error(
        `ERR_NOT_AN_IMAGE: '${safePath}' is not a supported image artifact`,
      );
    }
    return {
      outputText: `Loaded image '${safePath}' into multimodal vision context (${dataUrl.length} chars).`,
      imageDataUrls: [dataUrl],
    };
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

export interface SubagentDelegationOptions {
  readonly parentSessionId?: string;
  readonly defaultModelProvider?: () => ProviderModelConfig;
}

const DEFAULT_CHILD_TOOLS: readonly string[] = [
  "workspace.read_file",
  "workspace.list_files",
  "workspace.write_file",
  "workspace.run_script",
  "workspace.inspect_image",
  "image.generate",
  "image.transform",
  "web.search",
  "web.fetch_url",
];

function nonEmptyString(val: unknown): string | null {
  return typeof val === "string" && val.trim().length > 0 ? val.trim() : null;
}

function isSameOriginBaseUrl(baseUrl: string, candidateUrl: string): boolean {
  if (baseUrl === candidateUrl) return true;
  try {
    return new URL(baseUrl).origin === new URL(candidateUrl).origin;
  } catch {
    return baseUrl.startsWith("/") && candidateUrl.startsWith("/");
  }
}

function resolveChildModelConfig(
  args: Record<string, unknown>,
  baseModel: ProviderModelConfig,
): ProviderModelConfig {
  const nextBaseUrl = nonEmptyString(args.baseUrl) ?? baseModel.baseUrl;
  const keepApiKey = isSameOriginBaseUrl(baseModel.baseUrl, nextBaseUrl);
  return {
    providerId: nonEmptyString(args.providerId) ?? baseModel.providerId,
    baseUrl: nextBaseUrl,
    model: nonEmptyString(args.model) ?? baseModel.model,
    apiKey: keepApiKey ? baseModel.apiKey : undefined,
  };
}

function normalizeRequestedToolName(rawName: string): string {
  return rawName.trim().replace(/^functions\./, "").replaceAll("__", ".");
}

function resolveSafeChildTools(
  args: Record<string, unknown>,
  parentSession?: AgentSession,
): string[] {
  const requested = Array.isArray(args.allowedTools)
    ? args.allowedTools
        .filter((t): t is string => typeof t === "string")
        .map(normalizeRequestedToolName)
    : DEFAULT_CHILD_TOOLS;
  const withoutDelegation = requested.filter(
    (t) => t !== "agent.delegate" && t !== "agent.spawn",
  );
  const ceiling = parentSession?.delegatableTools
    ? parentSession.delegatableTools
    : parentSession?.allowedTools && parentSession.allowedTools.length > 0
      ? parentSession.allowedTools
      : null;
  return ceiling
    ? withoutDelegation.filter((t) => ceiling.includes(t))
    : withoutDelegation;
}

export interface ImageGenerationProvider {
  generateOrTransform(params: {
    readonly prompt: string;
    readonly sourceDataUrl?: string;
    readonly style?: string;
    readonly signal?: AbortSignal;
  }): Promise<{
    readonly content: Uint8Array | string;
    readonly dataUrl: string;
    readonly diagnostics?: string;
  }>;
}

function buildDeterministicSvgArtwork(prompt: string, style = "sprite"): string {
  const cleanPrompt = prompt
    .replace(/[<>&"']/g, "")
    .slice(0, 72);
  let hash = 2166136261;
  for (let i = 0; i < prompt.length; i++) {
    hash = Math.imul(hash ^ prompt.charCodeAt(i), 16777619) >>> 0;
  }
  const hueA = hash % 360;
  const hueB = (hash >> 8) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="hsl(${hueA}, 65%, 24%)" />
      <stop offset="100%" stop-color="hsl(${hueB}, 70%, 14%)" />
    </linearGradient>
  </defs>
  <rect width="256" height="256" rx="18" fill="url(#bg)" />
  <circle cx="128" cy="112" r="54" fill="hsl(${(hueA + 140) % 360}, 75%, 60%)" opacity="0.9" />
  <text x="128" y="212" text-anchor="middle" fill="#eef6f5" font-family="system-ui,sans-serif" font-size="12" font-weight="600">${style}: ${cleanPrompt}</text>
</svg>`;
}

export const defaultLocalImageProvider: ImageGenerationProvider = {
  async generateOrTransform({ prompt, style }) {
    const svg = buildDeterministicSvgArtwork(prompt, style ?? "flux-lora");
    return {
      content: svg,
      dataUrl: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`,
    };
  },
};

async function extractOpenAIErrorDetail(
  resp: { readonly status: number; readonly text?: () => Promise<string> },
): Promise<string> {
  try {
    const raw = resp.text ? await resp.text() : "";
    const parsed = JSON.parse(raw) as {
      error?: { message?: string; code?: string };
    };
    const msg = parsed.error?.message ?? raw.slice(0, 140);
    return `HTTP ${resp.status} (${parsed.error?.code ?? "err"}): ${msg}`;
  } catch {
    return `HTTP ${resp.status}`;
  }
}

async function requestOpenAIImageB64(
  endpoint: string,
  apiKey: string,
  body: Record<string, unknown>,
  diagnostics: string[],
  label: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const resp = await globalThis.fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!resp.ok) {
    diagnostics.push(`${label}=${await extractOpenAIErrorDetail(resp)}`);
    return null;
  }
  const data = (await resp.json()) as {
    data?: Array<{ b64_json?: string }>;
  };
  const b64 = data.data?.[0]?.b64_json;
  return typeof b64 === "string" && b64.length > 0 ? b64 : null;
}

async function requestResponsesImageGenerationB64(
  baseUrl: string,
  apiKey: string,
  model: string,
  prompt: string,
  sourceDataUrl: string | undefined,
  diagnostics: string[],
  signal?: AbortSignal,
): Promise<string | null> {
  const isRasterSource =
    typeof sourceDataUrl === "string" &&
    /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(sourceDataUrl);
  const input = isRasterSource
    ? [
        {
          role: "user",
          content: [
            { type: "input_text", text: prompt },
            { type: "input_image", image_url: sourceDataUrl },
          ],
        },
      ]
    : prompt;
  const resp = await globalThis.fetch(`${baseUrl}/responses`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: model || "gpt-4o",
      tools: [{ type: "image_generation" }],
      input,
    }),
    signal,
  });
  if (!resp.ok) {
    diagnostics.push(`responses.image_generation=${await extractOpenAIErrorDetail(resp)}`);
    return null;
  }
  const data = (await resp.json()) as {
    output?: Array<{ type?: string; result?: string }>;
  };
  const call = (data.output ?? []).find(
    (item) => item.type === "image_generation_call" && typeof item.result === "string",
  );
  return call?.result ?? null;
}

function buildSourceVisionContent(
  instruction: string,
  sourceDataUrl?: string,
): unknown {
  if (!sourceDataUrl) return instruction;
  if (sourceDataUrl.startsWith("data:image/svg+xml;utf8,")) {
    const svg = decodeURIComponent(
      sourceDataUrl.slice("data:image/svg+xml;utf8,".length),
    );
    return `${instruction}\n\n[Source SVG]\n${svg}`;
  }
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(sourceDataUrl)) {
    return [
      { type: "text", text: instruction },
      { type: "image_url", image_url: { url: sourceDataUrl } },
    ];
  }
  return `${instruction}\n\n[Source]\n${sourceDataUrl.slice(0, 2000)}`;
}

async function synthesizeTransformPromptViaVision(
  baseUrl: string,
  apiKey: string,
  model: string,
  editPrompt: string,
  sourceDataUrl: string,
  signal?: AbortSignal,
): Promise<string> {
  try {
    const instruction =
      `Inspect the source image carefully. Write a vivid, detailed DALL-E 3 image generation prompt ` +
      `that preserves the exact subject, pose, composition, and background of the source image ` +
      `while applying this transformation: "${editPrompt}". Output ONLY the final prompt text.`;
    const resp = await globalThis.fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: model || "gpt-4o",
        messages: [
          {
            role: "user",
            content: buildSourceVisionContent(instruction, sourceDataUrl),
          },
        ],
      }),
      signal,
    });
    if (!resp.ok) return editPrompt;
    const data = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content?.trim();
    return text && text.length > 10 ? text : editPrompt;
  } catch {
    return editPrompt;
  }
}

async function requestChatSvgIllustration(
  baseUrl: string,
  apiKey: string,
  model: string,
  prompt: string,
  sourceDataUrl?: string,
  signal?: AbortSignal,
): Promise<string | null> {
  try {
    const instruction =
      `Create a detailed, rich, visually appealing standalone <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"> ` +
      `illustration for: "${prompt}". If a source image or SVG is attached, preserve its subject/scene and apply the requested transformation ` +
      `(such as changing colors, lighting, or details). Output ONLY raw <svg>...</svg> XML without markdown fences.`;
    const resp = await globalThis.fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: model || "gpt-4o",
        messages: [
          {
            role: "user",
            content: buildSourceVisionContent(instruction, sourceDataUrl),
          },
        ],
      }),
      signal,
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = data.choices?.[0]?.message?.content ?? "";
    const match = /<svg[\s\S]*<\/svg>/i.exec(raw);
    return match ? match[0] : null;
  } catch {
    return null;
  }
}

async function tryOpenAIRasterEndpoints(
  baseUrl: string,
  apiKey: string,
  model: string,
  effectivePrompt: string,
  sourceDataUrl: string | undefined,
  diagnostics: string[],
  imageMode: ImageServiceMode,
  signal?: AbortSignal,
): Promise<{ readonly b64: string; readonly via: string } | null> {
  if (imageMode === "openai-gpt-svg" || imageMode === "local-deterministic-svg") {
    return null;
  }
  const genUrl = `${baseUrl}/images/generations`;
  if (imageMode === "openai-auto" && sourceDataUrl) {
    const edited = await requestResponsesImageGenerationB64(
      baseUrl,
      apiKey,
      model,
      effectivePrompt,
      sourceDataUrl,
      diagnostics,
      signal,
    );
    if (edited) return { b64: edited, via: "openai:responses.image_generation(edit)" };
  }
  const dalle3 = await requestOpenAIImageB64(
    genUrl,
    apiKey,
    {
      model: "dall-e-3",
      prompt: effectivePrompt,
      n: 1,
      size: "1024x1024",
      response_format: "b64_json",
    },
    diagnostics,
    "dall-e-3",
    signal,
  );
  if (dalle3 || imageMode === "openai-dalle3") {
    return dalle3 ? { b64: dalle3, via: "openai:dall-e-3" } : null;
  }

  return tryOpenAIGptAndResponsesImage(
    baseUrl,
    genUrl,
    apiKey,
    model,
    effectivePrompt,
    sourceDataUrl,
    diagnostics,
    signal,
  );
}

async function tryOpenAIGptAndResponsesImage(
  baseUrl: string,
  genUrl: string,
  apiKey: string,
  model: string,
  effectivePrompt: string,
  sourceDataUrl: string | undefined,
  diagnostics: string[],
  signal?: AbortSignal,
): Promise<{ readonly b64: string; readonly via: string } | null> {
  const gptImg = await requestOpenAIImageB64(
    genUrl,
    apiKey,
    { model: "gpt-image-1", prompt: effectivePrompt, size: "1024x1024" },
    diagnostics,
    "gpt-image-1",
    signal,
  );
  if (gptImg) return { b64: gptImg, via: "openai:gpt-image-1" };

  if (!sourceDataUrl) {
    const respImg = await requestResponsesImageGenerationB64(
      baseUrl,
      apiKey,
      model,
      effectivePrompt,
      undefined,
      diagnostics,
      signal,
    );
    if (respImg) return { b64: respImg, via: "openai:responses.image_generation" };
  }
  return null;
}

function canUseRemoteImageProvider(
  cfg: ProviderModelConfig | undefined,
  imageMode: ImageServiceMode,
): cfg is ProviderModelConfig & { readonly apiKey: string } {
  return (
    imageMode !== "local-deterministic-svg" &&
    Boolean(cfg?.apiKey) &&
    cfg?.providerId !== "veles-demo" &&
    typeof globalThis.fetch === "function"
  );
}

export function createOpenAIImageProvider(
  modelConfigProvider?: () => ProviderModelConfig | undefined,
  fallback: ImageGenerationProvider = defaultLocalImageProvider,
  imageModeProvider?: () => ImageServiceMode,
): ImageGenerationProvider {
  return {
    async generateOrTransform(params) {
      const cfg = modelConfigProvider?.();
      const imageMode = imageModeProvider?.() ?? "openai-auto";
      if (!canUseRemoteImageProvider(cfg, imageMode)) {
        return fallback.generateOrTransform(params);
      }
      const baseUrl = cfg.baseUrl.replace(/\/+$/, "");
      const diagnostics: string[] = [];
      try {
        const basePrompt = `${params.prompt} (${params.style ?? "game-asset"})`;
        const effectivePrompt = params.sourceDataUrl
          ? await synthesizeTransformPromptViaVision(
              baseUrl,
              cfg.apiKey,
              cfg.model,
              basePrompt,
              params.sourceDataUrl,
              params.signal,
            )
          : basePrompt;

        const raster = await tryOpenAIRasterEndpoints(
          baseUrl,
          cfg.apiKey,
          cfg.model,
          effectivePrompt,
          params.sourceDataUrl,
          diagnostics,
          imageMode,
          params.signal,
        );
        if (raster) {
          return {
            content: base64ToBytes(raster.b64),
            dataUrl: `data:image/png;base64,${raster.b64}`,
            diagnostics: `Generated raster PNG via ${raster.via}`,
          };
        }

        const llmSvg = await requestChatSvgIllustration(
          baseUrl,
          cfg.apiKey,
          cfg.model,
          effectivePrompt,
          params.sourceDataUrl,
          params.signal,
        );
        if (llmSvg) {
          return {
            content: llmSvg,
            dataUrl: `data:image/svg+xml;utf8,${encodeURIComponent(llmSvg)}`,
            diagnostics: `Fallback to GPT SVG illustration (${diagnostics.join(" | ")})`,
          };
        }
      } catch (err) {
        diagnostics.push(err instanceof Error ? err.message : String(err));
      }
      const local = await fallback.generateOrTransform(params);
      return {
        ...local,
        diagnostics:
          diagnostics.length > 0
            ? `Local SVG fallback (${diagnostics.join(" | ")})`
            : undefined,
      };
    },
  };
}

function extractResponsesOutputText(raw: unknown): string | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as {
    output_text?: unknown;
    output?: Array<{ content?: Array<{ text?: string }> }>;
  };
  if (typeof obj.output_text === "string" && obj.output_text.trim()) {
    return obj.output_text.trim();
  }
  const chunks: string[] = [];
  for (const item of obj.output ?? []) {
    for (const part of item.content ?? []) {
      if (typeof part.text === "string") chunks.push(part.text);
    }
  }
  return chunks.length > 0 ? chunks.join("\n").trim() : null;
}

function canUseRemoteWebSearch(
  cfg: ProviderModelConfig | undefined,
  mode: WebSearchServiceMode,
): cfg is ProviderModelConfig & { readonly apiKey: string } {
  return (
    mode === "openai-responses" &&
    Boolean(cfg?.apiKey) &&
    cfg?.providerId !== "veles-demo" &&
    typeof globalThis.fetch === "function"
  );
}

async function querySearxngSearch(
  searxngUrl: string,
  query: string,
  signal?: AbortSignal,
): Promise<string | null> {
  if (typeof globalThis.fetch !== "function" || !searxngUrl.trim()) {
    return null;
  }
  try {
    const base = searxngUrl.trim().replace(/\?.*$/, "");
    const url = `${base}?q=${encodeURIComponent(query)}&format=json`;
    const resp = await globalThis.fetch(url, { method: "GET", signal });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      results?: Array<{ title?: string; url?: string; content?: string }>;
    };
    const items = (data.results ?? []).slice(0, 5);
    if (items.length === 0) return null;
    return items
      .map(
        (r, i) =>
          `${i + 1}. ${r.title ?? "Result"} (${r.url ?? ""})\n   ${r.content ?? ""}`,
      )
      .join("\n\n");
  } catch {
    return null;
  }
}

export function createWebSearchTool(
  modelConfigProvider?: () => ProviderModelConfig | undefined,
  webSearchModeProvider?: () => WebSearchServiceMode,
  searxngUrlProvider?: () => string | undefined,
): RegisteredBrowserTool {
  return {
    spec: {
      name: "web.search",
      description:
        "Search the live web using OpenAI web_search_preview or SearXNG (uses the configured search service or returns an offline fallback summary).",
      effectClass: "pure_read",
      requiresApproval: false,
      parametersSchema: {
        type: "object",
        properties: {
          query: { type: "string" },
        },
        required: ["query"],
      },
    },
    async handler(args, _store, signal) {
      const query = nonEmptyString(args.query);
      if (!query) {
        throw new Error("ERR_WEB_SEARCH_EMPTY_QUERY: 'query' must be non-empty");
      }
      const cfg = modelConfigProvider?.();
      const mode = webSearchModeProvider?.() ?? "openai-responses";
      if (mode === "searxng") {
        const searxText = await querySearxngSearch(
          searxngUrlProvider?.() ?? "http://127.0.0.1:8080/search",
          query,
          signal,
        );
        if (searxText) return { outputText: searxText };
      }
      if (canUseRemoteWebSearch(cfg, mode)) {
        try {
          const endpoint = `${cfg.baseUrl.replace(/\/+$/, "")}/responses`;
          const resp = await globalThis.fetch(endpoint, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${cfg.apiKey}`,
            },
            body: JSON.stringify({
              model: cfg.model || "gpt-4o-mini",
              tools: [{ type: "web_search_preview" }],
              input: query,
            }),
            signal,
          });
          if (resp.ok) {
            const text = extractResponsesOutputText(await resp.json());
            if (text) return { outputText: text };
          }
        } catch {
          // Fall back to offline summary below
        }
      }
      return {
        outputText: `[Offline Web Search Fallback] Query: "${query}". Configure OpenAI or SearXNG in ⚙️ Services to run live web search queries.`,
      };
    },
  };
}

function assertPublicFetchUrl(rawUrl: unknown): string {
  const str = nonEmptyString(rawUrl);
  if (!str) {
    throw new Error("ERR_FETCH_URL_REQUIRED: 'url' must be a non-empty string");
  }
  const parsed = new URL(str);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("ERR_FETCH_UNSAFE_PROTOCOL: Only http/https URLs are allowed");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "0.0.0.0" ||
    host === "[::1]" ||
    host.startsWith("169.254.") ||
    host.startsWith("10.") ||
    host.startsWith("192.168.")
  ) {
    throw new Error(`ERR_FETCH_PRIVATE_HOST_BLOCKED: Host '${host}' is not permitted`);
  }
  return parsed.toString();
}

export function normalizePublicFetchUrl(rawUrl: unknown): string {
  const safe = assertPublicFetchUrl(rawUrl);
  const ghBlobMatch =
    /^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/i.exec(safe);
  if (ghBlobMatch) {
    return `https://raw.githubusercontent.com/${ghBlobMatch[1]}/${ghBlobMatch[2]}/${ghBlobMatch[3]}`;
  }
  return safe;
}

async function fetchWithCorsFallback(
  safeUrl: string,
  signal?: AbortSignal,
): Promise<Response> {
  try {
    return await globalThis.fetch(safeUrl, { method: "GET", signal });
  } catch (err) {
    const browserOrigin = (globalThis as { location?: { origin?: string } })
      .location?.origin;
    if (!browserOrigin || signal?.aborted) {
      throw err;
    }
    const proxyUrl = `${browserOrigin}/api/proxy/fetch?url=${encodeURIComponent(safeUrl)}`;
    return globalThis.fetch(proxyUrl, { method: "GET", signal });
  }
}

const BINARY_EXT_RE =
  /\.(png|jpe?g|webp|gif|bmp|ico|pdf|zip|wasm|mp3|wav|ogg|mp4)(\?.*)?$/i;
const BINARY_MIME_RE =
  /^(image\/(?!svg\+xml)|audio\/|video\/|application\/(octet-stream|pdf|zip|wasm))/i;

function isBinaryFetchResource(
  resp: Response,
  url: string,
  saveToPath: string | null,
): boolean {
  const mime = resp.headers?.get?.("content-type")?.trim() ?? "";
  if (BINARY_MIME_RE.test(mime)) return true;
  return BINARY_EXT_RE.test(saveToPath ?? url);
}

async function handleBinaryFetchResponse(
  resp: Response,
  safeUrl: string,
  targetPath: string | null,
): Promise<{
  readonly outputText: string;
  readonly fileUpdates?: Readonly<Record<string, Uint8Array>>;
}> {
  const buf =
    typeof resp.arrayBuffer === "function"
      ? await resp.arrayBuffer()
      : new TextEncoder().encode(await resp.text()).buffer;
  const bytes = new Uint8Array(buf);
  if (!targetPath) {
    return {
      outputText: `Fetched binary resource from ${safeUrl} (${bytes.byteLength} bytes). Pass 'saveToPath' (e.g. 'assets/image.jpg') to save it into the workspace.`,
    };
  }
  return {
    outputText: `Fetched binary file from ${safeUrl} (${bytes.byteLength} bytes) and saved to '${targetPath}'.`,
    fileUpdates: { [targetPath]: bytes },
  };
}

function formatSavedTextFetchOutput(
  safeUrl: string,
  targetPath: string,
  fullText: string,
): string {
  if (fullText.length <= 1_800) {
    return fullText;
  }
  const lines = fullText.split(/\r?\n/);
  const preview = lines.slice(0, 20).join("\n").slice(0, 1_500);
  return (
    `Saved ${fullText.length} chars (${lines.length} lines) from ${safeUrl} to '${targetPath}'.\n` +
    `Preview (first ${Math.min(20, lines.length)} lines):\n${preview}`
  );
}

const fetchUrlWorkspaceTool: RegisteredBrowserTool = {
  spec: {
    name: "web.fetch_url",
    description:
      "Fetch a dataset (.csv, .json), text/documentation, or binary image (.png, .jpg, .webp, .gif, .svg) from a public HTTP/HTTPS URL (auto-normalizes GitHub /blob/ links to raw content) and optionally save it to `saveToPath` in OPFS.",
    effectClass: "pure_read",
    requiresApproval: false,
    parametersSchema: {
      type: "object",
      properties: {
        url: { type: "string" },
        saveToPath: { type: "string" },
      },
      required: ["url"],
    },
  },
  async handler(args, _store, signal) {
    const safeUrl = normalizePublicFetchUrl(args.url);
    const saveToRaw = nonEmptyString(args.saveToPath);
    const targetPath = saveToRaw ? assertSafeWorkspacePath(saveToRaw) : null;
    const resp = await fetchWithCorsFallback(safeUrl, signal);
    if (!resp.ok) {
      throw new Error(`ERR_FETCH_HTTP_${resp.status}: Failed to fetch ${safeUrl}`);
    }
    if (isBinaryFetchResource(resp, safeUrl, targetPath)) {
      return handleBinaryFetchResponse(resp, safeUrl, targetPath);
    }
    const rawText = await resp.text();
    const cleanedFull = rawText
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .slice(0, 500_000);
    if (targetPath) {
      return {
        outputText: formatSavedTextFetchOutput(safeUrl, targetPath, cleanedFull),
        fileUpdates: { [targetPath]: cleanedFull },
      };
    }
    return {
      outputText: cleanedFull.slice(0, 12_000),
    };
  },
};

async function loadWorkspaceTextMap(
  store: WorkspaceKernelStore,
): Promise<Record<string, string>> {
  const paths = await store.listFiles();
  const files: Record<string, string> = {};
  for (const p of paths) {
    try {
      files[p] = await store.readFileText(p);
    } catch {
      // Ignore binary blobs that are not UTF-8 text
    }
  }
  return files;
}

function formatScriptLogArgs(args: readonly unknown[]): string {
  return args
    .map((a) => (typeof a === "string" ? a : JSON.stringify(a)))
    .join(" ");
}

function formatScriptOutcomeText(logs: readonly string[], result: unknown): string {
  const parts: string[] = [];
  if (logs.length > 0) {
    parts.push(logs.join("\n"));
  }
  if (result !== undefined) {
    const serialized =
      typeof result === "string" ? result : JSON.stringify(result, null, 2);
    parts.push(serialized);
  }
  const combined = parts.join("\n").trim();
  return (combined || "Script completed (no output).").slice(0, 8_000);
}

const AsyncFunctionCtor = Object.getPrototypeOf(async function () {})
  .constructor as new (
  ...args: string[]
) => (...callArgs: unknown[]) => Promise<unknown>;

const runWorkspaceScriptTool: RegisteredBrowserTool = {
  spec: {
    name: "workspace.run_script",
    description:
      "Execute a JavaScript calculation or data-processing script against workspace files. Provides `files` (path -> text map), `readFile(path)`, `writeFile(path, data)`, and `console.log(...)`.",
    effectClass: "idempotent_write",
    requiresApproval: false,
    parametersSchema: {
      type: "object",
      properties: {
        code: { type: "string" },
        saveResultToPath: { type: "string" },
      },
      required: ["code"],
    },
  },
  async handler(args, store) {
    const code = nonEmptyString(args.code);
    if (!code) {
      throw new Error("ERR_SCRIPT_CODE_REQUIRED: 'code' must be a non-empty string");
    }
    const files = await loadWorkspaceTextMap(store);
    const stagedUpdates: Record<string, Uint8Array | string | null> = {};
    const logs: string[] = [];

    const readFile = (p: string): string => {
      const safe = assertSafeWorkspacePath(p);
      const val = files[safe];
      if (typeof val !== "string") {
        throw new Error(`ERR_FILE_NOT_FOUND: '${safe}'`);
      }
      return val;
    };
    const writeFile = (p: string, content: unknown): void => {
      const safe = assertSafeWorkspacePath(p);
      const text =
        typeof content === "string" ? content : JSON.stringify(content, null, 2);
      files[safe] = text;
      stagedUpdates[safe] = text;
    };
    const scriptConsole = {
      log: (...a: unknown[]) => logs.push(formatScriptLogArgs(a)),
      info: (...a: unknown[]) => logs.push(formatScriptLogArgs(a)),
      warn: (...a: unknown[]) => logs.push(formatScriptLogArgs(a)),
      error: (...a: unknown[]) => logs.push(formatScriptLogArgs(a)),
    };

    const fn = new AsyncFunctionCtor(
      "files",
      "readFile",
      "writeFile",
      "console",
      code,
    );
    const result = await fn(files, readFile, writeFile, scriptConsole);
    const saveResultRaw = nonEmptyString(args.saveResultToPath);
    if (saveResultRaw && result !== undefined) {
      writeFile(saveResultRaw, result);
    }
    return {
      outputText: formatScriptOutcomeText(logs, result),
      fileUpdates:
        Object.keys(stagedUpdates).length > 0 ? stagedUpdates : undefined,
    };
  },
};

export function createImageGenerationTools(
  provider: ImageGenerationProvider = defaultLocalImageProvider,
): RegisteredBrowserTool[] {
  const generateTool: RegisteredBrowserTool = {
    spec: {
      name: "image.generate",
      description:
        "Generate an image or game sprite from a text prompt and save it directly into the OPFS workspace (e.g. 'assets/sprite.svg' or 'assets/hero.png').",
      effectClass: "idempotent_write",
      requiresApproval: false,
      parametersSchema: {
        type: "object",
        properties: {
          outputPath: { type: "string" },
          prompt: { type: "string" },
          style: { type: "string" },
        },
        required: ["outputPath", "prompt"],
      },
    },
    async handler(args, _store, signal) {
      const outputPath = assertSafeWorkspacePath(args.outputPath ?? args.path);
      const prompt = nonEmptyString(args.prompt);
      if (!prompt) {
        throw new Error("ERR_IMAGE_PROMPT_REQUIRED: 'prompt' must be non-empty");
      }
      const style = nonEmptyString(args.style) ?? "game-asset";
      const generated = await provider.generateOrTransform({
        prompt,
        style,
        signal,
      });
      const diagNote = generated.diagnostics
        ? ` [${generated.diagnostics}]`
        : "";
      return {
        outputText: `Generated image '${outputPath}' from prompt "${prompt}" (${style}).${diagNote}`,
        fileUpdates: { [outputPath]: generated.content },
        imageDataUrls: [generated.dataUrl],
      };
    },
  };

  const transformTool: RegisteredBrowserTool = {
    spec: {
      name: "image.transform",
      description:
        "Transform an existing workspace image (e.g. 'assets/horse.png') using a prompt/style (such as changing colors, lighting, or details) and commit the new image to `outputPath` in OPFS.",
      effectClass: "idempotent_write",
      requiresApproval: false,
      parametersSchema: {
        type: "object",
        properties: {
          sourcePath: { type: "string" },
          outputPath: { type: "string" },
          prompt: { type: "string" },
          style: { type: "string" },
        },
        required: ["sourcePath", "outputPath", "prompt"],
      },
    },
    async handler(args, store, signal) {
      const sourcePath = assertSafeWorkspacePath(args.sourcePath);
      const outputPath = assertSafeWorkspacePath(args.outputPath);
      const prompt = nonEmptyString(args.prompt);
      if (!prompt) {
        throw new Error("ERR_IMAGE_PROMPT_REQUIRED: 'prompt' must be non-empty");
      }
      const sourceRaw = await store.readFileTextOrDataUrl(sourcePath);
      const style = nonEmptyString(args.style) ?? "flux-4b-lora";
      const transformed = await provider.generateOrTransform({
        prompt: `${prompt} [source:${sourcePath}]`,
        sourceDataUrl: sourceRaw,
        style,
        signal,
      });
      const diagNote = transformed.diagnostics
        ? ` [${transformed.diagnostics}]`
        : "";
      return {
        outputText: `Transformed '${sourcePath}' -> '${outputPath}' with style '${style}'.${diagNote}`,
        fileUpdates: { [outputPath]: transformed.content },
        imageDataUrls: [transformed.dataUrl],
      };
    },
  };

  return [generateTool, transformTool];
}

/**
 * Creates the `agent.delegate` tool allowing a parent agent session to spawn
 * an isolated child `AgentSession` with scoped `allowedTools` and optional model override.
 */
export function createSubagentDelegationTool(
  agentManager: AgentManager,
  options: SubagentDelegationOptions = {},
): RegisteredBrowserTool {
  let childCounter = 0;
  return {
    spec: {
      name: "agent.delegate",
      description:
        "Spawn an isolated child agent session to solve a focused sub-task with scoped tools and return its summary.",
      effectClass: "idempotent_write",
      requiresApproval: false,
      parametersSchema: {
        type: "object",
        properties: {
          role: { type: "string" },
          task: { type: "string" },
          sessionId: { type: "string" },
          parentSessionId: { type: "string" },
          allowedTools: { type: "array", items: { type: "string" } },
          model: { type: "string" },
          providerId: { type: "string" },
          baseUrl: { type: "string" },
        },
        required: ["task"],
      },
    },
    async handler(args, store) {
      const task = nonEmptyString(args.task);
      if (!task) {
        throw new Error("ERR_DELEGATE_EMPTY_TASK: 'task' must be a non-empty string");
      }
      const rawRole = nonEmptyString(args.role) ?? "subagent";
      const role = rawRole.replace(/[^a-zA-Z0-9_-]/g, "-");
      childCounter += 1;
      const explicitId = nonEmptyString(args.sessionId);
      const childSessionId =
        explicitId ?? `sub-${role}-${childCounter}-${Date.now().toString(36).slice(-4)}`;
      const parentId =
        nonEmptyString(args.parentSessionId) ?? options.parentSessionId ?? "session-main";
      const parentSession = agentManager.getSession(parentId);
      const baseModel: ProviderModelConfig = parentSession?.model ??
        options.defaultModelProvider?.() ?? {
          providerId: "openai",
          baseUrl: "https://api.openai.com/v1",
          model: "gpt-4o-mini",
        };

      await agentManager.createSession({
        id: childSessionId,
        parentSessionId: parentId,
        workspaceId: store.getActiveWorkspaceId(),
        model: resolveChildModelConfig(args, baseModel),
        allowedTools: resolveSafeChildTools(args, parentSession),
        status: "idle",
      });

      const framedPrompt = `[Subagent Role: ${role}]\nTask: ${task}`;
      const outcome = await agentManager.runWithId(childSessionId, framedPrompt);
      return {
        outputText: JSON.stringify({
          childSessionId,
          role,
          state: outcome.state,
          summary: outcome.assistantText,
        }),
      };
    },
  };
}

export const createAgentDelegateTool = createSubagentDelegationTool;

/**
 * Returns both `agent.delegate` and its `agent.spawn` alias so prompts or models
 * using either tool name route cleanly to the isolated child `AgentSession` spawner.
 */
export function createSubagentTools(
  agentManager: AgentManager,
  options: SubagentDelegationOptions = {},
): RegisteredBrowserTool[] {
  const delegate = createSubagentDelegationTool(agentManager, options);
  const spawnAlias: RegisteredBrowserTool = {
    spec: {
      ...delegate.spec,
      name: "agent.spawn",
      description:
        "Alias for agent.delegate: spawn an isolated child AgentSession with scoped tools and optional model override.",
    },
    handler: delegate.handler,
  };
  return [delegate, spawnAlias];
}

export function createDefaultWorkspaceTools(
  modelConfigProvider?: () => ProviderModelConfig | undefined,
  serviceConfigProvider?: () => ServiceCapabilitiesConfigSpec | undefined,
): RegisteredBrowserTool[] {
  const imgProvider = modelConfigProvider
    ? createOpenAIImageProvider(
        modelConfigProvider,
        defaultLocalImageProvider,
        () => serviceConfigProvider?.()?.imageMode ?? "openai-auto",
      )
    : defaultLocalImageProvider;
  return [
    readWorkspaceFileTool,
    inspectWorkspaceImageTool,
    listWorkspaceFilesTool,
    writeWorkspaceFileTool,
    runWorkspaceScriptTool,
    deleteWorkspaceFileTool,
    fetchUrlWorkspaceTool,
    createWebSearchTool(
      modelConfigProvider,
      () => serviceConfigProvider?.()?.webSearchMode ?? "openai-responses",
      () => serviceConfigProvider?.()?.searxngUrl,
    ),
    ...createImageGenerationTools(imgProvider),
  ];
}

export class BrowserToolRegistry implements ToolExecutionAdapter {
  public readonly currentGatewayInstanceId: GatewayInstanceId =
    LOCAL_BROWSER_INSTANCE_ID;
  private readonly store: WorkspaceKernelStore;
  private readonly tools = new Map<string, RegisteredBrowserTool>();
  private readonly remoteToolSpecs = new Map<string, ToolDefinitionSpec>();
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

  /**
   * Registers tool schemas discovered from the remote Ephemeral Execution Gateway
   * (`GET /v1/capabilities`) so the LLM can invoke both browser and gateway tools seamlessly.
   */
  public registerGatewayToolSpecs(specs: readonly ToolDefinitionSpec[]): void {
    for (const spec of specs) {
      if (spec.name.trim() && !this.tools.has(spec.name)) {
        this.remoteToolSpecs.set(spec.name, spec);
      }
    }
  }

  public getToolDefinitions(): ToolDefinitionSpec[] {
    const localSpecs = Array.from(this.tools.values()).map((t) => t.spec);
    const gatewaySpecs = Array.from(this.remoteToolSpecs.values());
    return [...localSpecs, ...gatewaySpecs];
  }

  public getEffectClass(toolName: string): ToolEffectClass {
    return (
      this.tools.get(toolName)?.spec.effectClass ??
      this.remoteToolSpecs.get(toolName)?.effectClass ??
      "non_idempotent"
    );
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
      imageDataUrls: result.imageDataUrls,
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
