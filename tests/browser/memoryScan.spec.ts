import { expect, test } from "@playwright/test";

test("a host can render, inspect and rewind a scan without lesson playback", async ({
  page,
}) => {
  await page.goto("/tests/browser/fixtures/memory-scan.html");
  const clock = page.getByRole("slider", { name: "Host time" });
  const tail = page.getByRole("button", { name: /P1 output tail · 36 rows/ });
  await expect(
    page.getByText("Ordered in each partition: station ASC, hour ASC"),
  ).toBeVisible();
  await expect(page.getByText("Empty input")).toBeVisible();
  await expect(page.getByRole("slider")).toHaveCount(1);
  await clock.fill("3");
  await expect(page.getByText("Await return")).toBeVisible();
  await expect(tail).toHaveCount(0);
  await clock.fill("5");
  await tail.press("Enter");
  await expect(page.locator("aside")).toContainText("Input partition 7 · T");
  await clock.fill("6");
  await expect(page.getByText("End of stream")).toHaveCount(2);
  await clock.fill("0");
  await expect(page.locator('[data-stage="output"]')).toHaveCount(0);
});

test("memory plan precedes modeled polls and stays intact without input history", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "In-memory scans" }).click();
  const scan = page.getByTestId("memory-scan");
  const step = page.getByRole("button", { name: "Next event", exact: true });
  const settings = page.getByLabel("Scan example", { exact: true });
  const info = page.getByLabel("Input information", { exact: true });
  await expect(scan).toContainText("Before execution");
  await expect(scan).toContainText("partition_sizes=[4, 4, 4, 4]");
  await expect(scan.locator('[data-stage="output"]')).toHaveCount(0);
  const input = scan.getByRole("region", { name: "Input data" });
  const plan = scan.getByRole("region", { name: "Physical plan" });
  await expect(input.locator("strong")).toHaveCount(2);
  const operator = plan.locator('[data-surface="operator"]');
  await expect(
    operator.getByRole("heading", { name: "DataSourceExec" }),
  ).toBeVisible();
  await expect(operator.locator("strong")).toHaveCount(4);
  await expect(input.locator('[data-surface="operator"]')).toHaveCount(0);
  for (const section of [input, plan]) {
    await expect(section.getByRole("button")).toHaveCount(16);
    await expect(
      section.getByRole("button", {
        name: /B9 · Input partition 1 → Scan partition 2/,
      }),
    ).toBeVisible();
  }
  await step.click();
  await expect(scan.locator('[data-stage="output"]')).toHaveCount(0);
  await scan
    .getByRole("button", { name: /Inspect P2 input B9 / })
    .press("Enter");
  await expect(page.getByRole("dialog")).toContainText(
    "Input partition 1 · B9",
  );
  await page.keyboard.press("Escape");
  await step.click();
  await expect(scan.locator('[data-stage="output"]')).toHaveCount(4);
  await expect(scan).toContainText("4,096");
  await info.selectOption("plan");
  await expect(scan).toContainText("partition_sizes=[4, 4, 4, 4]");
  await expect(input).toHaveCount(0);
  await expect(scan).not.toContainText("1,024");
  await expect(page.getByLabel("Filter after scan")).not.toBeChecked();
  await expect(scan.locator('[data-stage="output"]')).toHaveCount(0);
  await step.click();
  await expect(scan.locator(".run-stats")).toContainText("Unknown");
  for (const stage of ["input", "output"]) {
    const batches = scan.locator(`[data-stage="${stage}"]`);
    const bands = batches.locator("[data-data-band]");
    await expect(bands.first()).toHaveAttribute("fill", "var(--muted)");
    await expect(bands).toHaveCount(await batches.count());
  }
  await info.selectOption("data");
  await settings.selectOption("split");
  await step.click();
  await step.click();
  await expect(scan).toContainText("Returned B1.1");
  await step.click();
  await expect(scan).toContainText("Returned B1.2");
  const slider = page.getByRole("slider");
  await slider.press("End");
  await expect(scan).toContainText("All streams ended");
  await expect(scan.locator(".run-stats strong")).toHaveText([
    "4",
    "16",
    "16,384",
    "16",
    "32",
    "16,384",
  ]);
  await slider.press("Home");
  await expect(scan.locator('[data-stage="output"]')).toHaveCount(0);
  await info.selectOption("plan");
  await expect(scan).not.toContainText("512");
  await slider.press("End");
  await expect(scan.getByTestId("batches")).toHaveText("16");
  await settings.selectOption("three");
  await expect(scan).toContainText("partition_sizes=[6, 5, 5]");
  await info.selectOption("data");
  await slider.fill("7");
  await expect(scan.getByText("End of stream")).toHaveCount(2);
});

