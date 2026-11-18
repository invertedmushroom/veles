/**
 * @module SYS-KERNEL/workspace-intelligence
 * Mechanical pre-commit verification ("Bend Law Checks") for workspace writes
 * and zero-round structural file signature extraction for `ContextBuilder`.
 *
 * Enforces !INVARIANT [Coupling_Cohesion_Law] (Data Coupling) and
 * !INVARIANT [McCabe_Cyclomatic_Bound] (V(G) <= 10 per function).
 */
import type { WorkspaceKernelStore } from "./journal.ts";

function stripCommentsPreserveStrings(code: string): string {
  return code.replace(
    /("(?:\\[\s\S]|[^"\\])*")|('(?:\\[\s\S]|[^'\\])*')|(`(?:\\[\s\S]|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g,
    (_m, dq, sq, tq) => (dq || sq || tq ? "''" : " "),
  );
}

function checkClassicScriptSyntax(
  scriptBody: string,
  label: string,
): string | null {
  const trimmed = scriptBody.trim();
  if (!trimmed) return null;
  try {
    new Function(trimmed);
    return null;
  } catch (err) {
    if (!(err instanceof SyntaxError)) return null;
    const hint = /\bawait\b/.test(err.message)
      ? " (avoid top-level await in classic <script> tags; wrap in '(async () => { ... })()' or use a synchronous helper)"
      : "";
    return `JS SyntaxError in ${label}: ${err.message}${hint}`;
  }
}

function checkSandboxBridgeViolations(
  code: string,
  label: string,
): string[] {
  const warnings: string[] = [];
  const stripped = stripCommentsPreserveStrings(code);
  if (
    /\b(localStorage|sessionStorage)\s*\./.test(stripped) &&
    !/\btry\s*\{/.test(stripped)
  ) {
    warnings.push(
      `Direct localStorage/sessionStorage access in ${label} throws SecurityError in sandbox="allow-scripts"; use window.veles.kv.get(k) / kv.set(k, v).`,
    );
  }
  if (/\.kv\.(get|getItem)\s*\([^)]*\)\s*\.then\s*\(/.test(stripped)) {
    warnings.push(
      `window.veles.kv.get(k) in ${label} returns synchronously, not a Promise; remove .then().`,
    );
  }
  return warnings;
}

function checkPlaceholderStubComments(
  rawCode: string,
  label: string,
): string | null {
  const placeholderRe =
    /\/\/[^\r\n]*\b(chart|plot|graph|canvas|game|render\w*)\s+(rendering\s+|drawing\s+)?logic\b[^\r\n]*\bgoes\s+here\b/i;
  if (placeholderRe.test(rawCode)) {
    return `${label} contains a placeholder comment instead of working rendering code; implement complete <canvas> or <svg> drawing logic.`;
  }
  return null;
}

function verifyHtmlScriptBlock(
  label: string,
  attrs: string,
  body: string,
  hasChartJsTag: boolean,
): string[] {
  const warnings: string[] = [];
  const isModule = /\btype\s*=\s*["']module["']/i.test(attrs);
  if (!isModule) {
    const syntaxErr = checkClassicScriptSyntax(body, label);
    if (syntaxErr) warnings.push(syntaxErr);
  }
  warnings.push(...checkSandboxBridgeViolations(body, label));
  const stubWarn = checkPlaceholderStubComments(body, label);
  if (stubWarn) warnings.push(stubWarn);
  const stripped = stripCommentsPreserveStrings(body);
  if (/\bnew\s+Chart\s*\(/.test(stripped) && !hasChartJsTag) {
    warnings.push(
      `${label} calls new Chart(...) without loading Chart.js in <script src="...">; draw directly on <canvas> 2D context or include the library script tag.`,
    );
  }
  return warnings;
}

function verifyHtmlPreflight(path: string, html: string): string[] {
  const warnings: string[] = [];
  const hasChartJsTag = /<script\b[^>]*src=["'][^"']*chart(\.umd|\.min)?\.js/i.test(
    html,
  );
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = scriptRe.exec(html)) !== null) {
    const attrs = match[1] ?? "";
    if (
      /\bsrc\s*=/.test(attrs) ||
      /\btype\s*=\s*["'](application\/(ld\+)?json|importmap)["']/i.test(attrs)
    ) {
      continue;
    }
    idx += 1;
    warnings.push(
      ...verifyHtmlScriptBlock(
        `${path} inline <script #${idx}>`,
        attrs,
        match[2] ?? "",
        hasChartJsTag,
      ),
    );
  }
  return warnings;
}

function verifyJsPreflight(path: string, code: string): string[] {
  const warnings: string[] = [];
  const stripped = stripCommentsPreserveStrings(code);
  const isEsModule =
    /\.mjs$/i.test(path) || /\b(import|export)\b/.test(stripped);
  if (!isEsModule) {
    const syntaxErr = checkClassicScriptSyntax(code, path);
    if (syntaxErr) warnings.push(syntaxErr);
  }
  warnings.push(...checkSandboxBridgeViolations(code, path));
  const stubWarn = checkPlaceholderStubComments(code, path);
  if (stubWarn) warnings.push(stubWarn);
  return warnings;
}

function verifyJsonPreflight(path: string, content: string): string[] {
  try {
    JSON.parse(content);
    return [];
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return [`Invalid JSON in ${path}: ${msg}`];
  }
}

/**
 * Runs sub-millisecond mechanical verification ("Bend Law Checks") on workspace
 * files written via `workspace.write_file` or `workspace.edit_file`.
 */
export function verifyWorkspaceFilePreflight(
  path: string,
  content: string,
): string[] {
  if (/\.html?$/i.test(path)) {
    return verifyHtmlPreflight(path, content);
  }
  if (/\.(m?js)$/i.test(path)) {
    return verifyJsPreflight(path, content);
  }
  if (/\.json$/i.test(path)) {
    return verifyJsonPreflight(path, content);
  }
  return [];
}

export function formatPreflightDiagnosticSuffix(
  warnings: readonly string[],
): string {
  if (warnings.length === 0) return "";
  return (
    "\n" +
    warnings.map((w) => `[PREFLIGHT WARNING: ${w}]`).join("\n")
  );
}

function summarizeCsvSignature(
  content: string,
  delimiter: string,
  kind: "csv" | "tsv",
): string | null {
  const lines = content
    .trim()
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length === 0) return `${kind}: empty`;
  const headers = lines[0]!
    .split(delimiter)
    .map((h) => h.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean)
    .slice(0, 8);
  const rowCount = Math.max(0, lines.length - 1);
  return `${kind}: ${rowCount} rows, cols: [${headers.join(", ")}]`;
}

function summarizeJsonSignature(content: string): string | null {
  try {
    const parsed: unknown = JSON.parse(content);
    if (Array.isArray(parsed)) {
      const first = parsed[0];
      const itemKeys =
        typeof first === "object" && first !== null && !Array.isArray(first)
          ? Object.keys(first as Record<string, unknown>).slice(0, 8)
          : [];
      return itemKeys.length > 0
        ? `json: array[${parsed.length}], itemKeys: [${itemKeys.join(", ")}]`
        : `json: array[${parsed.length}]`;
    }
    if (typeof parsed === "object" && parsed !== null) {
      const keys = Object.keys(parsed as Record<string, unknown>).slice(0, 8);
      return `json: object, keys: [${keys.join(", ")}]`;
    }
    return `json: ${typeof parsed}`;
  } catch {
    return "json: invalid";
  }
}

function extractRegexMatches(
  text: string,
  re: RegExp,
  limit: number,
  prefix = "",
): string[] {
  const found: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null && found.length < limit) {
    const val = match[1]?.trim();
    if (val && !found.includes(`${prefix}${val}`)) {
      found.push(`${prefix}${val}`);
    }
  }
  return found;
}

