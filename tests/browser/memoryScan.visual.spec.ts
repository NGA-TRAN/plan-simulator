import { expect, test } from "@playwright/test";

for (const theme of ["light", "dark"] as const) {
  test(`memory scan assignments and returns · ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/");
    await page.getByRole("button", { name: "In-memory scan" }).click();
    if (theme === "dark") {
      await page
        .getByLabel("Scan example", { exact: true })
        .selectOption("split");
      await page.getByRole("slider").fill("2");
    }
    await page.mouse.move(0, 0);
    await expect(page.getByTestId("memory-scan")).toHaveScreenshot(
      `memory-${theme}.png`,
    );
  });
}
