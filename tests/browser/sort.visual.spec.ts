import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";

async function settle(page: Page, time: string) {
  await page.getByRole("slider", { name: "Simulation time" }).fill(time);
  await page.mouse.move(0, 0);
  await page.evaluate(() => {
    (document.activeElement as HTMLElement)?.blur();
    return document.fonts.ready;
  });
}

test("sort buffering in one vertical column", async ({ page }) => {
  await page.goto("/?lesson=sort-exec");
  await page.getByLabel("Partitions", { exact: true }).selectOption("1");
  const card = page.getByTestId("sort-lesson");
  await settle(page, "6");
  await expect(page.getByTestId("sort-buffered-count")).toHaveText("12");
  await expect(card).toHaveScreenshot("sort-buffering.png");
});

test("sort reorders one partition while another is reading", async ({
  page,
}) => {
  await page.goto("/?lesson=sort-exec");
  const card = page.getByTestId("sort-lesson");
  await settle(page, "3.4");
  await expect(page.getByTestId("sort-caption")).toHaveText([
    "P0 · Buffering · 4 held",
    "P1 · Sorted · 4 held",
  ]);
  await expect(card).toHaveScreenshot("sort-sorting.png");
});

test("sort emitting a short partition first", async ({ page }) => {
  await page.goto("/?lesson=sort-exec");
  await settle(page, "4.5");
  await expect(page.getByTestId("sort-row-count")).toHaveText("4");
  await expect(page).toHaveScreenshot("sort-emitting.png", { fullPage: true });
});

test("sort mobile layout", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?lesson=sort-exec");
  await settle(page, "3.4");
  await expect(page).toHaveScreenshot("sort-mobile.png", { fullPage: true });
});

test("ordered input stops at the local fetch without a sort buffer", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/?lesson=sort-exec");
  await page.getByLabel("Input order", { exact: true }).selectOption("sorted");
  await page.getByLabel("Fetch", { exact: true }).selectOption("3");
  await settle(page, "2.2");
  await expect(page.getByTestId("sort-row-count")).toHaveText("6");
  await expect(page.getByTestId("sort-lesson")).toHaveScreenshot(
    "ordered-fetch.png",
  );
});
