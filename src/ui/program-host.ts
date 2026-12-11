/**
 * @module SYS-UI/program-host
 * Runs one uploaded WASI program inside an opaque-origin `<iframe sandbox="allow-scripts">`
 * (`SEC-INV-01`). The frame only spawns a Worker and relays its messages; the
 * host owns the time limit and teardown, so stopping a program never depends on
 * code running beside it. A process is ephemeral UI state and is never journaled.
 * Follows `.context/references/typescript-browser-apps/browser-runtime.md#resource-lifetimes`.
 * Cyclomatic complexity V(G) <= 10 per function.
 */
import {
  PROGRAM_CHANNEL,
  PROGRAM_LIMITS,
  parseProgramFrameMessage,
  type ProgramEvent,
  type ProgramLimits,
  type ProgramStartRequest,
} from "../protocol/program.ts";
import {
  REQUIRED_SANDBOX_FLAGS,
  assertIsolatedSandboxAttribute,
  type MessageEventLike,
  type SandboxEnvironmentLike,
  type SandboxIframeLike,
} from "./preview-sandbox.ts";
import { wasiProgramWorker } from "./wasi-worker.ts";

// No network, no nested frames; WebAssembly compilation and one `data:` Worker only.
export const PROGRAM_FRAME_POLICY =
  "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; worker-src data:";

export interface ProgramEnvironmentLike extends SandboxEnvironmentLike {
  setTimer(callback: () => void, delayMs: number): unknown;
  clearTimer(handle: unknown): void;
}

function inlineScriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

export function programWorkerSource(): string {
  return `(${wasiProgramWorker.toString()})(self);`;
}

export function compileProgramFrameSrcdoc(generation: number): string {
  const workerUrl = `data:text/javascript;charset=utf-8,${encodeURIComponent(programWorkerSource())}`;
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${PROGRAM_FRAME_POLICY}"><script>
(() => {
  const channel = ${inlineScriptJson(PROGRAM_CHANNEL)};
  const generation = ${generation};
  const post = (message) => parent.postMessage({ ...message, channel, generation }, "*");
  let worker = null;
  addEventListener("message", (event) => {
    const data = event.data;
    if (worker || event.source !== parent || !data) return;
    if (data.channel !== channel || data.generation !== generation || data.type !== "start") return;
    try {
      worker = new Worker(${inlineScriptJson(workerUrl)});
    } catch (error) {
      post({ type: "rejected", reason: "This browser could not start the program worker: " + String(error) });
      return;
    }
    worker.onmessage = (message) => post(message.data);
    worker.onerror = (failure) => post({ type: "crashed", message: failure.message || "The program worker failed to load." });
    worker.postMessage(data.request);
  });
  post({ type: "ready" });
})();
</script>`;
}

function isTerminal(event: ProgramEvent): boolean {
  return event.type !== "started" && event.type !== "output";
}

function megabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

export class ProgramHost {
  private readonly env: ProgramEnvironmentLike;
  private readonly onEvent: (event: ProgramEvent, generation: number) => void;
  private readonly limits: ProgramLimits;
  private frame: SandboxIframeLike | null = null;
  private removeListener: (() => void) | null = null;
  private timer: unknown = null;
  private generation = 0;
  private disposed = false;

  constructor(
    env: ProgramEnvironmentLike,
    onEvent: (event: ProgramEvent, generation: number) => void,
    limits: ProgramLimits = PROGRAM_LIMITS,
  ) {
    this.env = env;
    this.onEvent = onEvent;
    this.limits = limits;
  }

  public get isRunning(): boolean {
    return this.frame !== null;
  }

  /** Starts `request` and returns the generation its events carry. One program runs at a time. */
  public start(request: ProgramStartRequest): number {
    if (this.disposed) throw new Error("ERR_PROGRAM_HOST_DISPOSED: Cannot start on a disposed ProgramHost");
    if (this.frame) throw new Error("ERR_PROGRAM_ALREADY_RUNNING: Stop the current program first");
    this.generation += 1;
    const generation = this.generation;
    if (request.bytes.byteLength > this.limits.maxProgramBytes) {
      this.onEvent({
        type: "rejected",
        reason: `It is ${megabytes(request.bytes.byteLength)}; programs are limited to ${megabytes(this.limits.maxProgramBytes)}.`,
      }, generation);
      return generation;
    }
    const frame = this.env.createIframe();
    frame.sandbox = REQUIRED_SANDBOX_FLAGS;
    assertIsolatedSandboxAttribute(frame.sandbox);
    this.frame = frame;
    this.removeListener = this.env.addMessageListener((event) => this.receive(frame, generation, request, event));
    this.timer = this.env.setTimer(
      () => this.finish(generation, { type: "killed", reason: "timeout" }),
      this.limits.maxRunMs,
    );
    frame.srcdoc = compileProgramFrameSrcdoc(generation);
    return generation;
  }

  /** Stops the running program by destroying its frame; a no-op when nothing runs. */
  public kill(): void {
    this.finish(this.generation, { type: "killed", reason: "user" });
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation += 1;
    this.teardown();
  }

  private receive(
    frame: SandboxIframeLike,
    generation: number,
    request: ProgramStartRequest,
    event: MessageEventLike,
  ): void {
    if (this.frame !== frame || event.source !== frame.contentWindow) return;
    // Sandboxed frames without allow-same-origin serialize their origin as "null".
    if (event.origin !== "null" && event.origin !== "") return;
    const message = parseProgramFrameMessage(event.data, generation);
    if (!message) return;
    if (message.type === "ready") {
      frame.contentWindow?.postMessage(
        { channel: PROGRAM_CHANNEL, generation, type: "start", request: { ...request, limits: this.limits } },
        "*",
      );
    } else if (isTerminal(message)) {
      this.finish(generation, message);
    } else {
      this.onEvent(message, generation);
    }
  }

  private finish(generation: number, event: ProgramEvent): void {
    if (generation !== this.generation || !this.frame) return;
    this.teardown();
    this.onEvent(event, generation);
  }

  private teardown(): void {
    this.removeListener?.();
    this.removeListener = null;
    if (this.timer !== null) {
      this.env.clearTimer(this.timer);
      this.timer = null;
    }
    if (this.frame) {
      this.frame.srcdoc = "";
      this.frame.remove();
      this.frame = null;
    }
  }
}

/** Hidden frames attached to `document.body`; the program draws nothing. */
export function createBrowserProgramEnvironment(): ProgramEnvironmentLike {
  return {
    createIframe(): SandboxIframeLike {
      const iframe = document.createElement("iframe");
      iframe.title = "Program sandbox";
      iframe.hidden = true;
      iframe.setAttribute("aria-hidden", "true");
      document.body.append(iframe);
      return {
        get sandbox() {
          return iframe.getAttribute("sandbox") ?? "";
        },
        set sandbox(value: string) {
          iframe.setAttribute("sandbox", value);
        },
        get srcdoc() {
          return iframe.srcdoc;
        },
        set srcdoc(value: string) {
          iframe.srcdoc = value;
        },
        get contentWindow() {
          return iframe.contentWindow;
        },
        remove() {
          iframe.remove();
        },
      };
    },
    addMessageListener(handler: (event: MessageEventLike) => void) {
      const listener = (event: MessageEvent) => handler({ source: event.source, origin: event.origin, data: event.data });
      window.addEventListener("message", listener);
      return () => window.removeEventListener("message", listener);
    },
    setTimer: (callback, delayMs) => window.setTimeout(callback, delayMs),
    clearTimer: (handle) => window.clearTimeout(handle as number),
  };
}
