/**
 * @module SYS-UI/preview-sandbox
 * Origin-isolated preview host enforcing `!INVARIANT [SEC-INV-01]` (Scenario 8).
 * Renders generated HTML/JS artifacts inside `<iframe sandbox="allow-scripts">`
 * strictly WITHOUT `allow-same-origin` so `indexedDB`, `OPFS`, and host cookies/storage
 * remain unreachable from generated code.
 * Cyclomatic complexity V(G) <= 10 per function.
 */

export const REQUIRED_SANDBOX_FLAGS = "allow-scripts" as const;
const FORBIDDEN_SANDBOX_TOKENS: ReadonlySet<string> = new Set([
  "allow-same-origin",
  "allow-top-navigation",
  "allow-popups-to-escape-sandbox",
]);

export interface SandboxIframeLike {
  sandbox: string;
  srcdoc: string;
  onLoad?: (() => void) | null;
  readonly contentWindow: {
    postMessage(message: unknown, targetOrigin: string): void;
  } | null;
  remove(): void;
}

export const MAX_PEER_PAYLOAD_BYTES = 16_384; // 16 KiB RFC 8831 / Perun admission cap

export interface BroadcastChannelLike {
  postMessage(message: unknown): void;
  onmessage: ((ev: { readonly data: unknown }) => void) | null;
  close(): void;
}

export interface PreviewPeerEnvelope {
  readonly channel: "veles:peer-room";
  readonly roomId: string;
  readonly hostInstanceId: string;
  readonly senderPeerId: string;
  readonly payload: unknown;
  readonly timestampMs: number;
}

export interface PreviewSensorSample {
  readonly tiltX: number;
  readonly tiltY: number;
  readonly accelX?: number;
  readonly accelY?: number;
  readonly accelZ?: number;
  readonly pointerX: number;
  readonly pointerY: number;
  readonly timestampMs: number;
}

export interface SandboxEnvironmentLike {
  createIframe(): SandboxIframeLike;
  addMessageListener(handler: (event: MessageEventLike) => void): () => void;
  createBroadcastChannel?(name: string): BroadcastChannelLike;
}

export interface MessageEventLike {
  readonly source: unknown;
  readonly origin: string;
  readonly data: unknown;
}

export interface PreviewArtifactBundle {
  readonly entryHtml: string;
  readonly entryPath?: string;
  readonly workspaceSeq?: number;
  readonly files: Readonly<Record<string, string>>;
}

