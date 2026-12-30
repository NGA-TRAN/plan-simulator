import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const open = (page: Page) => page.goto("/?lesson=repartition-exec");
async function finish(page: Page) {
  const slider = page.getByRole("slider", { name: "Simulation time" });
  await slider.fill((await slider.getAttribute("max"))!);
}

test("operator selection preserves Scan and starts Repartition paused", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.getByLabel("Basic operators").selectOption("repartition-exec");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Same rows. Different destinations.",
  );
  await expect(page.getByTestId("time")).toContainText("0.0");
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Basic operators").selectOption("datasource-exec");
  await expect(
    page.getByRole("heading", { name: "Parallel file scans" }),
  ).toBeVisible();
  await expect(page.getByTestId("run-4")).toBeVisible();
  await expect(page.getByTestId("run-1").getByTestId("files")).toHaveText(
    "0/40",
  );
});

test("default comparison completes with equal rows and different key placement", async ({
  page,
}) => {
  await open(page);
  await finish(page);
  for (const mode of ["round-robin", "hash"]) {
    const card = page.getByTestId(`repartition-${mode}`);
    await expect(card.getByTestId("rows-emitted")).toHaveText("36/36");
    await expect(card.getByTestId("batches-emitted")).toHaveText("6");
    for (const i of [0, 1, 2])
      await expect(card.getByTestId(`output-${i}-rows`)).toHaveText("12 rows");
  }
  await expect(page.getByTestId("operator-status")).toHaveText("Complete");
  await expect(page.getByTestId("repartition-hash")).toContainText("12A");
  await expect(page.getByTestId("repartition-round-robin")).toContainText(
    "4A · 4B · 4C",
  );
});

test("valid edits apply immediately while incomplete edits keep the last run", async ({
  page,
}) => {
  await open(page);
  const slider = page.getByRole("slider", { name: "Simulation time" });
  const play = page.getByRole("button", { name: "Play", exact: true });
  const rows = page.getByLabel("Rows per batch", { exact: true });
  const card = page.getByTestId("repartition-hash");
  await slider.fill("4");
  await play.click();
  await page
    .getByRole("combobox", { name: "Input partitions", exact: true })
    .selectOption("2");
  await expect(slider).toHaveValue("0");
  await expect(play).toBeVisible();
  await expect(card.getByTestId("rows-emitted")).toHaveText("0/72");
  await expect(
    page.getByRole("button", { name: "Apply", exact: true }),
  ).toHaveCount(0);
  await slider.fill("3");
  await rows.fill("");
  await expect(page.getByRole("alert")).toContainText("last valid settings");
  await expect(slider).toHaveValue("3");
  await rows.fill("6");
  await expect(slider).toHaveValue("3");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await rows.fill("4");
  await expect(slider).toHaveValue("0");
  await expect(card.getByTestId("rows-emitted")).toHaveText("0/48");
  await slider.fill("3");
  await page.getByLabel("Key distribution").selectOption("mostly-a");
  await expect(slider).toHaveValue("0");
});

test("a queued animation frame cannot restore the previous run after a settings change", async ({
  page,
}) => {
  await open(page);
  const slider = page.getByRole("slider", { name: "Simulation time" });
  await slider.fill("4");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  // Change settings in the same frame, after playback queued a tick but
  // before React commits it. The old tick must not advance the new run.
  await page
    .getByRole("combobox", { name: "Input partitions", exact: true })
    .evaluate(
      (select: HTMLSelectElement) =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            select.value = "2";
            select.dispatchEvent(new Event("change", { bubbles: true }));
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          });
        }),
    );
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await expect(slider).toHaveValue("0");
});

test("mostly A changes placement and assembly counts without losing rows", async ({
  page,
}) => {
  await open(page);
  await page
    .getByRole("combobox", { name: "Input partitions", exact: true })
    .selectOption("2");
  await page.getByLabel("Key distribution").selectOption("mostly-a");
  await finish(page);
  const hash = page.getByTestId("repartition-hash");
  await expect(hash.getByTestId("output-0-rows")).toHaveText("54 rows");
  await expect(hash.getByTestId("output-1-rows")).toHaveText("9 rows");
  await expect(hash.getByTestId("output-2-rows")).toHaveText("9 rows");
  await expect(hash.getByTestId("batches-emitted")).toHaveText("16");
  await expect(
    page.getByTestId("repartition-round-robin").getByTestId("output-0-rows"),
  ).toHaveText("24 rows");
});

test("focus shares position and settings", async ({ page }) => {
  await open(page);
  await page.getByRole("slider", { name: "Simulation time" }).fill("4.5");
  await page.getByRole("button", { name: "Hash by key", exact: true }).click();
  await expect(page.getByTestId("repartition-round-robin")).toHaveCount(0);
  await expect(page.getByTestId("time")).toContainText("4.5");
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(page.getByTestId("repartition-round-robin")).toBeVisible();
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(page.getByTestId("time")).toContainText("0.0");
});

