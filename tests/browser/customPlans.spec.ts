import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/tests/browser/fixtures/custom-plans.html");
  await expect(page.getByRole("slider")).toBeVisible({ timeout: 3000 });
});

test("optional host learning copy stays distinct from source, plan and schedule", async ({
  page,
}) => {
  await expect(page.locator(".cp-learning")).toHaveCount(0);
  await page.getByText("Branching plan").click();
  const intro = page.locator(".cp-learning");
  await expect(intro.locator("summary")).toHaveText(
    "Simulation goal · Practice following a row through a branch.",
  );
  await intro.locator("summary").click();
  await expect(intro).toContainText("Trace the keys");
  await expect(intro.getByText("Find the matching key.")).toBeVisible();
  await expect(intro).toContainText("one index shared by the probe partitions");
  await expect(page.getByRole("slider")).toHaveValue("0");
  await expect(page.getByText("View plan & settings")).toHaveCount(0);
  await expect(page.getByLabel("Plan summary")).toHaveCount(0);
  await expect(page.getByText("Source layout")).not.toBeVisible();
  await page
    .getByRole("button", { name: "SQL & settings · Explain Analyze" })
    .click();
  const settings = page.locator(".cp-submission");
  await expect(settings).toContainText("orders · P0: 8 rows in 3 batches");
  await expect(settings).toContainText("orders · P0: 2 batches · P1: 1 batch");
  await expect(
    settings.getByRole("listitem").filter({ hasText: "Target partitions: 2" }),
  ).toBeVisible();
  await expect(settings).toContainText("not measured execution time");
});

test("submission details keep original output, nested settings and paused progress until replacement", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 820 });
  const toggle = page.getByRole("button", {
    name: "SQL & settings · Explain Analyze",
  });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("slider").fill("3");
  await toggle.click();
  const details = page.locator(".cp-submission");
  await expect(details).toContainText("SELECT id AS order_id");
  await expect(details).toContainText("metrics=[output_rows=5]");
  await expect(details.getByText("Optimizer settings")).toBeVisible();
  await expect(
    details.getByText(/subset_repartition_threshold/),
  ).not.toBeVisible();
  await details.getByText("Optimizer settings").click();
  await expect(details).toContainText("subset_repartition_threshold = 0");
  expect(await details.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await page.getByRole("button", { name: "New plan in Query Engine" }).click();
  await page.getByRole("button", { name: "Return", exact: true }).click();
  await expect(page.getByRole("slider")).toHaveValue("3");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("button", { name: "New submission" }).click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
});

test("Run shows the submitted unannotated plan and simulates to completion", async ({
  page,
}) => {
  await page.getByText("Run submission").click();
  await page.getByRole("button", { name: "SQL & settings · Run" }).click();
  const details = page.locator(".cp-settings");
  await expect(details).toContainText("SELECT amount, COUNT(*)");
  await expect(details).toContainText("HashJoinExec: mode=CollectLeft");
  await expect(details).not.toContainText("metrics=");
  await page
    .getByLabel("Jump to milestone")
    .selectOption({ label: "All results" });
  await expect(page.getByText("3 rows received · Complete")).toBeVisible();
});

test("long combined milestones fit a narrow host and First result seeks to actual rows", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 820 });
  await page.getByText("Branching plan").click();
  const menu = page.getByLabel("Jump to milestone");
  // Simultaneous group and output events can produce a long native option.
  await menu.evaluate((el) => {
    (el as HTMLSelectElement).options[1].text =
      "First group · node 7; First aggregate output · node 7";
  });
  const summary = page.locator(".fp-summary");
  expect(await summary.evaluate((s) => s.scrollWidth <= s.clientWidth)).toBe(
    true,
  );
  await page.getByRole("button", { name: "First result" }).click();
  await expect(summary.locator("strong")).toHaveText(/^[1-9]/);
  await expect(menu.locator("option:checked")).toContainText("First result");
  await expect(
    page.getByRole("button", { name: "Pressure flush" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: /^Previous/ }).click();
  await expect(summary.locator("strong")).toHaveText("0 rows received");
});

