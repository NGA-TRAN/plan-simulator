import { expect, test } from "@playwright/test";

const fixture = "/tests/browser/fixtures/full-plans.html";

for (const [lesson, operator] of [
  ["bike-share-hourly-peak", "trips"],
  ["bike-share-hourly-peak-join", "join"],
]) {
  test(`${lesson} fits both operator diagrams and zooms them independently`, async ({
    page,
  }) => {
    await page.goto(fixture);
    await page.getByLabel("Query Plans").selectOption(lesson);
    await page.getByRole("button", { name: "Compare plans by layout" }).click();
    const panes = page.locator(".fp-pane:visible");
    await expect(panes).toHaveCount(2);
    for (const pane of await panes.all()) {
      await pane.locator(`[data-tree-node="${operator}"]`).press("Enter");
    }
    const diagrams = page.locator(
      ".fp-focus:visible :is(.operator-flow-scroll, .hashjoin-flow-scroll) > svg",
    );
    const widths = () =>
      diagrams.evaluateAll((els) =>
        els.map((el) => Math.round(el.getBoundingClientRect().width)),
      );
    await expect(diagrams).toHaveCount(2);
    const before = await widths();
    for (const diagram of await diagrams.all()) {
      expect(
        await diagram.evaluate((el) => {
          const pane = el.parentElement!;
          return pane.clientWidth >= pane.scrollWidth;
        }),
      ).toBe(true);
    }
    const first = panes.first();
    await first.getByLabel("Zoom in").click();
    const after = await widths();
    expect(after[0]).toBeGreaterThan(before[0]);
    expect(after[1]).toBe(before[1]);
    await page.getByRole("button", { name: "Hide", exact: true }).click();
    await page.getByRole("button", { name: "Return", exact: true }).click();
    await expect.poll(widths).toEqual(after);
    await first.getByRole("button", { name: "Fit operator" }).click();
    await expect.poll(widths).toEqual(before);
  });
}

test("Single plan and comparison summarize the same physical plans in data-flow order", async ({
  page,
}) => {
  await page.goto(fixture);
  const summary = page.getByLabel("Plan summary");
  const sorted = "Scan → Streaming COUNT → Project → Streaming MAX → Project";
  const mixed =
    "Scan → Partial COUNT → Repartition → Final COUNT → Project → Partial MAX → Repartition → Final MAX → Project";
  await expect(summary).toHaveText(sorted);
  await page.getByRole("radio", { name: /mixed/ }).check();
  await expect(summary).toHaveText(mixed);
  await page.getByRole("button", { name: "View SQL & plan" }).click();
  await expect(page.getByRole("dialog")).toContainText("RepartitionExec");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await page.getByRole("button", { name: "Compare plans by layout" }).click();
  await expect(summary).toHaveText([mixed, sorted]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await expect(
    page.getByRole("button", { name: "View SQL & plan" }),
  ).toHaveCount(2);
  await page.getByRole("button", { name: "Single plan" }).click();
  await expect(summary).toContainText("Partial COUNT");
});

test.describe("checkpoint help on touch screens", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("each comparison pane describes its own slider", async ({ page }) => {
    await page.goto(fixture);
    await page.getByRole("button", { name: "Compare plans by layout" }).tap();
    const controls = page.getByRole("region", { name: "Playback controls" });
    await expect(controls).toHaveCount(2);
    for (const pane of await controls.all()) {
      const slider = pane.getByRole("slider", { name: "Checkpoint" });
      await pane.getByRole("button", { name: "What is a checkpoint?" }).tap();
      const tip = pane.getByRole("tooltip");
      await expect(tip).toBeVisible();
      await expect(page.getByRole("tooltip")).toHaveCount(1);
      await expect(slider).toHaveAttribute(
        "aria-describedby",
        (await tip.getAttribute("id"))!,
      );
      const box = (await tip.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      await pane.getByRole("button", { name: "Next checkpoint" }).tap();
      await expect(tip).toBeHidden();
      await expect(slider).toHaveValue("1");
    }
  });
});

test("View SQL & plan distinguishes the shared override from optimizer defaults", async ({
  page,
}) => {
  await page.goto(fixture);
  await page.getByRole("button", { name: "Compare plans by layout" }).click();
  for (const [i, range] of [false, true].entries()) {
    await page.getByRole("button", { name: "View SQL & plan" }).nth(i).click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: "Settings", exact: true }),
    ).toBeVisible();
    await expect(dialog).toContainText(`rangeLayout: ${range}`);
    await expect(dialog).toContainText("Target partitions: 4");
    await expect(dialog).toContainText("Batch size: 1,024");
    await expect(dialog).toContainText("Optimizer override");
    await expect(
      dialog.getByText("subset_repartition_threshold = 0"),
    ).toBeVisible();
    await expect(dialog).toContainText("default: 4");
    await expect(dialog).toContainText(
      range
        ? "station_id alone"
        : "This setting has no effect on the mixed plan",
    );
    if (!range) {
      await expect(dialog).toContainText("not partitioned by station");
      await expect(dialog).toContainText("two hash exchanges");
    }
    await dialog.getByText(/Other optimizer defaults/).click();
    await expect(dialog.getByRole("table")).not.toContainText(
      "subset_repartition_threshold",
    );
    await expect(
      dialog.getByText("enable_round_robin_repartition"),
    ).toBeVisible();
    await expect(dialog.getByText("prefer_existing_sort")).toBeVisible();
    await page.keyboard.press("Escape");
  }
});