test("input choices keep three outputs and defaults restore one input", async ({
  page,
}) => {
  await open(page);
  const inputs = page.getByRole("combobox", {
    name: "Input partitions",
    exact: true,
  });
  await expect(inputs).toHaveCount(1);
  await expect(inputs.locator("option")).toHaveText(["1", "2", "3"]);
  await expect(inputs).toHaveValue("1");
  await expect(
    page.getByRole("status", { name: "Output partitions", exact: true }),
  ).toHaveText("3");
  await expect(
    page.getByRole("spinbutton", { name: "Output partitions" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("combobox", { name: "Output partitions" }),
  ).toHaveCount(0);
  await page.getByLabel("Rows per batch", { exact: true }).fill("5");
  await page.getByLabel("Batches per input", { exact: true }).fill("2");
  for (const count of [1, 2, 3]) {
    await inputs.selectOption(String(count));
    for (const mode of ["round-robin", "hash"]) {
      const card = page.getByTestId(`repartition-${mode}`);
      await expect(card.locator("[data-input-partition]")).toHaveCount(count);
      await expect(
        card.getByRole("button", { name: /^Inspect output \d$/ }),
      ).toHaveCount(3);
    }
    await finish(page);
    for (const mode of ["round-robin", "hash"])
      await expect(
        page.getByTestId(`repartition-${mode}`).getByTestId("rows-emitted"),
      ).toHaveText(`${count * 10}/${count * 10}`);
    const output = page
      .getByTestId("repartition-hash")
      .getByRole("button", { name: "Inspect output 2", exact: true });
    await output.focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByLabel("Output stream", { exact: true }).locator("option"),
    ).toHaveText(["O0", "O1", "O2"]);
    await expect(page.getByRole("dialog")).toContainText("End of output");
    await page.keyboard.press("Escape");
  }
  await page.getByRole("button", { name: /Default example/ }).click();
  await expect(inputs).toHaveValue("1");
  await expect(page.getByTestId("time")).toContainText("0.0");
  await expect(
    page.getByTestId("repartition-hash").locator("[data-input-partition]"),
  ).toHaveCount(1);
});

test("invalid settings keep the current scenario and defaults clear the error", async ({
  page,
}) => {
  await open(page);
  await page.getByLabel("Batches per input", { exact: true }).fill("0");
  await expect(page.getByRole("alert")).toContainText("Batches per input");
  await expect(
    page.getByTestId("repartition-hash").getByTestId("output-2-rows"),
  ).toBeVisible();
  await page.getByRole("button", { name: /Default example/ }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(
    page.getByLabel("Batches per input", { exact: true }),
  ).toHaveValue("6");
});

test("guide, lineage and keyboard-accessible output inspection stay optional", async ({
  page,
}) => {
  await open(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page
    .getByTestId("repartition-hash")
    .getByRole("button", {
      name: "I0·B1: 6 rows; inspect row IDs",
      exact: true,
    })
    .click();
  await expect(page.getByRole("dialog")).toContainText("I0·B1·R1");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "How to read this" }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "Every input has its own cycle",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  const output = page
    .getByTestId("repartition-hash")
    .getByRole("button", { name: "Inspect output 0", exact: true });
  await output.focus();
  await expect(output).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toContainText(
    "Pending · waiting for data",
  );
});

test("normal motion moves inputs up, splits rows, and emits through the operator edge", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await open(page);
  await page
    .getByRole("combobox", { name: "Input partitions", exact: true })
    .selectOption("2");
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  const rr = page.getByTestId("repartition-round-robin");
  const slider = page.getByRole("slider", { name: "Simulation time" });
  const inputRows = rr.locator('[data-input-batch="I0·B1"] [data-row-id] rect');
  const firstRow = (await inputRows.nth(0).boundingBox())!;
  const secondRow = (await inputRows.nth(1).boundingBox())!;
  expect(secondRow.x).toBeCloseTo(firstRow.x, 1);
  expect(secondRow.y).toBeGreaterThan(firstRow.y + firstRow.height);
  await slider.fill("1.1");
  const before = (await rr
    .locator('[data-input-batch="I0·B1"]')
    .boundingBox())!;
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(500);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const after = (await rr.locator('[data-input-batch="I0·B1"]').boundingBox())!;
  expect(after.y).toBeLessThan(before.y);
  await slider.fill("2.3");
  await expect(
    page.getByTestId("repartition-hash").locator("[data-route-output]"),
  ).toHaveCount(6);
  await expect(rr.locator("[data-route-output]")).toHaveCount(2);
  await slider.fill("2.9");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(64);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const operator = (await rr
    .getByTestId("repartition-operator")
    .boundingBox())!;
  const piece = (await rr
    .locator('[data-output-batch="O0·B1"] g g rect')
    .first()
    .boundingBox())!;
  expect(piece.y).toBeLessThan(operator.y);
  expect(piece.y + piece.height).toBeGreaterThan(operator.y);
  const paused = await rr.locator('[data-output-batch="O0·B1"]').boundingBox();
  await page.clock.runFor(1000);
  expect(await rr.locator('[data-output-batch="O0·B1"]').boundingBox()).toEqual(
    paused,
  );
  await slider.fill("5.1");
  const hash = page.getByTestId("repartition-hash");
  const outputRows = hash.locator(
    '[data-output-batch="O0·B1"] [data-row-id] rect',
  );
  const topRow = (await outputRows.nth(0).boundingBox())!;
  const nextRow = (await outputRows.nth(1).boundingBox())!;
  expect(nextRow.x).toBeCloseTo(topRow.x, 1);
  expect(nextRow.y).toBeGreaterThan(topRow.y + topRow.height);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(20000);
  await expect(
    page.getByRole("button", { name: "Replay", exact: true }),
  ).toBeVisible();
  await expect(rr.locator("[data-output-batch]")).toHaveCount(0);
});

test("mobile starts focused and permits a stacked comparison without overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await expect(page.getByTestId("repartition-hash")).toHaveCount(0);
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(page.getByTestId("repartition-hash")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const a = (await page.getByTestId("repartition-round-robin").boundingBox())!;
  const b = (await page.getByTestId("repartition-hash").boundingBox())!;
  expect(b.y).toBeGreaterThan(a.y + a.height);
});

test("unknown lesson IDs do not silently run Scan", async ({ page }) => {
  await page.goto("/?lesson=unknown");
  await expect(
    page.getByRole("heading", { name: "Lesson unavailable" }),
  ).toBeVisible();
  await expect(page.getByTestId("run-1")).toHaveCount(0);
});
