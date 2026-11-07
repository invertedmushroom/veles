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

export interface SandboxEnvironmentLike {
  createIframe(): SandboxIframeLike;
  addMessageListener(handler: (event: MessageEventLike) => void): () => void;
}

export interface MessageEventLike {
  readonly source: unknown;
  readonly origin: string;
  readonly data: unknown;
}

export interface PreviewArtifactBundle {
  readonly entryHtml: string;
  readonly files: Readonly<Record<string, string>>;
}

export interface PreviewRuntimeDiagnostic {
  readonly generation: number;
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

function validatePreviewDiagnosticPayload(
  raw: unknown,
  expectedGeneration: number,
): PreviewRuntimeDiagnostic | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.channel !== "veles:preview" || obj.generation !== expectedGeneration) {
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
    type: obj.type,
    message: obj.message.slice(0, 2000),
  };
}

/**
 * Manages the lifecycle, generation fencing, and teardown of an isolated preview iframe.
 * Follows `.context/references/typescript-browser-apps/browser-runtime.md#resource-lifetimes`.
 */
export class PreviewSandboxHost {
  private readonly env: SandboxEnvironmentLike;
  private readonly onDiagnostic: (diag: PreviewRuntimeDiagnostic) => void;
  private iframe: SandboxIframeLike | null = null;
  private removeListener: (() => void) | null = null;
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
      const diag = validatePreviewDiagnosticPayload(ev.data, activeGen);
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
          files: { ...bundle.files },
        },
        "*",
      );
    };

    frame.onLoad = sendHostInit;
    frame.srcdoc = bundle.entryHtml;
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
    this.teardownCurrentFrame();
  }
}