function normalizeAssetPath(rawRef: string, baseDir: string): string {
  const clean = rawRef.split(/[?#]/)[0]!.trim().replace(/^\.\/+/, "").replace(/^\/+/, "");
  const combined = baseDir ? `${baseDir}/${clean}` : clean;
  const parts: string[] = [];
  for (const seg of combined.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join("/");
}

function findAssetByBasename(
  cleanRef: string,
  files: Readonly<Record<string, string>>,
): { readonly path: string; readonly content: string } | null {
  const baseName = cleanRef.split("/").pop();
  if (!baseName) return null;
  for (const [filePath, content] of Object.entries(files)) {
    if (filePath.split("/").pop() === baseName) {
      return { path: filePath, content };
    }
  }
  return null;
}

function lookupWorkspaceAsset(
  rawRef: string,
  files: Readonly<Record<string, string>>,
  baseDir: string,
): { readonly path: string; readonly content: string } | null {
  if (/^(https?:|data:|blob:|\/\/)/i.test(rawRef.trim())) {
    return null;
  }
  const clean = rawRef.split(/[?#]/)[0]!.trim().replace(/^\.\/+/, "").replace(/^\/+/, "");
  const candidates = [
    normalizeAssetPath(rawRef, baseDir),
    clean,
    `preview/${clean}`,
    `scripts/${clean}`,
    `assets/${clean}`,
  ];
  for (const cand of candidates) {
    if (cand && Object.prototype.hasOwnProperty.call(files, cand)) {
      return { path: cand, content: files[cand]! };
    }
  }
  return findAssetByBasename(clean, files);
}

function toImageDataUrl(path: string, content: string): string | null {
  const trimmed = content.trim();
  if (trimmed.startsWith("data:")) return trimmed;
  if (path.endsWith(".svg") || trimmed.startsWith("<svg")) {
    return `data:image/svg+xml;utf8,${encodeURIComponent(content)}`;
  }
  return null;
}

function inlineScriptImagePaths(
  scriptContent: string,
  files: Readonly<Record<string, string>>,
  baseDir: string,
): string {
  return scriptContent.replace(
    /(['"])([^'"\r\n]+\.(?:png|jpe?g|webp|gif|svg))\1/gi,
    (fullMatch, quote, rawPath) => {
      const asset = lookupWorkspaceAsset(String(rawPath), files, baseDir);
      if (!asset) return fullMatch;
      const dataUrl = toImageDataUrl(asset.path, asset.content);
      return dataUrl ? `${String(quote)}${dataUrl}${String(quote)}` : fullMatch;
    },
  );
}

function buildErrorBridgeScript(
  generation: number,
  workspaceSeq = 0,
): string {
  return `<script data-veles-error-bridge="true">
(function() {
  var _kv = Object.create(null);
  var _peerListeners = [];
  var _sensorListeners = [];
  var _peerId = "peer-" + Math.random().toString(36).slice(2, 8);
  var _latestSensor = { tiltX: 0, tiltY: 0, accelX: 0, accelY: 0, accelZ: 0, pointerX: 0, pointerY: 0, timestampMs: 0 };
  window.veles = {
    kv: {
      get: function(k) { return Promise.resolve(_kv[String(k)] !== undefined ? _kv[String(k)] : null); },
      set: function(k, v) { _kv[String(k)] = String(v); return Promise.resolve(); }
    },
    log: function(msg) {
      parent.postMessage({ channel: "veles:preview", generation: ${generation}, workspaceSeq: ${workspaceSeq}, type: "preview_log", message: String(msg) }, "*");
    },
    peer: {
      peerId: _peerId,
      send: function(payload) {
        parent.postMessage({ channel: "veles:preview", generation: ${generation}, workspaceSeq: ${workspaceSeq}, type: "peer_send", peerId: _peerId, payload: payload }, "*");
      },
      onMessage: function(cb) {
        if (typeof cb === "function") _peerListeners.push(cb);
        return function() { _peerListeners = _peerListeners.filter(function(f) { return f !== cb; }); };
      }
    },
    sensors: {
      get latest() { return _latestSensor; },
      onUpdate: function(cb) {
        if (typeof cb === "function") _sensorListeners.push(cb);
        return function() { _sensorListeners = _sensorListeners.filter(function(f) { return f !== cb; }); };
      }
    }
  };
  window.addEventListener("message", function(ev) {
    var d = ev.data;
    if (!d || typeof d !== "object" || d.generation !== ${generation}) return;
    if (d.channel === "veles:host-peer") {
      for (var i = 0; i < _peerListeners.length; i++) {
        try { _peerListeners[i]({ peerId: d.senderPeerId, roomId: d.roomId, payload: d.payload, timestampMs: d.timestampMs }); } catch (_e) {}
      }
    } else if (d.channel === "veles:host-sensor" && d.sample) {
      _latestSensor = d.sample;
      for (var j = 0; j < _sensorListeners.length; j++) {
        try { _sensorListeners[j](d.sample); } catch (_e) {}
      }
    }
  });
})();
window.addEventListener("error", function(ev) {
  parent.postMessage({ channel: "veles:preview", generation: ${generation}, workspaceSeq: ${workspaceSeq}, type: "preview_error", message: String(ev.message || ev.error || "Runtime error") }, "*");
});
window.addEventListener("unhandledrejection", function(ev) {
  parent.postMessage({ channel: "veles:preview", generation: ${generation}, workspaceSeq: ${workspaceSeq}, type: "preview_error", message: "Unhandled rejection: " + String(ev.reason) }, "*");
});
</script>`;
}

/**
 * Resolves relative workspace assets (`style.css`, `script.js`, `.svg`/data-URL images)
 * from `bundle.files` and inlines them into `srcdoc` so multi-file apps and games
 * execute inside `<iframe sandbox="allow-scripts">` without a virtual HTTP server.
 */
export function compileMultiFileSrcdoc(
  bundle: PreviewArtifactBundle,
  generation = 1,
): string {
  const rawHtml = bundle.entryHtml;
  if (rawHtml.trim().startsWith("<svg")) {
    return `<!doctype html><html><head><meta charset="utf-8"/><style>html,body{margin:0;height:100%;display:flex;align-items:center;justify-content:center;background:#101c25;color:#dbe5e4;}</style></head><body>${rawHtml}</body></html>`;
  }
  if (rawHtml.trim().startsWith("data:image/")) {
    return `<!doctype html><html><head><meta charset="utf-8"/><style>html,body{margin:0;height:100%;display:flex;align-items:center;justify-content:center;background:#101c25;color:#dbe5e4;}img{max-width:94%;max-height:94%;object-fit:contain;border-radius:8px;}</style></head><body><img src="${rawHtml.trim()}" alt="Preview"/></body></html>`;
  }

  const entryPath = bundle.entryPath ?? "index.html";
  const slashIdx = entryPath.lastIndexOf("/");
  const baseDir = slashIdx >= 0 ? entryPath.slice(0, slashIdx) : "";
  let inlinedAny = false;

  // 1. Inline relative <link rel="stylesheet" href="...">
  let compiled = rawHtml.replace(/<link\b[^>]*>/gi, (tag) => {
    const hrefMatch = /\bhref=["']([^"']+)["']/i.exec(tag);
    if (!hrefMatch) return tag;
    const isStylesheet =
      /\brel=["']stylesheet["']/i.test(tag) || hrefMatch[1]!.endsWith(".css");
    if (!isStylesheet) return tag;
    const asset = lookupWorkspaceAsset(hrefMatch[1]!, bundle.files, baseDir);
    if (!asset) return tag;
    inlinedAny = true;
    const cssDirIdx = asset.path.lastIndexOf("/");
    const cssBaseDir = cssDirIdx >= 0 ? asset.path.slice(0, cssDirIdx) : baseDir;
    const resolvedCss = asset.content.replace(
      /url\(\s*['"]?([^'")]+)['"]?\s*\)/gi,
      (fullUrl, refPath) => {
        const imgAsset = lookupWorkspaceAsset(String(refPath), bundle.files, cssBaseDir);
        if (!imgAsset) return fullUrl;
        if (imgAsset.content.startsWith("data:")) return `url("${imgAsset.content}")`;
        if (imgAsset.path.endsWith(".svg")) {
          return `url("data:image/svg+xml;utf8,${encodeURIComponent(imgAsset.content)}")`;
        }
        return fullUrl;
      },
    );
    return `<style data-veles-path="${asset.path}">\n${resolvedCss}\n</style>`;
  });

  // 2. Inline relative <script src="..."></script>
  compiled = compiled.replace(
    /<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (full, pre, src, post) => {
      const asset = lookupWorkspaceAsset(String(src), bundle.files, baseDir);
      if (!asset) return full;
      inlinedAny = true;
      const rawAttrs = `${String(pre)} ${String(post)}`.trim();
      const hasDefer = /\bdefer\b/i.test(rawAttrs);
      const resolvedJs = inlineScriptImagePaths(asset.content, bundle.files, baseDir);
      const body = hasDefer
        ? `if (document.readyState === "loading") { document.addEventListener("DOMContentLoaded", function() {\n${resolvedJs}\n}); } else {\n${resolvedJs}\n}`
        : resolvedJs;
      const extraAttrs = rawAttrs ? ` ${rawAttrs}` : "";
      return `<script data-veles-path="${asset.path}"${extraAttrs}>\n${body}\n</script>`;
    },
  );

  // 3. Inline relative <img src="..."> when target is a workspace SVG or data URL
  compiled = compiled.replace(
    /<img\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)>/gi,
    (full, pre, src, post) => {
      const asset = lookupWorkspaceAsset(String(src), bundle.files, baseDir);
      if (!asset) return full;
      const dataUrl = toImageDataUrl(asset.path, asset.content);
      if (!dataUrl) return full;
      inlinedAny = true;
      return `<img${String(pre)}src="${dataUrl}" data-veles-path="${asset.path}"${String(post)}>`;
    },
  );

  const usesVelesBridge = /\b(?:window\.)?veles\.(?:peer|sensors|kv|log)\b/.test(
    compiled,
  );
  if (inlinedAny || usesVelesBridge) {
    const bridge = buildErrorBridgeScript(generation, bundle.workspaceSeq ?? 0);
    if (/<head\b[^>]*>/i.test(compiled)) {
      compiled = compiled.replace(/<head\b[^>]*>/i, (m) => `${m}\n${bridge}`);
    } else {
      compiled = `${bridge}\n${compiled}`;
    }
  }

  return compiled;
}

export interface PreviewRuntimeDiagnostic {
  readonly generation: number;
  readonly workspaceSeq?: number;
  readonly type: "preview_ready" | "preview_error" | "preview_log";
  readonly message: string;
}

export function assertIsolatedSandboxAttribute(sandboxAttr: string): void {
  const tokens = sandboxAttr
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  if (!tokens.includes("allow-scripts")) {
    throw new Error("ERR_SANDBOX_MISSING_ALLOW_SCRIPTS");
  }
  for (const token of tokens) {
    if (FORBIDDEN_SANDBOX_TOKENS.has(token.toLowerCase())) {
      throw new Error(
        `ERR_SANDBOX_ORIGIN_VIOLATION: Forbidden sandbox token '${token}' violates SEC-INV-01`,
      );
    }
  }
}

function isMatchingDiagnosticSeq(
  rawSeq: unknown,
  expectedWorkspaceSeq?: number,
): boolean {
  if (expectedWorkspaceSeq === undefined || typeof rawSeq !== "number") {
    return true;
  }
  return rawSeq === expectedWorkspaceSeq;
}

function validatePreviewDiagnosticPayload(
  raw: unknown,
  expectedGeneration: number,
  expectedWorkspaceSeq?: number,
): PreviewRuntimeDiagnostic | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  if (
    obj.channel !== "veles:preview" ||
    obj.generation !== expectedGeneration ||
    !isMatchingDiagnosticSeq(obj.workspaceSeq, expectedWorkspaceSeq)
  ) {
    return null;
  }
  if (
    obj.type !== "preview_ready" &&
    obj.type !== "preview_error" &&
    obj.type !== "preview_log"
  ) {
    return null;
  }
  if (typeof obj.message !== "string") return null;
  return {
    generation: expectedGeneration,
    workspaceSeq:
      typeof obj.workspaceSeq === "number"
        ? obj.workspaceSeq
        : expectedWorkspaceSeq,
    type: obj.type,
    message: obj.message.slice(0, 2000),
  };
}

function extractPreviewPeerSend(
  raw: unknown,
  expectedGeneration: number,
  expectedWorkspaceSeq?: number,
): {
  readonly peerId: string;
  readonly payload: unknown;
  readonly serialized: string;
  readonly oversized: boolean;
} | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  if (
    obj.channel !== "veles:preview" ||
    obj.type !== "peer_send" ||
    obj.generation !== expectedGeneration ||
    !isMatchingDiagnosticSeq(obj.workspaceSeq, expectedWorkspaceSeq)
  ) {
    return null;
  }
  const peerId = typeof obj.peerId === "string" ? obj.peerId.slice(0, 48) : "peer";
  const payload = obj.payload !== undefined ? obj.payload : (obj.peerPayload ?? null);
  const serialized = JSON.stringify(payload) ?? "null";
  return {
    peerId,
    payload,
    serialized,
    oversized: serialized.length > MAX_PEER_PAYLOAD_BYTES,
  };
}

function validateIncomingRoomEnvelope(
  raw: unknown,
  expectedRoomId: string,
  localHostInstanceId: string,
): PreviewPeerEnvelope | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  if (
    obj.channel !== "veles:peer-room" ||
    obj.roomId !== expectedRoomId ||
    obj.hostInstanceId === localHostInstanceId ||
    typeof obj.senderPeerId !== "string"
  ) {
    return null;
  }
  const serialized = JSON.stringify(obj.payload ?? null);
  if (!serialized || serialized.length > MAX_PEER_PAYLOAD_BYTES) {
    return null;
  }
  return {
    channel: "veles:peer-room",
    roomId: expectedRoomId,
    hostInstanceId: String(obj.hostInstanceId ?? ""),
    senderPeerId: obj.senderPeerId.slice(0, 48),
    payload: obj.payload,
    timestampMs: typeof obj.timestampMs === "number" ? obj.timestampMs : Date.now(),
  };
}

function createRoomBroadcastChannel(
  env: SandboxEnvironmentLike,
  roomName: string,
): BroadcastChannelLike | null {
  if (typeof env.createBroadcastChannel === "function") {
    return env.createBroadcastChannel(roomName);
  }
  const BcCtor = (
    globalThis as { BroadcastChannel?: new (n: string) => BroadcastChannelLike }
  ).BroadcastChannel;
  return typeof BcCtor === "function" ? new BcCtor(roomName) : null;
}

/**
 * Manages the lifecycle, generation fencing, P2P room transport (`window.veles.peer`),
 * opt-in sensor forwarding (`window.veles.sensors`), and teardown of an isolated preview iframe.
 * Follows `.context/references/typescript-browser-apps/browser-runtime.md#resource-lifetimes`.
 */
export class PreviewSandboxHost {
  private readonly env: SandboxEnvironmentLike;
  private readonly onDiagnostic: (diag: PreviewRuntimeDiagnostic) => void;
  private readonly hostInstanceId = `host-${Math.random().toString(36).slice(2, 9)}`;
  private iframe: SandboxIframeLike | null = null;
  private removeListener: (() => void) | null = null;
  private roomId: string | null = null;
  private roomChannel: BroadcastChannelLike | null = null;
  private sensorsEnabled = false;
  private generation = 0;
  private disposed = false;

  constructor(
    env: SandboxEnvironmentLike,
    onDiagnostic: (diag: PreviewRuntimeDiagnostic) => void = () => {},
  ) {
    this.env = env;
    this.onDiagnostic = onDiagnostic;
  }

  public get currentGeneration(): number {
    return this.generation;
  }

  public get isDisposed(): boolean {
    return this.disposed;
  }

  public get activeRoomId(): string | null {
    return this.roomId;
  }

  public get isSensorsEnabled(): boolean {
    return this.sensorsEnabled;
  }

  public joinRoom(rawRoomId: string): string {
    if (this.disposed) {
      throw new Error("ERR_PREVIEW_DISPOSED: Cannot join room on disposed host");
    }
    const cleanRoomId = rawRoomId
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, "-")
      .slice(0, 48);
    if (!cleanRoomId) {
      throw new Error("ERR_INVALID_ROOM_ID: Room ID must be non-empty");
    }
    this.leaveRoom();
    this.roomId = cleanRoomId;
    const channel = createRoomBroadcastChannel(
      this.env,
      `veles-room-${cleanRoomId}`,
    );
    if (channel) {
      channel.onmessage = (ev) => {
        this.handleIncomingRoomMessage(ev.data, cleanRoomId);
      };
      this.roomChannel = channel;
    }
    return cleanRoomId;
  }

  public leaveRoom(): void {
    if (this.roomChannel) {
      this.roomChannel.onmessage = null;
      this.roomChannel.close();
      this.roomChannel = null;
    }
    this.roomId = null;
  }

  public setSensorsEnabled(enabled: boolean): void {
    this.sensorsEnabled = Boolean(enabled) && !this.disposed;
  }

  public pushSensorSample(sample: PreviewSensorSample): void {
    if (this.disposed || !this.sensorsEnabled || !this.iframe?.contentWindow) {
      return;
    }
    this.iframe.contentWindow.postMessage(
      {
        channel: "veles:host-sensor",
        generation: this.generation,
        sample,
      },
      "*",
    );
  }

  private handleIncomingRoomMessage(raw: unknown, expectedRoomId: string): void {
    if (this.disposed || this.roomId !== expectedRoomId || !this.iframe?.contentWindow) {
      return;
    }
    const env = validateIncomingRoomEnvelope(
      raw,
      expectedRoomId,
      this.hostInstanceId,
    );
    if (!env) return;
    this.iframe.contentWindow.postMessage(
      {
        channel: "veles:host-peer",
        generation: this.generation,
        roomId: env.roomId,
        senderPeerId: env.senderPeerId,
        payload: env.payload,
        envelope: env,
        timestampMs: env.timestampMs,
      },
      "*",
    );
  }

  private handleOutboundPeerSend(
    peerSend: {
      readonly peerId: string;
      readonly payload: unknown;
      readonly serialized: string;
      readonly oversized: boolean;
    },
    activeGen: number,
    workspaceSeq?: number,
  ): void {
    if (peerSend.oversized) {
      this.onDiagnostic({
        generation: activeGen,
        workspaceSeq,
        type: "preview_error",
        message: `[P2P] Dropped message from ${peerSend.peerId}: payload exceeds ${MAX_PEER_PAYLOAD_BYTES}B limit`,
      });
      return;
    }
    if (!this.roomId || !this.roomChannel) return;
    const envelope: PreviewPeerEnvelope = {
      channel: "veles:peer-room",
      roomId: this.roomId,
      hostInstanceId: this.hostInstanceId,
      senderPeerId: peerSend.peerId,
      payload: peerSend.payload,
      timestampMs: Date.now(),
    };
    this.roomChannel.postMessage(envelope);
    this.onDiagnostic({
      generation: activeGen,
      workspaceSeq,
      type: "preview_log",
      message: `[P2P room:${this.roomId}] ${peerSend.peerId} -> ${peerSend.serialized.slice(0, 120)}`,
    });
  }

  public mountPreview(bundle: PreviewArtifactBundle): number {
    if (this.disposed) {
      throw new Error("ERR_PREVIEW_DISPOSED: Cannot mount on a disposed PreviewSandboxHost");
    }
    this.teardownCurrentFrame();
    this.generation += 1;
    const activeGen = this.generation;

    const frame = this.env.createIframe();
    frame.sandbox = REQUIRED_SANDBOX_FLAGS;
    assertIsolatedSandboxAttribute(frame.sandbox);

    // Register message listener guarded by frame identity, null origin, and generation
    this.removeListener = this.env.addMessageListener((ev) => {
      if (this.disposed || this.iframe !== frame) return;
      if (ev.source !== frame.contentWindow) return;
      // Sandboxed iframes without allow-same-origin have a serialized opaque origin ("null")
      if (ev.origin !== "null" && ev.origin !== "") {
        return;
      }
      const peerSend = extractPreviewPeerSend(
        ev.data,
        activeGen,
        bundle.workspaceSeq,
      );
      if (peerSend !== null) {
        this.handleOutboundPeerSend(peerSend, activeGen, bundle.workspaceSeq);
        return;
      }
      const diag = validatePreviewDiagnosticPayload(
        ev.data,
        activeGen,
        bundle.workspaceSeq,
      );
      if (diag !== null) {
        this.onDiagnostic(diag);
      }
    });

    const sendHostInit = () => {
      if (this.disposed || this.iframe !== frame) return;
      frame.contentWindow?.postMessage(
        {
          channel: "veles:host-init",
          generation: activeGen,
          workspaceSeq: bundle.workspaceSeq ?? 0,
          files: { ...bundle.files },
        },
        "*",
      );
    };

    frame.onLoad = sendHostInit;
    frame.srcdoc = compileMultiFileSrcdoc(bundle, activeGen);
    this.iframe = frame;

    // Push virtual file map immediately (for sync test doubles) and on iframe load (real browser srcdoc)
    sendHostInit();

    return activeGen;
  }

  private teardownCurrentFrame(): void {
    if (this.removeListener !== null) {
      this.removeListener();
      this.removeListener = null;
    }
    if (this.iframe !== null) {
      this.iframe.srcdoc = "";
      this.iframe.remove();
      this.iframe = null;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation += 1;
    this.leaveRoom();
    this.sensorsEnabled = false;
    this.teardownCurrentFrame();
  }
}