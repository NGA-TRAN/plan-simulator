import { expect, test } from "@playwright/test";

test("the compact default compares 40 files and keeps explanations out of the way", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Parallel file scans" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Default example DataSourceExec" }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await expect(page.getByLabel("Rows per batch", { exact: true })).toHaveValue(
    "300",
  );
  await expect(
    page.getByRole("button", { name: "120 files · 1 / 2 / 6" }),
  ).toHaveCount(0);
  await page.getByRole("slider", { name: "Simulation time" }).fill("10");
  for (const [target, batches, files] of [
    [1, 10, 5],
    [2, 20, 10],
    [4, 40, 20],
  ]) {
    const card = page.getByTestId(`run-${target}`);
    await expect(card.getByTestId("batches")).toHaveText(`${batches}/80`);
    await expect(card.getByTestId("files")).toHaveText(`${files}/40`);
  }
  const diagram = page.getByTestId("run-4");
  const operator = await diagram.getByTestId("operator-box").boundingBox();
  const queue = await diagram.getByTestId("queue-0").boundingBox();
  const batch = await diagram.getByTestId("batch-0").boundingBox();
  expect(queue!.y).toBeGreaterThan(operator!.y);
  expect(batch!.y).toBeLessThan(operator!.y);
  await page.getByRole("slider", { name: "Simulation time" }).fill("80");
  for (const target of [1, 2, 4]) {
    const card = page.getByTestId(`run-${target}`);
    await expect(card.getByTestId("files")).toHaveText("40/40");
    await expect(card.getByTestId("batches")).toHaveText("80/80");
    await expect(card.getByText("Complete", { exact: true })).toBeVisible();
  }
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(page.getByTestId("run-1").getByTestId("batches")).toHaveText(
    "0/80",
  );
  expect(errors).toEqual([]);
});

test("custom groups collapse the middle streams while counting all their output", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Files", { exact: true }).fill("100");
  await page.getByLabel("Third partition target").fill("6");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  const card = page.getByTestId("run-6");
  await expect(card.getByText("2 more streams", { exact: true })).toBeVisible();
  await expect(
    card.getByRole("button", { name: /Inspect 6-partition run/ }),
  ).toHaveCount(4);
  for (const partition of [0, 1, 4, 5]) {
    await expect(
      card.getByRole("button", {
        name: `Inspect 6-partition run, partition ${partition}`,
        exact: true,
      }),
    ).toBeVisible();
  }
  await page.getByRole("slider", { name: "Simulation time" }).fill("10");
  await expect(card.getByTestId("batches")).toHaveText("60/200");
  await page.getByRole("slider", { name: "Simulation time" }).fill("34");
  await expect(card.getByTestId("files")).toHaveText("100/100");
  await expect(card.getByText("Complete", { exact: true })).toBeVisible();
  await page.getByLabel("Files", { exact: true }).fill("0");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Files must be a whole number",
  );
  await expect(card).toBeVisible();
  await page.getByLabel("Files", { exact: true }).fill("2");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(
    card.getByText("2 output streams", { exact: true }),
  ).toBeVisible();
  await expect(card.getByText("2 more streams", { exact: true })).toHaveCount(
    0,
  );
  await page
    .getByRole("button", { name: "Default example DataSourceExec" })
    .click();
  await expect(page.getByLabel("Files", { exact: true })).toHaveValue("40");
  await expect(page.getByTestId("run-4")).toBeVisible();
});

