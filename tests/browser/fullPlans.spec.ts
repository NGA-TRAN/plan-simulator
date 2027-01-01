import { expect, test } from "@playwright/test";

const url = "/?lesson=bike-share-hourly-peak";

for (const lesson of [
  "bike-share-hourly-peak",
  "bike-share-hourly-peak-join",
]) {
  test(`${lesson}: checkpoint help explains the slider without seeking`, async ({
    page,
  }) => {
    await page.goto(`/?lesson=${lesson}`);
    const controls = page.getByRole("region", { name: "Playback controls" });
    const slider = controls.getByRole("slider", { name: "Checkpoint" });
    const help = controls.getByRole("button", {
      name: "What is a checkpoint?",
    });
    const tip = controls.getByRole("tooltip");
    const next = controls.getByRole("button", { name: "Next checkpoint" });
    const previous = controls.getByRole("button", {
      name: "Previous checkpoint",
    });
    await expect(slider).toHaveAccessibleDescription(
      /events.*share a checkpoint/i,
    );
    await expect(previous).toBeDisabled();
    await next.click();
    await expect(slider).toHaveValue("1");
    await expect(controls.locator("output")).toHaveText(
      `Checkpoint 1 / ${await slider.getAttribute("max")}`,
    );
    await help.hover();
    await expect(tip).toContainText(/more checkpoints.*slower/i);
    await page.keyboard.press("Escape");
    await expect(tip).toBeHidden();
    await slider.focus();
    await page.keyboard.press("Tab");
    await expect(help).toBeFocused();
    await expect(tip).toBeVisible();
    await help.press("Escape");
    await expect(tip).toBeHidden();
    await expect(slider).toHaveValue("1");
    await previous.click();
    await expect(slider).toHaveValue("0");
    await page.setViewportSize({ width: 375, height: 812 });
    await slider.press("End");
    await expect(next).toBeDisabled();
    const count = controls.locator("output");
    expect(await count.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
  });
}

test("mixed pressure is opt-in, can be rewound and does not change sorted playback", async ({
  page,
}) => {
  const errors: string[] = [];
  await page.emulateMedia({ reducedMotion: "no-preference" });
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.text().includes("same key")) errors.push(msg.text());
  });
  await page.goto(url);
  const slider = page.getByRole("slider");
  const exercise = page.getByRole("checkbox", {
    name: "Simulate memory pressure",
  });
  const mixed = page.getByRole("radio", { name: /mixed/ });
  await slider.fill("6");
  await expect(exercise).toHaveCount(0);
  await mixed.check();
  await page.getByText("What if?", { exact: true }).click();
  await expect(exercise).not.toBeChecked();
  await expect(page.getByText(/after every input batch/)).toBeVisible();
  await slider.fill("4");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await exercise.check();
  await expect(slider).toHaveValue("0");
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "First flush" }).click();
  const partial = page.locator('[data-plan-node="partial-count"]');
  await expect(partial).toContainText("Flushed · table cleared");
  await expect(page.locator('[data-plan-node="scan"]')).not.toContainText(
    "End of stream",
  );
  await partial.dblclick();
  const p0 = page.locator('[data-partition="0"]');
  await expect(p0).toContainText("Table cleared · 0 groups");
  await expect(p0.locator("[data-aggregate-completed]")).toContainText(
    "pressure",
  );
  await page.getByRole("button", { name: "Previous checkpoint" }).click();
  await expect(p0).toContainText("486 open groups");
  await expect(p0.locator('[data-pressure-pending="true"]')).toBeVisible();
  await expect(p0.locator("[data-group-key]").first()).toBeVisible();
  await expect(p0.locator('[data-stage="output"]')).toHaveCount(0);
  await page
    .getByRole("combobox", { name: "Focus operator" })
    .selectOption("hash-count");
  await page.getByRole("button", { name: "First full batch" }).click();
  await expect(page.getByTestId("repartition-operator")).toBeVisible();
  await expect(p0.locator("[data-assembly-reason]")).toContainText("assembled");
  const step = await slider.inputValue();
  const buffers = page.locator("[data-buffer-caption]");
  await expect(buffers).toHaveText(
    [416, 440, 440, 440].map((n) => `Buffered · ${n} / 1,024`),
  );
  const held = await buffers.allTextContents();
  await page.getByRole("button", { name: "Back to plan" }).click();
  const exchange = page.locator('[data-plan-node="hash-count"]');
  await expect(slider).toHaveValue(step);
  await expect(exchange.locator("[data-buffer-caption]")).toHaveText(held);
  await expect(exchange.getByText("1,024 rows", { exact: true })).toHaveCount(
    4,
  );
  await exchange.press("Enter");
  await expect(slider).toHaveValue(step);
  await expect(p0).toContainText("1,024 rows returned");
  await expect(p0.locator('[data-stage="output"]')).toContainText("1,024 rows");
  await expect(page.locator("[data-route]")).toHaveCount(16);
  await page.getByRole("button", { name: "Previous checkpoint" }).click();
  await expect(p0).toContainText("Buffered · 416 / 1,024");
  await page.getByRole("button", { name: "Previous checkpoint" }).click();
  // Another scan return now overlaps the first full exchange output.
  await expect(p0.locator('[data-stage="output"]')).toHaveCount(1);
  await page.getByRole("button", { name: "Previous checkpoint" }).click();
  await expect(p0).toContainText("Buffered · 960 / 1,024");
  await expect(p0.locator('[data-stage="output"]')).toHaveCount(0);
  const stopped = await slider.inputValue();
  await page.getByRole("radio", { name: /sorted/ }).check();
  await expect(slider).toHaveValue("6");
  await expect(exercise).toHaveCount(0);
  await mixed.check();
  await expect(exercise).toBeChecked();
  await expect(slider).toHaveValue(stopped);
  await slider.press("End");
  await expect(page.getByRole("region", { name: "Progress" })).toContainText(
    "486 completed hourly counts · 22 stations ready",
  );
  await expect(p0).toContainText("Buffered · 0 / 1,024");
  await expect(page.locator("[data-stage],[data-route]")).toHaveCount(0);
  await exercise.uncheck();
  await expect(slider).toHaveValue("0");
  await expect(page.getByRole("button", { name: "First flush" })).toHaveCount(
    0,
  );
  expect(errors).toEqual([]);
});

