import { parsePreviewActions, previewEvidence, previewManifestSignature, PREVIEW_TEST_CHANNEL, PREVIEW_TEST_TIMEOUT } from "../protocol/preview-test.ts";
import { computeSha256Hex } from "./blobs.ts";
import type { WorkerPortLike } from "../protocol/types.ts";
import { assertSafeWorkspacePath, type RegisteredBrowserTool } from "./tools.ts";

function requestPreview(port: WorkerPortLike, request: object, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const { port1, port2 } = new MessageChannel();
  return new Promise<ReturnType<typeof previewEvidence>>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      port1.close();
    };
    const cancel = () => {
      port1.postMessage("cancel");
      cleanup();
      reject(new Error(signal?.aborted ? "Preview test cancelled." : "Preview test timed out."));
    };
    const timer = setTimeout(cancel, PREVIEW_TEST_TIMEOUT + 1000);
    signal?.addEventListener("abort", cancel, { once: true });
    port1.onmessage = ({ data }) => {
      cleanup();
      try {
        if (typeof data?.error === "string") throw new Error(data.error.slice(0, 500));
        resolve(previewEvidence(data));
      } catch (error) { reject(error); }
    };
    try { port.postMessage({ channel: PREVIEW_TEST_CHANNEL, ...request, reply: port2 }, [port2]); }
    catch (error) { cleanup(); port2.close(); reject(error); }
  });
}

export function createPreviewTestTool(port: WorkerPortLike): RegisteredBrowserTool {
  return {
    spec: {
      name: "preview.test", effectClass: "pure_read", requiresApproval: false,
      description: "Open a fresh isolated copy of a committed workspace HTML page. Inspect DOM text, controls, canvas pixels, errors and sampled frame timing before/after synthetic inputs. Use for visual, interaction and lag reports. Returns a final image of the first canvas when available.",
      parametersSchema: {
        type: "object", properties: {
          entry: { type: "string", description: "Workspace HTML path, defaults to preview/index.html or first HTML entry." },
          actions: { type: "array", maxItems: 4, items: { type: "object", required: ["type"], properties: {
            type: { type: "string", enum: ["click", "key", "fill", "tap"] },
            selector: { type: "string", description: "CSS selector for click or fill." },
            key: { type: "string", description: "KeyboardEvent.key, e.g. ArrowRight, d, or a space." },
            value: { type: "string", description: "Text to fill." },
            x: { type: "integer", description: "Tap X in viewport CSS pixels." },
            y: { type: "integer", description: "Tap Y in viewport CSS pixels." },
          } } },
        },
      },
    },
    async handler(args, store, signal) {
      const actions = parsePreviewActions(args.actions);
      const { files, fileHashes } = await store.getFileSnapshot();
      const entries = ["preview/index.html", "index.html", ...Object.keys(files).sort()];
      const entry = args.entry === undefined ? entries.find(p => /\.html?$/i.test(p) && Object.hasOwn(files, p)) : assertSafeWorkspacePath(args.entry);
      if (!entry || !/\.html?$/i.test(entry) || !Object.hasOwn(files, entry)) throw new Error("Choose a committed workspace HTML file.");
      if (Object.values(files).reduce((n, file) => n + file.length, 0) > 32 * 1024 * 1024) throw new Error("Workspace exceeds the preview test size limit.");
      const result = await requestPreview(port, { entry, files, actions }, signal);
      const workspaceHash = await computeSha256Hex(new TextEncoder().encode(previewManifestSignature(fileHashes)));
      return {
        outputText: JSON.stringify({ entry, entryHash: fileHashes[entry], workspaceHash, observation: JSON.parse(result.report) }),
        ...(result.image ? { imageDataUrls: [result.image] } : {}),
      };
    },
  };
}