test("plan-only filtering uses a labeled assumption and preserves settings across modes", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "In-memory scans" }).click();
  const info = page.getByLabel("Input information");
  const toggle = page.getByLabel("Filter after scan");
  const keep = page.getByLabel("Rows kept (%)");
  const clock = page.getByRole("slider");
  const scan = page.getByTestId("memory-scan");
  const totals = scan.getByTestId("filter-totals");
  await info.selectOption("plan");
  await toggle.check();
  await expect(keep).toHaveValue("30");
  await expect(page.getByText("Assumed for simulation")).toBeVisible();
  await expect(scan).toContainText("Simulation assumption:");
  await expect(scan).toContainText(
    "FilterExec: CAST(ride_id@0 AS Int64) % 2 = 0",
  );
  await clock.fill("1");
  await expect(scan.locator('[data-stage="output"]')).toHaveCount(4);
  await page.getByRole("button", { name: "Next event" }).click();
  await expect(scan.locator('[data-stage="output"]')).toHaveCount(0);
  await expect(scan.getByText("Buffered · 30% of a batch")).toHaveCount(4);
  await scan
    .getByRole("button", { name: "Inspect P0 filter buffer" })
    .press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("30% of a batch");
  await expect(dialog).toContainText("Row count unknown");
  await expect(dialog).toContainText("P0·1");
  await page.keyboard.press("Escape");
  await clock.press("End");
  await expect(totals).toContainText(
    "8 modeled batches · Actual batch and row counts unknown",
  );
  await expect(scan.getByTestId("scan-rows")).toHaveText("Unknown");
  await expect(scan).not.toContainText("1,024");
  await expect(scan.getByText("20% full", { exact: true })).toHaveCount(4);
  await scan
    .getByRole("button", { name: /P0 filter output 2 · 20% full/ })
    .press("Enter");
  await expect(page.getByRole("dialog")).toContainText("Row count unknown");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Inspect data/ }).click();
  await expect(page.getByRole("dialog")).toContainText("Modeled fill");
  await page.keyboard.press("Escape");
  await keep.fill("101");
  await expect(page.getByRole("alert")).toContainText("last valid settings");
  await expect(totals).toContainText("8 modeled batches");
  await keep.fill("0");
  await clock.press("End");
  await expect(totals).toContainText("0 modeled batches");
  await expect(
    scan.locator("[data-filter-partition] [role=button]"),
  ).toHaveCount(0);
  await keep.fill("75");
  await expect(clock).toHaveValue("0");
  await clock.press("End");
  await expect(totals).toContainText("16 modeled batches");
  await info.selectOption("data");
  await expect(toggle).toBeChecked();
  await expect(keep).toHaveValue("75");
  await expect(scan).toContainText("768 rows kept");
  await info.selectOption("plan");
  await expect(keep).toHaveValue("75");
  await expect(scan).not.toContainText("768 rows kept");
  await page
    .getByRole("button", { name: "Default example DataSourceExec" })
    .click();
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await expect(keep).toHaveValue("30");
});

