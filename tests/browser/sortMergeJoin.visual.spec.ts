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
  await page.goto("/?lesson=sort-merge-join-exec");
});

test("duplicate key buffering and incremental output in light mode", async ({
  page,
}) => {
  await settle(page, "8.4");
  await expect(page.getByTestId("smj-row-count")).toHaveText("4");
  await expect(page.getByTestId("smj-buffer").nth(1)).toHaveText(
    "Key buffer (k=2): R2a, R2b",
  );
  await expect(page).toHaveScreenshot("smj-buffering.png", { fullPage: true });
});

test("full outer join with unmatched NULLs in dark mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.getByLabel("Join type", { exact: true }).selectOption("Full");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await settle(page, "5");
  await expect(page.getByTestId("smj-row-count")).toHaveText("2");
  await expect(page.getByTestId("smj-compare").first()).toContainText(
    "NULL ≠ NULL",
  );
  await expect(page.getByTestId("sort-merge-join-lesson")).toHaveScreenshot(
    "smj-full-dark.png",
  );
});

test("completed 2-partition inner join on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page, "12.8");
  await expect(page.getByTestId("smj-row-count")).toHaveText("6");
  await expect(page).toHaveScreenshot("smj-mobile.png", { fullPage: true });
});
