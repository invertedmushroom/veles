import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { configureOfflineRun } from "./workbench-helpers.ts";

test("checks a generated board, repairs the duplicate and marks later edits stale", async ({ page, context }) => {
  const sourcePath = "preview/board.js";
  const testPath = "checks/card-ids.js";
  const fixture = (path: string) => readFile(new URL("../../examples/task-board/" + path, import.meta.url), "utf8");
  const [source, check, html] = await Promise.all([sourcePath, testPath, "preview/index.html"].map(fixture));
  const correct = "cards.filter(card => card !== id)";
  const broken = source.replace(correct, "cards.slice()");
  expect(broken).not.toBe(source);
  const call = (name: string, args: object) => ({ name, arguments: JSON.stringify(args) });
  const write = (path: string, content: string) => call("workspace__write_file", { path, content });
  const verify = call("workspace__verify", { sourcePath, testPath });
  await context.route("https://api.openai.com/v1/chat/completions", async route => {
    const body = route.request().postDataJSON();
    const messages = (body.messages as { role: string; content: string; name?: string }[])
      .filter(m => m.name !== "veles_workspace");
    const turn = messages.slice(messages.map(m => m.role).lastIndexOf("user"));
    const results = turn.filter(m => m.role === "tool");
    const prompt = turn[0]!.content;
    let calls: typeof verify[] = [];
    if (prompt === "Build a board" && !results.length) {
      calls = [write(sourcePath, broken), write(testPath, check), write("preview/index.html", html), verify];
    } else if (prompt === "Repair the board" && !results.length) {
      calls = [verify];
    } else if (prompt === "Repair the board" && results.length === 1) {
      expect(JSON.parse(results[0]!.content).diagnostic).toContain('Card "draft" occurs 2 times');
      calls = [call("workspace__edit_file", { path: sourcePath, target: "cards.slice()", replacement: correct }), verify];
    } else if (prompt === "Edit the board again" && !results.length) {
      calls = [write(sourcePath, source + "\n// New revision\n")];
    } else if (prompt === "Change an unrelated file" && !results.length) {
      calls = [write("notes/title.txt", "Editorial board")];
    } else if (prompt === "Change the test" && !results.length) {
      calls = [write(testPath, check + "\n// New test revision\n")];
    } else if (prompt === "Recheck" && !results.length) {
      calls = [verify];
    }
    const tool_calls = calls.map((fn, i) => ({ index: i, id: "call-" + results.length + "-" + i, type: "function", function: fn }));
    const choice = { delta: { content: calls.length ? "" : "Finished.", tool_calls }, finish_reason: calls.length ? "tool_calls" : "stop" };
    await route.fulfill({ contentType: "text/event-stream", body: "data: " + JSON.stringify({ choices: [choice] }) + "\n\ndata: [DONE]\n\n" });
  });
  await page.goto("/");
  await configureOfflineRun(page, "openai");
  async function run(prompt: string) {
    const replies = page.getByText("Finished.", { exact: true });
    const count = await replies.count();
    await page.locator(".prompt-bar input[type='text']").fill(prompt);
    await page.getByRole("button", { name: "Run Prompt" }).click();
    await expect(replies).toHaveCount(count + 1);
  }
  const result = page.getByRole("region", { name: "Workspace test" });
  await run("Build a board");
  await page.getByRole("button", { name: "Code", exact: true }).click();
  await expect(result).toContainText("Failed");
  await expect(result).toContainText('Card "draft" occurs 2 times');
  await run("Repair the board");
  await expect(result).toContainText("Passed");
  await run("Change an unrelated file");
  await expect(result).toContainText("Passed");
  await page.getByRole("button", { name: "Live Preview" }).click();
  const board = page.frameLocator("iframe").first();
  await board.getByRole("button", { name: "Complete draft" }).click();
  await expect(board.locator("#done")).toContainText("draft");
  await expect(board.locator("#todo")).not.toContainText("draft");
  await run("Edit the board again");
  await page.getByRole("button", { name: "Code", exact: true }).click();
  await expect(result).toContainText("Stale");
  await run("Recheck");
  await expect(result).toContainText("Passed");
  await run("Change the test");
  await expect(result).toContainText("Stale");
  await page.reload();
  await page.getByRole("button", { name: "Code", exact: true }).click();
  await expect(result).toContainText("Stale");
});
