import { expect, test } from "@playwright/test";

const preview = "/?lesson=join-preview";

test("overview batches inspect their own rows without leaving the join plan", async ({
  page,
}) => {
  await page.goto(preview);
  const slider = page.getByRole("slider");
  const dialog = page.getByRole("dialog");
  const inspect = async (node: string, column: string, key?: string) => {
    const batch = page
      .locator(`[data-streams="${node}"] [data-batch-id]`)
      .first();
    const id = await batch.getAttribute("data-batch-id");
    const step = await slider.inputValue();
    const mark = batch.locator("[data-inspect-mark]");
    await expect(mark).toHaveCount(1);
    await expect(batch).toHaveAccessibleName(/^Inspect /);
    if (key) await batch.press(key);
    else await mark.click();
    await expect(dialog).toHaveAccessibleName(`RecordBatch ${id}`);
    await expect(
      dialog.getByRole("columnheader", { name: column, exact: true }),
    ).toBeVisible();
    if (node === "join")
      await expect(dialog.locator("tbody tr")).toHaveCount(132);
    if (node === "stations" || node === "scan")
      await expect(dialog).toContainText("Not yet read");
    await page.keyboard.press("Escape");
    await expect(batch).toBeFocused();
    await expect(slider).toHaveValue(step);
  };
  await inspect("stations", "name", "Enter");
  await inspect("scan", "Rides in batch", "Space");
  await page.getByRole("button", { name: "First batch to MAX" }).click();
  await inspect("join", "trips");
  await page.getByRole("radio", { name: /mixed/ }).check();
  for (const [node, step, column] of [
    ["hash-stations", "3", "name"],
    ["hash-count", "48", "start_hour"],
    ["hash-trips", "52", "station_id"],
  ]) {
    await slider.fill(step);
    await inspect(node, column, "Space");
  }
});

test("inspecting a batch pauses both plans and keeps the selected layout", async ({
  page,
}) => {
  await page.goto(preview);
  await page.getByRole("button", { name: "Compare plans by layout" }).click();
  await page.getByRole("button", { name: "Play both" }).click();
  const mixed = page.locator(".fp-pane").first();
  await mixed
    .locator('[data-streams="scan"] [data-stage="input"]')
    .first()
    .press("Enter");
  await expect(mixed.getByRole("dialog")).toContainText("Rides in batch");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toHaveCount(2);
  await expect(
    page.getByRole("region", { name: "Physical plan", exact: true }),
  ).toHaveCount(2);
});

