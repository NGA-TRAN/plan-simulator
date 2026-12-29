import { expect, test } from "@playwright/test";

test("a host can render, inspect and rewind a scan without lesson playback", async ({
  page,
}) => {
  await page.goto("/tests/browser/fixtures/memory-scan.html");
  const clock = page.getByRole("slider", { name: "Host time" });
  const tail = page.getByRole("button", { name: /P1 output tail · 36 rows/ });
  await expect(
    page.getByText("Ordered in each lane: station ASC, hour ASC"),
  ).toBeVisible();
  await expect(page.getByText("Empty input")).toBeVisible();
  await expect(page.getByRole("slider")).toHaveCount(1);
  await clock.fill("3");
  await expect(page.getByText("Await return")).toBeVisible();
  await expect(tail).toHaveCount(0);
  await clock.fill("5");
  await tail.press("Enter");
  await expect(page.locator("aside")).toContainText("Supplied in S7 as T");
  await clock.fill("6");
  await expect(page.getByText("End of stream")).toHaveCount(2);
  await clock.fill("0");
  await expect(page.locator('[data-stage="output"]')).toHaveCount(0);
});

test("memory plan precedes modeled polls and stays intact without input history", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "In-memory scan" }).click();
  const scan = page.getByTestId("memory-scan");
  const step = page.getByRole("button", { name: "Next event", exact: true });
  const settings = page.getByLabel("Scan example", { exact: true });
  await expect(scan).toContainText("Before execution");
  await expect(scan).toContainText("partition_sizes=[4, 4, 4, 4]");
  await expect(scan.locator('[data-stage="output"]')).toHaveCount(0);
  await scan
    .getByRole("button", { name: /Inspect P2 input B9 / })
    .press("Enter");
  await expect(page.getByRole("dialog")).toContainText("Supplied in S1 as B9");
  await page.keyboard.press("Escape");
  await step.click();
  await expect(scan.locator('[data-stage="output"]')).toHaveCount(4);
  await expect(scan).toContainText("4,096");
  await settings.selectOption("planOnly");
  await expect(scan).toContainText("partition_sizes=[4, 4, 4, 4]");
  await expect(scan).not.toContainText("S0");
  await expect(scan.locator('[data-stage="output"]')).toHaveCount(0);
  await step.click();
  await expect(scan.locator(".run-stats")).toContainText("Unknown");
  await settings.selectOption("split");
  await step.click();
  await expect(scan).toContainText("Returned B1.1");
  await step.click();
  await expect(scan).toContainText("Returned B1.2");
  const slider = page.getByRole("slider");
  await slider.press("End");
  await expect(scan).toContainText("All streams ended");
  await expect(scan.locator(".run-stats strong")).toHaveText([
    "16 / 16",
    "32",
    "16,384",
  ]);
  await slider.press("Home");
  await expect(scan.locator('[data-stage="output"]')).toHaveCount(0);
  await settings.selectOption("three");
  await expect(scan).toContainText("partition_sizes=[6, 5, 5]");
  await slider.fill("6");
  await expect(scan.getByText("End of stream")).toHaveCount(2);
});

test("memory lanes scroll together on narrow screens", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "In-memory scan" }).click();
  const viewport = page.locator(".operator-flow-scroll");
  expect(await viewport.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(
    true,
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
