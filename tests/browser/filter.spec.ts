import { expect, test } from "@playwright/test";

test("one FilterExec aligns pending inputs and actual returns with their partition", async ({
  page,
}) => {
  await page.goto("/?lesson=filter-exec");
  const flow = page.getByRole("group", {
    name: "FilterExec flow",
    exact: true,
  });
  const body = flow.locator('[data-surface="operator"]');
  await expect(body).toHaveCount(1);
  await expect(page.locator(".filter-diagram .operator-title")).toHaveText([
    "FilterExec · amount >= 20",
  ]);
  await expect(flow.locator('[data-surface="activity"]')).toHaveCount(2);
  const clock = page.getByRole("slider");
  const p0 = flow.getByRole("group", { name: "Partition 0" });
  const p1 = flow.getByRole("group", { name: "Partition 1" });
  const first = p0.getByRole("button", { name: "Inspect P0 input batch 1" });
  const second = p0.getByRole("button", { name: "Inspect P0 input batch 2" });
  const box = (await body.boundingBox())!;
  const input = (await first.boundingBox())!;
  expect(input.y).toBeGreaterThan(box.y + box.height);
  expect((await second.boundingBox())!.y).toBeGreaterThan(input.y);
  await expect(p0.locator("[data-filter-row]")).toHaveCount(0);
  await clock.fill("1");
  await expect(first).toHaveCount(0);
  await expect(p0.locator("[data-filter-row]")).toHaveCount(3);
  await expect(p0).not.toContainText("UNKNOWN");
  await clock.fill("3.9");
  await expect(flow.locator("[data-flow-output]")).toHaveCount(0);
  await clock.fill("5");
  await expect(p0.locator("[data-flow-input], [data-flow-output]")).toHaveCount(
    0,
  );
  const output = p1.locator("[data-flow-output]");
  await expect(output).toHaveCount(1);
  const returned = (await output.boundingBox())!;
  expect(returned.y + returned.height).toBeLessThan(box.y);
  expect(returned.x).toBeGreaterThan(box.x + box.width / 2);
  await clock.fill((await clock.getAttribute("max"))!);
  await expect(flow.locator("[data-flow-input]")).toHaveCount(0);
  await expect(p0.locator("[data-flow-output]")).toHaveCount(1);
  await expect(p1.locator("[data-flow-output]")).toHaveCount(2);
  await clock.fill("0");
  await expect(flow.locator("[data-flow-output]")).toHaveCount(0);
  await expect(first).toBeVisible();
});

test("embedded Filter keeps its paused position and scopes the inspector to the lesson", async ({
  page,
}) => {
  await page.goto("/tests/browser/fixtures/local-workspace.html");
  await page.getByRole("button", { name: "Open Filter lesson" }).click();
  // The initial full-plan player also has a simulation time slider.
  await expect(
    page.getByRole("heading", { name: "Which rows pass the filter?" }),
  ).toBeVisible();
  const clock = page.getByRole("slider", { name: "Simulation time" });
  await expect(clock).toHaveValue("0");
  await clock.fill("2");
  await expect(page.getByRole("group", { name: "Partition 0" })).toContainText(
    "UNKNOWN",
  );
  await page.getByRole("button", { name: "Dark theme" }).click();
  await expect(clock).toHaveValue("2");
  await expect(
    page.locator('[data-theme="dark"] .filter-diagram'),
  ).toBeVisible();
  await page.getByRole("button", { name: "Inspect data" }).click();
  await expect(page.getByRole("dialog")).toContainText("WHERE amount >= 20");
  await expect(
    page.getByRole("table").first().locator("tbody tr td:last-child"),
  ).toHaveText(["FALSE", "TRUE", "UNKNOWN", "—", "—", "—"]);
  await page.keyboard.press("Escape");
  const toggle = page.getByRole("button", { name: "Toggle active" });
  await toggle.click();
  await expect(clock).toBeHidden();
  await toggle.click();
  await expect(clock).toHaveValue("2");
});

test("Filter separates matching from delivery, with inspectable batches and rewind", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Basic operators").selectOption("filter-exec");
  const clock = page.getByRole("slider", { name: "Simulation time" });
  const lane = page.getByRole("group", { name: "Partition 0" });
  await expect(clock).toHaveValue("0");
  await expect(lane).not.toContainText("UNKNOWN");
  const step = page.getByRole("button", { name: "Next event" });
  await step.click();
  await step.click();
  await expect(lane.locator("[data-filter-row] text")).toHaveText([
    "R1",
    "10",
    "FALSE",
    "Drop",
    "R2",
    "20",
    "TRUE",
    "Keep",
    "R3",
    "NULL",
    "UNKNOWN",
    "Drop",
  ]);
  await expect(lane).toContainText("1 matched · 0 returned");
  const buffer = lane.getByRole("button", { name: "Inspect P0 output buffer" });
  await expect(buffer).toContainText("Buffered · 1 / 3");
  await expect(buffer).toContainText("R2");
  await expect(buffer.locator("rect")).toHaveAttribute(
    "stroke-dasharray",
    "4 3",
  );
  const other = page.getByRole("group", { name: "Partition 1" });
  await expect(other).toContainText("Ready to return · R7 · R8 · R9");
  await expect(other).toContainText("Buffered · 0 / 3");
  await clock.fill("5");
  await expect(lane).toContainText("0 of 3 pass");
  await expect(buffer).toContainText("R2");
  await buffer.press("Enter");
  await expect(page.getByRole("table").first().getByRole("cell")).toHaveText([
    "2",
    "20",
  ]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("group", { name: "Partition 1" })).toContainText(
    "3 returned",
  );
  await clock.fill("7");
  await expect(buffer).toContainText("Ready to return · R2");
  await expect(buffer).toContainText("Buffered · 0 / 3");
  await expect(lane).toContainText("1 matched · 0 returned");
  await clock.fill((await clock.getAttribute("max"))!);
  await expect(buffer).toHaveCount(0);
  await expect(lane.locator("[data-output-buffer]")).toContainText("Drained");
  await expect(lane).toContainText("1 matched · 1 returned");
  await lane
    .getByRole("button", { name: "Inspect P0 output batch 1" })
    .press("Enter");
  await expect(page.getByRole("cell")).toHaveText(["2", "20"]);
  await page.keyboard.press("Escape");
  await clock.fill("0");
  await expect(lane.getByRole("button", { name: /output batch/ })).toHaveCount(
    0,
  );
  await expect(lane).toContainText("0 matched · 0 returned");
  await expect(buffer).toHaveCount(0);
  await expect(lane.locator("[data-output-buffer]")).not.toContainText("R2");
});

