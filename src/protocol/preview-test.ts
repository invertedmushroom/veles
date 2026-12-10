export type PreviewAction =
  | { type: "click"; selector: string }
  | { type: "key"; key: string }
  | { type: "tap"; x: number; y: number }
  | { type: "fill"; selector: string; value: string };

function bounded(value: unknown, max: number): string {
  if (typeof value !== "string" || value.length > max) throw new Error("Invalid preview action argument.");
  return value;
}

export function parsePreviewActions(raw: unknown): PreviewAction[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 4) throw new Error("Choose up to four preview actions.");
  return raw.map(a => {
    if (a?.type === "key" && a.key) return { type: "key", key: bounded(a.key, 32) };
    if (a?.type === "tap") {
      return { type: "tap", x: coordinate(a.x, 1280), y: coordinate(a.y, 800) };
    }
    const selector = bounded(a?.selector, 180);
    if (a.type === "click") return { type: "click", selector };
    if (a.type === "fill") return { type: "fill", selector, value: bounded(a.value, 250) };
    throw new Error("Unknown preview action.");
  });
}

function coordinate(value: unknown, limit: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value >= limit) throw new Error("Tap inside the reported viewport.");
  return value;
}

export const PREVIEW_TEST_CHANNEL = "veles:preview-test";
export const PREVIEW_TEST_TIMEOUT = 8000;

export function previewManifestSignature(tree: Readonly<Record<string, string>>): string {
  return JSON.stringify(Object.keys(tree).sort().map(path => [path, tree[path]]));
}

export function previewEvidence(raw: unknown): { report: string; image?: string } {
  const data = raw as { report?: unknown; image?: unknown } | null;
  if (typeof data?.report !== "string" || data.report.length > 24000) throw new Error("Invalid preview report.");
  if (data.image === undefined) return { report: data.report };
  if (typeof data.image !== "string" || data.image.length > 180000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(data.image)) {
    throw new Error("Invalid preview image.");
  }
  return { report: data.report, image: data.image };
}
