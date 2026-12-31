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
  await page.goto("/?lesson=union-exec");
});

test("union forwarding three lanes in light mode", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await settle(page, "1.5");
  await expect(page.locator("[data-flow-forwarding]")).toHaveCount(3);
  await expect(page.getByTestId("union-row-count")).toHaveText("0");
  await expect(page).toHaveScreenshot("union.png", { fullPage: true });
});

test("union with confirmed empty partition in dark mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page
    .getByLabel("Input B partitions", { exact: true })
    .selectOption("2");
  await settle(page, "2.5");
  await expect(page.getByTestId("union-lane").last()).toHaveText("Empty");
  await expect(page.getByTestId("union-row-count")).toHaveText("7");
  await expect(page.getByTestId("union-lesson")).toHaveScreenshot(
    "union-dark.png",
  );
});

test("three-input union on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel("Input C", { exact: true }).selectOption("1");
  await settle(page, "2.5");
  await expect(page.getByTestId("union-lane-map")).toHaveCount(4);
  await expect(page.getByTestId("union-row-count")).toHaveText("9");
  await expect(page).toHaveScreenshot("union-mobile.png", { fullPage: true });
});
