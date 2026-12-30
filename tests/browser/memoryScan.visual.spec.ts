import { expect, test } from "@playwright/test";

for (const theme of ["light", "dark"] as const) {
  test(`memory scan assignments and returns · ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/");
    await page.getByRole("button", { name: "In-memory scans" }).click();
    if (theme === "dark") {
      await page
        .getByLabel("Scan example", { exact: true })
        .selectOption("three");
      await page.getByLabel("Filter after scan").check();
      await page.getByLabel("Filter after scan").blur();
      await page.mouse.move(0, 0);
      await expect(
        page.getByRole("region", { name: "Scenario settings" }),
      ).toHaveScreenshot("memory-filter-settings-dark.png");
      await expect(page.getByTestId("memory-scan")).toHaveScreenshot(
        "memory-uneven-plan-dark.png",
      );
      await page
        .getByLabel("Scan example", { exact: true })
        .selectOption("split");
      await page.getByLabel("Rows kept (%)").fill("50");
      await page.getByRole("slider").fill("5.3");
    }
    await page.mouse.move(0, 0);
    await expect(page.getByTestId("memory-scan")).toHaveScreenshot(
      `memory-${theme}.png`,
    );
    if (theme === "light") {
      await page.getByRole("slider").fill("2");
      await expect(page.getByTestId("memory-scan")).toHaveScreenshot(
        "memory-flow-light.png",
      );
      await page.getByLabel("Filter after scan").check();
      await page.getByRole("slider").press("End");
      await expect(page.getByTestId("memory-scan")).toHaveScreenshot(
        "memory-filter-complete.png",
      );
    }
    await page.getByLabel("Input information").selectOption("plan");
    await page.getByLabel("Rows kept (%)").fill("30");
    await page.getByRole("slider").fill(theme === "light" ? "4.7" : "5");
    await expect(page.getByTestId("memory-scan")).toHaveScreenshot(
      `memory-plan-filter-${theme}.png`,
    );
    await page.getByLabel("Filter after scan").uncheck();
    await page.getByRole("slider").fill("1");
    await expect(page.getByTestId("memory-scan")).toHaveScreenshot(
      `memory-plan-only-${theme}.png`,
    );
  });
}