test("FilterExec buffers even rides separately and rewinds with the scan", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "In-memory scans" }).click();
  await page.getByLabel("Scan example", { exact: true }).selectOption("three");
  await page.getByLabel("Filter after scan").check();
  await page.getByLabel("Rows kept (%)").fill("50");
  const scan = page.getByTestId("memory-scan");
  const slider = page.getByRole("slider");
  await expect(scan).toContainText(
    "FilterExec: CAST(ride_id@0 AS Int64) % 2 = 0",
  );
  await slider.fill("2");
  await expect(scan.locator('[data-stage="output"]')).toHaveCount(3);
  await expect(scan.getByText("Buffered · 0 / 1,024")).toHaveCount(3);
  await page.getByRole("button", { name: "Next event" }).click();
  await expect(scan.locator('[data-stage="output"]')).toHaveCount(0);
  await expect(scan.getByText("B7 · 512 kept")).toBeVisible();
  await expect(scan.getByText("Buffered · 512 / 1,024")).toHaveCount(3);
  await expect(scan.getByTestId("scan-rows")).toHaveText("3,072");
  await expect(scan.getByTestId("filter-totals")).toContainText(
    "0 rows returned",
  );
  await slider.press("End");
  await expect(scan.locator("[data-stage]")).toHaveCount(0);
  await expect(scan.getByTestId("scan-rows")).toHaveText("16,384");
  await expect(scan.getByTestId("filter-totals")).toContainText(
    "9 batches returned · 8,192 rows returned",
  );
  await scan
    .getByRole("button", { name: /P1 filter output 3 · 512 rows/ })
    .press("Enter");
  await expect(page.getByRole("dialog")).toContainText("from B11");
  await page.keyboard.press("Escape");
  await slider.fill("2");
  await expect(scan.locator('[data-stage="output"]')).toHaveCount(3);
  await expect(
    scan.locator("[data-filter-partition] [role=button]"),
  ).toHaveCount(0);
  await page.getByLabel("Filter after scan").uncheck();
  await expect(scan).not.toContainText("FilterExec");
});

test("filter buffers track only unreturned contributions across a flush and rewind", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "In-memory scans" }).click();
  await page.getByLabel("Filter after scan").check();
  const clock = page.getByRole("slider");
  const buffer = page.getByRole("button", { name: "Inspect P0 filter buffer" });
  const totals = page.getByTestId("filter-totals");
  await clock.fill("4.7");
  await expect(buffer).toContainText("Buffered · 921 / 1,024");
  await buffer.press("Space");
  await expect(page.getByRole("dialog")).toContainText("From B1, B2, B3.");
  await page.keyboard.press("Escape");
  await expect(totals).toContainText("0 rows returned");

  await clock.fill("5.7");
  await expect(totals).toContainText(
    "4 batches returned · 4,096 rows returned",
  );
  await expect(buffer).toContainText("From B4");
  await clock.fill("4.7");
  await expect(buffer).toContainText("From B1–B3");
  await expect(totals).toContainText("0 rows returned");

  await page.getByLabel("Rows kept (%)").fill("75");
  await clock.fill("2.7");
  await expect(buffer).toHaveCount(0);
  await expect(totals).toContainText(
    "4 batches returned · 3,072 rows returned",
  );
});