test("V2 join, exchange and grouped results share one playhead in overview and live details", async ({
  page,
}) => {
  await page.getByText("Branching plan").click();
  const join = page.locator('[data-plan-node="2"]');
  await expect(join).toHaveAccessibleName(/HashJoinExec/);
  const jump = page.getByLabel("Jump to milestone");
  const slider = page.getByRole("slider");
  const returns = async (selector: string) =>
    page
      .locator(selector)
      .evaluateAll((els) =>
        els.map((el) => Number(el.getAttribute("data-returned"))),
      );
  for (const label of [
    "First join match",
    "First join output",
    "All results",
    "First join match",
  ]) {
    await jump.selectOption({ label });
    const checkpoint = await slider.inputValue();
    const counts = await returns('[data-plan-node="2"] [data-returned]');
    if (label === "First join match") {
      expect(counts).toEqual([0, 0]);
      // The shorter probe lane finishes first. The other is still working.
      await expect(join.locator('[data-held="1"]')).toHaveCount(1);
      await expect(join.locator('[data-partition="1"]')).toHaveAttribute(
        "data-held",
        "1",
      );
      await expect(page.locator('[data-transfer="2"]')).toHaveCount(0);
      await expect(page.locator('[data-plan-node="1"]')).toContainText(
        "0 routed here",
      );
    } else if (label === "All results") {
      expect(counts).toEqual([2, 1]);
      await expect(page.getByText("3 rows received · Complete")).toBeVisible();
    } else expect(counts).toEqual([0, 1]);
    await join.press("Enter");
    await expect(page.locator("[data-join-input]")).toHaveCount(2);
    expect(await returns("[data-output-partition][data-returned]")).toEqual(
      counts,
    );
    await expect(slider).toHaveValue(checkpoint);
    await page.getByRole("button", { name: "Back to plan" }).click();
  }
  await jump.selectOption({ label: "First routing" });
  await page.locator('[data-tree-node="1"]').press("Enter");
  await expect(page.locator("[data-route]").first()).toBeVisible();
  await page.getByLabel("Focus operator").selectOption("0");
  await expect(page.getByLabel("AggregateExec partitions")).toBeVisible();
  await jump.selectOption({ label: "All results" });
  await page.getByRole("button", { name: "Inspect results" }).click();
  const results = page.getByRole("dialog");
  await expect(results.locator("tbody tr")).toHaveCount(3);
  await expect(results).toContainText("Int64");
});

test("computed projection shows both dependencies and the fourth output through rewind", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Computed columns" }).click();
  const jump = page.getByLabel("Jump to milestone");
  await expect(page.locator('[data-plan-node="0"]')).toContainText("order_id");
  await jump.selectOption({ label: "All results" });
  await page.locator('[data-plan-node="0"]').dblclick();
  const lane = page.getByTestId("projection-inline").first();
  await expect(lane.locator('[data-target="total@2"]')).toHaveCount(2);
  await expect(lane.locator('[data-target="doubled@3"]')).toHaveAttribute(
    "data-source",
    "amount@1",
  );
  await expect(
    lane.locator('[data-inline-expression="doubled@3"]'),
  ).toContainText("Computed");
  const doubled = lane.locator(
    '[data-inline-output="doubled@3"] [data-vector-value]',
  );
  await expect(doubled).toHaveText(["80", "120", "60"]);
  await expect(page.getByText(/doubled = amount × 2/)).toBeVisible();
  await page.getByRole("button", { name: "Theme", exact: true }).click();
  await expect(doubled).toHaveText(["80", "120", "60"]);
  await page.getByRole("slider").press("Home");
  await expect(doubled).toHaveCount(0);
  await jump.selectOption({ label: "All results" });
  await expect(doubled).toHaveText(["80", "120", "60"]);
});

