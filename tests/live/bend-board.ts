import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { bundleBoardPreview } from "./bend-board-preview.ts";
import { chromium, type Page } from "@playwright/test";
import { loadEnv } from "vite";
import { OpenAICompatibleAdapter } from "../../src/inference/openai-compatible.ts";
import { ContentAddressedBlobStore, InMemoryBlobBackend } from "../../src/kernel/blobs.ts";
import { InMemoryJournalBackend, WorkspaceKernelStore } from "../../src/kernel/journal.ts";
import { InMemoryLockProvider } from "../../src/kernel/lock.ts";
import { AgentKernelRuntime } from "../../src/kernel/runtime.ts";
import { BrowserToolRegistry } from "../../src/kernel/tools.ts";
import { DEFAULT_BROWSER_PROVIDER } from "../../src/ui/service-presets.ts";

const corePath = process.argv[2];
if (!corePath) throw new Error("Pass the pinned workshop dist/bend-core.js path. Add --live to run the model repair.");
const example = async (path: string) =>
  (await readFile(new URL("../../examples/task-board/" + path, import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const [core, driver, source, proof, testBody] = await Promise.all([
  readFile(corePath, "utf8"), readFile(new URL("./bend-board-worker.js", import.meta.url), "utf8"),
  example("bend/Board.bend"), example("bend/Proof.bend"), example("checks/card-ids.js"),
]);
const adapter = await example("bend/board-adapter.js");
const workerSource = [core, adapter, driver].join("\n");
const row = "card{id, destination} <> rest";
const duplicate = "card{id, old} <> " + row;
assert.equal(source.split(row).length, 2, "Mutation must target exactly one branch");
const broken = source.replace(row, duplicate);
const rareHelper = `
def put_rare(rare: Bool, +id: U32, old: Bool, destination: Bool, rest: List<Card>) -> List<Card>:
  match rare:
    case True{}:
      ${duplicate}
    case False{}:
      ${row}
`;
const rare = source.replace(row, "put_rare(U32.is_eq(id, 99), id, old, destination, rest)")
  .replace("def put(", rareHelper + "\ndef put(");

interface Verdict { checked: boolean; proof: string; testPassed: boolean; diagnostic: string; copiesOf99: number; emitted: string }

async function evaluate(page: Page, board: string): Promise<Verdict> {
  return page.evaluate(async ({ workerSource, board, proof, testBody }) => {
    const url = URL.createObjectURL(new Blob([workerSource], { type: "text/javascript" }));
    const worker = new Worker(url);
    let timer: number | undefined;
    try {
      return await new Promise<Verdict>((resolve, reject) => {
        timer = window.setTimeout(() => reject(new Error("Bend check exceeded 10 seconds")), 10000);
        worker.onerror = event => reject(new Error(event.message));
        worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data);
        worker.postMessage({ files: { "Board.bend": board, "Proof.bend": proof }, testBody });
      });
    } finally {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
    }
  }, { workerSource, board, proof, testBody });
}

async function repair(page: Page, failure: Verdict) {
  const env = loadEnv("development", process.cwd(), "");
  const apiKey = env.VITE_OPENAI_API_KEY || env.OPENAI_API_KEY;
  if (!apiKey?.trim()) throw new Error("Configure the workbench OpenAI key to run --live");
  const lease = await new InMemoryLockProvider().acquireWorkspaceLease("bend-board", "worker");
  const store = new WorkspaceKernelStore(new InMemoryJournalBackend(), new ContentAddressedBlobStore(new InMemoryBlobBackend()), lease);
  await store.initWorkspace("Bend board repair");
  await store.writeWorkspaceFile("Board.bend", broken);
  await store.writeWorkspaceFile("Proof.bend", proof);
  const registry = new BrowserToolRegistry(store);
  const edit = registry.getToolDefinitions().find(tool => tool.name === "workspace.edit_file")!;
  let attempts = 0;
  const [prefix, suffix] = broken.split(duplicate);
  registry.registerTool({
    spec: { ...edit, name: "board.edit", description: "Edit the matching-card branch in Board.bend using target and replacement. The checker and browser test run after each proposed edit." },
    async handler(args, _store, signal) {
      attempts++;
      if (args.path !== "Board.bend") throw new Error("Only the Board.bend matching-card branch is editable");
      const result = await registry.executeTool({ runId: "repair", operationId: "candidate", toolName: edit.name, effectClass: edit.effectClass, args, signal });
      const next = result.fileUpdates?.["Board.bend"];
      if (typeof next !== "string" || !next.startsWith(prefix) || !next.endsWith(suffix)) throw new Error("Keep edits inside the matching-card branch");
      const expression = next.slice(prefix.length, -suffix.length);
      if (!/^[\w \t{},<>]+$/.test(expression)) throw new Error("Expected one Bend constructor/list expression");
      const check = await evaluate(page, next);
      const { emitted, ...verdict } = check;
      return { fileUpdates: result.fileUpdates, outputText: JSON.stringify(verdict) };
    },
  });
  const runtime = new AgentKernelRuntime(store, new OpenAICompatibleAdapter(), registry, registry.getToolDefinitions());
  const state = await runtime.startRun("repair",
    "Repair the matching-card branch in Board.bend. Moving a card must preserve every ID exactly once and place the selected card in the destination. " +
    "Read the source, use board.edit, and check its verdict. The proof is fixed. Initial Bend diagnostic:\n" + failure.proof,
    { ...DEFAULT_BROWSER_PROVIDER, apiKey }, { sessionId: "session-main", allowedTools: ["workspace.read_file", "board.edit"] }, AbortSignal.timeout(90000));
  assert.equal(state, "completed");
  assert.ok(attempts > 0);
  assert.equal(await store.readFileText("Proof.bend"), proof);
  const final = await evaluate(page, await store.readFileText("Board.bend"));
  assert.ok(final.checked && final.testPassed && final.copiesOf99 === 1);
  console.log(`${DEFAULT_BROWSER_PROVIDER.model}: original proof and JS test passed. Edit attempts: ${attempts}.`);
}

const browser = await chromium.launch({ executablePath: process.env.VELES_BROWSER_PATH || undefined });
try {
  const page = await browser.newPage({ offline: true });
  await page.addScriptTag({ content: core });
  assert.equal(await page.evaluate("BendCore.VERSION + '/' + BendCore.COMMIT"), "2.0.40/624dd9f");
  const cases = [
    { name: "correct", board: source, checked: true, tested: true, copies: 1 },
    { name: "duplicate", board: broken, checked: false, tested: false, copies: 2 },
    { name: "duplicate ID 99 only", board: rare, checked: false, tested: true, copies: 2 },
    { name: "ignore destination", board: source.replace(row, "card{id, old} <> rest"), checked: true, tested: false, copies: 1 },
  ];
  let failure: Verdict | undefined;
  for (const scenario of cases) {
    const result = await evaluate(page, scenario.board);
    assert.deepEqual([result.checked, result.testPassed, result.copiesOf99], [scenario.checked, scenario.tested, scenario.copies], scenario.name + ": " + result.proof);
    console.log(`${scenario.name}: ID proof ${result.checked ? "pass" : "fail"}, JS test ${result.testPassed ? "pass" : "fail"}, ID 99 count ${result.copiesOf99}.`);
    if (scenario.name === "correct") {
      const script = await bundleBoardPreview(result.emitted, adapter);
      if (process.argv.includes("--write-preview")) {
        await writeFile(new URL("../../examples/task-board/preview/board.js", import.meta.url), script);
      }
      assert.equal(await example("preview/board.js"), script, "Rebuild the Bend preview with --write-preview");
    }
    if (scenario.name === "duplicate") {
      assert.match(result.proof, /id <> id <> ids\(rest\)/);
      assert.match(result.diagnostic, /occurs 2 times/);
      failure = result;
    }
  }
  if (process.argv.includes("--live")) await repair(page, failure!);
} finally {
  await browser.close();
}
