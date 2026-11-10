import { expect, type Page } from "@playwright/test";

/** Offline scenarios opt out of the real provider defaults explicitly. */
export async function configureOfflineRun(page: Page, provider = "veles-demo") {
  await page.getByRole("button", { name: "Services", exact: true }).click();
  await page.locator("#svc-chat-provider").selectOption(provider);
  await page.locator("#svc-decision-mode").selectOption("tier0-only");
  await page.getByRole("button", { name: "✕ Close Services", exact: true }).click();
}

export async function expectWorkspaceStatus(page: Page, text: string) {
  await page.getByRole("button", { name: "Services", exact: true }).click();
  await expect(page.getByLabel("Workspace status")).toContainText(text);
  await page.getByRole("button", { name: "✕ Close Services", exact: true }).click();
}