test("file queues move upward in order at the common playback rate and pause with playback", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await page.goto("/");
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  const queue = page.getByTestId("run-1").getByTestId("queue-0");
  const firstFile = queue.locator('[data-file-id="1"]');
  const start = await firstFile.boundingBox();
  await expect(queue.locator('[data-file-id="2"]')).toBeVisible();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(1_200);
  const time = Number(
    await page
      .getByRole("slider", { name: "Simulation time" })
      .getAttribute("value"),
  );
  expect(time).toBeCloseTo(1.2, 1);
  expect((await firstFile.boundingBox())!.y).toBeLessThan(start!.y);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const paused = await firstFile.boundingBox();
  const firstBatch = page
    .getByTestId("run-1")
    .locator('[data-batch-id="F1-B1"]');
  const pausedBatch = await firstBatch.boundingBox();
  await page.clock.runFor(2_000);
  expect(await firstFile.boundingBox()).toEqual(paused);
  expect(await firstBatch.boundingBox()).toEqual(pausedBatch);
  await page.getByRole("slider", { name: "Simulation time" }).fill("2");
  await expect(firstFile).toHaveCount(0);
  expect((await firstBatch.boundingBox())!.y).toBeLessThan(pausedBatch!.y);
  await expect(queue.locator('[data-file-id="2"]')).toBeVisible();
  await page.getByRole("slider", { name: "Simulation time" }).fill("78");
  await page.getByLabel("Playback speed", { exact: true }).selectOption("4");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(1_100);
  await expect(
    page.getByRole("button", { name: "Replay", exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("run-4").getByTestId("batches")).toHaveText(
    "80/80",
  );
});

test("the guide is available on demand and restores keyboard focus on close", async ({
  page,
}) => {
  await page.goto("/");
  const help = page.getByRole("button", {
    name: "How to read this",
    exact: true,
  });
  await help.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("heading", { name: "Files in, batches out" }),
  ).toBeVisible();
  await expect(dialog.getByText(/300 rows per batch/)).toBeVisible();
  await dialog
    .getByRole("button", { name: "Data inspector", exact: true })
    .click();
  await expect(
    dialog.getByRole("heading", { name: "Follow a batch request" }),
  ).toBeVisible();
  await dialog
    .getByRole("button", { name: "Reading guide", exact: true })
    .click();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(help).toBeFocused();
  await page.getByLabel("Input batches per file", { exact: true }).fill("1");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await help.click();
  await expect(dialog.getByText("F1·B1", { exact: true })).toBeVisible();
  await expect(dialog.getByText("F1·B2", { exact: true })).toHaveCount(0);
  await expect(dialog.getByText(/Each file produces 1 batch,/)).toBeVisible();
  await page.keyboard.press("Escape");
});

test("the optional inspector follows a selected stream including collapsed streams", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Third partition target").fill("6");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await page.getByRole("slider", { name: "Simulation time" }).fill("1");
  await page
    .getByRole("button", { name: "Inspect data ↗", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Comparison").selectOption("p6");
  await dialog.getByLabel("Partition", { exact: true }).selectOption("2");
  await expect(
    dialog.getByRole("list", { name: "Selected partition events" }),
  ).toContainText("Return F15·B1 · 300 rows");
  await expect(dialog.getByTestId("inspector-rows")).toHaveText("300");
  await dialog.getByRole("button", { name: "Close details" }).click();
  await expect(dialog).not.toBeVisible();
  const lane = page.getByRole("button", {
    name: "Inspect 6-partition run, partition 5",
    exact: true,
  });
  await lane.focus();
  await expect(lane).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog.getByLabel("Partition", { exact: true })).toHaveValue(
    "5",
  );
  await dialog.getByRole("button", { name: "Close details" }).click();
  await expect(lane).toBeFocused();
});

