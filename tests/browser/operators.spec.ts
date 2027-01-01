import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
const ids = [
  "projection-exec",
  "buffer-exec",
  "hash-join-exec",
  "sort-merge-join-exec",
  "sort-exec",
  "sort-preserving-merge-exec",
  "coalesce-partitions-exec",
  "local-limit-exec",
  "global-limit-exec",
];
async function seek(page: Page, time: string) {
  await page.getByRole("slider", { name: "Simulation time" }).fill(time);
}
async function finish(page: Page) {
  const s = page.getByRole("slider", { name: "Simulation time" });
  await s.fill((await s.getAttribute("max"))!);
}
test("projection settings update immediately and pause at zero without losing focus", async ({
  page,
}) => {
  await page.goto("/?lesson=projection-exec");
  const slider = page.getByRole("slider", { name: "Simulation time" });
  const play = page.getByRole("button", { name: "Play", exact: true });
  const partitions = page.getByLabel("Partitions", { exact: true });
  await slider.fill("3");
  await play.click();
  await partitions.focus();
  await partitions.selectOption("2");
  await expect(slider).toHaveValue("0");
  await expect(play).toBeVisible();
  await expect(partitions).toBeFocused();
  await expect(page.locator(".projection-partition-title")).toHaveText([
    "P0",
    "P1",
  ]);
  await expect(
    page.getByRole("button", { name: "Apply", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("tab", { name: "Date bin", exact: true }).click();
  await slider.fill("3");
  await page.getByLabel("Bin width (s)").selectOption("30");
  await expect(slider).toHaveValue("0");
  await slider.fill("3");
  await expect(
    page.locator('[data-flow-output] [data-projection-row="R1"] text'),
  ).toHaveText(["A", "-30", "10"]);
  await page.getByLabel("Origin offset (s)").selectOption("15");
  await expect(slider).toHaveValue("0");
});
test("projection shows numeric inputs and matching expressions in one streaming panel", async ({
  page,
}) => {
  await page.goto("/?lesson=projection-exec");
  await expect(
    page.getByRole("heading", { name: "Projected rows", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByLabel("Projection", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Drop key column")).toHaveCount(0);
  await expect(page.getByLabel("Input batches per partition")).toHaveValue("4");
  await expect(
    page.getByRole("group", { name: "ProjectionExec flow" }),
  ).toContainText("+1 more upstream batch");
  const input = page.locator("[data-flow-input]").first();
  await expect(input).toContainText("a");
  await expect(input.locator('[data-projection-row="R1"] text')).toHaveText([
    "1",
    "2",
  ]);
  await seek(page, "3.3");
  const output = page.locator("[data-flow-output]").first();
  await expect(output.locator('[data-projection-row="R1"] text')).toHaveText([
    "1",
    "3",
    "2",
  ]);
  await expect(output.locator('[data-projection-row="R2"] text')).toHaveText([
    "2",
    "6",
    "8",
  ]);
  await finish(page);
  await expect(page.getByTestId("projection-row-count")).toHaveText("8");
  await expect(
    page.locator('[data-flow-output] [data-projection-row="R6"] text'),
  ).toHaveText(["6", "4", "-12"]);
  await page.getByRole("button", { name: "Inspect data" }).click();
  const tables = page.getByRole("dialog").locator("table");
  await expect(tables).toHaveCount(2);
  await expect(tables.nth(0).locator("th")).toHaveText(["a", "b"]);
  await expect(tables.nth(1).locator("th")).toHaveText(["a", "a + b", "a * b"]);
  await expect(tables.nth(1).locator("tbody tr")).toHaveCount(8);
  await page.keyboard.press("Escape");
  await page.getByLabel("Partitions", { exact: true }).selectOption("3");
  await page.getByLabel("Rows per batch").selectOption("1");
  await page.getByLabel("Input batches per partition").selectOption("6");
  await expect(page.getByTestId("time")).toContainText("0.0");
  await finish(page);
  await expect(page.getByTestId("projection-row-count")).toHaveText("18");
  await expect(
    page.getByTestId("projection-lesson").locator(".operator-title"),
  ).toHaveText(["ProjectionExec"]);
  await expect(page.locator(".projection-partition-title")).toHaveText([
    "P0",
    "P1",
    "P2",
  ]);
  for (const row of ["R16", "R17", "R18"])
    await expect(
      page.locator(`[data-flow-output] [data-projection-row="${row}"]`),
    ).toHaveCount(1);
  await page.getByRole("button", { name: "Default example" }).click();
  await expect(page.getByLabel("Input batches per partition")).toHaveValue("4");
  await expect(page.getByTestId("projection-row-count")).toHaveText("0");
});
test("projection Date bin tab preserves key/value and opens projected rows only on request", async ({
  page,
}) => {
  await page.goto("/?lesson=projection-exec");
  await expect(
    page.getByRole("tab", { name: "Arithmetic", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page
    .getByRole("button", { name: "Projected rows", exact: true })
    .click();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("heading", { name: "Projected rows", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText(
    "0 rows returned so far",
  );
  await page.keyboard.press("Escape");
  await seek(page, "3.3");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.getByRole("tab", { name: "Date bin", exact: true }).click();
  await expect(page.getByTestId("time")).toContainText("0.0");
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("tab", { name: "Date bin", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await expect(
    page.getByTestId("projection-lesson").locator("aside"),
  ).toHaveCount(0);
  await expect(page.getByLabel("Bin width (s)")).toHaveValue("60");
  await expect(
    page
      .locator("[data-flow-input]")
      .first()
      .locator('[data-projection-row="R1"] text'),
  ).toHaveText(["A", "-1", "10"]);
  await seek(page, "3.3");
  await expect(
    page
      .locator("[data-flow-output]")
      .first()
      .locator('[data-projection-row="R1"] text'),
  ).toHaveText(["A", "-60", "10"]);
  await page
    .getByRole("button", { name: "Projected rows", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toContainText(
    "2 rows returned so far",
  );
  await expect(page.getByRole("dialog").locator("th")).toHaveText([
    "key",
    "date_bin(timestamp)",
    "value",
  ]);
  await expect(page.getByRole("dialog").locator("tbody tr")).toHaveCount(2);
  await expect(
    page.getByRole("dialog").locator("tbody tr").first().locator("td"),
  ).toHaveText(["A", "-60", "10"]);
  await page.keyboard.press("Escape");
  await finish(page);
  await expect(
    page.locator('[data-flow-output] [data-projection-row="R6"] text'),
  ).toHaveText(["C", "NULL", "60"]);
  await page.getByLabel("Bin width (s)").selectOption("30");
  await page.getByLabel("Origin offset (s)").selectOption("15");
  await finish(page);
  await page
    .getByRole("button", { name: "Projected rows", exact: true })
    .click();
  await expect(page.getByRole("dialog").locator("tbody tr")).toHaveCount(8);
  await expect(
    page.getByRole("dialog").locator("tbody tr").first().locator("td"),
  ).toHaveText(["A", "-15", "10"]);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Default example" }).click();
  await expect(
    page.getByRole("tab", { name: "Date bin", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("Bin width (s)")).toHaveValue("60");
  await page.getByRole("tab", { name: "Date bin", exact: true }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(
    page.getByRole("tab", { name: "Arithmetic", exact: true }),
  ).toBeFocused();
  await expect(page.getByLabel("Bin width (s)")).toHaveCount(0);
  await page.keyboard.press("End");
  await expect(
    page.getByRole("tab", { name: "Date bin", exact: true }),
  ).toBeFocused();
});
test("projection inside explains reused/computed arrays and assembly without advancing playback", async ({
  page,
}) => {
  await page.goto("/?lesson=projection-exec");
  await page
    .getByRole("button", { name: "Inspect inside", exact: true })
    .click();
  const panel = page.getByRole("dialog");
  await expect(panel).toContainText("First-batch preview");
  await expect(panel.locator('[data-input-column="a"]')).toHaveAttribute(
    "data-active",
    "true",
  );
  await expect(panel.locator('[data-input-column="b"]')).toHaveAttribute(
    "data-active",
    "false",
  );
  await expect(panel.locator('[data-output-column="a"] li')).toHaveText([
    "1",
    "2",
  ]);
  await expect(panel.locator('[data-output-column="a + b"]')).toHaveAttribute(
    "data-pending",
    "true",
  );
  await expect(
    panel.getByRole("button", {
      name: "Previous explanation step",
      exact: true,
    }),
  ).toBeDisabled();
  await panel
    .getByRole("button", { name: "Next explanation step", exact: true })
    .click();
  await expect(panel.getByRole("status")).toContainText("Compute a + b");
  await expect(panel.locator('[data-input-column="a"]')).toHaveAttribute(
    "data-active",
    "true",
  );
  await expect(panel.locator('[data-input-column="b"]')).toHaveAttribute(
    "data-active",
    "true",
  );
  await expect(panel.locator('[data-output-column="a + b"] li')).toHaveText([
    "3",
    "6",
  ]);
  await expect(panel.locator('[data-output-column="a + b"]')).toContainText(
    "Computed",
  );
  await panel
    .getByRole("button", { name: "Next explanation step", exact: true })
    .click();
  await expect(panel.locator('[data-output-column="a * b"] li')).toHaveText([
    "2",
    "8",
  ]);
  await panel
    .getByRole("button", { name: "Next explanation step", exact: true })
    .click();
  await expect(
    panel
      .getByRole("region", { name: "Assembled output batch" })
      .locator("tbody tr")
      .first()
      .locator("td"),
  ).toHaveText(["1", "3", "2"]);
  await expect(
    panel.getByRole("button", { name: "Next explanation step", exact: true }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("time")).toContainText("0.0");
  await expect(page.getByTestId("projection-row-count")).toHaveText("0");
  await expect(page.locator("[data-flow-output]")).toHaveCount(0);
  await seek(page, "4.5");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page
    .getByRole("button", { name: "Inspect inside", exact: true })
    .click();
  const position = await page.getByTestId("time").textContent();
  await expect(panel).not.toContainText("First-batch preview");
  await expect(
    panel.getByLabel("Batch to inspect").locator("option"),
  ).toHaveCount(2);
  await expect(panel.getByLabel("Batch to inspect")).toHaveValue("P0-B2");
  await panel.getByLabel("Batch to inspect").selectOption("P0-B1");
  await panel
    .getByRole("button", { name: "Explain a + b", exact: true })
    .click();
  await expect(panel.locator('[data-output-column="a + b"] li')).toHaveText([
    "3",
    "6",
  ]);
  await expect(page.getByTestId("time")).toHaveText(position!);
  await expect(page.getByTestId("projection-row-count")).toHaveText("4");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Partitions", { exact: true }).selectOption("3");
  await seek(page, "3.3");
  await page
    .getByRole("button", { name: "Inspect inside", exact: true })
    .click();
  await panel.getByLabel("Batch to inspect").selectOption("P1-B1");
  await panel
    .getByRole("button", { name: "Explain a + b", exact: true })
    .click();
  await expect(panel.locator('[data-input-column="a"] li')).toHaveText([
    "2",
    "5",
  ]);
  await expect(panel.locator('[data-output-column="a + b"] li')).toHaveText([
    "6",
    "5",
  ]);
});
test("projection inside Date bin shows only timestamp dependencies and retains NULL on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?lesson=projection-exec");
  await page.getByRole("tab", { name: "Date bin", exact: true }).click();
  await page.getByLabel("Bin width (s)").selectOption("30");
  await page.getByLabel("Origin offset (s)").selectOption("15");
  await seek(page, "6.5");
  await page
    .getByRole("button", { name: "Inspect inside", exact: true })
    .click();
  const panel = page.getByRole("dialog");
  await expect(panel.getByLabel("Batch to inspect")).toHaveValue("P0-B3");
  await panel
    .getByRole("button", { name: "Explain date_bin(timestamp)", exact: true })
    .click();
  await expect(
    panel.locator('[data-input-column="timestamp"]'),
  ).toHaveAttribute("data-active", "true");
  await expect(panel.locator('[data-input-column="key"]')).toHaveAttribute(
    "data-active",
    "false",
  );
  await expect(panel.locator('[data-input-column="value"]')).toHaveAttribute(
    "data-active",
    "false",
  );
  await expect(panel.locator('[data-input-column="timestamp"] li')).toHaveText([
    "61",
    "NULL",
  ]);
  await expect(
    panel.locator('[data-output-column="date_bin(timestamp)"] li'),
  ).toHaveText(["45", "NULL"]);
  await expect(
    panel.getByRole("region", { name: "Current expression" }),
  ).toContainText("width 30s and origin 15s");
  await panel
    .getByRole("button", { name: "Next explanation step", exact: true })
    .click();
  await expect(panel.locator('[data-input-column="value"]')).toHaveAttribute(
    "data-active",
    "true",
  );
  await expect(panel.locator('[data-output-column="value"]')).toContainText(
    "Reused",
  );
  await panel
    .getByRole("button", { name: "Next explanation step", exact: true })
    .click();
  await expect(
    panel
      .getByRole("region", { name: "Assembled output batch" })
      .locator("tbody tr")
      .last()
      .locator("td"),
  ).toHaveText(["C", "NULL", "60"]);
  expect(
    await panel.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    ),
  ).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("time")).toContainText("6.5");
  await expect(page.getByTestId("projection-row-count")).toHaveText("6");
});
test("projection Date bin shows all three partitions on desktop and reaches the last columns on mobile", async ({
  page,
}) => {
  await page.goto("/?lesson=projection-exec");
  await page.getByRole("tab", { name: "Date bin", exact: true }).click();
  await page.getByLabel("Partitions", { exact: true }).selectOption("3");
  await seek(page, "5.7");
  const flow = page.locator(".operator-flow-scroll");
  await expect(
    page.getByTestId("projection-lesson").locator(".operator-title"),
  ).toHaveText(["ProjectionExec"]);
  await expect(page.locator(".projection-partition-title")).toHaveText([
    "P0",
    "P1",
    "P2",
  ]);
  for (const width of [1440, 1280]) {
    await page.setViewportSize({ width, height: 1080 });
    expect(
      await flow.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    const viewport = (await flow.boundingBox())!;
    for (const lane of await page.getByTestId("projection-inline").all()) {
      const box = (await lane.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(viewport.x);
      expect(box.x + box.width).toBeLessThanOrEqual(
        viewport.x + viewport.width,
      );
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const last = page.getByTestId("projection-inline").last();
  await last.scrollIntoViewIfNeeded();
  const viewport = (await flow.boundingBox())!;
  const title = (await page
    .locator(".projection-shared-heading text")
    .boundingBox())!;
  const partition = (await page
    .locator(".projection-partition-title")
    .last()
    .boundingBox())!;
  expect(title.x).toBeGreaterThanOrEqual(viewport.x);
  expect(title.x + title.width).toBeLessThanOrEqual(
    viewport.x + viewport.width,
  );
  expect(title.y + title.height).toBeLessThan(partition.y);
  for (const column of [
    '[data-inline-input="key"]',
    '[data-inline-input="value"]',
    '[data-inline-output="date_bin(timestamp)"]',
    '[data-inline-output="value"]',
  ]) {
    const box = (await last.locator(column).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(viewport.x);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.x + viewport.width);
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
test("projection routes input columns through expressions inside the operator box", async ({
  page,
}) => {
  await page.goto("/?lesson=projection-exec");
  await seek(page, "1.7");
  const inline = page.getByTestId("projection-inline");
  await expect(inline.locator("[data-projection-link]")).toHaveCount(5, {
    timeout: 1000,
  });
  await expect(
    inline.locator(
      '[data-projection-link][data-source="a"][data-target="a + b"]',
    ),
  ).toHaveCount(1);
  await expect(
    inline.locator(
      '[data-projection-link][data-source="b"][data-target="a + b"]',
    ),
  ).toHaveCount(1);
  await expect(
    inline.locator(
      '[data-projection-link][data-source="a"][data-target="a * b"]',
    ),
  ).toHaveCount(1);
  await expect(
    inline.locator(
      '[data-projection-link][data-source="b"][data-target="a * b"]',
    ),
  ).toHaveCount(1);
  await expect(
    inline.locator('[data-inline-input="a"] [data-vector-value]'),
  ).toHaveText(["1", "2"]);
  await expect(
    inline.locator('[data-inline-input="b"] [data-vector-value]'),
  ).toHaveText(["2", "4"]);
  await expect(
    inline.locator('[data-inline-output="a + b"] [data-vector-value]'),
  ).toHaveText(["3", "6"]);
  await expect(
    inline.locator('[data-inline-expression="a * b"]'),
  ).toHaveAttribute("data-active", "true");
  await expect(page.getByTestId("projection-row-count")).toHaveText("0");
  await seek(page, "1.9");
  await expect(
    inline.locator('[data-inline-output="a * b"] [data-vector-value]'),
  ).toHaveText(["2", "8"]);
  await expect(page.getByTestId("projection-row-count")).toHaveText("0");
  await seek(page, "2.1");
  await expect(page.getByTestId("projection-row-count")).toHaveText("2");
  await expect(inline).toHaveAttribute("data-batch", "");
  await page.getByRole("tab", { name: "Date bin", exact: true }).click();
  await seek(page, "5.7");
  await expect(inline.locator("[data-projection-link]")).toHaveCount(3);
  await expect(
    inline.locator(
      '[data-projection-link][data-source="timestamp"][data-target="date_bin(timestamp)"]',
    ),
  ).toHaveCount(1);
  await expect(
    inline.locator('[data-inline-input="timestamp"] [data-vector-value]'),
  ).toHaveText(["61", "NULL"]);
  await expect(
    inline.locator(
      '[data-inline-output="date_bin(timestamp)"] [data-vector-value]',
    ),
  ).toHaveText(["60", "NULL"]);
  await expect(page.getByTestId("projection-row-count")).toHaveText("4");
});
test("projection input queue moves continuously and reveals partial batches at the viewport edge", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await page.goto("/?lesson=projection-exec");
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  const third = page
    .locator("[data-flow-input]")
    .filter({ has: page.locator('[data-projection-row="R5"]') });
  await expect(third).toHaveCount(1, { timeout: 1000 });
  const viewport = (await page
    .getByTestId("projection-input-viewport")
    .boundingBox())!;
  const thirdBox = (await third.boundingBox())!;
  expect(thirdBox.y).toBeLessThan(viewport.y + viewport.height);
  expect(thirdBox.y + thirdBox.height).toBeGreaterThan(
    viewport.y + viewport.height,
  );
  const first = page
    .locator("[data-flow-input]")
    .filter({ has: page.locator('[data-projection-row="R1"]') });
  const before = (await first.boundingBox())!;
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(200);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const moved = (await first.boundingBox())!;
  expect(moved.y).toBeLessThan(before.y);
  await page.clock.runFor(300);
  expect(await first.boundingBox()).toEqual(moved);
  const second = page
    .locator("[data-flow-input]")
    .filter({ has: page.locator('[data-projection-row="R3"]') });
  await seek(page, "1.9");
  const nearBoundary = (await second.boundingBox())!;
  await seek(page, "2.1");
  const afterBoundary = (await second.boundingBox())!;
  expect(afterBoundary.y).toBeLessThan(nearBoundary.y);
  expect(nearBoundary.y - afterBoundary.y).toBeLessThan(20);
  const fourth = page
    .locator("[data-flow-input]")
    .filter({ has: page.locator('[data-projection-row="R7"]') });
  const fourthBox = (await fourth.boundingBox())!;
  expect(fourthBox.y).toBeLessThan(viewport.y + viewport.height);
  expect(fourthBox.y + fourthBox.height).toBeGreaterThan(
    viewport.y + viewport.height,
  );
  await expect(page.getByTestId("projection-row-count")).toHaveText("2");
});
test("Buffer reveals the extra in-flight batch then drains in order", async ({
  page,
}) => {
  await page.goto("/?lesson=buffer-exec");
  await seek(page, "4");
  await expect(page.getByTestId("buffer-queued")).toHaveText("3");
  await expect(page.getByTestId("buffer-inflight")).toHaveText("1");
  await expect(page.getByTestId("buffer-output")).toHaveText("0");
  await finish(page);
  await expect(page.getByTestId("buffer-output")).toHaveText("6");
  await page.getByLabel("Queue capacity (B)").selectOption("0");
  await expect(page.getByTestId("buffer-output")).toHaveText("0");
  await seek(page, "5");
  await expect(page.getByTestId("buffer-queued")).toHaveText("5");
  await expect(page.getByTestId("buffer-inflight")).toHaveText("0");
});
test("HashJoin multiplicity, shared build and unmatched rows change with controls", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  await seek(page, "2.5");
  await expect(page.getByTestId("join-output")).toHaveText("0");
  await seek(page, "12.3");
  await expect(page.getByTestId("join-output")).toHaveText("7");
  await page.getByRole("button", { name: "Compact view" }).click();
  await expect(page.locator("[data-join-table]")).toHaveCount(1);
  await expect(page.locator("[data-join-probe]")).toHaveCount(2);
  await expect(page.locator("[data-join-table]")).toContainText(
    "Keys: A, B, C",
  );
  await expect(page.locator(".operator-result-card tbody tr")).toHaveCount(7);
  await page.getByRole("button", { name: "Detailed view" }).click();
  await expect(
    page.getByRole("slider", { name: "Simulation time" }),
  ).toHaveValue("12.3");
  await finish(page);
  await expect(page.getByTestId("join-output")).toHaveText("7");
  await page.getByLabel("Join type").selectOption("full");
  await page.locator(".join-options summary").click();
  await page.getByLabel("Include NULL keys").check();
  await expect(page.getByTestId("join-output")).toHaveText("0");
  await finish(page);
  await expect(page.getByTestId("join-output")).toHaveText("11");
  await expect(page.locator("[data-join-table]")).toHaveCount(1);
  await page.getByLabel("NULL equals NULL").check();
  await finish(page);
  await expect(page.getByTestId("join-output")).toHaveText("10");
});
test("HashJoin separates inputs, retains both output keys and exposes duplicate references", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  await expect(
    page.getByRole("tab", { name: "CollectLeft", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('[data-join-input="build"]')).toContainText(
    "LEFT UPSTREAM",
  );
  await expect(page.locator('[data-join-input="probe"]')).toContainText(
    "RIGHT UPSTREAM",
  );
  await seek(page, "4.3");
  await expect(page.locator('[data-join-input="build"]')).toContainText(
    "Waiting for left EOF",
  );
  await seek(page, "5.1");
  await expect(page.locator('[data-join-input="build"]')).toContainText(
    "Left EOF",
  );
  await seek(page, "6.2");
  await expect(page.locator('[data-join-table="0"]')).toContainText(
    "A → L1, L2",
  );
  await expect(page.getByTestId("join-probed")).toHaveText("0");
  await page.getByLabel("Output batch target").selectOption("2");
  await seek(page, "9.2");
  await expect(page.locator("[data-join-output]")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Inspect all rows from output P0" })
    .press("Enter");
  const partition = page.getByRole("dialog");
  await expect(partition.locator("tbody tr")).toHaveCount(2);
  await expect(partition.locator("tbody tr").last().locator("td")).toHaveText([
    "A",
    "20",
    "A",
    "100",
  ]);
  await expect(partition).toContainText("L2|R1");
  await expect(partition).not.toContainText("L2|R2");
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: "Joined rows", exact: false })
    .first()
    .click();
  await expect(
    page.getByRole("dialog").locator("table").first().locator("th"),
  ).toHaveText(["l.key", "l.value", "r.key", "r.value"]);
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "CollectLeft", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(
    page.getByRole("tab", { name: "Partitioned", exact: true }),
  ).toBeFocused();
  await seek(page, "4.7");
  await expect(page.locator('[data-join-probe="1"]')).toContainText(
    "Buffered · 1 / 2",
  );
  await expect(page.getByTestId("join-output")).toHaveText("0");
  await expect(page.locator('[data-join-probe="1"]')).toContainText(
    "streaming probe",
  );
  await expect(page.locator('[data-join-probe="0"]')).toContainText(
    "waiting for build",
  );
  await page.getByLabel("Output batch target").selectOption("4");
  await seek(page, "7.7");
  const batch = page.locator("[data-join-emitting]");
  await expect(batch).toHaveAttribute("data-partition", "1");
  const box = (await batch.locator("[data-batch-frame]").boundingBox())!;
  const arrowX = await page
    .locator('[data-output-arrow="1"]')
    .evaluate((line) => line.getBoundingClientRect().x);
  expect(box.x + box.width / 2).toBeCloseTo(arrowX, 1);
  await expect(page.getByTestId("join-output")).toHaveText("1");
});
test("HashJoin filter waits for complete builds and prunes upstream without changing results", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  await page
    .getByRole("tab", { name: "Dynamic filtering", exact: true })
    .click();
  await seek(page, "4.7");
  await expect(page.getByTestId("join-filter-status")).toContainText(
    "1/2 builds ready · need all reports",
  );
  await expect(page.getByTestId("join-probed")).toHaveText("0");
  await finish(page);
  await expect(page.getByTestId("join-pruned")).toHaveText("4");
  await expect(page.getByTestId("join-probed")).toHaveText("4");
  await expect(page.getByTestId("join-output")).toHaveText("7");
  await page
    .getByLabel("Dynamic filter", { exact: true })
    .selectOption("hash-lookup");
  await finish(page);
  await expect(page.getByTestId("join-filter-status")).toContainText(
    "Hash membership",
  );
  await expect(page.getByTestId("join-output")).toHaveText("7");
  await page.getByLabel("Probe source accepts filter").uncheck();
  await seek(page, "4.7");
  await expect(page.getByTestId("join-probed")).toHaveText("1");
  await expect(page.locator('[data-join-probe="1"]')).toContainText(
    "Buffered · 1 / 4",
  );
  await expect(page.getByTestId("join-output")).toHaveText("0");
  await expect(page.getByTestId("join-filter-status")).toContainText(
    "no probe-source consumer",
  );
  await finish(page);
  await expect(page.getByTestId("join-probed")).toHaveText("8");
  await expect(page.getByTestId("join-output")).toHaveText("7");
  await page.getByLabel("Probe source accepts filter").check();
  await page.getByLabel("Join type").selectOption("full");
  await finish(page);
  await expect(page.getByTestId("join-pruned")).toHaveText("0");
  await expect(page.getByTestId("join-output")).toHaveText("12");
  await expect(page.getByTestId("join-filter-status")).toContainText(
    "must keep unmatched probe rows",
  );
});
test("HashJoin input movement is smooth, reversible and contained on three-partition mobile", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  const moving = page.locator('[data-join-input="build"] [data-join-row="L1"]');
  await seek(page, "0.5");
  const before = await moving.getAttribute("transform");
  await seek(page, "0.7");
  const after = await moving.getAttribute("transform");
  expect(after).not.toEqual(before);
  await page.waitForTimeout(100);
  await expect(moving).toHaveAttribute("transform", after!);
  await seek(page, "0.5");
  await expect(moving).toHaveAttribute("transform", before!);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("tab", { name: "Partitioned", exact: true }).click();
  await page.getByLabel("Probe partitions").selectOption("3");
  await finish(page);
  await expect(page.locator("[data-join-table]")).toHaveCount(3);
  await expect(page.locator("[data-join-probe]")).toHaveCount(3);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.getByTestId("join-flow-scroll").evaluate((node) => {
    node.scrollLeft = node.scrollWidth;
  });
  const p2 = page.locator('[data-join-probe="2"]');
  await p2.scrollIntoViewIfNeeded();
  await expect(p2).toBeInViewport();
  await page
    .getByRole("button", { name: "Joined rows", exact: false })
    .first()
    .click();
  await expect(page.getByRole("dialog").locator("tbody tr")).toHaveCount(7);
});
test("new lessons keep help optional and support keyboard inspection and reset", async ({
  page,
}) => {
  await page.goto("/?lesson=projection-exec");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await seek(page, "4.6");
  await page
    .getByRole("button", { name: "Inspect 2 projected rows" })
    .first()
    .focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toContainText("2 projected rows");
  await expect(page.getByRole("dialog").locator("table")).toHaveCount(2);
  await expect(
    page
      .getByRole("dialog")
      .locator("table")
      .first()
      .locator("tbody tr")
      .first()
      .locator("td"),
  ).toHaveText(["1", "2"]);
  await expect(
    page
      .getByRole("dialog")
      .locator("table")
      .last()
      .locator("tbody tr")
      .first()
      .locator("td"),
  ).toHaveText(["1", "3", "2"]);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(page.getByTestId("time")).toContainText("0.0");
  for (const id of ids) {
    await page.getByLabel("Basic operators").selectOption(id);
    await page.getByRole("button", { name: "How to read this" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Inspect data" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Next event" })
      .click();
    await expect(page.getByRole("dialog")).toContainText("Recent events");
    await page.keyboard.press("Escape");
  }
});
test("shared playback moves input upward, emerges outputs, pauses and cleans up navigation", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await page.goto("/?lesson=projection-exec");
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  await seek(page, "1.1");
  const input = page.locator("[data-flow-input]").first();
  const before = (await input.boundingBox())!;
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(300);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const after = (await input.boundingBox())!;
  expect(after.y).toBeLessThan(before.y);
  await page.clock.runFor(300);
  expect(await input.boundingBox()).toEqual(after);
  await seek(page, "2.5");
  const rect = (await page
    .locator("[data-flow-output] rect")
    .first()
    .boundingBox())!;
  const op = (await page.getByTestId("flow-operator").boundingBox())!;
  expect(rect.y).toBeLessThan(op.y);
  expect(rect.y + rect.height).toBeGreaterThan(op.y);
  for (const id of ids.slice(1)) {
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await page.getByLabel("Basic operators").selectOption(id);
    await page.clock.runFor(300);
    await expect(page.getByTestId("time")).toContainText("0.0");
    await expect(
      page.getByRole("button", { name: "Play", exact: true }),
    ).toBeVisible();
  }
  await page.getByLabel("Basic operators").selectOption("datasource-exec");
  await expect(page.getByTestId("sort-lesson")).toHaveCount(0);
  await expect(page.getByTestId("run-1")).toBeVisible();
});
test("all new lessons fit mobile and keep dense streams locally scrollable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const id of ids) {
    await page.goto(`/?lesson=${id}`);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      id,
    ).toBe(true);
    await finish(page);
    await expect(
      page.getByRole("button", { name: "Replay", exact: true }),
    ).toBeVisible();
  }
  await page.goto("/?lesson=buffer-exec");
  await page.getByLabel("Partitions", { exact: true }).selectOption("3");
  await seek(page, "4");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(
    await page
      .locator(".operator-flow-scroll")
      .evaluate((e) => e.scrollWidth > e.clientWidth),
  ).toBe(true);
});
