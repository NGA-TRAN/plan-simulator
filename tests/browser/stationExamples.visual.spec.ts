import { expect, test } from "@playwright/test";

for (const [lesson, theme, time] of [
  ["hash-join-exec", "light", "3"],
  ["hash-join-exec", "dark", "7"],
  ["aggregate-exec", "dark", "4.6"],
  ["aggregate-exec", "light", "6.9"],
] as const) {
  test(`${lesson} station example at ${time}u in ${theme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto(`/?lesson=${lesson}&example=stations`);
    if (lesson === "aggregate-exec" && theme === "light") {
      await page
        .getByRole("button", { name: "SinglePartitioned", exact: true })
        .click();
      await page
        .getByRole("button", { name: "Partially Clustered Input", exact: true })
        .click();
      await page.getByLabel("Output batch target").selectOption("2");
    }
    const slider = page.getByRole("slider", { name: "Simulation time" });
    await slider.fill(time);
    await slider.blur();
    await page.mouse.move(0, 0);
    const name = `${lesson}-${theme}.png`;
    await expect(page).toHaveScreenshot(name, { fullPage: true });
  });
}
