import { expect, test } from "@playwright/test";
import { configureOfflineRun } from "./workbench-helpers.ts";

test("sends pasted, dropped and picked attachments and retests the rendered app after a script edit", async ({ page, context }) => {
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  const pdf = Buffer.from("%PDF-1.4\n%%EOF");
  const entry = '<!doctype html><button id="inc">Count 0</button><canvas width="50" height="40"></canvas><script src="main.js"></script>';
  const script = `const b=document.querySelector("button"), ctx=document.querySelector("canvas").getContext("2d");
    b.onclick=()=>b.textContent="Count 1";
    document.addEventListener("keydown", e=>{if(e.key==="d"){ctx.fillStyle="red";ctx.fillRect(0,0,50,40)}});`;
  const fn = (name: string, args: object) => ({ name, arguments: JSON.stringify(args) });
  const write = (path: string, content: string) => fn("workspace__write_file", { path, content });
  const probe = fn("preview__test", { actions: [{ type: "click", selector: "#inc" }, { type: "key", key: "d" }] });
  const requests: {messages: {role: string; content: any}[]; tools: {function: {name: string}}[]}[] = [];
  await context.route("https://api.openai.com/v1/chat/completions", async route => {
    requests.push(route.request().postDataJSON());
    const calls = requests.length === 1 ? [write("preview/index.html", entry), write("preview/main.js", script), probe] :
      requests.length === 2 ? [write("preview/main.js", script.replace("Count 1", "Count 2")), probe] : [];
    const tool_calls = calls.map((f, index) => ({ index, id: `call-${requests.length}-${index}`, type: "function", function: f }));
    const choice = { delta: { content: calls.length ? "" : "Rendered checks finished.", tool_calls }, finish_reason: calls.length ? "tool_calls" : "stop" };
    await route.fulfill({ contentType: "text/event-stream", body: "data: " + JSON.stringify({ choices: [choice] }) + "\n\ndata: [DONE]\n\n" });
  });
  await page.goto("/");
  await configureOfflineRun(page, "openai");
  const prompt = page.getByRole("textbox", { name: "Message Veles" });
  await prompt.fill("");
  await prompt.evaluate((el, png) => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], "scene.png", { type: "image/png" }));
    el.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
  }, png);
  await expect(page.getByRole("button", { name: "Remove scene.png" })).toBeVisible();
  await prompt.evaluate(el => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["Expected behavior"], "spec.md", { type: "text/markdown" }));
    el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }));
  });
  await expect(page.getByRole("button", { name: "Remove spec.md" })).toBeVisible();
  await page.getByLabel("Chat attachments").setInputFiles({ name: "notes.pdf", mimeType: "application/pdf", buffer: pdf });
  await expect(page.getByRole("button", { name: "Remove notes.pdf" })).toBeVisible();
  await page.getByRole("button", { name: "Run Prompt" }).click();
  await expect(page.getByText("Rendered checks finished.", { exact: true })).toBeVisible({ timeout: 20000 });
  expect(requests[0]!.tools.map(t => t.function.name)).toContain("preview__test");
  const parts = requests[0]!.messages.find(m => m.role === "user" && Array.isArray(m.content))!.content;
  expect(parts).toEqual(expect.arrayContaining([
    { type: "image_url", image_url: { url: "data:image/png;base64," + png } },
    { type: "text", text: "[Document: spec.md]\nExpected behavior" },
    { type: "file", file: { filename: "notes.pdf", file_data: "data:application/pdf;base64," + pdf.toString("base64") } },
  ]));
  const hashes = [];
  for (const count of [1, 2]) {
    const messages = requests[count]!.messages;
    const latest = messages.filter(m => m.role === "tool").at(-1)!.content;
    expect(latest).toContain('"observation"');
    const { observation, workspaceHash } = JSON.parse(latest);
    expect(workspaceHash).toMatch(/^[a-f0-9]{64}$/);
    hashes.push(workspaceHash);
    expect(observation.before.text).toBe("Count 0");
    expect(observation.after.text).toBe("Count " + count);
    expect(observation.canvasPixelsChanged).toBe(true);
    expect(observation.frameIntervalsMs).toHaveLength(8);
    expect(observation.errors).toEqual([]);
    expect(messages.some(m => Array.isArray(m.content) && m.content.some((p: any) => p.image_url?.url.startsWith("data:image/jpeg;base64,")))).toBe(true);
  }
  expect(new Set(hashes).size).toBe(2);
  await expect(page.locator('iframe[title="Agent preview test"]')).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".chat-attachments").getByText("spec.md")).toBeVisible();
  await expect(page.locator(".chat-attachments img")).toHaveAttribute("src", "data:image/png;base64," + png);
});

test("probes form input and canvas taps, reports unavailable controls and releases a cancelled frame", async ({ page }) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const modulePath = "/src/ui/preview-test.ts";
    const { runPreviewTest } = await import(modulePath);
    const entry = "index.html";
    const files = { [entry]: `<input id="label"><output></output><button hidden id="hidden">Hidden</button>
      <canvas width="50" height="50" style="position:fixed;left:40px;top:80px"></canvas><script>
      document.querySelector("canvas").onpointerdown = e => document.querySelector("output").textContent =
        document.querySelector("input").value + " at " + e.clientX + "," + e.clientY;
      </script>` };
    const controller = new AbortController();
    const result = await runPreviewTest(files, entry, [
      { type: "fill", selector: "#label", value: "Turtle" }, { type: "tap", x: 62, y: 93 },
      { type: "click", selector: "#hidden" },
    ], controller.signal);
    const pending = runPreviewTest(files, entry, [], controller.signal);
    controller.abort();
    const cancelled = await pending.then(() => "", (e: Error) => e.message);
    return { observation: JSON.parse(result.report), cancelled };
  });
  expect(result.observation.after.text).toContain("Turtle at 62,93");
  expect(result.observation.actions[2].error).toContain("hidden");
  expect(result.cancelled).toContain("cancelled");
  await expect(page.locator('iframe[title="Agent preview test"]')).toHaveCount(0);
});
