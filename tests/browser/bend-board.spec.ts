import { expect, test } from "@playwright/test";

test("the standalone Bend board appends completed and reopened cards offline", async ({ page, context }) => {
  await context.setOffline(true);
  await page.goto(new URL("../../examples/task-board/preview/index.html", import.meta.url).href);
  const column = (id: string) => page.locator(`#${id} button`).evaluateAll(buttons =>
    buttons.map(button => button.getAttribute("aria-label")));

  await page.getByRole("button", { name: "Complete draft", exact: true }).click();
  expect(await column("todo")).toEqual(["Complete review"]);
  expect(await column("done")).toEqual(["Reopen publish", "Reopen draft"]);
  await page.getByRole("button", { name: "Reopen publish", exact: true }).click();
  expect(await column("todo")).toEqual(["Complete review", "Complete publish"]);
  expect(await column("done")).toEqual(["Reopen draft"]);
});
