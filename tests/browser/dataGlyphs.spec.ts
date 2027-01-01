import { test, expect } from "@playwright/test";

test("files and RecordBatches are distinct, and batch lineage keeps its file color", async ({
  page,
}) => {
  await page.goto("/?lesson=datasource-exec");
  const card = page.getByTestId("run-1");
  const file = card.locator('[data-file-id="1"] [data-data-kind="file"]');
  await expect(file).toHaveCount(1);
  const identity = await file.getAttribute("data-data-color");
  await page.getByRole("slider", { name: "Simulation time" }).fill("1.2");
  const batch = card.locator(
    '[data-batch-id="F1-B1"] [data-data-kind="record-batch"]',
  );
  await expect(batch).toHaveAttribute("data-data-color", identity!);
  await expect(batch.locator("[data-data-band]")).toHaveAttribute(
    "fill",
    identity!,
  );
  await expect(batch.locator("[data-batch-frame]")).toHaveAttribute(
    "fill",
    "var(--batch-surface)",
  );
  await expect(file.getByText("F1", { exact: true })).toBeVisible();
  await expect(batch.locator("[data-batch-mark]")).toHaveCount(1);
});

test("all streaming lessons use the same batch shell in both themes", async ({
  page,
}) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    let paint: string | undefined;
    for (const lesson of [
      "repartition-exec",
      "aggregate-exec",
      "filter-exec",
      "projection-exec",
      "buffer-exec",
      "hash-join-exec",
      "sort-exec",
      "sort-preserving-merge-exec",
      "coalesce-partitions-exec",
      "local-limit-exec",
      "global-limit-exec",
      "bounded-window-agg-exec",
    ]) {
      await page.goto(`/?lesson=${lesson}`);
      const frames = page.locator(
        '[data-data-kind="record-batch"] > [data-batch-frame]',
      );
      await expect(frames.first(), lesson).toBeAttached();
      const colors = await frames.evaluateAll((nodes) =>
        nodes.map((node) => getComputedStyle(node).fill),
      );
      paint ??= colors[0];
      for (const color of colors) expect(color, lesson).toBe(paint);
    }
  }
});

test("a batch envelope groups rows; routing cells and incomplete assembly are not labeled as new batches", async ({
  page,
}) => {
  await page.goto("/?lesson=repartition-exec");
  const input = page
    .getByTestId("repartition-round-robin")
    .locator('[data-input-batch="I0·B1"]');
  await expect(input.locator('[data-data-kind="record-batch"]')).toHaveCount(1);
  await expect(input.locator("[data-row-id]")).toHaveCount(6);
  await page.getByRole("slider", { name: "Simulation time" }).fill("2.3");
  const whole = page
    .getByTestId("repartition-round-robin")
    .locator("[data-route-output]");
  await expect(whole.locator('[data-data-kind="record-batch"]')).toHaveCount(1);
  await expect(whole.locator("[data-row-id]")).toHaveCount(6);
  const routed = page
    .getByTestId("repartition-hash")
    .locator("[data-route-output]");
  expect(
    await routed.locator('[data-data-kind="row"]').count(),
  ).toBeGreaterThan(0);
  await expect(routed.locator('[data-data-kind="record-batch"]')).toHaveCount(
    0,
  );
  await page.getByRole("slider", { name: "Simulation time" }).fill("3");
  expect(
    await page.locator('[data-data-kind="batch-fragment"]').count(),
  ).toBeGreaterThan(0);
});