test("planning traces existing batches without moving the execution playhead", async ({
  page,
}) => {
  await page.goto(url);
  await page.getByRole("radio", { name: /mixed/ }).check();
  const slider = page.getByRole("slider");
  await slider.fill("8");
  await page
    .getByRole("button", { name: "How did two input partitions become four?" })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Before execution");
  await dialog.getByRole("button", { name: "Scan P2" }).click();
  await expect(dialog).toContainText("Input P1 → Scan P2 · B41–B60");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(slider).toHaveValue("8");
});

test("layouts share a batch limit and account for short final batches", async ({
  page,
}) => {
  await page.goto(url);
  await expect(page.getByText("Data layout:", { exact: true })).toBeVisible();
  const progress = page.getByRole("region", { name: "Progress" });
  await expect(progress).toContainText("0 / 81,920 rides read");
  await expect(progress).toContainText(
    "82 input batches · up to 1,024 rows each",
  );
  await page.getByRole("slider").fill("80");
  await expect(progress).toContainText("80,019 / 81,920 rides read");
  await expect(page.locator('[data-batch-id="B62"]')).toContainText("2 rows");
  await page.locator('[data-plan-node="scan"]').press("Enter");
  await expect(page.getByText(/Last batch sizes/)).toContainText("P2: 2 rows");
  await expect(
    page.getByRole("button", { name: "Inspect P2 output B62 · 2 rows" }),
  ).toBeVisible();
  await page.getByRole("slider").press("End");
  await expect(progress).toContainText("81,920 / 81,920 rides read");
  await page.getByRole("radio", { name: /mixed/ }).check();
  await expect(progress).toContainText("0 / 81,920 rides read");
  await expect(progress).toContainText("80 input batches · 1,024 rows each");
});

