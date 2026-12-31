import { expect, test } from "@playwright/test";

const host = "/tests/browser/fixtures/full-plans.html";

test("Plan tree stays beside its heading in single and comparison views", async ({
  page,
}) => {
  await page.goto(host);
  const plans = page.getByRole("region", {
    name: "Physical plan",
    exact: true,
  });
  for (const count of [1, 2]) {
    if (count === 2)
      await page
        .getByRole("button", { name: "Compare plans by layout" })
        .click();
    await expect(plans).toHaveCount(count);
    for (const plan of await plans.all()) {
      const title = await plan.getByRole("heading").boundingBox();
      const button = await plan
        .getByRole("button", { name: "Plan tree" })
        .boundingBox();
      const gap = button!.x - (title!.x + title!.width);
      expect(gap).toBeGreaterThan(0);
      expect(gap).toBeLessThanOrEqual(12);
      expect(button!.y).toBeLessThan(title!.y + title!.height);
    }
  }
});

test("physical tree locates work without seeking and inspects the live operator", async ({
  page,
}) => {
  await page.goto(host);
  await page.getByRole("radio", { name: /mixed/ }).check();
  const slider = page.getByRole("slider");
  const tree = page.getByRole("navigation", { name: "Physical operator tree" });
  const toggle = page.getByRole("button", { name: "Plan tree" });
  await expect(tree).toBeHidden();
  await slider.fill("8");
  await toggle.click();
  await expect(tree.locator("strong")).toHaveText([
    "ProjectionExec",
    "AggregateExec",
    "RepartitionExec",
    "AggregateExec",
    "ProjectionExec",
    "AggregateExec",
    "RepartitionExec",
    "AggregateExec",
    "DataSourceExec",
  ]);
  const row = (id: string) => tree.locator(`[data-tree-node="${id}"]`);
  await expect(row("result")).toContainText("Waiting");
  await expect(row("scan")).toContainText("Active");
  await expect(row("partial-count")).toContainText("Active");
  await row("hash-max").click();
  await expect(slider).toHaveValue("8");
  await expect(page.getByLabel("Follow flow")).not.toBeChecked();
  const exchange = page.locator('[data-plan-node="hash-max"]');
  await expect(exchange).toHaveAttribute("aria-pressed", "true");
  await expect(exchange).toBeInViewport();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await row("hash-max").dblclick();
  await expect(
    page.getByRole("heading", { name: "RepartitionExec" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(row("hash-max")).toBeFocused();
  await page.getByRole("button", { name: "Pause" }).click();
  await slider.press("End");
  await expect(tree.getByText("Done", { exact: true })).toHaveCount(9);
  await slider.press("Home");
  await expect(tree.getByText("Waiting", { exact: true })).toHaveCount(9);
  await row("count").press("Enter");
  await expect(
    page.getByRole("heading", { name: "AggregateExec" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(row("count")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(toggle).toBeFocused();
  await expect(tree).toBeHidden();
});

test("compare keeps both trees and selections on return and closes each independently", async ({
  page,
}) => {
  await page.goto(host);
  await page.getByRole("button", { name: "Compare plans by layout" }).click();
  const buttons = page.getByRole("button", { name: "Plan tree" });
  await buttons.first().click();
  await buttons.last().click();
  const trees = page.getByRole("navigation", {
    name: "Physical operator tree",
  });
  await expect(trees).toHaveCount(2);
  await expect(trees.first().getByRole("button")).toHaveCount(9);
  await expect(trees.last().getByRole("button")).toHaveCount(5);
  const sizes = await trees.evaluateAll((lists) =>
    lists.map((list) => ({
      height: list.clientHeight,
      overflow: list.scrollHeight - list.clientHeight,
    })),
  );
  expect(sizes[0].height).toBe(sizes[1].height);
  expect(sizes.map((size) => size.overflow)).toEqual([0, 0]);
  const exchange = trees.first().locator('[data-tree-node="hash-count"]');
  const count = trees.last().locator('[data-tree-node="count"]');
  await exchange.click();
  await count.click();
  await expect(
    page.locator('[data-plan-node="count"][aria-pressed=true]'),
  ).toHaveCount(1);
  await page
    .getByRole("button", { name: "Open in Query Engine" })
    .last()
    .click();
  await page.getByText("Return", { exact: true }).click();
  await expect(buttons.first()).toHaveAttribute("aria-expanded", "true");
  await expect(buttons.last()).toHaveAttribute("aria-expanded", "true");
  await expect(exchange).toHaveAttribute("aria-pressed", "true");
  await expect(count).toHaveAttribute("aria-pressed", "true");
  await buttons.first().click();
  await expect(trees).toHaveCount(1);
  await expect(count).toHaveAttribute("aria-pressed", "true");
  await buttons.first().click();
  await count.press("Escape");
  await expect(trees).toHaveCount(1);
  await expect(exchange).toHaveAttribute("aria-pressed", "true");
});

test.describe("narrow host", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("tap enters details without resetting the diagram or overflowing the host", async ({
    page,
  }) => {
    await page.goto(host);
    await page.getByText("Theme", { exact: true }).tap();
    await page.getByRole("slider").fill("20");
    await page.getByRole("button", { name: "Plan tree" }).tap();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(390);
    const entry = page.locator('[data-tree-node="max"]');
    await entry.tap();
    await expect(
      page.getByRole("heading", { name: "AggregateExec" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Back to plan" }).tap();
    await expect(entry).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("slider")).toHaveValue("20");
  });
});