test("every physical node opens its live Basic Operator view at the same step", async ({
  page,
}) => {
  const tree = page.getByRole("navigation", { name: "Physical operator tree" });
  await expect(tree.getByRole("button")).toHaveCount(3);
  const jump = page.getByLabel("Jump to milestone");
  await jump.selectOption({ label: "First match" });
  const position = await page.getByRole("slider").inputValue();
  await expect(page.locator('[data-output-buffer="1"]')).toHaveCount(1);
  await page.locator('[data-plan-node="1"]').dblclick();
  await expect(page.locator("[data-filter-row]")).toHaveCount(5);
  await page.getByLabel("Inspect P0 output buffer").press("Enter");
  await expect(page.getByRole("dialog")).toContainText("40");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  const focus = page.getByLabel("Focus operator");
  await focus.selectOption("0");
  await expect(
    page.getByLabel("Memory scan partitions and output streams"),
  ).toBeVisible();
  await focus.selectOption("2");
  await expect(page.getByTestId("projection-inline")).toHaveCount(2);
  await expect(page.getByRole("slider")).toHaveValue(position);
  await focus.press("Escape");
  await expect(page.locator('[data-plan-node="2"]')).toBeFocused();
  await jump.selectOption({ label: "All results" });
  await expect(page.locator("[data-transfer]")).toHaveCount(0);
  await page.getByRole("button", { name: "Inspect results" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("order_id");
  await expect(dialog.locator("tbody tr")).toHaveCount(5);
  await page.keyboard.press("Escape");
  await jump.selectOption({ label: "First match" });
  await expect(page.locator('[data-output-buffer="1"]')).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Inspect results" }),
  ).toBeDisabled();
});

test("scan assignments, returned batches and the final partition flush remain distinct", async ({
  page,
}) => {
  await page.locator('[data-tree-node="0"]').press("Enter");
  await page.locator('[data-stage="input"]').first().press("Space");
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("tbody tr")).toHaveCount(3);
  await page.keyboard.press("Escape");
  const jump = page.getByLabel("Jump to milestone");
  await jump.selectOption({ label: "First scan batch" });
  await expect(page.locator('[data-stage="output"]')).toHaveCount(2);
  await page.getByRole("button", { name: "Back to plan" }).click();
  await expect(page.locator('[data-transfer="0"]')).toHaveCount(2);
  await jump.selectOption({ label: "Final flush" });
  await expect(page.locator('[data-output-buffer="0"]')).toHaveCount(2);
  await expect(
    page.locator('[data-transfer="1"][data-batch-id="P0-B1"]'),
  ).toHaveCount(1);
  await page
    .locator('[data-transfer="1"][data-batch-id="P0-B1"]')
    .press("Enter");
  await expect(dialog.locator("tbody tr")).toHaveCount(3);
});

test("the work dot follows the playhead and only returned batches cross edges", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const jump = page.getByLabel("Jump to milestone");
  await expect(page.locator("[data-request]")).toHaveCount(0);
  await expect(jump.locator("option").filter({ hasText: /poll/i })).toHaveCount(
    0,
  );
  // Let the motion preference change reach the mounted host before sampling.
  await page.clock.runFor(64);
  for (const version of [1, 2]) {
    if (version === 2) await page.getByText("Branching plan").click();
    const dot = page.locator('[data-work="0"]').first();
    await expect(dot).toBeVisible();
    const start = Number(await dot.getAttribute("cy"));
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await page.clock.runFor(120);
    expect(Number(await dot.getAttribute("cy"))).toBeLessThan(start);
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    expect(Number(await dot.getAttribute("cy"))).toBe(start);
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.runFor(64);
  await expect(page.locator("[data-work]")).toHaveCount(0);
});