test("manual navigation keeps the viewport until following resumes; details can switch during playback", async ({
  page,
}) => {
  await page.goto(url);
  await page.getByRole("radio", { name: /mixed/ }).check();
  const follow = page.getByRole("checkbox", { name: "Follow flow" });
  await expect(follow).toBeChecked();
  const viewport = page.getByLabel("Scrollable plan");
  await viewport.press("Home");
  await expect(follow).not.toBeChecked();
  await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBe(0);
  await page.getByRole("slider").fill("1");
  expect(await viewport.evaluate((el) => el.scrollTop)).toBe(0);
  await follow.check();
  await expect
    .poll(() => viewport.evaluate((el) => el.scrollTop))
    .toBeGreaterThan(500);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.locator('[data-plan-node="scan"]').dblclick();
  await page
    .getByRole("combobox", { name: "Focus operator" })
    .selectOption("hash-max");
  await expect(
    page.getByRole("heading", { name: "RepartitionExec" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await page.getByRole("button", { name: "Back to plan" }).click();
  await expect(page.locator('[data-plan-node="hash-max"]')).toBeInViewport();
  await expect(follow).not.toBeChecked();
});

test("each exchange routes upward and feeds the final aggregate above it", async ({
  page,
}) => {
  await page.goto(url);
  await page.getByRole("radio", { name: /mixed/ }).check();
  for (const [stage, step] of [
    ["count", 45],
    ["max", 53],
  ] as const) {
    await page.getByRole("slider").fill(String(step));
    const routes = page.locator(`[data-routing="hash-${stage}"] path`);
    await expect(routes).toHaveCount(16);
    // Measure the endpoints themselves, not the stroked paths' bounding
    // boxes. Read both operators in the same frame as the moving viewport.
    expect(
      await routes.evaluateAll((paths, stage) => {
        const source = document
          .querySelector(`[data-plan-node="hash-${stage}"] rect`)!
          .getBoundingClientRect();
        const target = document
          .querySelector(`[data-plan-node="${stage}"] rect`)!
          .getBoundingClientRect();
        return paths.every((el) => {
          const path = el as SVGPathElement;
          const transform = path.getScreenCTM()!;
          const start = path.getPointAtLength(0).matrixTransform(transform);
          const end = path
            .getPointAtLength(path.getTotalLength())
            .matrixTransform(transform);
          return (
            Math.abs(start.y - source.top) < 1 &&
            end.y < start.y &&
            end.y > target.bottom
          );
        });
      }, stage),
    ).toBe(true);
    await page.getByRole("slider").fill(String(step + 1));
    const batches = page.locator(`[data-batch-id^="hash-${stage}:"]`);
    await expect(batches).toHaveCount(4);
    const source = await page
      .locator(`[data-plan-node="hash-${stage}"] rect`)
      .first()
      .boundingBox();
    const target = await page
      .locator(`[data-plan-node="${stage}"] rect`)
      .first()
      .boundingBox();
    const batch = await batches.first().boundingBox();
    expect(batch!.y).toBeGreaterThan(target!.y + target!.height);
    expect(batch!.y + batch!.height).toBeLessThan(source!.y);
  }
});

test("follow one station from an open hour to a ready peak without an engine", async ({
  page,
}) => {
  const runtime: string[] = [];
  page.on("request", (request) => {
    if (/\.wasm|query-engine|worker\.js/.test(request.url()))
      runtime.push(request.url());
  });
  await page.goto(url);
  await expect(
    page.getByRole("heading", { name: "Peak hour counts" }),
  ).toBeVisible();
  await expect(
    page.getByRole("radio", { name: "4 sorted station ranges" }),
  ).toBeChecked();
  await expect(page.locator("[data-plan-node]")).toHaveCount(5);
  const station = page.getByRole("region", { name: "Station tracker" });
  await expect(station).toBeHidden();
  await page.getByRole("button", { name: "Follow a station" }).click();
  const next = page.getByRole("button", { name: "Next checkpoint" });
  await next.click();
  await expect(station).toContainText("1,024 read so far");
  await expect(station).not.toContainText("1,366");
  await next.click();
  await expect(station).not.toContainText("1,024 + 342 = 1,366");
  await page.getByRole("button", { name: "Inspect scan P0 B2" }).press("Enter");
  await expect(page.getByRole("dialog")).toContainText("342");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "00:00 ready", exact: true }).click();
  await expect(station).toContainText("1,024 + 342 = 1,366");
  await expect(station).toContainText("Peak pending");
  await page.getByRole("button", { name: "First station results" }).click();
  await expect(station).toContainText("Stations 3, 9, 16 are ready");
  await expect(page.getByLabel("Progress")).toContainText("49,152 / 81,920");
  await expect(station).toContainText("Peak pending");
  await page.getByRole("button", { name: "Station 1 ready" }).click();
  await expect(page.getByRole("region", { name: "Progress" })).toContainText(
    "81,920 / 81,920",
  );
  await expect(station).toContainText("Peak 1,366");
  await page.getByRole("button", { name: "Previous checkpoint" }).click();
  await expect(station).toContainText("Peak pending");
  await page.getByRole("button", { name: "View SQL & plan" }).click();
  await expect(page.getByRole("dialog")).toContainText("MAX(trips)");
  await page.keyboard.press("Escape");
  expect(runtime).toEqual([]);
});

test("switching plans keeps independent paused steps, zoom and node selection", async ({
  page,
}) => {
  await page.goto(url);
  const slider = page.getByRole("slider");
  await slider.fill("2");
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.locator('[data-plan-node="max"]').click();
  await page.getByRole("radio", { name: "2 mixed-station partitions" }).check();
  await expect(page.locator("[data-plan-node]")).toHaveCount(9);
  await expect(slider).toHaveValue("0");
  await page.getByRole("button", { name: "Follow a station" }).click();
  await page.getByRole("button", { name: "00:00 ready", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Station tracker" }),
  ).toContainText("342 + 342 + 340 + 342 = 1,366");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pause" })).toBeVisible();
  await page.getByRole("radio", { name: "4 sorted station ranges" }).check();
  await expect(slider).toHaveValue("2");
  await expect(page.locator('[data-plan-node="max"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByText("125%")).toBeVisible();
  await page.getByRole("radio", { name: "2 mixed-station partitions" }).check();
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "All results" }).click();
  await expect(page.getByRole("region", { name: "Progress" })).toContainText(
    "22",
  );
  await page.getByRole("button", { name: "Fit plan" }).click();
  const viewport = page.getByLabel("Scrollable plan");
  await expect
    .poll(() => viewport.evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBe(0);
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(slider).toHaveValue("0");
});

test("moving batches follow the playhead and freeze on pause", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(url);
  await page.getByRole("slider").fill("1");
  const batch = page.getByRole("button", { name: "Inspect scan P0 B1" });
  const top = () => batch.evaluate((g) => g.getBoundingClientRect().top);
  const start = await top();
  await page.getByLabel("Playback speed").selectOption("0.25");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(top).toBeLessThan(start - 20);
  await page.getByRole("button", { name: "Pause" }).click();
  const paused = await top();
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  expect(await top()).toBe(paused);
});

test("COUNT consumes its inputs and releases batches before projection returns them", async ({
  page,
}) => {
  await page.goto(url);
  const slider = page.getByRole("slider");
  const p0 = page.locator('[data-partition="0"]');
  const count = page.locator('[data-plan-node="count"]');
  const surfaces = () =>
    count
      .locator('[data-surface="activity"]')
      .evaluateAll((els) =>
        els.map((el) => [el.getAttribute("fill"), el.getAttribute("stroke")]),
      );
  // The lazy lesson can still be loading when page.goto completes.
  await expect(count.locator('[data-surface="activity"]')).toHaveCount(4);
  const original = await surfaces();
  await slider.fill("4");
  await expect(count).toContainText("1,024 so far");
  await expect(page.locator('[data-batch-id="count:P0:2"]')).toHaveCount(0);
  await slider.fill("6");
  expect(await surfaces()).toEqual(original);
  await expect(page.locator('[data-batch-id="count:P0:2"]')).toHaveCount(1);
  await expect(page.locator('[data-batch-id^="trips:"]')).toHaveCount(0);
  await count.dblclick();
  await expect(p0.locator('[data-batch-id="B2"]')).toHaveCount(0);
  await expect(p0.locator('[data-batch-id="count:P0:2"]')).toHaveCount(1);
  await slider.fill("10");
  await expect(p0.locator('[data-batch-id="count:P0:2"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.locator('[data-plan-node="trips"]').press("Enter");
  await expect(p0.locator('[data-stage="output"]')).toHaveCount(0);
  await slider.fill("12");
  await expect(p0.locator('[data-batch-id="trips:P0:2"]')).toHaveCount(1);
});

test("finished partitions and the completed plan retain totals but no stream history", async ({
  page,
}) => {
  await page.goto(url);
  const slider = page.getByRole("slider");
  await slider.fill("84");
  await page.locator('[data-plan-node="count"]').dblclick();
  const ended = page.locator('[data-partition="1"]');
  await expect(ended).toContainText("Input complete");
  // The last returned batch is still travelling even though input is done.
  await expect(ended.locator('[data-stage="output"]')).toHaveCount(1);
  await slider.fill("90");
  await expect(
    ended.locator("[data-stage],[data-aggregate-key-path]"),
  ).toHaveCount(0);
  await expect(
    page.locator('[data-partition="0"] [data-stage="transfer"]').first(),
  ).toBeAttached();
  await slider.press("End");
  await expect(
    page.locator("[data-stage],[data-aggregate-key-path]"),
  ).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Progress" })).toContainText(
    "22 stations ready",
  );
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-stage]")).toHaveCount(0);
  await page.locator('[data-plan-node="scan"]').press("Enter");
  await expect(page.locator("[data-stage]")).toHaveCount(0);
  await slider.fill("1");
  await expect(page.locator('[data-stage="output"]')).toHaveCount(4);
});

test("batches are narrower than partition work areas and have room to cross the gap", async ({
  page,
}) => {
  await page.goto(url);
  await page.getByRole("slider").fill("38");
  const scan = page.locator('[data-plan-node="scan"]');
  const work = await scan
    .locator('[data-surface="activity"]')
    .first()
    .boundingBox();
  const count = await page.locator('[data-plan-node="count"]').boundingBox();
  const source = await scan.boundingBox();
  expect(source!.y - count!.y - count!.height).toBeGreaterThan(80);
  for (const stage of ["input", "transfer", "output"]) {
    const box = await page
      .locator(`[data-stage="${stage}"]`)
      .first()
      .boundingBox();
    expect(box!.width).toBeLessThan(work!.width * 0.8);
  }
});

test("focusing and returning preserve live playback, while inspecting data still pauses", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(url);
  const slider = page.getByRole("slider");
  await slider.fill("10");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.locator('[data-plan-node="count"]').dblclick();
  const pause = page.getByRole("button", { name: "Pause" });
  await expect(pause).toBeVisible();
  const focus = page.getByRole("region", { name: "Operator details" });
  const countStart = Number(await slider.inputValue());
  await expect
    .poll(async () => Number(await slider.inputValue()))
    .toBeGreaterThan(countStart);
  await page.getByRole("button", { name: "Back to plan" }).click();
  await expect(pause).toBeVisible();
  await page.locator('[data-plan-node="trips"]').press("Enter");
  await expect(pause).toBeVisible();
  const tripsStart = Number(await slider.inputValue());
  await expect
    .poll(async () => Number(await slider.inputValue()))
    .toBeGreaterThan(tripsStart);
  await focus.locator('[data-stage="output"]').first().press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(focus).toBeHidden();
});

test("narrow dark view keeps the diagram scrollable and a missing hour distinct from zero", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto(url);
  await page.getByRole("button", { name: "Follow a station" }).click();
  await page.getByRole("button", { name: "All results" }).click();
  await page.getByLabel("Follow station").selectOption("2");
  await page.getByRole("button", { name: /01:00/ }).press("ArrowRight");
  await expect(page.getByRole("button", { name: /02:00/ })).toBeFocused();
  await expect(
    page.getByRole("region", { name: "Station tracker" }),
  ).toContainText("No group");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
});

