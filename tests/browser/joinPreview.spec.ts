import { expect, test } from "@playwright/test";

const preview = "/?lesson=join-preview";
test("one join aligns each build, probe and return with its own partition", async ({
  page,
}) => {
  await page.goto(preview);
  await page.getByRole("button", { name: "First match" }).click();
  const join = page.locator('[data-plan-node="join"]');
  await expect(join).toHaveCount(1);
  await expect(
    page.getByText("Inside HashJoinExec", { exact: true }),
  ).toHaveCount(0);
  const centers = (selector: string) =>
    page.locator(selector).evaluateAll((nodes) =>
      nodes.map((node) => {
        const box = node.getBoundingClientRect();
        return Math.round(box.left + box.width / 2);
      }),
    );
  const builds = await centers(
    '[data-join-side="build"] [data-surface="activity"]',
  );
  const probes = await centers(
    '[data-join-side="probe"] [data-surface="activity"]',
  );
  expect(builds).toHaveLength(4);
  expect(probes).toHaveLength(4);
  expect(builds[3]).toBeLessThan(probes[0]);
  expect(builds).toEqual(
    await centers('[data-plan-node="stations"] [data-surface="activity"]'),
  );
  expect(probes).toEqual(
    await centers('[data-plan-node="trips"] [data-surface="activity"]'),
  );
  expect(probes).toEqual(
    await centers('[data-streams="join"] path[data-stream]'),
  );
  const links = join.locator("path[data-index-link]");
  await expect(links).toHaveCount(4);
  const endpoints = await links.evaluateAll((paths) =>
    paths.map((path) => {
      const { left, right } = path.getBoundingClientRect();
      return [Math.round(left), Math.round(right)];
    }),
  );
  expect(endpoints).toEqual(builds.map((x, p) => [x, probes[p]]));
  await expect(join.locator("[data-buffer]")).toHaveCount(4);
  await expect(join).toContainText("/ 1,024");
  await page.getByRole("button", { name: "First batch to MAX" }).click();
  await expect(join).toContainText("returned");
  await join.dblclick();
  const flow = page.getByTestId("join-flow-scroll");
  await expect(flow.locator("[data-join-table]")).toHaveCount(4);
  await expect(flow.locator("[data-join-probe]")).toHaveCount(4);
  await expect(flow.locator('[data-join-table="0"]')).toContainText("Dock 1");
  await expect(flow.locator("[data-join-emitting]")).toHaveCount(1);
  await expect(flow).toContainText("station_id · trips");
  await flow
    .getByRole("button", { name: "Inspect probe P0", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Dock 1");
  await expect(dialog).toContainText("trips");
  const buildRows = dialog.getByRole("table").nth(2);
  await expect(buildRows.getByRole("columnheader")).toHaveText([
    "row ID",
    "id",
    "name",
    "source IDs",
  ]);
  await expect(
    buildRows.locator("tbody tr").first().getByRole("cell"),
  ).toHaveText(["S1", "1", "Dock 1", "S1"]);
  await page.keyboard.press("Escape");
  await expect(flow).toBeVisible();
  await page.getByRole("button", { name: "Compact view" }).click();
  await expect(page.locator(".operator-result-card")).toHaveCount(0);
  await page.getByRole("button", { name: "Joined rows" }).click();
  await expect(dialog).toContainText("132 rows returned");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Detailed view" }).click();
  await page.getByRole("slider").press("End");
  await expect(
    flow.locator("[data-join-row],[data-join-emitting]"),
  ).toHaveCount(0);
  await expect(page.getByTestId("join-output")).toHaveText("486");
  await page.getByRole("slider").press("Home");
  await expect(flow).not.toContainText("Dock 1");
  await expect(page.getByTestId("join-output")).toHaveText("0");
});

test("mixed stations enter one scan, then hash to the four build indexes", async ({
  page,
}) => {
  await page.goto(preview);
  await page.getByRole("radio", { name: /mixed/ }).check();
  await expect(page.locator("[data-plan-node]")).toHaveCount(11);
  await expect(
    page.locator('[data-plan-node="stations"] [data-surface="activity"]'),
  ).toHaveCount(1);
  await page.getByRole("button", { name: "First match" }).click();
  for (const node of await page.locator("[data-plan-node]").all()) {
    const id = await node.getAttribute("data-plan-node");
    await node.dblclick();
    const focus = page.getByLabel("Operator details");
    await expect(focus.locator('svg [data-surface="operator"]')).toBeVisible();
    await expect(focus.locator(`option[value="${id}"]`)).toBeDisabled();
    await page.keyboard.press("Escape");
  }
});

test("comparison distinguishes matching and returning, and both plans finish with named results", async ({
  page,
}) => {
  await page.goto(preview);
  await page.getByRole("button", { name: "Compare plans by layout" }).click();
  await page.getByRole("button", { name: "75% of input rows" }).click();
  const panes = page.getByLabel("Join progress");
  await expect(panes.first()).toContainText("61,440");
  await expect(panes.last()).toContainText("61,440");
  await expect(panes.first()).toContainText("0 matched");
  await expect(panes.last()).toContainText(/[1-9]\d* buffered · 0 returned/);
  await page
    .getByLabel("Jump both to milestone")
    .selectOption({ label: "All results" });
  for (const pane of await page.locator(".fp-pane").all()) {
    await expect(pane).toContainText("22 stations ready");
    await pane.getByRole("button", { name: "View results" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.locator("tbody tr")).toHaveCount(22);
    await expect(dialog).toContainText("Dock 1");
    await expect(dialog).toContainText("1,366");
    await page.keyboard.press("Escape");
    await pane.getByRole("button", { name: "View SQL & plan" }).click();
    await expect(dialog).toContainText(
      "hash_join_single_partition_threshold = 0",
    );
    await expect(dialog).toContainText("HashJoinExec: mode=Partitioned");
    await page.keyboard.press("Escape");
  }
});

test("opening the non-primary join plan identifies its layout and restores both views", async ({
  page,
}) => {
  await page.goto("/tests/browser/fixtures/full-plans.html");
  await page
    .getByLabel("Query Plans")
    .selectOption("bike-share-hourly-peak-join");
  await page.getByRole("button", { name: "Compare plans by layout" }).click();
  await page
    .getByLabel("Jump both to milestone")
    .selectOption({ label: "First match" });
  const mixed = page.locator(".fp-pane").first();
  const sorted = page.locator(".fp-pane").last();
  await mixed.getByRole("button", { name: "Plan tree" }).click();
  await sorted.getByRole("button", { name: "Plan tree" }).click();
  await expect(page.getByRole("navigation")).toHaveCount(2);
  await sorted.locator('[data-tree-node="join"]').press("Enter");
  await expect(sorted.getByTestId("join-flow-scroll")).toBeVisible();
  const steps = () =>
    page
      .getByRole("slider")
      .evaluateAll((sliders) =>
        sliders.map((s) => (s as HTMLInputElement).value),
      );
  const before = await steps();
  await mixed.getByRole("button", { name: "Open in Query Engine" }).click();
  const reference = JSON.parse(await page.getByLabel("Opened").innerText());
  expect(reference).toMatchObject({
    lessonId: "bike-share-hourly-peak-join",
    layout: "original",
    settingsProfileId: "hourly-peak-join-df56-v1",
  });
  await expect(page.getByLabel("Primary")).toHaveText("ranges");
  await page.getByRole("button", { name: "Return" }).click();
  await expect(sorted.getByTestId("join-flow-scroll")).toBeVisible();
  expect(await steps()).toEqual(before);
});

test("every physical node opens a live scene and switches without losing the plan position", async ({
  page,
}) => {
  await page.goto(preview);
  await page.getByRole("button", { name: "First match" }).click();
  const slider = page.getByRole("slider");
  const step = await slider.inputValue();
  const focus = page.getByRole("region", { name: "Operator details" });
  const switcher = focus.getByRole("combobox", { name: "Focus operator" });
  const nodes = page.locator("[data-plan-node]");
  const ids = await nodes.evaluateAll((els) =>
    els.map((el) => el.getAttribute("data-plan-node")!),
  );
  for (const id of ids) {
    await page.locator(`[data-plan-node="${id}"]`).dblclick();
    await expect(focus.locator('[data-surface="operator"]')).toHaveCount(1);
    await expect(switcher.locator("option")).toHaveCount(ids.length + 1);
    await expect(slider).toHaveValue(step);
    await focus.getByRole("button", { name: "Back to plan" }).click();
  }
  await page.locator('[data-plan-node="scan"]').dblclick();
  await expect(focus).toContainText("partition_sizes=[23, 18, 21, 20]");
  await switcher.selectOption("count");
  await expect(focus.locator("[data-partition]")).toHaveCount(4);
  await expect(focus).toContainText("Group by station_id, start_hour");
  const output = focus.locator('[data-stage="output"]').first();
  const batchId = await output.getAttribute("data-batch-id");
  await switcher.selectOption("trips");
  await expect(focus.getByTestId("projection-inline")).toHaveCount(4);
  await focus
    .locator(`[data-stage="transfer"][data-batch-id="${batchId}"]`)
    .click();
  await expect(page.getByRole("dialog")).toContainText("start_hour");
  await page.keyboard.press("Escape");
  await expect(slider).toHaveValue(step);
  await switcher.selectOption("stations");
  await expect(focus).toContainText("partition_sizes=[1, 1, 1, 1]");
  await slider.press("Home");
  await focus.locator('[data-stage="input"]').first().click();
  await expect(page.getByRole("dialog")).toContainText("Dock 1");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await switcher.selectOption("join");
  await expect(focus.getByTestId("join-flow-scroll")).toBeVisible();
  await switcher.selectOption("count");
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await slider.press("End");
  for (const id of ["stations", "scan", "trips", "count"]) {
    await switcher.selectOption(id);
    await expect(focus.locator("[data-stage]")).toHaveCount(0);
  }
});

test("build and probe branches share the live playhead and drain independently", async ({
  page,
}) => {
  await page.goto(preview);
  await page.getByRole("button", { name: "Plan tree" }).click();
  const tree = page.getByRole("navigation");
  await expect(tree.locator("strong")).toHaveText([
    "ProjectionExec",
    "AggregateExec",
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
  await expect(
    page.locator('[data-streams="join"] [data-batch-id]'),
  ).toHaveCount(1);
  const slider = page.getByRole("slider");
  await slider.press("End");
  await expect(progress).toContainText(
    "486 matched · 0 buffered · 486 returned",
  );
  await expect(page.locator("[data-batch-id]")).toHaveCount(0);
  await expect(tree.getByText("Done", { exact: true })).toHaveCount(7);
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
    await expect(page.locator('[data-join-side="probe"]')).toBeInViewport();
    await page.getByRole("button", { name: "Inspect operator" }).tap();
    await expect(page.locator('[data-join-probe="1"]')).toBeInViewport();
    await page.getByRole("button", { name: "Back to plan" }).tap();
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