test("returned batches travel continuously and rewind to departure", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const jump = page.getByLabel("Jump to milestone");
  const batch = page.locator('[data-transfer="0"][data-batch-id="P0-R1"]');
  const y = (item: typeof batch) =>
    item.evaluate(
      (el) => (el as SVGGElement).transform.baseVal.getItem(0).matrix.f,
    );
  await page.clock.runFor(64);
  await jump.selectOption({ label: "First scan batch" });
  const departure = await y(batch);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(400);
  expect(await y(batch)).toBeLessThan(departure);
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(page.locator("[data-transfer]")).toHaveCount(0);
  await jump.selectOption({ label: "First scan batch" });
  expect(await y(batch)).toBe(departure);
});

test("buffered matches stay local and partitions can finish independently", async ({
  page,
}) => {
  const jump = page.getByLabel("Jump to milestone");
  await expect(
    page.getByRole("checkbox", { name: "Show backpressure" }),
  ).toHaveCount(0);
  await jump.selectOption({ label: "First match" });
  await expect(page.locator("[data-request]")).toHaveCount(0);
  await expect(page.locator("[data-transfer]")).toHaveCount(0);
  const scan = page.locator('[data-plan-node="0"]');
  await scan.dblclick();
  await expect(page.locator("[data-request]")).toHaveCount(0);
  await expect(page.locator('[data-stage="output"]')).toHaveCount(0);
  await jump.selectOption({ label: "First scan batch" });
  await expect(page.locator('[data-stage="output"]')).toHaveCount(2);
  await page.getByRole("button", { name: "Back to plan" }).click();
  await jump.selectOption({ label: "First partition finished" });
  await expect(page.getByText("P1 · Result · 2 rows · Done")).toBeVisible();
  await expect(page.getByText("P0 · Result · 0 rows")).toBeVisible();
  await expect(
    page.getByText("2 rows received", { exact: true }),
  ).toBeVisible();
  await jump.selectOption({ label: "All results" });
  await expect(page.getByText("5 rows received · Complete")).toBeVisible();
  await expect(page.locator("[data-request]")).toHaveCount(0);
  await jump.selectOption({ label: "First match" });
  await page.getByRole("button", { name: "Reopen" }).click();
  await expect(page.locator('[data-output-buffer="1"]')).toHaveCount(1);
});

test("trackpad pinches zoom only the diagram under the pointer, without seeking", async ({
  page,
}) => {
  await page.setViewportSize({ width: 740, height: 830 });
  await page.getByRole("slider").fill("3");
  const pane = page.locator(".fp-viewport");
  const zoom = page.locator(".fp-zoom output");
  const pinch = async (deltaY: number, ctrlKey = true) =>
    pane.evaluate(
      (el, options) => {
        const box = el.getBoundingClientRect();
        return el.dispatchEvent(
          new WheelEvent("wheel", {
            ...options,
            bubbles: true,
            cancelable: true,
            clientX: box.left + 150,
            clientY: box.top + 140,
          }),
        );
      },
      { deltaY, ctrlKey },
    );
  const point = () =>
    pane.evaluate((el) => {
      const box = el.getBoundingClientRect(),
        svg = el.querySelector("svg")!.getBoundingClientRect();
      return [
        (box.left + 150 - svg.left) / svg.width,
        (box.top + 140 - svg.top) / svg.height,
      ];
    });
  const before = await point();
  expect(await pinch(-30)).toBe(false);
  await expect(zoom).not.toHaveText("100%");
  const after = await point();
  expect(after[1]).toBeCloseTo(before[1], 2);
  await expect(page.getByLabel("Follow flow")).not.toBeChecked();
  expect(await pinch(30)).toBe(false);
  await expect(zoom).toHaveText("100%");
  expect(await pinch(-30, false)).toBe(true);
  await expect(zoom).toHaveText("100%");
  await page.locator('[data-plan-node="1"]').press("Enter");
  const detail = page.locator(".fp-focus .operator-flow-scroll");
  const initial = await zoom.innerText();
  // WebKit sends a cumulative gesture scale, not incremental wheel deltas.
  await detail.evaluate((el) => {
    for (const [type, scale] of [
      ["gesturestart", 1],
      ["gesturechange", 1.1],
      ["gesturechange", 1.5],
      ["gestureend", 1.5],
    ] as const) {
      const event = Object.assign(
        new Event(type, { bubbles: true, cancelable: true }),
        { scale },
      );
      el.dispatchEvent(event);
    }
  });
  await expect(zoom).not.toHaveText(initial);
  expect(
    Math.abs(parseInt(await zoom.innerText()) - parseInt(initial) * 1.5),
  ).toBeLessThan(2);
  await page.getByRole("button", { name: "Fit operator" }).click();
  await expect(zoom).toHaveText(initial);
  await page.getByRole("button", { name: "Back to plan" }).click();
  await expect(zoom).toHaveText("100%");
  await expect(page.getByRole("slider")).toHaveValue("3");
});

