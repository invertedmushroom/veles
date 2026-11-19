import type { WorkspaceKernelStore } from "./journal.ts";
import type { RegisteredBrowserTool } from "./tools.ts";
import type { WorkspaceVerificationResult } from "../protocol/types.ts";

// The two functions are compiled separately inside the sandbox. Only the
// module's exports cross into the test. Only a literal true passes.
export const VERIFY_BODY = `
const subjectModule = { exports: {} };
loadSubject(subjectModule, subjectModule.exports);
const verdict = checkSubject(subjectModule.exports);
if (verdict !== true) {
  if (verdict instanceof Promise) verdict.catch(() => {});
  throw new Error(typeof verdict === "string" ? verdict.slice(0, 500) : "Test must return true to pass.");
}
`;

type RunCheck = (source: string, test: string, signal?: AbortSignal) => Promise<void>;

async function checkedInput(store: WorkspaceKernelStore, tree: Readonly<Record<string, string>>, path: string) {
  if (!Object.hasOwn(tree, path)) throw new Error(`Check input missing: ${path}`);
  return store.readFileText(path, tree[path]);
}

export function createVerificationTool(validatePath: (path: unknown) => string, execute: RunCheck): RegisteredBrowserTool {
  return {
    spec: {
      name: "workspace.verify", effectClass: "pure_read", requiresApproval: false,
      description: "Run a committed JavaScript test against one committed self-contained CommonJS source file. The synchronous test receives its exports as subject. Return true to pass, or throw/return a diagnostic string. No imports, DOM, network or workspace writes. On failure repair the source and rerun the same test.",
      parametersSchema: {
        type: "object", required: ["sourcePath", "testPath"],
        properties: { sourcePath: { type: "string" }, testPath: { type: "string" } },
      },
    },
    async handler(args, store, signal) {
      const sourcePath = validatePath(args.sourcePath);
      const testPath = validatePath(args.testPath);
      if (sourcePath === testPath) throw new Error("Choose separate source and test files.");
      const tree = await store.getFileTree();
      const inputs = {
        sourcePath, sourceHash: Object.hasOwn(tree, sourcePath) ? tree[sourcePath]! : null,
        testPath, testHash: Object.hasOwn(tree, testPath) ? tree[testPath]! : null,
      };
      let status: WorkspaceVerificationResult["status"] = "unavailable";
      let diagnostic = "";
      try {
        const [source, test] = await Promise.all([sourcePath, testPath].map(path => checkedInput(store, tree, path)));
        status = "failed";
        await execute(source, test, signal);
        status = "passed";
      } catch (err) {
        signal?.throwIfAborted();
        diagnostic = (err instanceof Error ? err.message : String(err)).slice(0, 500);
        if (diagnostic.startsWith("ERR_SCRIPT_SANDBOX_UNAVAILABLE")) status = "unavailable";
      }
      return { outputText: JSON.stringify({ ...inputs, status, diagnostic } satisfies WorkspaceVerificationResult) };
    },
  };
}