for (const layout of ["sorted", "mixed"]) {
  test(`${layout} ride scan explains the wait only until the first index is ready`, async ({
    page,
  }) => {
    await page.goto(preview);
    await page.getByRole("radio", { name: new RegExp(layout) }).check();
    await page.locator('[data-plan-node="scan"]').press("Enter");
    const explanation = page.locator(".fp-explanation");
    const waiting =
      layout === "sorted"
        ? /Waiting for HashJoinExec.*each ride scan/i
        : /Waiting for HashJoinExec.*RepartitionExec.*all four/i;
    await expect(explanation).toHaveText(waiting);
    const slider = page.getByRole("slider");
    // Index ready, but no ride batch has returned yet.
    await slider.fill(layout === "sorted" ? "2" : "4");
    await expect(explanation).toContainText(
      layout === "sorted" ? "same station IDs" : "planning time",
    );
    await slider.press("Home");
    await expect(explanation).toHaveText(waiting);
    await page.getByLabel("Focus operator").selectOption("stations");
    await expect(explanation).not.toContainText("Waiting for HashJoinExec");
  });

  test(`${layout} join overview and details agree per partition through return and rewind`, async ({
    page,
  }) => {
    await page.goto(preview);
    await page.getByRole("radio", { name: new RegExp(layout) }).check();
    const slider = page.getByRole("slider");
    const probe = page.locator('[data-join-side="probe"]');
    const detail = page.getByTestId("join-flow-scroll");
    const empty = [0, 0, 0, 0];
    const sorted = layout === "sorted";
    const final = sorted ? [46, 132, 154, 154] : [110, 134, 132, 110];
    const check = async (
      held: number[],
      returned: number[],
      inFlight: number,
    ) => {
      const step = await slider.inputValue();
      const captions = probe.locator("[data-buffer-caption]");
      await expect(captions).toHaveText(
        held.map((n) => `Buffered · ${n} / 1,024`),
      );
      await expect(probe.locator("[data-returned]")).toHaveText(
        returned.map((n) => `${n} returned`),
      );
      const overview = await captions.allTextContents();
      const batches = await page
        .locator('[data-streams="join"] [data-batch-id]')
        .evaluateAll((nodes) =>
          nodes.map((n) => n.getAttribute("data-batch-id")),
        );
      expect(batches).toHaveLength(inFlight);
      await page.locator('[data-plan-node="join"]').press("Enter");
      await expect(slider).toHaveValue(step);
      await expect(detail.locator("[data-buffer-caption]")).toHaveText(
        overview,
      );
      await expect(
        detail.locator("[data-output-lane] text:first-of-type"),
      ).toHaveText(returned.map((n, p) => `Output P${p} · ${n} rows`));
      await page.getByLabel("Focus operator").selectOption("max");
      await expect(slider).toHaveValue(step);
      const inputs = page.locator('[data-stage="transfer"]');
      await expect(inputs).toHaveCount(batches.length);
      expect(
        await inputs.evaluateAll((nodes) =>
          nodes.map((n) => n.getAttribute("data-batch-id")),
        ),
      ).toEqual(batches);
      await page.getByRole("button", { name: "Back to plan" }).click();
      await expect(slider).toHaveValue(step);
    };

    // Mixed gets one probe batch per partition and returns it at the same EOF.
    await page.getByRole("button", { name: "First match" }).click();
    await check(
      sorted ? [0, 7, 7, 8] : empty,
      sorted ? empty : final,
      sorted ? 0 : 4,
    );
    await page.getByRole("button", { name: "First batch to MAX" }).click();
    await check(
      sorted ? [22, 0, 146, 146] : empty,
      sorted ? [0, 132, 0, 0] : final,
      sorted ? 1 : 4,
    );
    await slider.press("End");
    await check(empty, final, 0);
    await slider.press("Home");
    await check(empty, empty, 0);
  });
}

test("mixed join pressure is optional and keeps sorted playback independent", async ({
  page,
}) => {
  await page.goto(preview);
  const pressure = page.getByRole("checkbox", {
    name: "Simulate memory pressure",
  });
  await expect(pressure).toHaveCount(0);
  await page.getByRole("slider").fill("6");
  await page.getByRole("button", { name: "Compare plans by layout" }).click();
  const mixed = page.locator(".fp-pane").first();
  const sorted = page.locator(".fp-pane").last();
  const slider = mixed.getByRole("slider");
  await mixed.getByText("What if?", { exact: true }).click();
  await expect(pressure).not.toBeChecked();
  await slider.fill("9");
  await pressure.check();
  await expect(slider).toHaveValue("0");
  await expect(sorted.getByRole("slider")).toHaveValue("6");
  await mixed.getByRole("button", { name: "First flush" }).click();
  await mixed.locator('[data-plan-node="partial-count"]').press("Enter");
  await expect(mixed.locator("[data-aggregate-completed]")).toHaveCount(4);
  await expect(mixed.locator('[data-partition="0"]')).toContainText(
    "Table cleared",
  );
  await mixed.getByLabel("Focus operator").selectOption("hash-count");
  await mixed.getByRole("button", { name: "First full batch" }).click();
  const captions = [416, 440, 440, 440].map((n) => `Buffered · ${n} / 1,024`);
  await expect(mixed.locator("[data-buffer-caption]")).toHaveText(captions);
  await mixed.getByRole("button", { name: "Back to plan" }).click();
  await expect(
    mixed.locator('[data-plan-node="hash-count"] [data-buffer-caption]'),
  ).toHaveText(captions);
  await expect(mixed.getByLabel("Join progress")).toContainText(
    "0 hourly counts",
  );
  await expect(mixed.getByLabel("Join progress")).toContainText("0 matched");
  await page.getByRole("button", { name: "75% of input rows" }).click();
  await expect(mixed.getByLabel("Join progress")).toContainText("486 Final");
  await expect(mixed.getByLabel("Join progress")).toContainText("0 matched");
  await expect(sorted.getByLabel("Join progress")).toContainText(
    "289 hourly counts",
  );
  const sortedStep = await sorted.getByRole("slider").inputValue();
  await slider.press("End");
  await expect(mixed.getByLabel("Join progress")).toContainText(
    "486 hourly counts · 22 stations ready",
  );
  await expect(mixed.getByLabel("Join progress")).toContainText(
    "486 returned to MAX",
  );
  await expect(mixed.locator("[data-stage]")).toHaveCount(0);
  await mixed.getByRole("button", { name: "Expand" }).click();
  await expect(pressure).toBeChecked();
  await page.getByRole("button", { name: "View SQL & plan" }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "not a Query Engine setting",
  );
  await page.keyboard.press("Escape");
  await pressure.uncheck();
  await expect(page.getByRole("slider")).toHaveValue("0");
  await expect(page.getByRole("button", { name: "First flush" })).toHaveCount(
    0,
  );
  await page.getByRole("radio", { name: /sorted/ }).check();
  await expect(page.getByRole("slider")).toHaveValue(sortedStep);
});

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
  await expect(join.locator("[data-output-buffer]")).toHaveCount(4);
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
  // A new probe can be working while the previous matches are buffered.
  await expect(dialog).toContainText("Current probe batch · trips:P0:20");
  await expect(dialog).toContainText("Matching build rows · trips:P0:19");
  const buildRows = dialog.locator(
    'h3:has-text("Matching build rows") + div table',
  );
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

