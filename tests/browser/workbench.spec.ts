import { expect, test } from "@playwright/test";

test.describe("Veles 3-Pane Browser Workbench E2E (Real Chromium Web Locks, IDB, OPFS, & Sandboxed Iframe)", () => {
  test("executes Counter App run, approval gate, sandboxed iframe postMessage, and persists across page.reload() (Scenarios 3 & 8)", async ({
    page,
  }) => {
    await page.goto("/");

    // 1. Verify Top Authority Bar acquires Web Locks Leader Lease on fresh workspace
    const toolbar = page.getByRole("banner", {
      name: "System Authority and Telemetry Bar",
    });
    await expect(toolbar).toContainText("Workspace: Alpha");
    await expect(toolbar).toContainText("ReadWrite_Leader");
    await expect(toolbar).toContainText("Head Seq: #0");

    // 2. Run built-in veles-demo Counter App flow; pauses at awaiting_approval for workspace.delete_file
    const promptBox = page.locator(".prompt-bar input[type='text']");
    await page.getByRole("button", { name: "Run Prompt" }).click();
    await expect(promptBox).toHaveValue("");

    const approvalGate = page.getByRole("region", { name: "Tool Approval Gate" });
    await expect(approvalGate).toBeVisible();
    await expect(approvalGate).toContainText("workspace.delete_file");
    await expect(approvalGate).toContainText("obsolete.txt");

    // Both index.html and obsolete.txt are staged in OPFS before approval
    await expect(page.locator(".item-row", { hasText: "index.html" })).toBeVisible();
    await expect(page.locator(".item-row", { hasText: "obsolete.txt" })).toBeVisible();

    // 3. Approve deletion -> completes run, removes obsolete.txt, and mounts isolated preview
    await approvalGate.getByRole("button", { name: /Approve Execution/i }).click();
    await expect(approvalGate).toBeHidden();
    await expect(page.locator(".pane-header", { hasText: "State: completed" })).toBeVisible();
    await expect(page.locator(".item-row", { hasText: "obsolete.txt" })).toHaveCount(0);

    // 4. Verify <iframe sandbox="allow-scripts"> isolation (SEC-INV-01) and opaque-origin postMessage
    const previewIframe = page.locator(".preview-frame-container iframe");
    await expect(previewIframe).toHaveAttribute("sandbox", "allow-scripts");

    const frame = page.frameLocator(".preview-frame-container iframe");
    await expect(frame.locator("#count-val")).toHaveText("42");
    await expect(frame.locator("#origin-label")).toHaveText("null");

    // Click '+' inside the sandboxed iframe and verify postMessage diagnostic reaches host console
    await frame.locator("#inc-btn").click();
    await expect(frame.locator("#count-val")).toHaveText("43");
    await expect(page.locator(".console-box")).toContainText(
      "Counter incremented to 43",
    );

    // 4b. Switch between Code / Journal and Live Preview -> verify live iframe stays visible & Remount Preview works
    await page.getByRole("button", { name: "Code / Journal" }).click();
    await page.getByRole("button", { name: /Live Preview/i }).click();
    await expect(frame.locator("#count-val")).toHaveText("43");
    await page.getByRole("button", { name: "Remount Preview" }).click();
    await expect(frame.locator("#count-val")).toHaveText("42");

    // 4c. Create a second workspace, verify full isolation (0 files, Head Seq #0), and delete it to return to Alpha
    await page.getByLabel("New Workspace Name").fill("Sandbox Beta");
    await page.getByRole("button", { name: "+ New Workspace" }).click();
    await expect(toolbar).toContainText("Workspace: Sandbox Beta");
    await expect(toolbar).toContainText("Head Seq: #0");
    await expect(page.locator(".pane-header", { hasText: "0 files" })).toBeVisible();
    await page.getByRole("button", { name: /Delete/i }).click();
    await expect(toolbar).toContainText("Workspace: Alpha");

    // 5. Scenario 3: Reload page and verify IndexedDB journal + OPFS index.html persist
    await page.reload();
    await expect(toolbar).toContainText("ReadWrite_Leader");
    await expect(toolbar).not.toContainText("Head Seq: #0");
    await expect(page.locator(".item-row", { hasText: "index.html" })).toBeVisible();
    await expect(page.locator(".item-row", { hasText: "RunCompleted" })).toBeVisible();
  });

  test("enforces Multi-Tab Web Locks Lease Authority & Chaos Simulator recovery (Scenarios 1, 4, 5, 6)", async ({
    context,
  }) => {
    const leaderPage = await context.newPage();
    await leaderPage.goto("/");

    const leaderToolbar = leaderPage.getByRole("banner", {
      name: "System Authority and Telemetry Bar",
    });
    await expect(leaderToolbar).toContainText("ReadWrite_Leader");

    // Open a second tab in the same BrowserContext -> navigator.locks demotes Tab 2 to ReadOnly_Observer
    const observerPage = await context.newPage();
    await observerPage.goto("/");

    const observerToolbar = observerPage.getByRole("banner", {
      name: "System Authority and Telemetry Bar",
    });
    await expect(observerToolbar).toContainText("ReadOnly_Observer");
    await expect(
      observerPage.getByRole("button", { name: "Run Prompt" }),
    ).toBeDisabled();
    await observerPage.close();

    // Trigger Scenario 6 Chaos: Quota Full alert banner without corrupting Head Seq
    await leaderPage
      .getByRole("button", { name: /Simulate Quota Full/i })
      .click();
    await expect(leaderPage.locator(".quota-error-banner")).toContainText(
      "ERR_STORAGE_QUOTA_EXCEEDED",
    );

    // Trigger Scenario 4 Chaos: Gateway Restart Mid-Tool -> uncertain_tool_outcome banner
    await leaderPage
      .getByRole("button", { name: /Gateway Restart Mid-Tool/i })
      .click();
    const uncertainAlert = leaderPage.locator(".interrupt-banner", {
      hasText: "uncertain_tool_outcome",
    });
    await expect(uncertainAlert).toBeVisible();

    // Operator resolves uncertain tool outcome via Cancel Run -> transitions to cancelled
    await uncertainAlert.getByRole("button", { name: "Cancel Run" }).click();
    await expect(
      leaderPage.locator(".pane-header", { hasText: "State: cancelled" }),
    ).toBeVisible();
  });

  test("executes live browser-only OpenAI SSE tool loop (workspace.write_file -> OPFS -> sandboxed iframe preview)", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.goto("/");

    // Select openai preset in the Top Authority Bar
    const providerSelect = page.locator("#provider-select");
    await providerSelect.selectOption({ index: 1 });

    const apiKeyInput = page.getByLabel("Provider API Key");
    await expect(apiKeyInput).toBeVisible();
    const keyVal = await apiKeyInput.inputValue();
    expect(keyVal.length).toBeGreaterThan(10);

    // Send a deterministic prompt to OpenAI instructing it to write index.html in the workspace
    const promptInput = page.locator(".prompt-bar input[type='text']");
    await promptInput.fill(
      "Create index.html in the workspace with this exact HTML content: <!doctype html><html><body><h1 id='live-openai'>OpenAI OPFS Verified</h1></body></html>",
    );
    await page.getByRole("button", { name: "Run Prompt" }).click();

    // Wait for OpenAI tool call + OPFS commit + final completion turn
    await expect(
      page.locator(".pane-header", { hasText: "State: completed" }),
    ).toBeVisible({ timeout: 45_000 });

    // Verify OPFS file tree and IndexedDB journal records
    await expect(
      page.locator(".item-row", { hasText: "index.html" }),
    ).toBeVisible();
    await expect(
      page.locator(".item-row", { hasText: "ToolResultCommitted" }),
    ).toBeVisible();
    await expect(
      page.locator(".item-row", { hasText: "RunCompleted" }),
    ).toBeVisible();

    // Verify live sandboxed iframe rendered the HTML written by OpenAI
    const frame = page.frameLocator(".preview-frame-container iframe");
    await expect(frame.locator("#live-openai")).toHaveText(
      "OpenAI OPFS Verified",
    );
  });
});