test("Rows kept adjusts the memory predicate and the filter output, never the scan", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "In-memory scans" }).click();
  const keep = page.getByLabel("Rows kept (%)");
  const toggle = page.getByLabel("Filter after scan");
  const clock = page.getByRole("slider");
  const scan = page.getByTestId("memory-scan");
  const totals = scan.getByTestId("filter-totals");
  await expect(keep).toHaveCount(0);
  await toggle.check();
  await expect(keep).toHaveValue("30");
  await expect(scan).toContainText(
    "FilterExec: CAST(ride_id@0 AS Int64) % 1024 < 307",
  );
  await clock.fill("5.7");
  await expect(scan.getByText("Buffered · 204 / 1,024")).toHaveCount(4);
  const buffer = scan.getByRole("button", { name: "Inspect P0 filter buffer" });
  await expect(buffer).toContainText("From B4");
  await expect(buffer.locator("rect")).toHaveAttribute(
    "stroke-dasharray",
    "4 3",
  );
  await buffer.click();
  await expect(page.getByRole("dialog")).toContainText("204 rows");
  await page.keyboard.press("Escape");
  await clock.press("End");
  await expect(buffer).toHaveCount(0);
  await expect(scan.getByText("Drained")).toHaveCount(4);
  await expect(totals).toContainText(
    "8 batches returned · 4,912 rows returned",
  );
  const frames = scan.locator('[data-filter-partition="0"] [data-batch-frame]');
  const first = (await frames.first().boundingBox())!;
  const second = (await frames.last().boundingBox())!;
  expect(second.y - first.y - first.height).toBeGreaterThanOrEqual(10);
  await keep.clear();
  await expect(page.getByRole("alert")).toContainText("last valid settings");
  await expect(totals).toContainText("4,912 rows returned");
  for (const [percent, batches, rows] of [
    ["75", 16, "12,288"],
    ["100", 16, "16,384"],
    ["0", 0, "0"],
  ] as const) {
    await keep.fill(percent);
    await expect(clock).toHaveValue("0");
    await clock.press("End");
    await expect(scan.getByTestId("scan-rows")).toHaveText("16,384");
    await expect(totals).toContainText(
      `${batches} batches returned · ${rows} rows returned`,
    );
    await expect(scan.getByText("Buffered · 0 / 1,024")).toHaveCount(4);
  }
  await expect(frames).toHaveCount(0);
  await keep.fill("101");
  await expect(page.getByRole("alert")).toBeVisible();
  await toggle.uncheck();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(keep).toHaveCount(0);
});

test("compact batches travel up the same partition and rewind with the playhead", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  await page.getByRole("button", { name: "In-memory scans" }).click();
  await page.getByLabel("Filter after scan").check();
  await page.getByLabel("Rows kept (%)").fill("50");
  const scan = page.getByTestId("memory-scan");
  const clock = page.getByRole("slider");
  await clock.fill("1");
  const inputs = scan.locator('[data-stage="input"]');
  await expect(inputs).toHaveCount(12);
  const first = inputs.first().locator("[data-batch-frame]");
  const start = (await first.boundingBox())!;
  const work = (await scan
    .locator('[data-surface="activity"]')
    .last()
    .boundingBox())!;
  expect(start.width).toBeLessThanOrEqual(work.width / 2);
  await clock.fill("1.5");
  expect((await first.boundingBox())!.y).toBeLessThan(start.y);
  await expect(scan.locator('[data-stage="output"]')).toHaveCount(0);
  await clock.fill("2.5");
  const returned = scan
    .getByRole("button", { name: /P0 output B1 ·/ })
    .locator("[data-batch-frame]");
  const emerging = (await returned.boundingBox())!;
  expect(emerging.x).toBeCloseTo(start.x);
  expect(emerging.width).toBeCloseTo(start.width);
  await clock.fill("2.6");
  expect((await returned.boundingBox())!.y).toBeLessThan(emerging.y);
  await clock.fill("2.7");
  await expect(returned).toHaveCount(0);
  await clock.fill("4");
  const filtered = scan
    .locator('[data-filter-partition="0"] [data-batch-frame]')
    .first();
  expect((await filtered.boundingBox())!.width).toBeCloseTo(start.width);
  await expect(scan.getByText("1 waiting", { exact: true })).toHaveCount(4);
  await clock.press("End");
  await expect(scan.locator("[data-stage]")).toHaveCount(0);
  await expect(filtered).toBeVisible();
  await clock.fill("1");
  expect((await first.boundingBox())!.y).toBeCloseTo(start.y);
  await expect(filtered).toHaveCount(0);
});

test("memory partitions scroll together on narrow screens", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "In-memory scans" }).click();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByLabel("Filter after scan").check();
  await page.getByRole("slider").fill("3");
  const viewport = page.locator(".operator-flow-scroll");
  expect(await viewport.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(
    true,
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