test("mobile layout and the largest collapsed comparison stay within the viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("slider", { name: "Simulation time" }).fill("10");
  await page.getByLabel("Third partition target").fill("16");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(
    page.getByText("12 more streams", { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page
    .getByRole("button", { name: "How to read this", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Close details" }).click();
  await expect(
    page.getByRole("button", {
      name: "Inspect 16-partition run, partition 15",
      exact: true,
    }),
  ).toBeVisible();
});

test("each emitted batch is a separate horizontal piece and custom rows reach the output", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  await page.getByLabel("Files", { exact: true }).fill("1");
  await page.getByLabel("Rows per batch", { exact: true }).fill("125");
  const thicknesses: number[] = [];
  for (const batches of [1, 2, 8]) {
    await page
      .getByLabel("Input batches per file", { exact: true })
      .fill(String(batches));
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    const card = page.getByTestId("run-1");
    const pieces = card.locator("[data-batch-id]");
    await expect(card.getByTestId("batches")).toHaveText(`0/${batches}`);
    const cube = await card
      .getByTestId("queue-0")
      .locator('[data-file-id="1"]')
      .boundingBox();
    await expect(pieces).toHaveCount(0);
    for (let emitted = 1; emitted <= batches; emitted++) {
      await page
        .getByRole("slider", { name: "Simulation time" })
        .fill(String(emitted));
      await expect(pieces).toHaveCount(Math.min(2, emitted));
      await expect(card.getByTestId("batches")).toHaveText(
        `${emitted}/${batches}`,
      );
      await expect(
        card.locator(`[data-batch-id="F1-B${emitted}"] title`),
      ).toHaveText(`F1, batch ${emitted}: 125 rows`);
    }
    const shape = card.locator(
      `[data-batch-id="F1-B${batches}"] [data-batch-frame]`,
    );
    await expect(shape).toHaveCount(1);
    await expect(shape).toHaveAttribute("stroke", "var(--batch-border)");
    const bounds = await shape.boundingBox();
    expect(bounds!.width).toBeGreaterThan(bounds!.height * 1.5);
    expect(bounds!.height).toBeLessThan(cube!.height * 0.6);
    expect(bounds!.height).toBeGreaterThan(cube!.height * 0.12);
    thicknesses.push(bounds!.height / cube!.height);
    if (batches === 2) {
      const first = card.locator('[data-batch-id="F1-B1"]');
      const second = card.locator('[data-batch-id="F1-B2"]');
      expect((await first.boundingBox())!.y).toBeLessThan(
        (await second.boundingBox())!.y,
      );
    }
  }
  expect(thicknesses[0]).toBeGreaterThan(thicknesses[1]);
  expect(thicknesses[1]).toBeGreaterThan(thicknesses[2]);
  await page
    .getByRole("button", { name: "Inspect data ↗", exact: true })
    .click();
  await expect(
    page.getByRole("dialog").getByTestId("inspector-rows"),
  ).toHaveText("1,000");
  await page.getByRole("button", { name: "Close details" }).click();
  await page.getByLabel("Rows per batch", { exact: true }).fill("0");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Rows per batch must be a whole number",
  );
  await expect(page.getByTestId("run-1").getByTestId("batches")).toHaveText(
    "8/8",
  );
  await page
    .getByRole("button", { name: "Default example DataSourceExec" })
    .click();
  await expect(page.getByLabel("Rows per batch", { exact: true })).toHaveValue(
    "300",
  );
});

test("batches emerge through the operator edge and the final batch finishes its flight", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install();
  await page.goto("/");
  await page.getByLabel("Files", { exact: true }).fill("1");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  const card = page.getByTestId("run-1");
  const operator = (await card.getByTestId("operator-box").boundingBox())!;
  const first = card.locator('[data-batch-id="F1-B1"] [data-batch-frame]');
  const timeline = page.getByRole("slider", { name: "Simulation time" });
  await timeline.fill("0.8");
  await expect(first).toHaveCount(0);
  await timeline.fill("1");
  expect((await first.boundingBox())!.y).toBeGreaterThanOrEqual(operator.y);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(120);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const emerging = (await first.boundingBox())!;
  expect(emerging.y).toBeLessThan(operator.y);
  expect(emerging.y + emerging.height).toBeGreaterThan(operator.y);
  await page.clock.runFor(1_000);
  expect(await first.boundingBox()).toEqual(emerging);
  await timeline.fill("1.5");
  const clear = (await first.boundingBox())!;
  expect(clear.y + clear.height).toBeLessThan(operator.y);
  await timeline.fill("2");
  const last = card.locator('[data-batch-id="F1-B2"] [data-batch-frame]');
  expect((await last.boundingBox())!.y).toBeGreaterThanOrEqual(operator.y);
  await expect(card.getByTestId("batches")).toHaveText("2/2");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(600);
  expect(
    (await last.boundingBox())!.y + (await last.boundingBox())!.height,
  ).toBeLessThan(operator.y);
  await expect(card.getByTestId("batches")).toHaveText("2/2");
  await page.clock.runFor(1_200);
  await expect(
    page.getByRole("button", { name: "Replay", exact: true }),
  ).toBeVisible();
  await expect(card.locator("[data-batch-id]")).toHaveCount(0);
});

test("filtering is an applied option on Parallel file scans, with accurate row inspection", async ({
  page,
}) => {
  await page.goto("/");
  const toggle = page.getByLabel("Filter while reading", { exact: true });
  const percent = page.getByLabel("Rows kept (%)", { exact: true });
  const apply = page.getByRole("button", { name: "Apply", exact: true });
  await expect(toggle).not.toBeChecked();
  await expect(percent).toHaveCount(0);
  await expect(page.getByTestId("filter-badge")).toHaveCount(0);
  await toggle.check();
  await expect(percent).toHaveValue("30");
  await expect(page.getByTestId("filter-badge")).toHaveCount(0);
  await apply.click();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("heading", { name: "Parallel file scans" }),
  ).toBeVisible();
  await expect(page.getByTestId("filter-badge")).toHaveCount(3);
  for (const target of [1, 2, 4]) {
    const card = page.getByTestId(`run-${target}`);
    await expect(card.getByTestId("filter-badge")).toHaveText(
      "Filter · keep 30%",
    );
    await expect(card.getByTestId("batches")).toHaveText("0/40");
  }
  await page.getByRole("slider", { name: "Simulation time" }).fill("1");
  await expect(page.getByTestId("run-1").getByTestId("batches")).toHaveText(
    "0/40",
  );
  await page
    .getByRole("button", { name: "Inspect data ↗", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  const counts = dialog.getByLabel("Filtering row counts");
  await expect(counts).toContainText("300 read");
  await expect(counts).toContainText("90 kept");
  await expect(counts).toContainText("210 removed");
  await expect(counts).toContainText("90 buffered");
  await dialog.getByRole("button", { name: "Close details" }).click();
  await page.getByRole("slider", { name: "Simulation time" }).fill("2");
  await page
    .getByRole("button", { name: "Inspect data ↗", exact: true })
    .click();
  await expect(dialog.getByTestId("inspector-rows")).toHaveText("180");
  await expect(counts).toContainText("0 buffered");
  await dialog.getByRole("button", { name: "Close details" }).click();
  await page.getByRole("slider", { name: "Simulation time" }).fill("10");
  for (const value of ["101", ""]) {
    await percent.fill(value);
    await apply.click();
    await expect(page.getByRole("alert")).toContainText(
      "Rows kept (%) must be a whole number",
    );
    await expect(page.getByTestId("run-1").getByTestId("batches")).toHaveText(
      "5/40",
    );
  }
  await percent.fill("25");
  await expect(
    page.getByTestId("run-1").getByTestId("filter-badge"),
  ).toHaveText("Filter · keep 30%");
  await apply.click();
  await expect(page.getByTestId("time")).toContainText("0.0 /");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("slider", { name: "Simulation time" }).fill("80");
  for (const target of [1, 2, 4]) {
    const card = page.getByTestId(`run-${target}`);
    await expect(card.getByTestId("files")).toHaveText("40/40");
    await expect(card.getByTestId("batches")).toHaveText("40/40");
  }
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(toggle).toBeChecked();
  await expect(page.getByTestId("run-1").getByTestId("batches")).toHaveText(
    "0/40",
  );
  await page
    .getByRole("button", { name: "Default example DataSourceExec" })
    .click();
  await expect(toggle).not.toBeChecked();
  await expect(percent).toHaveCount(0);
  await expect(page.getByTestId("filter-badge")).toHaveCount(0);
  await expect(page.getByTestId("run-1").getByTestId("batches")).toHaveText(
    "0/80",
  );
});

test("partial batches are thinner, retain lineage, and respect stepping and custom capacity", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Files", { exact: true }).fill("1");
  await page.getByLabel("Filter while reading", { exact: true }).check();
  await page.getByLabel("Rows kept (%)", { exact: true }).fill("75");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  const card = page.getByTestId("run-1");
  await page
    .getByRole("button", { name: "Inspect data ↗", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Close details" }).click();
  await page.getByRole("slider", { name: "Simulation time" }).fill("2");
  await page
    .getByRole("button", { name: "Inspect data ↗", exact: true })
    .click();
  await expect(dialog.getByTestId("inspector-rows")).toHaveText("450");
  await expect(dialog.getByLabel("Filtering row counts")).toContainText(
    "0 buffered",
  );
  await dialog.getByRole("button", { name: "Close details" }).click();
  const full = card.locator('[data-batch-id="F1-B1"] [data-batch-frame]');
  const partial = card.locator('[data-batch-id="F1-B2"] [data-batch-frame]');
  await expect(card.locator('[data-batch-id="F1-B2"] title')).toHaveText(
    "F1, batch 2: 150 rows",
  );
  expect(Number(await partial.getAttribute("height"))).toBe(
    Number(await full.getAttribute("height")) / 2,
  );
  expect(await partial.getAttribute("fill")).toBe(
    await full.getAttribute("fill"),
  );
  await page.getByLabel("Input batches per file", { exact: true }).fill("3");
  await page.getByLabel("Rows per batch", { exact: true }).fill("100");
  await page.getByLabel("Rows kept (%)", { exact: true }).fill("25");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await page.getByRole("slider", { name: "Simulation time" }).fill("3");
  await expect(card.getByTestId("batches")).toHaveText("1/1");
  await expect(card.locator('[data-batch-id="F1-B1"] title')).toHaveText(
    "F1, batch 1: 75 rows",
  );
  await page
    .getByRole("button", { name: "How to read this", exact: true })
    .click();
  await expect(
    dialog.getByText(/leaves 75 rows per file, packed into 1 output batch/),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByLabel("Filter while reading", { exact: true }).uncheck();
  await expect(card.getByTestId("filter-badge")).toHaveCount(1);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(card.getByTestId("filter-badge")).toHaveCount(0);
  await page.getByRole("slider", { name: "Simulation time" }).fill("3");
  await expect(card.getByTestId("batches")).toHaveText("3/3");
});

test("simultaneous filtered batches emerge separately and drain after the scan", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install();
  await page.goto("/");
  await page.getByLabel("Files", { exact: true }).fill("1");
  await page.getByLabel("Filter while reading", { exact: true }).check();
  await page.getByLabel("Rows kept (%)", { exact: true }).fill("75");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  const card = page.getByTestId("run-1");
  await page.getByRole("slider", { name: "Simulation time" }).fill("1");
  await expect(card.locator("[data-batch-id]")).toHaveCount(0);
  await page.getByRole("slider", { name: "Simulation time" }).fill("2");
  const first = card.locator('[data-batch-id="F1-B1"]');
  const last = card.locator('[data-batch-id="F1-B2"]');
  const operator = (await card.getByTestId("operator-box").boundingBox())!;
  expect((await first.boundingBox())!.y).toBeGreaterThanOrEqual(operator.y);
  await expect(last).toHaveCount(0);
  await expect(card.getByTestId("batches")).toHaveText("2/2");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(750);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const firstBounds = (await first.boundingBox())!;
  const lastBounds = (await last.boundingBox())!;
  expect(firstBounds.y + firstBounds.height).toBeLessThan(lastBounds.y);
  expect(lastBounds.y).toBeLessThan(operator.y);
  await page.clock.runFor(1_000);
  expect(await last.boundingBox()).toEqual(lastBounds);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(2_000);
  await expect(
    page.getByRole("button", { name: "Replay", exact: true }),
  ).toBeVisible();
  await expect(card.locator("[data-batch-id]")).toHaveCount(0);
});

test("zero retention completes by reading all files, including on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("Files", { exact: true }).fill("4");
  await page.getByLabel("Filter while reading", { exact: true }).check();
  await page.getByLabel("Rows kept (%)", { exact: true }).fill("0");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(
    page.getByTestId("run-1").getByText("Complete", { exact: true }),
  ).toHaveCount(0);
  await page.getByRole("slider", { name: "Simulation time" }).fill("1");
  await expect(
    page.getByRole("progressbar", { name: "1-partition read progress" }),
  ).toHaveAttribute("aria-valuenow", "13");
  await expect(page.getByTestId("run-1").getByTestId("files")).toHaveText(
    "0/4",
  );
  await page.getByRole("slider", { name: "Simulation time" }).fill("8");
  for (const target of [1, 2, 4]) {
    const card = page.getByTestId(`run-${target}`);
    await expect(card.getByTestId("files")).toHaveText("4/4");
    await expect(card.getByTestId("batches")).toHaveText("0/0");
    await expect(card.locator("[data-batch-id]")).toHaveCount(0);
    await expect(card.getByText("Complete", { exact: true })).toBeVisible();
    await expect(card.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "100",
    );
  }
  await expect(
    page.getByRole("button", { name: "Replay", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page
    .getByRole("button", { name: "Inspect data ↗", exact: true })
    .click();
  await expect(page.getByLabel("Filtering row counts")).toContainText(
    "2,400 removed",
  );
});