test("all three mixed exchanges route upward on their own work interval", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(preview);
  await expect(page.getByRole("radio", { name: /sorted/ })).toBeChecked();
  await expect(page.locator("[data-routing]")).toHaveCount(0);
  await page.getByRole("radio", { name: /mixed/ }).check();
  const slider = page.getByRole("slider");
  for (const [id, step, count, consumer] of [
    ["hash-stations", 2, 4, "join"],
    ["hash-count", 47, 16, "count"],
    ["hash-trips", 51, 16, "join"],
  ] as const) {
    await slider.fill(String(step));
    const routes = page.locator(`[data-routing="${id}"]`);
    await expect(routes.locator("path")).toHaveCount(count);
    await expect(routes.locator("circle")).toHaveCount(count);
    const node = page.locator(`[data-plan-node="${id}"]`);
    // Read path endpoints in one frame, excluding the animated dots' bounds.
    expect(
      await routes.evaluate(
        (group, { id, consumer }) => {
          const plan = group.closest("svg")!;
          const top = plan
            .querySelector(`[data-plan-node="${id}"] rect`)!
            .getBoundingClientRect().top;
          const bottom = plan
            .querySelector(`[data-plan-node="${consumer}"] rect`)!
            .getBoundingClientRect().bottom;
          return [...group.querySelectorAll("path")].every((path) => {
            const transform = path.getScreenCTM()!;
            const start = path.getPointAtLength(0).matrixTransform(transform);
            const end = path
              .getPointAtLength(path.getTotalLength())
              .matrixTransform(transform);
            return (
              Math.abs(start.y - top) < 1 && end.y < start.y && end.y > bottom
            );
          });
        },
        { id, consumer },
      ),
    ).toBe(true);
    const outgoing = page.locator(
      `[data-streams="${id}"] [data-stage="transfer"]`,
    );
    await expect(outgoing).toHaveCount(0);
    await node.press("Enter");
    await expect(page.getByTestId("repartition-operator")).toBeVisible();
    await expect(page.locator("[data-route]")).toHaveCount(count);
    await expect(page.locator("[data-assembly-output]")).toHaveCount(4);
    await expect(page.locator("[data-buffer-caption]").first()).toHaveText(
      "Buffered · 0 / 1,024",
    );
    await page.getByRole("button", { name: "Back to plan" }).click();
    await slider.fill(String(step + 1));
    await expect(routes.locator("circle")).toHaveCount(0);
    await expect(outgoing).toHaveCount(4);
  }
  await slider.press("Home");
  await expect(page.locator("[data-routing] circle")).toHaveCount(0);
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
  await expect(page.getByRole("combobox", { name: /milestone/ })).toHaveCount(
    1,
  );
  await page.getByRole("button", { name: "Compare plans by layout" }).click();
  await expect(page.getByRole("combobox", { name: /milestone/ })).toHaveCount(
    1,
  );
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