test("host hide and externally controlled layout changes pause without rewinding", async ({
  page,
}) => {
  await page.goto(fixture);
  const play = page.getByRole("button", { name: "Play", exact: true });
  const slider = page.getByRole("slider");
  await slider.fill("8");
  await play.click();
  await page.getByText("Hide", { exact: true }).click();
  await page.getByText("Return", { exact: true }).click();
  await expect(play).toBeVisible();
  expect(Number(await slider.inputValue())).toBeGreaterThanOrEqual(8);
  await play.click();
  const swap = page.getByText("Host switch");
  await swap.click();
  await expect(slider).toHaveValue("0");
  await swap.click();
  await expect(play).toBeVisible();
  expect(Number(await slider.inputValue())).toBeGreaterThanOrEqual(8);
});

test("expansion keeps the scan in view and narrow hosts stack both plans", async ({
  page,
}) => {
  await page.goto(fixture);
  await page.getByRole("radio", { name: /mixed/ }).check();
  const compare = page.getByRole("button", { name: "Compare plans by layout" });
  await compare.click();
  const mixed = page.getByRole("region", {
    name: /2 mixed-station partitions/,
  });
  const bottom = () =>
    mixed
      .getByLabel("Scrollable plan")
      .evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
  await expect.poll(bottom).toBe(0);
  await mixed.getByText("Expand").click();
  await expect.poll(bottom).toBe(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await compare.click();
  const sorted = page.getByRole("region", { name: /4 sorted station ranges/ });
  const first = await mixed.boundingBox();
  expect((await sorted.boundingBox())!.y).toBeGreaterThanOrEqual(
    first!.y + first!.height,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
});

test("compare corresponding work and milestones, not checkpoint numbers", async ({
  page,
}) => {
  await page.goto("/?lesson=bike-share-hourly-peak");
  const menus = page.getByRole("combobox", { name: /milestone/ });
  await expect(menus).toHaveCount(1);
  await menus.selectOption({ label: "First hourly counts" });
  await expect(page.getByRole("slider")).not.toHaveValue("0");
  await expect(
    page.getByRole("button", { name: "Open in Query Engine" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Compare plans by layout" }).click();
  await expect(menus).toHaveCount(1);
  const mixed = page.getByRole("region", {
    name: "2 mixed-station partitions",
  });
  const sorted = page.getByRole("region", { name: "4 sorted station ranges" });
  await expect(mixed.locator("[data-plan-node]")).toHaveCount(9);
  await expect(sorted.locator("[data-plan-node]")).toHaveCount(5);
  await sorted.locator('[data-plan-node="count"]').click();
  await expect(mixed.locator('[data-related="true"]')).toHaveCount(3);
  const milestone = page.getByRole("combobox", {
    name: "Jump both to milestone",
  });
  await milestone.selectOption({ label: "First hourly counts" });
  await expect(mixed.getByLabel("Progress")).toContainText(
    "486 completed hourly counts",
  );
  await expect(sorted.getByLabel("Progress")).toContainText("0 stations ready");
  const sortedStep = await sorted.getByRole("slider").inputValue();
  expect(await mixed.getByRole("slider").inputValue()).not.toBe(sortedStep);
  await mixed.getByRole("button", { name: "Next checkpoint" }).click();
  await expect(sorted.getByRole("slider")).toHaveValue(sortedStep);
  await page.getByRole("button", { name: "Follow a station" }).click();
  await sorted.getByLabel("Follow station").selectOption("7");
  await expect(mixed.getByLabel("Follow station")).toHaveValue("7");
  await milestone.selectOption({ label: "First station results" });
  await expect(sorted.getByLabel("Progress")).toContainText("3 stations ready");
  await milestone.selectOption({ label: "Station 7 ready" });
  for (const pane of [mixed, sorted]) {
    await expect(pane.getByLabel("Station tracker")).toContainText(
      "Station 7 is complete",
    );
  }
  await mixed.getByText("Expand", { exact: true }).click();
  await expect(page.getByRole("radio", { name: /mixed/ })).toBeChecked();
  await expect(page.getByRole("slider")).toHaveCount(1);
});

test("shared playback preserves independent positions, finished plans and host reactivation", async ({
  page,
}) => {
  await page.goto(fixture);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Compare plans by layout").click();
  const mixed = page.getByRole("region", { name: /mixed-station/ });
  const sorted = page.getByRole("region", { name: /sorted station/ });
  const left = mixed.getByRole("slider");
  const right = sorted.getByRole("slider");
  for (const reset of [
    button("Reset both"),
    button("Reset").first(),
    button("Reset").last(),
  ])
    await expect(reset).toHaveClass(/\bsecondary\b/);
  await button("Play both").click();
  for (const slider of [left, right]) await expect(slider).not.toHaveValue("0");
  await mixed.getByRole("button", { name: "Pause", exact: true }).click();
  await button("Pause both").click();
  await expect(button("Play")).toHaveCount(2);
  await right.press("End");
  const final = await right.inputValue();
  await button("Play both").click();
  await expect(
    sorted.getByRole("button", { name: "Replay", exact: true }),
  ).toBeVisible();
  await button("Hide").click();
  await button("Return").click();
  await expect(button("Play both")).toBeVisible();
  await expect(left).not.toHaveValue("0");
  await expect(right).toHaveValue(final);
  await page
    .getByLabel("Jump both to milestone")
    .selectOption({ label: "All results" });
  await button("Replay both").click();
  await expect(button("Pause")).toHaveCount(2);
  await button("Reset both").click();
  for (const slider of [left, right]) await expect(slider).toHaveValue("0");
  await expect(button("Play both")).toBeVisible();
});

test("jump both by input rows, then step independently or finish results", async ({
  page,
}) => {
  await page.goto(fixture);
  const jumps = page.getByRole("group", { name: "Compare by input progress" });
  const jump = (percent: number) =>
    jumps.getByRole("button", { name: `${percent}%` });
  await page.getByRole("button", { name: "Compare plans by layout" }).click();
  const mixed = page.getByRole("region", { name: /mixed-station/ });
  const sorted = page.getByRole("region", { name: /sorted station/ });
  const panes = [mixed, sorted];
  for (const pane of panes)
    await pane.getByRole("button", { name: "Play", exact: true }).click();
  await jump(75).press("Enter");
  await expect(jumps).toHaveAccessibleDescription(/whole batches/i);
  for (const pane of panes)
    await expect(
      pane.getByRole("button", { name: "Play", exact: true }),
    ).toBeVisible();
  for (const pane of panes)
    await expect(pane.getByLabel("Progress")).toContainText(
      "61,440 / 81,920 rides read",
    );
  const takeaway = page.getByLabel("Streaming comparison");
  await expect(takeaway).toContainText("Both scans have read 61,440 rides");
  await expect(mixed.getByLabel("Progress")).toContainText(
    "0 completed hourly counts · 0 stations ready",
  );
  await expect(sorted.getByLabel("Progress")).toContainText(
    "289 completed hourly counts · 3 stations ready",
  );
  await expect(mixed.getByLabel("Progress")).toContainText("1,944 Partial");
  await expect(sorted.getByLabel("Progress")).toContainText(
    "Open COUNT groups: 4",
  );
  const sortedStep = await sorted.getByRole("slider").inputValue();
  await mixed.getByLabel("Previous checkpoint").click();
  await expect(sorted.getByRole("slider")).toHaveValue(sortedStep);
  await expect(takeaway).not.toContainText("Both scans have read 61,440 rides");
  await mixed.getByText("What if?", { exact: true }).click();
  await mixed.getByLabel("Simulate memory pressure").check();
  await expect(sorted.getByRole("slider")).toHaveValue(sortedStep);
  await jump(75).click();
  await expect(mixed.getByLabel("Progress")).toContainText(
    "0 Partial · 486 Final",
  );
  await page.getByText("Theme", { exact: true }).click();
  for (const [percent, rows] of [
    [25, "20,480"],
    [50, "40,960"],
    [100, "81,920"],
  ] as const) {
    await jump(percent).click();
    for (const pane of panes)
      await expect(pane.getByLabel("Progress")).toContainText(
        `${rows} / 81,920 rides read`,
      );
  }
  await expect(mixed.getByLabel("Progress")).toContainText("0 stations ready");
  await expect(sorted.getByLabel("Progress")).toContainText(
    "12 stations ready",
  );
  await page
    .getByLabel("Jump both to milestone")
    .selectOption({ label: "All results" });
  for (const pane of panes)
    await expect(pane.getByLabel("Progress")).toContainText(
      "22 stations ready",
    );
  await page.getByRole("button", { name: "Single plan" }).click();
  await expect(jumps).toHaveCount(0);
});

test("embedded Query Engine callback names the clicked plan and Back preserves both views", async ({
  page,
}) => {
  await page.goto(fixture);
  await page.getByRole("button", { name: "Compare plans by layout" }).click();
  const mixed = page.getByRole("region", {
    name: "2 mixed-station partitions",
  });
  const sorted = page.getByRole("region", { name: "4 sorted station ranges" });
  await mixed.getByRole("slider").fill("6");
  await mixed.locator('[data-plan-node="partial-count"]').dblclick();
  await sorted.getByLabel("Zoom in").click();
  const viewport = sorted.getByLabel("Scrollable plan");
  await viewport.evaluate((el) => el.scrollTo(73, 97));
  await expect.poll(() => viewport.evaluate((el) => el.scrollTop)).toBe(97);
  for (const pane of [mixed, sorted])
    await pane.getByRole("button", { name: "Play", exact: true }).click();
  await mixed.getByText("Open in Query Engine").click();
  await expect(page.getByLabel("Primary")).toHaveText("ranges");
  expect(JSON.parse((await page.getByLabel("Opened").textContent())!)).toEqual({
    version: 1,
    lessonId: "bike-share-hourly-peak",
    sampleVersion: 1,
    datasetId: "bike-share",
    datasetVersion: "1",
    presetId: "hourly-peak",
    settingsProfileId: "hourly-peak-df56-v2",
    layout: "original",
  });
  await page.getByText("Return", { exact: true }).click();
  await expect(mixed.getByLabel("Operator details")).toContainText(
    "AggregateExec",
  );
  await expect(sorted.getByText("125%")).toBeVisible();
  expect(
    await viewport.evaluate((el) => [el.scrollLeft, el.scrollTop]),
  ).toEqual([73, 97]);
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toHaveCount(2);
  expect(
    Number(await mixed.getByRole("slider").inputValue()),
  ).toBeGreaterThanOrEqual(6);
  await page.getByText("Theme", { exact: true }).click();
  await expect(page.locator(".fp-page")).toHaveCSS("color-scheme", "dark");
  await expect(page).toHaveTitle("Full Plans host");
  await expect(page.locator(".masthead")).toHaveCount(0);
});

test("consume a navigation ID once, including same-layout requests while hidden", async ({
  page,
}) => {
  await page.goto(fixture);
  await page.getByRole("radio", { name: /mixed/ }).check();
  await expect(page.getByLabel("Primary")).toHaveText("original");
  await page.getByRole("slider").fill("4");
  const compare = page.getByRole("button", { name: "Compare plans by layout" });
  await compare.click();
  await page.getByText("Hide", { exact: true }).click();
  await page.getByText("New request").click();
  await page.getByText("Return", { exact: true }).click();
  await expect(page.getByRole("slider")).toHaveValue("4");
  await expect(page.getByRole("radio", { name: /mixed/ })).toBeChecked();
  await compare.click();
  await page.getByText("Hide", { exact: true }).click();
  await page.getByText("Return", { exact: true }).click();
  await expect(page.getByRole("slider")).toHaveCount(2);
  await page.getByText("New request").click();
  await expect(page.getByRole("slider")).toHaveValue("4");
});
