import { expect, test, type Page } from "@playwright/test";

async function settle(page: Page, at?: string) {
  const slider = page.getByRole("slider", { name: "Simulation time" });
  await slider.fill(at ?? (await slider.getAttribute("max"))!);
  await page.mouse.move(0, 0);
  await page.evaluate(() => {
    (document.activeElement as HTMLElement)?.blur();
    return document.fonts.ready;
  });
}

test("local limit releases lanes independently", async ({ page }) => {
  await page.goto("/?lesson=local-limit-exec");
  await settle(page, "4.9");
  await expect(page.getByTestId("limit-row-count")).toHaveText("5");
  await expect(page.locator('[data-decision="Selected"]')).toHaveCount(1);
  await expect(page.getByTestId("limit-lesson")).toHaveScreenshot("local.png");
});

test("a short partition keeps its own unused fetch in dark mode", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/?lesson=local-limit-exec");
  await page.getByLabel("Fetch", { exact: true }).selectOption("5");
  await settle(page);
  await expect(page.getByTestId("limit-row-count")).toHaveText("13");
  await expect(page.getByTestId("limit-lesson")).toHaveScreenshot(
    "local-short.png",
  );
});

test("global offset fills before the first slice returns", async ({ page }) => {
  await page.goto("/?lesson=global-limit-exec");
  await page.getByLabel("Skip (OFFSET)").selectOption("4");
  await settle(page, "4");
  await expect(page.getByTestId("limit-row-count")).toHaveText("0");
  await expect(page.getByTestId("limit-lesson")).toHaveScreenshot(
    "global-ready.png",
  );
});

test("global limit slices the last batch on dark mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/?lesson=global-limit-exec");
  await settle(page);
  await expect(page.getByTestId("limit-row-count")).toHaveText("3");
  await expect(page.locator('[data-decision="Excluded"]')).toHaveCount(2);
  await expect(page.getByTestId("limit-lesson")).toHaveScreenshot("global.png");
});

test("TopK retains three candidates at replacement", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/?lesson=sort-exec");
  await page.getByLabel("Fetch", { exact: true }).selectOption("3");
  await settle(page, "6");
  await expect(page.getByTestId("sort-buffered-count")).toHaveText("3");
  await expect(page.getByTestId("sort-row-count")).toHaveText("0");
  await expect(page.getByTestId("sort-lesson")).toHaveScreenshot("topk.png");
});

test("connected ordered limit skips two of five merged rows", async ({
  page,
}) => {
  await page.goto("/?lesson=sort-preserving-merge-exec");
  await page.getByLabel("Fetch", { exact: true }).selectOption("3");
  await page.getByLabel("Skip", { exact: true }).selectOption("2");
  await settle(page);
  await expect(page.getByTestId("limit-row-count")).toHaveText("3");
  await expect(page.getByTestId("merge-row-count")).toHaveText("5");
  await expect(page.getByTestId("merge-lesson")).toHaveScreenshot("offset.png");
});
