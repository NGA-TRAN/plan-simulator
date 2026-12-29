import { expect, test, type Page } from "@playwright/test";

async function settle(page: Page, at: string) {
  await page.getByRole("slider", { name: "Simulation time" }).fill(at);
  await page.mouse.move(0, 0);
  await page.evaluate(() => {
    (document.activeElement as HTMLElement)?.blur();
    return document.fonts.ready;
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto("/?lesson=window-agg-exec");
});

test("WindowAggExec buffering full partition in light mode", async ({
  page,
}) => {
  await settle(page, "2.4");
  await expect(page.getByTestId("window-buffered-count")).toHaveText("6");
  await expect(page.getByTestId("window-row-count")).toHaveText("0");
  await expect(page.getByTestId("window-agg-lesson")).toHaveScreenshot(
    "window-agg-buffering-light.png",
  );
});

test("WindowAggExec two hash-partitioned lanes in dark mode", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.getByLabel("Partitions", { exact: true }).selectOption("2");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  const max = await page
    .getByRole("slider", { name: "Simulation time" })
    .getAttribute("max");
  await settle(page, max!);
  await expect(page.getByTestId("window-batch-count")).toHaveText("2");
  await expect(page.getByTestId("window-row-count")).toHaveText("6");
  await expect(page.getByTestId("window-agg-lesson")).toHaveScreenshot(
    "window-agg-two-partitions-dark.png",
  );
});

test("BoundedWindowAggExec streaming contrast mid-run in light mode", async ({
  page,
}) => {
  await page
    .getByLabel("Window function", { exact: true })
    .selectOption("bounded-sum-running");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await settle(page, "2.2");
  await expect(page.getByTestId("window-batch-count")).toHaveText("1");
  await expect(page.getByTestId("window-row-count")).toHaveText("3");
  await expect(page.getByTestId("window-agg-lesson")).toHaveScreenshot(
    "window-agg-bounded-contrast.png",
  );
});
