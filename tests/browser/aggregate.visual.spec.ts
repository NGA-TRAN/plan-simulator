import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
async function settle(page: Page, time: string) {
  await page.getByRole("slider", { name: "Simulation time" }).fill(time);
  await page.mouse.move(0, 0);
  await page.evaluate(() => {
    (document.activeElement as HTMLElement)?.blur();
    return document.fonts.ready;
  });
}
for (const [fn, theme] of [
  ["COUNT", "light"],
  ["MAX", "dark"],
] as const) {
  test(`aggregate ${fn} calculation in ${theme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/?lesson=aggregate-exec&example=letters");
    await page.getByLabel("Function", { exact: true }).selectOption(fn);
    await settle(page, "4.2");
    await expect(
      page.getByTestId("aggregate-unordered").locator(".aggregate-diagram"),
    ).toHaveScreenshot(`inline-${fn.toLowerCase()}-${theme}.png`);
  });
}
test("aggregate inline lookup and SUM AVG calculations", async ({ page }) => {
  await page.goto("/?lesson=aggregate-exec&example=letters");
  await settle(page, "4.2");
  const diagram = page
    .getByTestId("aggregate-unordered")
    .locator(".aggregate-diagram");
  await expect(diagram.locator("[data-aggregate-sum-update]")).toHaveText(
    "Σ 40 + 60 = 100",
  );
  await expect(diagram).toHaveScreenshot("inline-sum-update.png");
  await page.getByLabel("Function", { exact: true }).selectOption("AVG");
  await settle(page, "4.2");
  await expect(diagram.locator("[data-aggregate-count-update]")).toHaveText(
    "n 2 + 2 = 4",
  );
  await expect(diagram).toHaveScreenshot("inline-avg-update.png");
});
test("aggregate inline completion and Final merge calculation", async ({
  page,
}) => {
  await page.goto("/?lesson=aggregate-exec&example=letters");
  await page.getByLabel("Function", { exact: true }).selectOption("AVG");
  await settle(page, "8.2");
  await expect(
    page.getByTestId("aggregate-sorted").locator(".aggregate-diagram"),
  ).toHaveScreenshot("inline-key-boundary.png");
  await page
    .getByRole("button", {
      name: "Partial + Repartition + FinalPartitioned",
      exact: true,
    })
    .click();
  await page.getByLabel("Function", { exact: true }).selectOption("AVG");
  await settle(page, "8.2");
  const final = page.locator('[data-pipeline-stage="final"]');
  await expect(final).toHaveScreenshot("inline-final-merge.png");
  await settle(page, "25.3");
  await expect(
    final.locator('[data-state-partition="0"] [data-aggregate-finalize]'),
  ).toHaveText("A: 209 ÷ 10 = 20.9");
  await expect(final).toHaveScreenshot("inline-final-values.png");
});
test("aggregate sorted completion and unordered state", async ({ page }) => {
  await page.goto("/?lesson=aggregate-exec&example=letters");
  await settle(page, "8.5");
  await expect(page).toHaveScreenshot("sorted-vs-unordered.png", {
    fullPage: true,
  });
});
test("aggregate connected pipeline moves states through hash repartition", async ({
  page,
}) => {
  await page.goto("/?lesson=aggregate-exec");
  await page
    .getByRole("button", {
      name: "Partial + Repartition + FinalPartitioned",
      exact: true,
    })
    .click();
  await settle(page, "2.4");
  await expect(
    page.locator('[data-pipeline-stage="partial"] [data-group-key]'),
  ).toHaveCount(8);
  await expect(page.getByTestId("aggregate-pipeline")).toHaveScreenshot(
    "pipeline-pressure-build.png",
  );
  await settle(page, "2.9");
  await expect(
    page.locator('[data-pipeline-stage="partial"] [data-group-key]'),
  ).toHaveCount(0);
  await expect(page.getByTestId("aggregate-pipeline")).toHaveScreenshot(
    "pipeline-pressure-flush.png",
  );
  await settle(page, "5.4");
  await expect(page.getByTestId("aggregate-pipeline")).toHaveScreenshot(
    "pipeline-routing.png",
  );
  await settle(page, "6.3");
  await expect(
    page.locator('[data-hash-buffer="1"] [data-row-id]'),
  ).toHaveCount(2);
  await expect(page.getByTestId("aggregate-pipeline")).toHaveScreenshot(
    "pipeline-buffer.png",
  );
  await settle(page, "15.3");
  await expect(page.getByTestId("aggregate-pipeline")).toHaveScreenshot(
    "pipeline-merge.png",
  );
});
test("sorted pipeline compares ordinary hash with ordered waiting and early final output", async ({
  page,
}) => {
  await page.goto("/?lesson=aggregate-exec");
  await page
    .getByRole("button", {
      name: "Partial + Repartition + FinalPartitioned",
      exact: true,
    })
    .click();
  const card = page.getByTestId("aggregate-pipeline");
  await page.getByLabel("Simulate memory pressure").uncheck();
  await settle(page, "7");
  await expect(
    card.locator('[data-pipeline-stage="partial"] [data-group-key]'),
  ).toHaveCount(18);
  await expect(card).toHaveScreenshot("pipeline-unordered-full-table.png");
  await page
    .getByRole("button", { name: "Sorted input · ordinary hash", exact: true })
    .click();
  await settle(page, "15.5");
  await expect(card.getByTestId("pipeline-results-out")).toHaveText("0");
  await expect(card).toHaveScreenshot("pipeline-sorted-hash.png");
  await page
    .getByRole("button", { name: "Sorted input · preserve order", exact: true })
    .click();
  await settle(page, "9.5");
  await expect(
    card.locator('[data-merge-output="0"][data-merge-input="1"]'),
  ).toHaveAttribute("data-merge-waiting", "true");
  await expect(card).toHaveScreenshot("pipeline-ordered-wait.png");
  await settle(page, "15.5");
  await expect(card.getByTestId("pipeline-results-out")).toHaveText("2");
  await expect(card).toHaveScreenshot("pipeline-ordered-final.png");
});

test("ordered pipeline mobile with three inputs and AVG keeps scenario controls accessible", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?lesson=aggregate-exec");
  await page
    .getByRole("button", {
      name: "Partial + Repartition + FinalPartitioned",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "Sorted input · preserve order", exact: true })
    .click();
  await page.getByLabel("Input partitions", { exact: true }).selectOption("3");
  await page.getByLabel("Function", { exact: true }).selectOption("AVG");
  await settle(page, "10.5");
  await expect(page).toHaveScreenshot("mobile-pipeline-ordered.png", {
    fullPage: true,
  });
});
test("aggregate SinglePartitioned uses three disjoint inputs", async ({
  page,
}) => {
  await page.goto("/?lesson=aggregate-exec&example=letters");
  await page
    .getByRole("button", { name: "SinglePartitioned", exact: true })
    .click();
  await page.getByLabel("Input partitions", { exact: true }).selectOption("3");
  await settle(page, "8.5");
  await expect(page).toHaveScreenshot("single-partitioned.png", {
    fullPage: true,
  });
  await page.setViewportSize({ width: 1200, height: 1080 });
  await page.getByLabel("Input partitions", { exact: true }).selectOption("2");
  await settle(page, "0");
  await expect(page.locator(".aggregate-grid")).toHaveScreenshot(
    "single-partitioned-wrapped-headings.png",
  );
});
test("aggregate mobile sorted view and optional guide", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?lesson=aggregate-exec&example=letters");
  await page.getByRole("button", { name: "Sorted Input", exact: true }).click();
  await settle(page, "8.1");
  await expect(page).toHaveScreenshot("mobile-sorted.png", { fullPage: true });
  await page
    .getByRole("button", { name: "Fully Clustered Input", exact: true })
    .click();
  await settle(page, "4.2");
  await expect(
    page.getByTestId("aggregate-clustered").getByTestId("aggregate-results"),
  ).toContainText("C · 36");
  await expect(page).toHaveScreenshot("mobile-clustered.png", {
    fullPage: true,
  });
  await page.getByRole("button", { name: "How to read this" }).click();
  await page.mouse.move(0, 0);
  await expect(page.getByRole("dialog")).toHaveScreenshot("guide.png");
});

test("aggregate pipeline mobile controls and optional pressure", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?lesson=aggregate-exec");
  await page
    .getByRole("button", {
      name: "Partial + Repartition + FinalPartitioned",
      exact: true,
    })
    .click();
  await page.getByLabel("Simulate memory pressure").check();
  await settle(page, "8.5");
  await expect(page).toHaveScreenshot("mobile-pipeline.png", {
    fullPage: true,
  });
});
