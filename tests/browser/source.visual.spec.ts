import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

// These images are reviewed references, separate from docs/assets previews.
// Scenario values stay explicit so a default-setting change is visible.
async function settleScreenshot(page: Page) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
}

async function enableFilter(page: Page, keepPercent: string) {
  await page.getByLabel("Filter while reading", { exact: true }).check();
  await page.getByLabel("Rows kept (%)", { exact: true }).fill(keepPercent);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
}

test("inline Scan read and filter packing preserve actual output counts", async ({
  page,
}) => {
  await page.goto("/");
  const slider = page.getByRole("slider", { name: "Simulation time" });
  const card = page.getByTestId("run-1");
  const flow = card.locator('[data-scan-inside="0"]');
  await slider.fill("1.2");
  await expect(flow.locator("[data-scan-output]")).toHaveText("300 rows");
  await settleScreenshot(page);
  await expect(card.locator(".scan-diagram")).toHaveScreenshot(
    "inline-read-batch.png",
  );
  await enableFilter(page, "30");
  await slider.fill("1.2");
  await expect(flow.locator("[data-scan-buffer]")).toHaveText("90/300 held");
  await expect(card.getByTestId("batches")).toHaveText("0/40");
  await settleScreenshot(page);
  await expect(card.locator(".scan-diagram")).toHaveScreenshot(
    "inline-filter-hold.png",
  );
  await slider.fill("2.2");
  await expect(flow.locator("[data-scan-output]")).toHaveText("180 rows");
  await settleScreenshot(page);
  await expect(card.locator(".scan-diagram")).toHaveScreenshot(
    "inline-filter-tail.png",
  );
});

test("inline Scan filter flow stays readable in four mobile partitions", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page
    .getByRole("button", { name: "File partitioning & order", exact: true })
    .click();
  await page.getByLabel("Partitions per scan").selectOption("4");
  await enableFilter(page, "75");
  await page.getByRole("slider", { name: "Simulation time" }).fill("2.2");
  const diagram = page
    .getByTestId("partition-scan-sorted")
    .locator(".scan-diagram");
  await expect(diagram.locator("[data-scan-output]")).toHaveText(
    Array(4).fill("50 + 25"),
  );
  await settleScreenshot(page);
  await expect(diagram).toHaveScreenshot("inline-mobile-four-partitions.png");
});

test("default parallel scans preserve controls, queues and batch presentation", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("slider", { name: "Simulation time" }).fill("10");
  await expect(page.getByTestId("run-4").getByTestId("batches")).toHaveText(
    "40/80",
  );
  await settleScreenshot(page);
  await expect(page).toHaveScreenshot("default-at-10.png", { fullPage: true });
});

test("filter badge, fewer batches and partial thickness remain visible", async ({
  page,
}) => {
  await page.goto("/");
  await enableFilter(page, "50");
  await page.getByRole("slider", { name: "Simulation time" }).fill("10");
  await expect(page.getByTestId("run-1").getByTestId("batches")).toHaveText(
    "5/40",
  );
  await settleScreenshot(page);
  await expect(page).toHaveScreenshot("filter-50-at-10.png", {
    fullPage: true,
  });
  await enableFilter(page, "75");
  await page.getByRole("slider", { name: "Simulation time" }).fill("3");
  await expect(
    page.getByTestId("run-1").locator('[data-batch-id="F1-B2"] title'),
  ).toHaveText("F1, batch 2: 150 rows");
  await settleScreenshot(page);
  await expect(page).toHaveScreenshot("filter-75-partial-at-3.png", {
    fullPage: true,
  });
});

test("collapsed streams and eight batches keep their labels and spacing", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Third partition target").fill("6");
  await page.getByLabel("Input batches per file", { exact: true }).fill("8");
  await page.getByLabel("Rows per batch", { exact: true }).fill("125");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await page.getByRole("slider", { name: "Simulation time" }).fill("8");
  await expect(
    page.getByTestId("run-6").getByText("2 more streams", { exact: true }),
  ).toBeVisible();
  await settleScreenshot(page);
  await expect(page).toHaveScreenshot("six-streams-eight-batches.png", {
    fullPage: true,
  });
});

test("mobile filtering keeps settings and comparisons readable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await enableFilter(page, "50");
  await page.getByRole("slider", { name: "Simulation time" }).fill("10");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await settleScreenshot(page);
  await expect(page).toHaveScreenshot("mobile-filter-50.png", {
    fullPage: true,
  });
});

test("optional inspector and guide preserve filtering explanations", async ({
  page,
}) => {
  await page.goto("/");
  await enableFilter(page, "75");
  await page.getByRole("slider", { name: "Simulation time" }).fill("1");
  await page
    .getByRole("button", { name: "Inspect data ↗", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Filtering row counts")).toContainText(
    "225 buffered",
  );
  await settleScreenshot(page);
  await expect(dialog).toHaveScreenshot("filter-inspector.png");
  await dialog
    .getByRole("button", { name: "Reading guide", exact: true })
    .click();
  await settleScreenshot(page);
  await expect(dialog).toHaveScreenshot("filter-guide.png");
});

test("controlled animation frames preserve emergence and separated filtered output", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await page.goto("/");
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  await page.getByLabel("Files", { exact: true }).fill("1");
  await enableFilter(page, "75");
  await page.getByRole("slider", { name: "Simulation time" }).fill("2");
  const card = page.getByTestId("run-1");
  const operator = (await card.getByTestId("operator-box").boundingBox())!;
  const first = card.locator('[data-batch-id="F1-B1"] [data-batch-frame]');
  const last = card.locator('[data-batch-id="F1-B2"]');
  await expect(last).toHaveCount(0);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(128);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const emerging = (await first.boundingBox())!;
  expect(emerging.y).toBeLessThan(operator.y);
  expect(emerging.y + emerging.height).toBeGreaterThan(operator.y);
  await settleScreenshot(page);
  await expect(card).toHaveScreenshot("batch-emerging.png");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(750);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const full = (await card.locator('[data-batch-id="F1-B1"]').boundingBox())!;
  const partial = (await last.boundingBox())!;
  expect(full.y + full.height).toBeLessThan(partial.y);
  await settleScreenshot(page);
  await expect(card).toHaveScreenshot("filtered-batches-separated.png");
  await page.clock.runFor(1_000);
  expect(await last.boundingBox()).toEqual(partial);
});
