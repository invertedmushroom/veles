import { expect, test, type Page } from "@playwright/test";
import { PROGRAM_FRAME_POLICY } from "../../src/ui/program-host.ts";
import {
  echoListProgram,
  exitProgram,
  foreignImportProgram,
  printProgram,
  spinProgram,
} from "../wasm-fixtures.ts";

const PROGRAM_FRAME = "iframe[title='Program sandbox']";

async function uploadFiles(page: Page, files: Record<string, Uint8Array | string>) {
  // Uploads are ignored until this tab holds the workspace lease.
  await expect(page.getByLabel("Switch Workspace")).toBeEnabled();
  await page.getByRole("button", { name: "Browse files", exact: true }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "+ Upload", exact: true }).click();
  await (await chooser).setFiles(Object.entries(files).map(([name, content]) => ({
    name,
    mimeType: "application/wasm",
    buffer: Buffer.from(content),
  })));
  for (const name of Object.keys(files)) {
    await expect(page.locator(`.item-row[data-file-path='${name}']`)).toBeVisible();
  }
}

async function openProgram(page: Page, name: string) {
  if (!await page.locator("#workspace-browser").isVisible()) {
    await page.getByRole("button", { name: "Browse files", exact: true }).click();
  }
  await page.locator(`.item-row[data-file-path='${name}']`).click();
  await expect(page.locator(".program-runner")).toContainText(`Program: ${name}`);
}

const status = (page: Page) => page.locator(".program-runner [role='status']");
const output = (page: Page) => page.getByRole("log", { name: "Program output" });
const run = (page: Page) => page.getByRole("button", { name: "▶ Run", exact: true });

test("runs uploaded WASI programs with arguments and reports output and exit codes", async ({ page }) => {
  await page.goto("/");
  await uploadFiles(page, {
    "hello.wasm": printProgram("hello from an uploaded program\n"),
    "args.wasm": echoListProgram("args"),
    "exit.wasm": exitProgram(7),
  });

  await openProgram(page, "hello.wasm");
  await expect(page.getByLabel("Edit hello.wasm")).toHaveCount(0);
  await run(page).click();
  await expect(output(page)).toHaveText("hello from an uploaded program\n");
  await expect(status(page)).toHaveText("Exited with code 0.");
  await expect(page.locator(PROGRAM_FRAME)).toHaveCount(0);

  await openProgram(page, "args.wasm");
  await page.getByLabel("Arguments").fill('first "two words"');
  await page.getByLabel("Arguments").press("Enter");
  await expect(status(page)).toHaveText("Exited with code 0.");
  expect(await output(page).textContent()).toBe("args.wasm\0first\0two words\0");

  await openProgram(page, "exit.wasm");
  await run(page).click();
  await expect(status(page)).toHaveText("Exited with code 7.");

  // The program file survives a reload byte for byte and still runs.
  await page.reload();
  await openProgram(page, "hello.wasm");
  await run(page).click();
  await expect(output(page)).toHaveText("hello from an uploaded program\n");
});

test("stops a program that never returns while the page stays responsive", async ({ page }) => {
  await page.goto("/");
  await uploadFiles(page, { "spin.wasm": spinProgram() });
  await openProgram(page, "spin.wasm");

  await run(page).click();
  await expect(status(page)).toHaveText("Running…");
  await expect(page.locator(PROGRAM_FRAME)).toHaveAttribute("sandbox", "allow-scripts");
  await expect(run(page)).toBeDisabled();

  await page.getByRole("button", { name: "■ Stop", exact: true }).click();
  await expect(status(page)).toHaveText("Stopped.");
  await expect(page.locator(PROGRAM_FRAME)).toHaveCount(0);

  await run(page).click();
  await expect(status(page)).toHaveText("Running…");
  // Leaving the program's panel ends it.
  await page.getByRole("button", { name: "Browse files", exact: true }).click();
  await page.getByRole("button", { name: "+ New File", exact: true }).click();
  await page.getByLabel("New file path").fill("notes.txt");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.locator(".inspector-pane")).toContainText("File: notes.txt");
  await expect(page.locator(PROGRAM_FRAME)).toHaveCount(0);
});

test("explains why a file cannot run instead of running it", async ({ page }) => {
  await page.goto("/");
  await uploadFiles(page, {
    "glue.wasm": foreignImportProgram(),
    "notwasm.wasm": "this is plain text",
  });

  await openProgram(page, "glue.wasm");
  await run(page).click();
  await expect(status(page)).toContainText('Cannot run this file. It imports "env"');
  await expect(status(page)).toContainText("needs its JavaScript file");
  await expect(status(page)).toHaveAttribute("data-status", "rejected");

  await openProgram(page, "notwasm.wasm");
  await run(page).click();
  await expect(status(page)).toContainText("It is not a valid WebAssembly module");
  await expect(page.locator(PROGRAM_FRAME)).toHaveCount(0);
});

test("the program frame policy denies network access from the frame and its worker", async ({ page }) => {
  await page.goto("/");
  const probe = (policy: string) => page.evaluate(({ policy, target }) => new Promise<Record<string, string>>((resolve) => {
    const request = `fetch(${JSON.stringify(target)}, { mode: "no-cors" }).then(() => "reached", () => "blocked")`;
    const worker = `data:text/javascript,${encodeURIComponent(`${request}.then((result) => postMessage(result));`)}`;
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.hidden = true;
    frame.srcdoc = `<!doctype html>${policy ? `<meta http-equiv="Content-Security-Policy" content="${policy}">` : ""}<script>
      const results = {};
      const report = (key, value) => { results[key] = value; if (Object.keys(results).length === 2) parent.postMessage({ probe: results }, "*"); };
      ${request}.then((result) => report("frame", result));
      try {
        const worker = new Worker(${JSON.stringify(worker)});
        worker.onmessage = (message) => report("worker", message.data);
        worker.onerror = () => report("worker", "worker failed to start");
      } catch (error) { report("worker", "worker failed to start"); }
    <\/script>`;
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow || !event.data?.probe) return;
      removeEventListener("message", receive);
      frame.remove();
      resolve(event.data.probe);
    };
    addEventListener("message", receive);
    document.body.append(frame);
  }), { policy, target: new URL("/pwa-icon.svg", page.url()).href });

  // Without a policy the same requests succeed, so the denial below is the policy's doing.
  expect(await probe("")).toEqual({ frame: "reached", worker: "reached" });
  expect(await probe(PROGRAM_FRAME_POLICY)).toEqual({ frame: "blocked", worker: "blocked" });
});
