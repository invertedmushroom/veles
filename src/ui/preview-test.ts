import { parsePreviewActions, PREVIEW_TEST_CHANNEL, PREVIEW_TEST_TIMEOUT, previewEvidence, type PreviewAction } from "../protocol/preview-test.ts";
import { compileMultiFileSrcdoc, REQUIRED_SANDBOX_FLAGS } from "./preview-sandbox.ts";
import probeScript from "./preview-test-frame.js?raw";

const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'";

// The parent document owns frame-src. A workspace page that navigates itself
// remains subject to this policy even after its original document is gone.
function testContainer(token: string): string {
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}; frame-src about:">
<style>html,body,iframe{width:100%;height:100%;margin:0;border:0;display:block}</style><body><script>
const frame = document.createElement("iframe");
frame.setAttribute("sandbox", "allow-scripts");
addEventListener("message", event => {
  if (event.data?.token !== "${token}") return;
  if (event.source === parent && !frame.isConnected && typeof event.data.html === "string") {
    frame.srcdoc = event.data.html;
    document.body.append(frame);
  } else if (frame.isConnected && event.source === frame.contentWindow && event.origin === "null") {
    parent.postMessage(event.data, "*");
  }
});
</script>`;
}

export async function runPreviewTest(files: Record<string, string>, entry: string, actions: readonly PreviewAction[], signal: AbortSignal) {
  signal.throwIfAborted();
  const token = crypto.randomUUID();
  const args = JSON.stringify(actions).replace(/</g, "\\u003c");
  const bootstrap = `<meta http-equiv="Content-Security-Policy" content="${policy}"><script>${probeScript}(${args},"${token}")</script>`;
  const compiled = compileMultiFileSrcdoc({ entryHtml: files[entry]!, entryPath: entry, files });
  const frame = document.createElement("iframe");
  frame.title = "Agent preview test";
  frame.setAttribute("sandbox", REQUIRED_SANDBOX_FLAGS);
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  const size = document.querySelector(".preview-frame-container")?.getBoundingClientRect();
  const width = Math.min(1280, Math.max(240, size?.width || 800));
  const height = Math.min(800, Math.max(180, size?.height || 450));
  frame.style.cssText = `position:fixed;top:0;left:0;width:${width}px;height:${height}px;border:0;opacity:0;pointer-events:none`;
  frame.inert = true;
  const html = compiled.replace(/^(\s*<!doctype[^>]*>)?/i, match => match + bootstrap);
  frame.srcdoc = testContainer(token);
  frame.addEventListener("load", () => frame.contentWindow?.postMessage({ token, html }, "*"), { once: true });
  return new Promise<ReturnType<typeof previewEvidence>>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener("message", receive);
      signal.removeEventListener("abort", cancel);
      frame.remove();
    };
    const cancel = () => { cleanup(); reject(new Error(signal.aborted ? "Preview test cancelled." : "Timed out waiting for rendered preview.")); };
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow || event.origin !== "null" || event.data?.token !== token) return;
      cleanup();
      try {
        if (typeof event.data.error === "string") throw new Error(event.data.error.slice(0, 300));
        resolve(previewEvidence(event.data));
      } catch (error) { reject(error); }
    };
    const timer = setTimeout(cancel, PREVIEW_TEST_TIMEOUT);
    window.addEventListener("message", receive);
    signal.addEventListener("abort", cancel, { once: true });
    document.body.append(frame);
  });
}

export function attachPreviewTestHost(worker: Worker): void {
  worker.addEventListener("message", async ({ data }) => {
    if (data?.channel !== PREVIEW_TEST_CHANNEL || !(data.reply instanceof MessagePort)) return;
    const reply = data.reply as MessagePort;
    const controller = new AbortController();
    reply.onmessage = () => controller.abort();
    try { reply.postMessage(await runPreviewTest(data.files, data.entry, parsePreviewActions(data.actions), controller.signal)); }
    catch (error) { reply.postMessage({ error: String(error).slice(0, 500) }); }
    finally { reply.close(); }
  });
}
