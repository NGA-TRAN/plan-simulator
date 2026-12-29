import { expect, test } from "@playwright/test";

for (const asset of ["js", "wasm"]) {
  test(`embedded Filter retries a failed ${asset} download in place`, async ({
    page,
  }) => {
    const attempts: string[] = [];
    await page.route(`**/datafusion/*.${asset}*`, (route) => {
      attempts.push(route.request().url());
      return attempts.length === 1 ? route.abort() : route.continue();
    });
    await page.goto("/tests/browser/fixtures/local-workspace.html");
    await page.getByRole("button", { name: "Open Filter lesson" }).click();
    const retry = page.getByRole("button", { name: "Retry" });
    await expect(retry).toBeVisible();
    await expect(retry).toHaveCSS("color-scheme", "light");
    await page.getByRole("button", { name: "Dark theme" }).click();
    await expect(retry).toHaveCSS("color-scheme", "dark");
    await retry.click();
    await expect(page.getByTestId("operator-status")).toHaveText("Ready");
    await expect(page.getByLabel("Threshold")).toHaveCSS(
      "color-scheme",
      "dark",
    );
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).not.toEqual(attempts[0]);
    // The successful load stays cached and a host rerender keeps draft state.
    await page.getByLabel("Threshold").selectOption("60");
    await page.getByRole("button", { name: "Open Filter lesson" }).click();
    await expect(page.getByLabel("Threshold")).toHaveValue("60");
    await page.getByRole("button", { name: "Open Merge lesson" }).click();
    await expect(page.getByLabel("Skip")).toBeVisible();
    expect(attempts).toHaveLength(2);
  });
}
