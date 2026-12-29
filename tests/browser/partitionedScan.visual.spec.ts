import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
async function open(page: Page, hash = false) {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Partitioning & file order", exact: true })
    .click();
  if (hash) {
    await page.getByLabel("Partitioning", { exact: true }).selectOption("hash");
    await page.getByLabel("Partitions per scan").selectOption("4");
    await page.getByRole("button", { name: "Apply", exact: true }).click();
  }
  await page.getByRole("slider", { name: "Simulation time" }).fill("3.2");
  await page.mouse.move(0, 0);
  await page.evaluate(() => {
    (document.activeElement as HTMLElement)?.blur();
    return document.fonts.ready;
  });
}
test("partitioned scan range compares mixed shades and sorted shades", async ({
  page,
}) => {
  await open(page);
  await expect(page).toHaveScreenshot("range-two.png", { fullPage: true });
});
test("custom scan counts keep shades, filters and settings readable", async ({
  page,
}) => {
  await open(page, true);
  await page.getByLabel("Files per partition", { exact: true }).fill("9");
  await page.getByLabel("Input batches per file", { exact: true }).fill("3");
  await page.getByLabel("Filter while reading").check();
  await page.getByLabel("Rows kept (%)").fill("75");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByTestId("time")).toContainText("0.0");
  await page.getByRole("slider", { name: "Simulation time" }).fill("3.2");
  await expect(
    page
      .getByTestId("partition-scan-sorted")
      .getByTestId("partition-scan-rows"),
  ).toHaveText("448");
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect(page).toHaveScreenshot("custom-hash-filter.png", {
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page).toHaveScreenshot("mobile-custom-hash-filter.png", {
    fullPage: true,
  });
});
test("partitioned filtering keeps both badges and partial output batches visible", async ({
  page,
}) => {
  await open(page);
  await page.getByLabel("Filter while reading").check();
  await page.getByLabel("Rows kept (%)").fill("75");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByTestId("time")).toContainText("0.0");
  await page.getByRole("slider", { name: "Simulation time" }).fill("2.1");
  await expect(
    page
      .getByTestId("partition-scan-sorted")
      .getByTestId("partition-scan-rows"),
  ).toHaveText("150");
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect(page).toHaveScreenshot("range-filter-75.png", {
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel("Partitioning", { exact: true }).selectOption("hash");
  await page.getByLabel("Partitions per scan").selectOption("4");
  await page.getByLabel("Rows kept (%)").fill("50");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByTestId("time")).toContainText("0.0");
  await page.getByRole("slider", { name: "Simulation time" }).fill("2.1");
  await expect(
    page
      .getByTestId("partition-scan-sorted")
      .getByTestId("partition-scan-rows"),
  ).toHaveText("200");
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect(page).toHaveScreenshot("mobile-hash-filter.png", {
    fullPage: true,
  });
});
test("partitioned scan hash shows four distinct key sets", async ({ page }) => {
  await open(page, true);
  await expect(page).toHaveScreenshot("hash-four.png", { fullPage: true });
});
test("one-percent filtering emits a visible small batch", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page);
  await page.getByLabel("Filter while reading").check();
  await page.getByLabel("Rows kept (%)").fill("1");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByTestId("time")).toContainText("0.0");
  await page.getByRole("slider", { name: "Simulation time" }).fill("2.2");
  await expect(
    page
      .getByTestId("partition-scan-sorted")
      .getByTestId("partition-scan-rows"),
  ).toHaveText("2");
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect(page).toHaveScreenshot("range-filter-1.png", { fullPage: true });
});
test("partitioned scan mobile and optional explanation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, true);
  await expect(page).toHaveScreenshot("mobile-hash.png", { fullPage: true });
  await page.getByRole("button", { name: "How to read this" }).click();
  await page.mouse.move(0, 0);
  await expect(page.getByRole("dialog")).toHaveScreenshot("ordering-guide.png");
});
