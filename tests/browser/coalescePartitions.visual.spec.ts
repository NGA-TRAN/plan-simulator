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
  await page.goto("/?lesson=coalesce-partitions-exec");
});

test("gather in flight from the right lane", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await settle(page, "5.8");
  await expect(page.getByTestId("coalesce-row-count")).toHaveText("5");
  await expect(page.locator("[data-flow-received]")).toContainText("P2 · B1");
  await expect(page).toHaveScreenshot("gather.png", { fullPage: true });
});

test("gather with one confirmed empty input in dark mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.getByLabel("Partitions", { exact: true }).selectOption("4");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await settle(page, "7.4");
  await expect(page.getByTestId("coalesce-lane").last()).toHaveText(
    "P3 · Empty",
  );
  await expect(page.getByTestId("coalesce-lesson")).toHaveScreenshot(
    "gather-dark.png",
  );
});

test("gather stops at a sliced batch on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel("Partitions", { exact: true }).selectOption("2");
  await page.getByLabel("Fetch", { exact: true }).selectOption("4");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await settle(page, "5");
  await expect(page.getByTestId("coalesce-row-count")).toHaveText("4");
  await expect(page).toHaveScreenshot("gather-mobile.png", { fullPage: true });
});
