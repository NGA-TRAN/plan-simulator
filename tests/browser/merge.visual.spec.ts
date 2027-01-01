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
  await page.goto("/?lesson=sort-preserving-merge-exec");
});

test("merge has a full batch ready before its first return", async ({
  page,
}) => {
  await settle(page, "4.4");
  await expect(page.getByTestId("merge-builder")).toContainText("Ready M1");
  await expect(page.getByTestId("merge-row-count")).toHaveText("0");
  await expect(page.getByTestId("merge-lesson")).toHaveScreenshot(
    "merge-ready.png",
  );
});

test("merge holds a partial batch at the tied head refill", async ({
  page,
}) => {
  await settle(page, "6.6");
  await expect(page.getByTestId("merge-decision")).toContainText("Tie");
  await expect(page.getByTestId("merge-row-count")).toHaveText("4");
  await expect(page).toHaveScreenshot("merge-refill.png", { fullPage: true });
});

test("merge shows all four inputs including confirmed empty in dark mode", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.getByLabel("Partitions", { exact: true }).selectOption("4");
  await settle(page, "5.2");
  await expect(page.getByTestId("merge-lane").last()).toHaveText("P3 · Empty");
  await expect(page.getByTestId("merge-lesson")).toHaveScreenshot(
    "merge-four-dark.png",
  );
});

test("merge waits for one more head on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page, "1");
  await expect(page.getByTestId("merge-lane").last()).toHaveText(
    "P1 · Waiting",
  );
  await expect(page).toHaveScreenshot("merge-mobile.png", { fullPage: true });
});

test("fetch returns a short batch without draining the inputs", async ({
  page,
}) => {
  await page.getByLabel("Fetch", { exact: true }).selectOption("5");
  await settle(page, "7.4");
  await expect(page.getByTestId("merge-row-count")).toHaveText("5");
  await expect(
    page.getByRole("group", { name: "Merged output P0" }),
  ).toContainText("5 / 5 rows");
  await expect(page.getByTestId("merge-lesson")).toHaveScreenshot(
    "merge-fetch.png",
  );
});