function summarizeHtmlSignature(html: string): string | null {
  const parts: string[] = [];
  if (/<canvas\b/i.test(html)) parts.push("<canvas>");
  if (/<svg\b/i.test(html)) parts.push("<svg>");
  const refs = [
    ...extractRegexMatches(html, /<link\b[^>]*href=["']([^"']+)["']/gi, 4),
    ...extractRegexMatches(html, /<script\b[^>]*src=["']([^"']+)["']/gi, 4),
  ].slice(0, 5);
  if (refs.length > 0) parts.push(`refs: [${refs.join(", ")}]`);
  const ids = extractRegexMatches(html, /\bid=["']([a-zA-Z0-9_-]+)["']/gi, 6, "#");
  if (ids.length > 0) parts.push(`ids: [${ids.join(", ")}]`);
  return parts.length > 0 ? `html: ${parts.join(", ")}` : "html";
}

function summarizeJsSignature(code: string): string | null {
  const fns = [
    ...extractRegexMatches(
      code,
      /\b(?:async\s+)?function\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s*\(/g,
      6,
    ),
    ...extractRegexMatches(
      code,
      /\b(?:const|let)\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>/g,
      4,
    ),
  ].slice(0, 6);
  return fns.length > 0 ? `js: fns: [${fns.join(", ")}]` : null;
}

/**
 * Extracts a compact, single-line structural signature for a workspace file
 * so `ContextBuilder` can expose dataset columns, JSON keys, HTML IDs, and JS functions
 * directly in the OPFS workspace tree without extra tool round-trips.
 */
export function summarizeWorkspaceFileSignature(
  path: string,
  content: string,
): string | null {
  if (!content || content.startsWith("data:")) return null;
  if (/\.csv$/i.test(path)) return summarizeCsvSignature(content, ",", "csv");
  if (/\.tsv$/i.test(path)) return summarizeCsvSignature(content, "\t", "tsv");
  if (/\.json$/i.test(path)) return summarizeJsonSignature(content);
  if (/\.html?$/i.test(path)) return summarizeHtmlSignature(content);
  if (/\.(m?js|tsx?)$/i.test(path)) return summarizeJsSignature(content);
  if (/\.svg$/i.test(path)) {
    const vb = /\bviewBox=["']([^"']+)["']/i.exec(content)?.[1];
    return vb ? `svg: viewBox="${vb}"` : "svg";
  }
  return null;
}

export async function collectWorkspaceFileSignatures(
  store: WorkspaceKernelStore,
  fileTree: Readonly<Record<string, string>>,
): Promise<Record<string, string>> {
  const signatures: Record<string, string> = {};
  for (const path of Object.keys(fileTree)) {
    try {
      const text = await store.readFileText(path);
      if (text.length <= 250_000) {
        const sig = summarizeWorkspaceFileSignature(path, text);
        if (sig) signatures[path] = sig;
      }
    } catch {
      // Binary or non-UTF8 blob; skip structural signature
    }
  }
  return signatures;
}
