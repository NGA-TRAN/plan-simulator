import { expect, test } from "@playwright/test";

for (const colorScheme of ["light", "dark"] as const) {
  test(`FilterExec truth labels and partition returns in ${colorScheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/?lesson=filter-exec");
    await page.getByRole("slider").fill("5");
    await page.getByRole("slider").blur();
    await expect(
      page.getByRole("group", { name: "Partition 1" }),
    ).toContainText("3 returned");
    await expect(page.locator("[data-buffer-caption]")).toHaveText([
      "Buffered · 1 / 3",
      "Buffered · 0 / 3",
    ]);
    await expect(page).toHaveScreenshot(`filter-${colorScheme}.png`, {
      fullPage: true,
    });
  });
}

test("FilterExec shows a ready batch alongside the next buffered row on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?lesson=filter-exec");
  await page.getByLabel("Partitions", { exact: true }).selectOption("1");
  await page.getByRole("slider").fill("8");
  await page.getByRole("slider").blur();
  await expect(page.locator("[data-output-buffer]")).toContainText("R9");
  await expect(page.locator(".filter-diagram")).toHaveScreenshot(
    "filter-ready-mobile.png",
  );
});
