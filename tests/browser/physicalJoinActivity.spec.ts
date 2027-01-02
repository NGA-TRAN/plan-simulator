import { expect, test } from "@playwright/test";

test("the physical join separates in-flight build rows, retained rows and committed probe hits", async ({
  page,
}) => {
  await page.goto("/tests/browser/fixtures/custom-plans.html");
  await page.getByText("Branching plan").click();
  await page.locator('[data-plan-node="2"]').press("Enter");
  const slider = page.getByRole("slider");
  const build = page.locator('[data-join-table="0"]');
  const retained = page.locator(".fp-focus .run-stats strong").first();
  const probe = page.locator('[data-join-probe="1"]');
  const dialog = page.getByRole("dialog");
  await slider.fill("2");
  await expect(build).toContainText("Collecting 3");
  await expect(build).not.toContainText("#1");
  await expect(retained).toHaveText("0");
  await build.press("Enter");
  await expect(dialog).toContainText("Collecting · not retained yet");
  await expect(dialog.locator("tbody").last().locator("tr")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await slider.fill("3");
  await expect(retained).toHaveText("3");
  await expect(build).toContainText("#3");
  await expect(build).not.toContainText("7 → #3");
  await slider.fill("10");
  await expect(probe).toContainText("Looking up…");
  await expect(probe).not.toContainText("7 → #3");
  await expect(build.locator("[data-matched-build]")).toHaveCount(0);
  await page
    .getByLabel("Jump to milestone")
    .selectOption({ label: "First join match" });
  await expect(probe).toContainText("7 → #3 · 8 → miss");
  await expect(build.locator("[data-matched-build]")).toHaveAttribute(
    "data-matched-build",
    "#3",
  );
  await probe.press("Enter");
  await expect(
    dialog.locator("tbody").first().locator("tr").first().locator("td"),
  ).toHaveText(["#3", "7", "45"]);
  await expect(
    dialog.locator("tbody").first().locator("tr").last().locator("td"),
  ).toHaveText(["miss", "8", "50"]);
  await expect(dialog.locator("tbody").nth(1)).toHaveText("45");
  await page.keyboard.press("Escape");
  await build.press("Enter");
  await expect(dialog).toContainText("Logical hash index · item@0");
  await expect(
    dialog.locator("tbody").last().locator("tr").last().locator("td"),
  ).toHaveText(["#3", "7"]);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Compact view" }).click();
  await expect(probe).toContainText("7 → #3 · 8 → miss");
  await slider.fill("2");
  await expect(retained).toHaveText("0");
  await expect(probe).not.toContainText("miss");
});
