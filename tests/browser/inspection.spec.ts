import { expect, test } from "@playwright/test";

const mark = "[data-inspect-mark]";
const hint = ".inspect-hint";

test("batches advertise details and keep the whole item keyboard accessible", async ({
  page,
}) => {
  await page.goto("/?lesson=local-limit-exec");
  await expect(page.locator(hint)).toHaveCount(1);
  const batch = page.locator("[data-flow-input]").first();
  await expect(batch.locator(mark)).toBeVisible();
  await expect(batch.locator("title")).toContainText("Inspect");
  await batch.hover();
  await expect(batch).toHaveCSS("outline-style", "solid");
  await page.mouse.move(0, 0);
  await batch.focus();
  await expect(batch).toHaveCSS("outline-style", "solid");
  await batch.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(batch).toBeFocused();
});

test("only filter buffers with details are marked, including after rewind", async ({
  page,
}) => {
  await page.goto("/?lesson=filter-exec");
  const clock = page.getByRole("slider", { name: "Simulation time" });
  const buffer = page.getByRole("button", { name: "Inspect P0 output buffer" });
  await expect(buffer).toHaveCount(0);
  await clock.fill("5");
  await expect(buffer.locator(mark)).toBeVisible();
  await buffer.locator(mark).click();
  await expect(page.getByRole("dialog")).toContainText("Filter output buffer");
  await page.keyboard.press("Escape");
  await clock.fill("7");
  await expect(buffer).toContainText("Ready to return");
  await expect(buffer.locator(mark)).toBeVisible();
  await clock.fill("0");
  await expect(buffer).toHaveCount(0);
});

test("a touch user can find and open the scan buffer without hover", async ({
  browser,
}) => {
  const page = await browser.newPage({
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  });
  await page.goto("/?lesson=datasource-exec");
  await page.getByRole("button", { name: "In-memory scans" }).tap();
  await page.getByLabel("Filter after scan").check();
  await expect(page.locator(hint)).toBeVisible();
  const clock = page.getByRole("slider");
  await clock.fill("2");
  await expect(page.locator(`[data-filter-partition] ${mark}`)).toHaveCount(0);
  await clock.fill("4.7");
  const buffer = page.getByRole("button", { name: "Inspect P0 filter buffer" });
  await expect(buffer.locator(mark)).toBeVisible();
  await buffer.tap();
  await expect(page.getByRole("dialog")).toContainText("921 rows");
  await page.close();
});

test("the plan lens opens operator details without changing ordinary selection", async ({
  page,
}) => {
  await page.goto("/tests/browser/fixtures/full-plans.html");
  const scan = page.locator('[data-plan-node="scan"]');
  await expect(page.locator(hint)).toHaveCount(1);
  await scan.click();
  await expect(scan).toHaveAttribute("aria-pressed", "true");
  await scan.locator(`:scope > ${mark}`).click();
  await expect(page.locator(".fp-focus")).toBeVisible();
  await expect(page.locator(hint)).toHaveCount(1);
  const batch = page.locator(".fp-focus [data-stage=input]").first();
  await expect(batch.locator(mark)).toBeVisible();
  await batch.press("Space");
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("join comparison keeps one hint per simulation and marks only active controls", async ({
  page,
}) => {
  await page.goto("/?lesson=join-preview");
  await page.getByRole("button", { name: "Compare plans by layout" }).click();
  const plans = page.locator(".fp-pane");
  await expect(plans).toHaveCount(2);
  for (const plan of await plans.all()) {
    await expect(plan.locator(hint)).toHaveCount(1);
    const join = plan.locator('[data-plan-node="join"]');
    const buffers = join.locator("[data-output-buffer]");
    await expect(buffers.first()).toBeVisible();
    await expect(buffers.locator(mark)).toHaveCount(0);
    await join.locator(`:scope > ${mark}`).click();
    await expect(plan.locator(hint)).toHaveCount(1);
    const probe = plan.locator('[data-join-probe="0"]');
    await expect(probe.locator(mark)).toBeVisible();
    await probe.press("Enter");
    await expect(plan.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
  }
});
