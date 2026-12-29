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
  await page.goto("/?lesson=bounded-window-agg-exec");
});

test("sliding window incremental emission in light mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await settle(page, "5");
  await expect(page.getByRole("group", { name: "Partition 0" })).toContainText(
    "6 in · 6 out · pruned A",
  );
  await expect(page).toHaveScreenshot("bounded-window-light.png", {
    fullPage: true,
  });
});

test("two-partition sliding window in dark mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.getByLabel("Partitions", { exact: true }).selectOption("2");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await settle(page, "2");
  await expect(page.locator("[data-flow-output]")).toHaveCount(2);
  await expect(page.getByTestId("bounded-window-lesson")).toHaveScreenshot(
    "bounded-window-dark.png",
  );
});

test("1-following lookahead buffer and group-change flush", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page
    .getByLabel("Window frame", { exact: true })
    .selectOption("1-following");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await settle(page, "2");
  await expect(page.getByTestId("retained-state-p0")).toContainText(
    "Held: A2, A3",
  );
  await expect(page.getByTestId("bounded-window-lesson")).toHaveScreenshot(
    "bounded-window-lookahead.png",
  );
});
