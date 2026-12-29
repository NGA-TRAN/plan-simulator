import { expect, test } from "@playwright/test";

test("join preview explains the draft without changing the running example", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  const preview = page.getByRole("region", { name: "Join preview" });
  const type = page.getByLabel("Join type");
  const diagram = page.locator(".hashjoin-flow");
  const time = page.getByRole("slider", { name: "Simulation time" });
  await time.fill("9");
  await expect(preview).toContainText("6 pairs");
  await preview.getByText("Equivalent SQL").click();
  const sql = preview.locator("code");
  for (const [value, explanation, clause] of [
    ["inner", "matching pair", "INNER JOIN r"],
    ["left", "unmatched left", "LEFT JOIN r"],
    ["right", "unmatched right", "RIGHT JOIN r"],
    ["full", "unmatched rows from both", "FULL OUTER JOIN r"],
    ["right-semi", "each right row", "FROM r WHERE EXISTS"],
    ["left-anti", "no match on the right", "FROM l WHERE NOT EXISTS"],
    ["right-anti", "no match on the left", "FROM r WHERE NOT EXISTS"],
    ["left-semi", "each left row", "FROM l WHERE EXISTS"],
  ]) {
    await type.selectOption(value);
    await expect(preview).toContainText(explanation);
    await expect(sql).toBeVisible();
    await expect(sql).toContainText(clause);
    await expect(sql).toContainText("l.key = r.key");
  }
  await expect(preview).toContainText("L1 and L2");
  await expect(preview).toContainText("once each");
  await expect(preview).toContainText("6 pairs");
  await expect(diagram).toContainText("inner");
  await expect(time).toHaveValue("9");
  await page.locator(".join-options summary").click();
  await page.getByLabel("Duplicate A keys").uncheck();
  await expect(preview).not.toContainText("6 pairs");
  await expect(preview).not.toContainText("L1 and L2");
});

test("NULL-safe preview and both teaching diagrams fit on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/?lesson=hash-join-exec");
  await page.getByLabel("Join type").selectOption("right-anti");
  await page.getByLabel("Probe partitions").selectOption("1");
  await page.locator(".join-options summary").click();
  await page.getByLabel("Include NULL keys").check();
  await page.getByLabel("NULL equals NULL").check();
  const preview = page.getByRole("region", { name: "Join preview" });
  await preview.getByText("Equivalent SQL").click();
  const predicate = "l.key IS NOT DISTINCT FROM r.key";
  await expect(preview.locator("code")).toContainText(predicate);
  const diagram = page.locator(".hashjoin-flow");
  await expect(diagram).toContainText("l.key = r.key");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  for (const view of ["Compact view", "Detailed view"]) {
    const subtitle = diagram.locator("text").filter({ hasText: predicate });
    await expect(subtitle).toBeVisible();
    expect(
      await subtitle.evaluate((text) => {
        const box = (text as SVGTextElement).getBBox();
        return (
          box.x > 10 &&
          box.x + box.width <
            (text as SVGTextElement).ownerSVGElement!.viewBox.baseVal.width - 10
        );
      }),
    ).toBe(true);
    await page.getByRole("button", { name: view }).click();
  }
});