test("physical operators sit between memory input and returned RecordBatches", async ({
  page,
}) => {
  await page.goto(url);
  const plan = page.getByRole("region", { name: "Physical plan" });
  await expect(plan.locator("[data-plan-node]")).toHaveText([
    /DataSourceExec/,
    /AggregateExec.*COUNT.*SinglePartitioned/,
    /ProjectionExec.*trips/,
    /AggregateExec.*MAX/,
    /ProjectionExec.*busiest_hour_trips/,
  ]);
  await expect(plan).not.toContainText(/\blanes?\b/i);
  await expect(
    page.getByRole("region", { name: "Selected operator" }),
  ).toBeHidden();
  await expect(plan.locator('[data-stage="input"]')).toHaveCount(4);
  await expect(plan.locator('[data-stage="output"]')).toHaveCount(0);
  await plan.getByRole("button", { name: /Inspect input P0 B1$/ }).click();
  await expect(page.getByRole("dialog")).toContainText("Not yet read");
  await page.keyboard.press("Escape");
  await page.getByRole("slider").fill("2");
  await expect(plan.locator('[data-stage="output"]')).toHaveCount(0);
  await page.getByRole("slider").fill("38");
  await expect(plan.locator('[data-stage="output"]')).toHaveCount(3);
  const top = await plan.locator('[data-plan-node="result"]').boundingBox();
  const batch = await plan
    .locator('[data-stage="output"]')
    .first()
    .boundingBox();
  expect(batch!.y + batch!.height).toBeLessThanOrEqual(top!.y);
  await page.getByRole("slider").press("End");
  await expect(plan.locator('[data-stage="input"]')).toHaveCount(0);
  await expect(plan).toContainText("22 rows");
});