test("Filter can hold a new tail while the previous batch is ready", async ({
  page,
}) => {
  await page.goto("/?lesson=filter-exec");
  await page.getByLabel("Partitions", { exact: true }).selectOption("1");
  const clock = page.getByRole("slider");
  const buffer = page.getByRole("button", { name: "Inspect P0 output buffer" });
  await clock.fill("8");
  await expect(buffer).toContainText("Ready to return · R2 · R7 · R8");
  await expect(buffer.locator("[data-output-buffer]")).toContainText("R9");
  await expect(page.locator("[data-flow-output]")).toHaveCount(0);
  await buffer.click();
  const tables = page.getByRole("dialog").getByRole("table");
  await expect(tables.first().getByRole("cell")).toHaveText(["9", "45"]);
  await expect(tables.last().getByRole("cell")).toHaveText([
    "2",
    "20",
    "7",
    "50",
    "8",
    "20",
  ]);
  await page.keyboard.press("Escape");
  await clock.fill("10");
  await expect(page.locator("[data-flow-output]")).toHaveCount(1);
  await expect(buffer).toContainText("No batch ready");
  await expect(buffer).toContainText("R9");
  await clock.fill("5");
  await expect(buffer).toContainText("R2");
  await expect(buffer).not.toContainText("R9");
});

test("batch movement follows the playhead and respects reduced motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/?lesson=filter-exec");
  const clock = page.getByRole("slider");
  const input = page.getByRole("button", { name: "Inspect P0 input batch 1" });
  const initial = (await input.boundingBox())!.y;
  await clock.fill("0.6");
  expect((await input.boundingBox())!.y).toBeLessThan(initial);
  const batch = page.getByRole("button", { name: "Inspect P1 output batch 1" });
  await clock.fill("4.1");
  const start = (await batch.boundingBox())!.y;
  const edge = (await page.getByTestId("flow-operator").boundingBox())!.y;
  expect(start).toBeLessThan(edge);
  expect(start + (await batch.boundingBox())!.height).toBeGreaterThan(edge);
  await clock.fill("5");
  const midway = (await batch.boundingBox())!.y;
  expect(midway).toBeLessThan(start);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect
    .poll(async () => (await batch.boundingBox())!.y)
    .toBeLessThan(midway);
  const still = (await batch.boundingBox())!.y;
  await clock.fill("4");
  expect((await batch.boundingBox())!.y).toBe(still);
  await clock.fill("0.6");
  expect((await input.boundingBox())!.y).toBe(initial);
});

test("filter settings change immediately, including no matches and IS NULL", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?lesson=filter-exec");
  const clock = page.getByRole("slider");
  await clock.fill("3");
  const play = page.getByRole("button", { name: "Play", exact: true });
  await play.click();
  await page.getByLabel("Partitions", { exact: true }).selectOption("1");
  await expect(clock).toHaveValue("0");
  await expect(play).toBeVisible();
  await expect(page.getByRole("button", { name: "Apply" })).toHaveCount(0);
  await page.getByLabel("Threshold").selectOption("60");
  await expect(page.locator('[data-surface="activity"]')).toHaveCount(1);
  await expect(page.getByTestId("flow-operator")).toHaveCount(1);
  await clock.fill((await clock.getAttribute("max"))!);
  await expect(page.getByText("No rows passed")).toBeVisible();
  await page.getByLabel("Compare amount").selectOption("IS NULL");
  await expect(clock).toHaveValue("0");
  await clock.fill((await clock.getAttribute("max"))!);
  await expect(page.getByRole("article")).toContainText(
    "3 matched · 3 returned",
  );
  await expect(
    page.getByRole("button", { name: "Inspect P0 output batch 1" }),
  ).toContainText("R3NULL");
  await page.getByRole("button", { name: "How to read this" }).click();
  await expect(page.getByRole("dialog")).toContainText("UNKNOWN");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Default example" }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.locator('[data-surface="activity"]')).toHaveCount(2);
  const scroll = page.locator(".operator-flow-scroll");
  await scroll.scrollIntoViewIfNeeded();
  expect(await scroll.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
    true,
  );
  const title = page.locator(".filter-shared-heading text");
  const before = await title.boundingBox();
  await scroll.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  await expect(
    page.getByRole("button", { name: "Inspect P1 input batch 1" }),
  ).toBeInViewport();
  expect(await title.boundingBox()).toEqual(before);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});
