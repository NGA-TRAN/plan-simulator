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
    await expect(page).toHaveScreenshot(`filter-${colorScheme}.png`, {
      fullPage: true,
    });
  });
}