test("operator details fit the pane and zoom independently of the plan", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel("Zoom in").click();
  await page.getByRole("slider").fill("3");
  await page.locator('[data-plan-node="1"]').dblclick();
  const detail = page.getByRole("region", { name: "Operator details" });
  const diagram = detail.locator(".operator-flow-scroll > svg");
  const width = () =>
    diagram.evaluate((el) => el.getBoundingClientRect().width);
  const fits = () =>
    diagram.evaluate((el) => {
      const pane = el.parentElement!;
      return pane.scrollWidth <= pane.clientWidth;
    });
  await expect.poll(fits).toBe(true);
  const initial = await width();
  await detail.getByLabel("Zoom in").click();
  expect(await width()).toBeGreaterThan(initial);
  await page.getByRole("button", { name: "Hide" }).click();
  await page.getByRole("button", { name: "Return", exact: true }).click();
  expect(await width()).toBeGreaterThan(initial);
  await detail.getByLabel("Zoom out").click();
  expect(await width()).toBeCloseTo(initial, 0);
  await detail.getByLabel("Zoom in").click();
  await detail.getByRole("button", { name: "Fit operator" }).click();
  await expect.poll(fits).toBe(true);
  await page.setViewportSize({ width: 740, height: 844 });
  await expect.poll(width).toBeGreaterThan(initial);
  for (const id of ["0", "2"]) {
    await detail.getByLabel("Zoom in").click();
    await detail.getByLabel("Focus operator").selectOption(id);
    await expect.poll(fits).toBe(true);
  }
  await detail.getByRole("button", { name: "Back to plan" }).click();
  await expect(page.getByText("125%")).toBeVisible();
  await expect(page.getByRole("slider")).toHaveValue("3");
});

test("a host visit preserves the view; a new submission of identical text starts fresh", async ({
  page,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Zoom in").click();
  await button("Plan tree").click();
  await page.getByRole("slider").fill("3");
  await page.locator('[data-plan-node="1"]').press("Enter");
  await button("Play").click();
  await button("Hide").click();
  await button("Return").click();
  await expect(button("Play")).toBeVisible();
  const time = await page.getByRole("slider").inputValue();
  await button("Theme").click();
  await button("Reopen").click();
  await expect(page.getByRole("heading", { name: "FilterExec" })).toBeVisible();
  await expect(page.getByRole("slider")).toHaveValue(time);
  await button("Back to plan").click();
  await expect(page.getByText("125%")).toBeVisible();
  await expect(button("Plan tree")).toHaveAttribute("aria-expanded", "false");
  await button("New submission").click();
  await expect(page.getByRole("slider")).toHaveValue("0");
  await expect(page.getByText("100%")).toBeVisible();
  await expect(button("Plan tree")).toHaveAttribute("aria-expanded", "true");
});

test("narrow host and unsupported plans preserve a safe tree, never partial playback", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("button", { name: "Plan tree" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await page.getByText("Change plan").click();
  await expect(page.getByRole("slider")).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText("FutureExec");
  await expect(page.getByRole("listitem")).toHaveCount(3);
  await page.getByText("Change plan").click();
  await expect(page.getByRole("slider")).toHaveValue("0");
});
