/**
 * @module SYS-UI/file-tree
 * Pure workspace file-tree builder and upload/creation path helpers.
 * Zero kernel or DOM dependencies (`!INVARIANT [Coupling_Cohesion_Law]`).
 * Cyclomatic complexity V(G) <= 10 per function.
 */

export interface WorkspaceFolderNode {
  readonly kind: "folder";
  readonly name: string;
  readonly path: string;
  readonly fileCount: number;
  readonly children: readonly WorkspaceTreeNode[];
}

export interface WorkspaceFileNode {
  readonly kind: "file";
  readonly name: string;
  readonly path: string;
}

export type WorkspaceTreeNode = WorkspaceFolderNode | WorkspaceFileNode;

interface MutableFolder {
  readonly name: string;
  readonly path: string;
  readonly folders: Map<string, MutableFolder>;
  readonly files: WorkspaceFileNode[];
}

function createMutableFolder(name: string, path: string): MutableFolder {
  return { name, path, folders: new Map(), files: [] };
}

function insertPathIntoFolder(root: MutableFolder, fullPath: string): void {
  const segments = fullPath.split("/").filter(Boolean);
  if (segments.length === 0) return;
  let current = root;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i]!;
    const folderPath = current.path ? `${current.path}/${seg}` : seg;
    let next = current.folders.get(seg);
    if (!next) {
      next = createMutableFolder(seg, folderPath);
      current.folders.set(seg, next);
    }
    current = next;
  }
  const fileName = segments[segments.length - 1]!;
  current.files.push({ kind: "file", name: fileName, path: fullPath });
}

function freezeFolder(folder: MutableFolder): WorkspaceFolderNode {
  const childFolders = [...folder.folders.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(freezeFolder);
  const childFiles = [...folder.files].sort((a, b) => a.name.localeCompare(b.name));
  const nestedCount = childFolders.reduce((sum, child) => sum + child.fileCount, 0);
  return {
    kind: "folder",
    name: folder.name,
    path: folder.path,
    fileCount: nestedCount + childFiles.length,
    children: [...childFolders, ...childFiles],
  };
}

export function buildWorkspaceFileTree(
  paths: readonly string[],
): readonly WorkspaceTreeNode[] {
  const root = createMutableFolder("", "");
  for (const path of paths) {
    insertPathIntoFolder(root, path);
  }
  return freezeFolder(root).children;
}

const BINARY_MEDIA_EXT = /\.(png|jpe?g|webp|gif|bmp|ico|avif|mp3|wav|ogg|mp4|webm|pdf|woff2?|ttf|otf)$/i;

export function inferUploadTargetPath(rawName: string, folderPrefix = ""): string {
  const cleanName = rawName
    .replace(/\\/g, "/")
    .split("/")
    .filter((seg) => seg && seg !== "." && seg !== "..")
    .join("/");
  if (!cleanName) return "assets/untitled";
  const cleanPrefix = folderPrefix
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");
  if (cleanPrefix) return `${cleanPrefix}/${cleanName}`;
  if (cleanName.includes("/")) return cleanName;
  return BINARY_MEDIA_EXT.test(cleanName) ? `assets/${cleanName}` : cleanName;
}

export function starterContentForPath(path: string): string {
  if (/\.html$/i.test(path)) {
    const title = path.split("/").pop()?.replace(/\.html$/i, "") || "Page";
    return `<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1" />\n  <title>${title}</title>\n</head>\n<body>\n  <main>\n    <h1>${title}</h1>\n  </main>\n</body>\n</html>\n`;
  }
  if (/\.svg$/i.test(path)) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 160">\n  <rect width="240" height="160" rx="12" fill="#15242e" />\n</svg>\n`;
  }
  if (/\.json$/i.test(path)) {
    return "{\n  \n}\n";
  }
  return "";
}

export function inferFileIcon(path: string): string {
  if (/\.html$/i.test(path)) return "🌐";
  if (/\.css$/i.test(path)) return "🎨";
  if (/\.(?:js|mjs|cjs|ts|tsx|jsx)$/i.test(path)) return "⚡";
  if (/\.json$/i.test(path)) return "{}";
  if (/\.(?:svg|png|jpe?g|webp|gif)$/i.test(path)) return "🖼";
  if (/\.(?:md|txt|csv|tsv)$/i.test(path)) return "📄";
  return "·";
}