for (const layout of ["sorted", "mixed"]) {
  test(`every ${layout} operator opens its own live detail scene`, async ({
    page,
  }) => {
    await page.goto(url);
    await page.getByRole("radio", { name: new RegExp(layout) }).check();
    const slider = page.getByRole("slider");
    await slider.fill("6");
    const focus = page.getByRole("region", { name: "Operator details" });
    const nodes = page.locator("[data-plan-node]");
    const count = layout === "mixed" ? 9 : 5;
    await expect(nodes).toHaveCount(count);
    for (const node of await nodes.all()) {
      const id = await node.getAttribute("data-plan-node");
      await node.dblclick();
      // The mixed scan also has a collapsed pre-execution assignment diagram.
      await expect(
        focus.locator('svg [data-surface="operator"]'),
      ).toBeVisible();
      await expect(focus.locator(`option[value="${id}"]`)).toBeDisabled();
      await expect(slider).toHaveValue("6");
      await page.keyboard.press("Escape");
      await expect(node).toBeFocused();
    }
  });
}

test("operator focus follows the plan clock and restores the viewport", async ({
  page,
}) => {
  await page.goto(url);
  await page.getByRole("slider").fill("6");
  await page.getByRole("button", { name: "Zoom in" }).click();
  const count = page.locator('[data-plan-node="count"]');
  await count.dblclick();
  const focus = page.getByRole("region", { name: "Operator details" });
  await expect(focus.getByTestId("aggregate-operator")).toBeVisible();
  const partition = focus.locator('[data-state-partition="0"]');
  await expect(
    partition.locator("[data-aggregate-count-update]"),
  ).toContainText("1,024 + 342 = 1,366");
  await expect(partition.locator("[data-aggregate-completed]")).toContainText(
    "key change",
  );
  await expect(partition.locator("[data-group-key]")).toHaveCount(1);
  await partition.locator("[data-group-key]").press("Enter");
  await expect(page.getByRole("dialog")).toContainText("Station 1");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Previous checkpoint" }).click();
  await expect(focus).not.toContainText("1,366");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("slider")).toHaveValue("5");
  await expect(page.getByText("125%")).toBeVisible();
  await expect(count).toBeFocused();
  await page.getByRole("slider").fill("2");
  await page.locator('[data-plan-node="trips"]').press("Enter");
  await expect(focus.locator('[data-inline-expression="trips"]')).toHaveCount(
    4,
  );
  await page.getByRole("button", { name: "Back to plan" }).click();
  await page.getByRole("radio", { name: /mixed/ }).check();
  await expect(page.locator('[data-plan-node="hash-count"]')).toContainText(
    "RepartitionExec",
  );
  await page.locator('[data-plan-node="scan"]').dblclick();
  await expect(focus).toContainText("2 input partitions");
  await expect(focus).toContainText("4 scan partitions");
  await page.getByRole("slider").fill("2");
  await expect(focus).toContainText("Returned B22");
  await focus.getByText("How did two input partitions become four?").click();
  await expect(focus.getByRole("region", { name: "Input data" })).toContainText(
    "Partition 1 · 40 batches",
  );
  await expect(focus).toContainText("Planning assigns the same 80 batches");
  await page.getByRole("button", { name: "Back to plan" }).click();
  await page.getByRole("slider").fill("45");
  await page.locator('[data-plan-node="hash-count"]').press("Enter");
  await expect(focus.locator("[data-route]")).toHaveCount(16);
  await page.getByRole("slider").fill("44");
  await expect(focus.locator('[data-stage="transfer"]')).toHaveCount(4);
  await expect(focus.locator('[data-stage="output"]')).toHaveCount(0);
  await page.getByRole("slider").fill("43");
  await expect(focus.locator("[data-route]")).toHaveCount(0);
  await expect(focus.locator('[data-stage="transfer"]')).toHaveCount(0);
});

test.describe("touch controls", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("tap to focus and preserve the selected operator when switching layouts", async ({
    page,
  }) => {
    await page.goto(url);
    await page.getByRole("slider").fill("6");
    await page.locator('[data-plan-node="count"] text').first().tap();
    const focus = page.getByRole("region", { name: "Operator details" });
    await expect(focus).toContainText("1,024 + 342 = 1,366");
    await expect(page.getByRole("dialog")).toBeHidden();
    await page.getByRole("radio", { name: /mixed/ }).tap();
    await expect(focus).toBeHidden();
    await page.getByRole("radio", { name: /sorted/ }).tap();
    await expect(focus).toContainText("1,024 + 342 = 1,366");
    await page.getByRole("button", { name: "Back to plan" }).tap();
    await expect(page.locator('[data-plan-node="count"]')).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(390);
  });
});
