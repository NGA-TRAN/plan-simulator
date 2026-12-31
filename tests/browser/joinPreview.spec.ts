import { expect, test } from "@playwright/test";

const preview = "/?lesson=join-preview";
test("build and probe branches share the live playhead and drain independently", async ({
  page,
}) => {
  await page.goto(preview);
  await page.getByRole("button", { name: "Plan tree" }).click();
  const tree = page.getByRole("navigation");
  await expect(tree.locator("strong")).toHaveText([
    "HashJoinExec",
    "Build · DataSourceExec",
    "Probe · ProjectionExec",
    "AggregateExec",
    "DataSourceExec",
  ]);
  const progress = page.getByLabel("Join progress");
  await page.getByRole("button", { name: "First match" }).click();
  await expect(progress).toContainText(
    /[1-9]\d* matched · [1-9]\d* buffered · 0 returned/,
  );
  const incoming = page.locator('[data-stage="transfer"]');
  expect(await incoming.count()).toBeGreaterThan(0);
  const ids = await incoming.evaluateAll((nodes) =>
    nodes.map((n) => n.getAttribute("data-batch-id")),
  );
  expect(new Set(ids).size).toBe(ids.length);
  const join = tree.locator('[data-tree-node="join"]');
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await join.press("Enter");
  await expect(
    page.getByRole("heading", { name: "HashJoinExec" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Pause" }).click();
  await page.keyboard.press("Escape");
  await expect(join).toBeFocused();
  await page.getByRole("button", { name: "First batch to MAX" }).click();
  await expect(progress).toContainText(/[1-9]\d* buffered · [1-9]\d* returned/);
  await expect(page.locator('[data-batch-id^="join:"]')).toHaveCount(1);
  const slider = page.getByRole("slider");
  await slider.press("End");
  await expect(progress).toContainText(
    "486 matched · 0 buffered · 486 returned",
  );
  await expect(page.locator("[data-batch-id]")).toHaveCount(0);
  await expect(tree.getByText("Done", { exact: true })).toHaveCount(5);
  await slider.press("Home");
  await expect(progress).toContainText("0 matched · 0 buffered · 0 returned");
  await expect(incoming).toHaveCount(0);
});

test.describe("narrow join preview", () => {
  test.use({
    hasTouch: true,
    viewport: { width: 390, height: 844 },
    colorScheme: "dark",
  });
  test("fit, inspect and return without changing progress", async ({
    page,
  }) => {
    await page.goto(preview);
    await page.getByRole("button", { name: "First match" }).tap();
    await page.getByRole("button", { name: "Fit plan" }).tap();
    const slider = page.getByRole("slider");
    const step = await slider.inputValue();
    await page.locator('[data-plan-node="stations"]').tap();
    await expect(
      page.getByRole("heading", { name: "DataSourceExec" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Back to plan" }).tap();
    await expect(slider).toHaveValue(step);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(390);
  });
});
