import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";

async function open(page: Page) {
  await page.goto("/?lesson=aggregate-exec&example=letters");
}
async function finish(page: Page) {
  const slider = page.getByRole("slider", { name: "Simulation time" });
  await slider.fill((await slider.getAttribute("max"))!);
}
test("aggregate settings immediately replace the run and pause at zero", async ({
  page,
}) => {
  await open(page);
  const slider = page.getByRole("slider", { name: "Simulation time" });
  const play = page.getByRole("button", { name: "Play", exact: true });
  const card = page.getByTestId("aggregate-unordered");
  await slider.fill("4.2");
  await play.click();
  await page.getByLabel("Function", { exact: true }).selectOption("MAX");
  await expect(slider).toHaveValue("0");
  await expect(play).toBeVisible();
  await expect(card).toContainText("MAX(value)");
  await expect(card.getByTestId("rows-consumed")).toHaveText("0/28");
  await expect(
    page.getByRole("button", { name: "Apply", exact: true }),
  ).toHaveCount(0);
  await slider.fill("4.2");
  await page.getByLabel("Rows per batch", { exact: true }).selectOption("2");
  await expect(slider).toHaveValue("0");
  await slider.fill("2");
  await expect(card.getByTestId("rows-consumed")).toHaveText("2/28");
  await page
    .getByRole("button", { name: "SinglePartitioned", exact: true })
    .click();
  await slider.fill("4.2");
  await page.getByLabel("Input partitions", { exact: true }).selectOption("3");
  await expect(slider).toHaveValue("0");
  await expect(card.locator("[data-aggregate-partition]")).toHaveCount(3);
  await page
    .getByRole("button", {
      name: "Partial + Repartition + FinalPartitioned",
      exact: true,
    })
    .click();
  await slider.fill("3");
  await page.getByLabel("Simulate memory pressure").uncheck();
  await expect(slider).toHaveValue("0");
  await expect(
    page.getByRole("button", { name: "Apply", exact: true }),
  ).toHaveCount(0);
  await slider.fill("3");
  await expect(
    page.locator('[data-pipeline-stage="partial"] [data-group-key]'),
  ).toHaveCount(6);
});
test("COUNT and MAX explain raw inputs, partial states and final values", async ({
  page,
}) => {
  await open(page);
  const slider = page.getByRole("slider", { name: "Simulation time" });
  for (const fn of ["COUNT", "MAX"]) {
    await page.getByLabel("Function", { exact: true }).selectOption(fn);
    await slider.fill("4.2");
    const card = page.getByTestId("aggregate-unordered");
    await expect(card.locator("[data-aggregate-calculation]")).toContainText(
      fn === "COUNT" ? "n 2 + 2 = 4" : "max(30, 50, 10) = 50",
    );
    await slider.fill("8.1");
    await expect(
      page.getByTestId("aggregate-sorted").locator("[data-aggregate-finalize]"),
    ).toHaveText(fn === "COUNT" ? "A: final count = 13" : "A: final max = 50");
  }
  await page
    .getByRole("button", {
      name: "Partial + Repartition + FinalPartitioned",
      exact: true,
    })
    .click();
  for (const fn of ["COUNT", "MAX"]) {
    await page.getByLabel("Function", { exact: true }).selectOption(fn);
    await slider.fill("8.2");
    const final = page.locator(
      '[data-pipeline-stage="final"] [data-state-partition="0"]',
    );
    await expect(final.locator("[data-aggregate-calculation]")).toContainText(
      fn === "COUNT" ? "n 0 + 2 = 2" : "max(10, 20) = 20",
    );
    await slider.fill("25.3");
    await expect(final.locator("[data-aggregate-finalize]")).toHaveText(
      fn === "COUNT" ? "A: final count = 10" : "A: final max = 27",
    );
  }
});
test("aggregate key lookup explains SUM and AVG updates and group completion", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await open(page);
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  const slider = page.getByRole("slider", { name: "Simulation time" });
  const card = page.getByTestId("aggregate-unordered");
  await slider.fill("4.2");
  await expect(card.locator("[data-aggregate-sum-update]")).toHaveText(
    "Σ 40 + 60 = 100",
  );
  await expect(card.locator('[data-aggregate-key-path="A"]')).toHaveCount(2);
  await expect(card.locator('[data-group-key="A"]')).toHaveAttribute(
    "data-aggregate-highlight",
    "true",
  );
  await expect(card.getByTestId("rows-consumed")).toHaveText("8/28");
  const particle = card.locator("[data-aggregate-key-path] circle").first();
  const point = () =>
    particle.evaluate((el) => [el.getAttribute("cx"), el.getAttribute("cy")]);
  const before = await point();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(100);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const moved = await point();
  expect(moved).not.toEqual(before);
  await page.clock.runFor(300);
  expect(await point()).toEqual(moved);
  await slider.fill("5.3");
  await expect(card.locator("[data-aggregate-source]")).toHaveCount(0);
  await page.getByLabel("Function", { exact: true }).selectOption("AVG");
  await slider.fill("4.2");
  await expect(card.locator("[data-aggregate-count-update]")).toHaveText(
    "n 2 + 2 = 4",
  );
  await card
    .getByRole("button", { name: "Inspect input R5", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toContainText("R5");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("time")).toContainText("4.2");
  await slider.fill("8.1");
  const sorted = page.getByTestId("aggregate-sorted");
  await expect(sorted.locator('[data-aggregate-completed="A"]')).toContainText(
    "key change",
  );
  await expect(sorted.locator("[data-aggregate-sum-update]")).toHaveText(
    "Σ 300 + 10 = 310",
  );
  await expect(sorted.locator("[data-aggregate-finalize]")).toHaveText(
    "A: 310 ÷ 13 = 23.846",
  );
  await expect(sorted.getByTestId("rows-emitted")).toHaveText("1");
  await slider.fill("16.1");
  await expect(sorted.locator("[data-aggregate-finalize]")).toHaveText(
    "C: 36 ÷ 6 = 6",
  );
  await expect(sorted.getByTestId("rows-emitted")).toHaveText("3");
});

test("connected Aggregate shows Partial state emission and Final merging on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page
    .getByRole("button", {
      name: "Partial + Repartition + FinalPartitioned",
      exact: true,
    })
    .click();
  await page.getByLabel("Function", { exact: true }).selectOption("AVG");
  const slider = page.getByRole("slider", { name: "Simulation time" });
  const partial = page.locator(
    '[data-pipeline-stage="partial"] [data-state-partition="0"]',
  );
  await slider.fill("2.7");
  await expect(partial).toHaveAttribute("data-activity-key", "D");
  await expect(partial.locator("[data-aggregate-sum-update]")).toHaveText(
    "Σ 0 + 19 = 19",
  );
  await slider.fill("2.9");
  await expect(partial).toHaveAttribute("data-aggregate-activity", "emit");
  await expect(partial).toContainText("Emit partial state");
  await expect(partial.locator("[data-aggregate-sum-update]")).toHaveText(
    "Σ 10 · n 1",
  );
  await expect(partial.locator("[data-aggregate-finalize]")).toHaveCount(0);
  await slider.fill("8.2");
  const final = page.locator(
    '[data-pipeline-stage="final"] [data-state-partition="0"]',
  );
  await expect(final).toHaveAttribute("data-aggregate-activity", "merge");
  await expect(final.locator('[data-aggregate-key-path="A"]')).toHaveCount(2);
  await expect(final.locator("[data-aggregate-sum-update]")).toHaveText(
    "Σ 0 + 30 = 30",
  );
  await expect(final.locator("[data-aggregate-count-update]")).toHaveText(
    "n 0 + 2 = 2",
  );
  await final.scrollIntoViewIfNeeded();
  const pane = (await final.boundingBox())!;
  for (const item of await final
    .locator("[data-aggregate-calculation], [data-aggregate-source]")
    .all()) {
    const box = (await item.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(pane.x);
    expect(box.x + box.width).toBeLessThanOrEqual(pane.x + pane.width);
  }
  await slider.fill("25.3");
  await expect(final.locator("[data-aggregate-finalize]")).toHaveText(
    "A: 209 ÷ 10 = 20.9",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
test("sorted completion precedes EOF while unordered groups remain active", async ({
  page,
}) => {
  await open(page);
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page.getByRole("slider", { name: "Simulation time" }).fill("8.5");
  await expect(page.getByTestId("aggregate-clustered")).toBeVisible();
  for (const order of ["sorted", "clustered"]) {
    await expect(
      page
        .getByTestId(`aggregate-${order}`)
        .locator('[data-state-kind="active-group"] [data-group-key]'),
    ).toHaveCount(1);
    await expect(
      page
        .getByTestId(`aggregate-${order}`)
        .locator('[data-state-kind="hash-table"]'),
    ).toHaveCount(0);
  }
  await expect(
    page
      .getByTestId("aggregate-unordered")
      .locator('[data-state-kind="hash-table"] [data-group-key]'),
  ).toHaveCount(3);
  await expect(
    page.getByTestId("aggregate-sorted").getByTestId("rows-emitted"),
  ).toHaveText("1");
  await expect(
    page.getByTestId("aggregate-unordered").getByTestId("rows-emitted"),
  ).toHaveText("0");
  await expect(
    page.getByTestId("aggregate-sorted").getByTestId("aggregate-results"),
  ).toContainText("A · 310");
  await finish(page);
  for (const order of ["sorted", "unordered", "clustered"]) {
    const card = page.getByTestId(`aggregate-${order}`);
    await expect(card.getByTestId("aggregate-results")).toContainText(
      "B · 180",
    );
    await expect(card.getByTestId("rows-emitted")).toHaveText("3");
    await expect(card.getByTestId("active-groups")).toHaveText("0");
    await expect(card.locator("[data-output-batch]")).toHaveCount(0);
  }
});
test("ordering shades and partition ownership remain explicit across stages", async ({
  page,
}) => {
  await open(page);
  const slider = page.getByRole("slider", { name: "Simulation time" });
  const input = (order: string) =>
    page
      .getByTestId(`aggregate-${order}`)
      .locator("[data-input-batch] [data-key]");
  const collected: Record<string, { key: string; fill: string }[]> = {
    sorted: [],
    clustered: [],
  };
  for (const time of ["0", "6", "12"]) {
    await slider.fill(time);
    for (const order of ["sorted", "clustered"])
      collected[order].push(
        ...(await input(order).evaluateAll((rows) =>
          rows.map((r) => ({
            key: r.getAttribute("data-key")!,
            fill: r.querySelector("rect")!.getAttribute("fill")!,
          })),
        )),
      );
  }
  expect(collected.sorted.map((r) => r.key)).toEqual([
    ...Array(13).fill("A"),
    ...Array(9).fill("B"),
    ...Array(6).fill("C"),
  ]);
  expect(collected.clustered.map((r) => r.key)).toEqual([
    ...Array(6).fill("C"),
    ...Array(13).fill("A"),
    ...Array(9).fill("B"),
  ]);
  const fills = [0, 13, 22].map((i) => collected.sorted[i].fill);
  expect(new Set(fills).size).toBe(3);
  const lightness = (fill: string) => Number(fill.match(/(\d+)%\)$/)![1]);
  expect(lightness(fills[0])).toBeGreaterThan(lightness(fills[1]));
  expect(lightness(fills[1])).toBeGreaterThan(lightness(fills[2]));
  await slider.fill("0");
  const rects = input("sorted").locator("rect");
  const first = (await rects.nth(0).boundingBox())!;
  const second = (await rects.nth(1).boundingBox())!;
  expect(second.x).toBeCloseTo(first.x, 1);
  expect(second.y).toBeGreaterThan(first.y + first.height);
  await page
    .getByRole("button", { name: "SinglePartitioned", exact: true })
    .click();
  await page.getByLabel("Input partitions", { exact: true }).selectOption("3");
  const sorted = page.getByTestId("aggregate-sorted");
  await expect(sorted).toContainText("SinglePartitioned");
  const families = await sorted
    .locator("[data-aggregate-partition]")
    .evaluateAll((lanes) =>
      lanes.map((lane) => ({
        keys: [
          ...new Set(
            Array.from(
              lane.querySelectorAll("[data-input-batch] [data-key]"),
              (r) => r.getAttribute("data-key"),
            ),
          ),
        ],
        fill: lane
          .querySelector("[data-input-batch] [data-row-id] rect")!
          .getAttribute("fill"),
      })),
    );
  expect(families.map((f) => f.keys)).toEqual([["A"], ["D"], ["G"]]);
  expect(new Set(families.map((f) => f.fill)).size).toBe(3);
  await page.getByRole("button", { name: "Single", exact: true }).click();
  await expect(
    page.getByLabel("Input partitions", { exact: true }),
  ).toHaveValue("1");
});
test("explicit single modes enforce partition counts and preserve final answers", async ({
  page,
}) => {
  await open(page);
  for (const stage of ["Single", "SinglePartitioned"])
    for (const fn of ["AVG", "SUM"]) {
      await page.getByRole("button", { name: stage, exact: true }).click();
      await page
        .getByLabel("Group by", { exact: true })
        .selectOption("letters");
      const partitions = page.getByLabel("Input partitions", { exact: true });
      if (stage === "Single") {
        await expect(partitions).toBeDisabled();
        await expect(partitions.locator("option")).toHaveText(["1"]);
      } else {
        await expect(partitions.locator("option")).toHaveText(["2", "3"]);
        await partitions.selectOption("3");
      }
      await page.getByLabel("Function", { exact: true }).selectOption(fn);
      await page
        .getByLabel("Rows per batch", { exact: true })
        .selectOption("4");
      for (const order of ["unordered", "sorted", "clustered"])
        await expect(
          page
            .getByTestId(`aggregate-${order}`)
            .locator("[data-aggregate-partition]"),
        ).toHaveCount(stage === "Single" ? 1 : 3);
      await finish(page);
      await expect(
        page.getByTestId("aggregate-sorted").getByTestId("aggregate-results"),
      ).toContainText(fn === "AVG" ? "A · 23.846" : "A · 310");
      await page.getByRole("button", { name: "Default example" }).click();
      await expect(partitions).toHaveValue(stage === "Single" ? "1" : "2");
    }
});
test("connected plan uses overlapping raw keys, actual states and disjoint hash outputs", async ({
  page,
}) => {
  await open(page);
  await page
    .getByRole("button", {
      name: "Partial + Repartition + FinalPartitioned",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("group", { name: "Comparison view" }),
  ).toHaveCount(0);
  await page.getByLabel("Simulate memory pressure").uncheck();
  await page.getByLabel("Function", { exact: true }).selectOption("AVG");
  const card = page.getByTestId("aggregate-pipeline");
  await expect(card.locator("[data-pipeline-stage]")).toHaveCount(3);
  const input = card.locator("[data-input-partition]");
  const colors = await input.evaluateAll((lanes) =>
    lanes.map((lane) =>
      Array.from(lane.querySelectorAll("[data-key]"), (row) => [
        row.getAttribute("data-key"),
        row.querySelector("rect")!.getAttribute("fill"),
      ]),
    ),
  );
  for (const key of [..."ABCDEFGHI"])
    expect(
      new Set(
        colors
          .flat()
          .filter((row) => row[0] === key)
          .map((row) => row[1]),
      ).size,
    ).toBe(1);
  expect(new Set(colors[0].map((row) => row[1])).size).toBe(9);
  const cells = input
    .first()
    .locator("[data-input-batch]")
    .first()
    .locator("[data-row-id] rect");
  const first = (await cells.nth(0).boundingBox())!;
  const second = (await cells.nth(1).boundingBox())!;
  expect(second.x).toBeCloseTo(first.x, 1);
  expect(second.y).toBeGreaterThan(first.y + first.height);
  await page.getByRole("slider", { name: "Simulation time" }).fill("6.5");
  await expect(
    card.locator('[data-pipeline-stage="partial"] [data-group-key]'),
  ).toHaveCount(18);
  await expect(card.getByTestId("pipeline-final-in")).toHaveText("0");
  await page.getByRole("slider", { name: "Simulation time" }).fill("22");
  await expect(card.locator('[data-transfer="final"]')).not.toHaveCount(0);
  const routed = await card
    .locator('[data-transfer="final"]')
    .evaluateAll((batches) =>
      batches.map((batch) => ({
        partition: Number(batch.getAttribute("data-partition")),
        keys: Array.from(batch.querySelectorAll("[data-key]"), (row) =>
          row.getAttribute("data-key"),
        ),
      })),
    );
  expect(
    routed.every((batch) =>
      batch.keys.every((key) =>
        ["ADG", "BEH", "CFI"][batch.partition].includes(key!),
      ),
    ),
  ).toBe(true);
  await page.getByRole("slider", { name: "Simulation time" }).fill("28");
  const finalGroups = card.locator(
    '[data-pipeline-stage="final"] [data-group-key]',
  );
  await expect(finalGroups).toHaveCount(9);
  expect(
    new Set(
      await finalGroups
        .locator("rect")
        .evaluateAll((rects) => rects.map((rect) => rect.getAttribute("fill"))),
    ).size,
  ).toBe(9);
  await finish(page);
  await expect(card.getByTestId("pipeline-rows-in")).toHaveText("56/56");
  await expect(card.getByTestId("pipeline-states-out")).toHaveText("18");
  await expect(card.getByTestId("pipeline-final-in")).toHaveText("18");
  await expect(card.getByTestId("pipeline-results-out")).toHaveText("9");
  await expect(card.getByTestId("pipeline-results")).toContainText(
    "A · 20.9 / D · 24.5 / G · 33.5",
  );
  await page.getByRole("button", { name: "Inspect data" }).click();
  await expect(page.getByRole("dialog")).toContainText("FinalPartitioned");
  await expect(page.getByRole("dialog")).toContainText("A · Σ 188 · n 8");
});
test("Partial pressure still completes one final value per key and SUM preserves state schema", async ({
  page,
}) => {
  await open(page);
  await page
    .getByRole("button", {
      name: "Partial + Repartition + FinalPartitioned",
      exact: true,
    })
    .click();
  await page.getByLabel("Simulate memory pressure").check();
  await page.getByRole("slider", { name: "Simulation time" }).fill("2.1");
  const card = page.getByTestId("aggregate-pipeline");
  const slider = page.getByRole("slider", { name: "Simulation time" });
  const partial = card.locator('[data-pipeline-stage="partial"]');
  await expect(partial.locator("[data-group-key]")).toHaveCount(8);
  await expect(partial.locator('[data-state-partition="0"]')).toContainText(
    "A · Σ 10",
  );
  await expect(
    partial.getByText("Memory pressure · flush next", { exact: true }),
  ).toHaveCount(2);
  await expect(card.getByTestId("pipeline-states-out")).toHaveText("0");
  await slider.fill("2.9");
  await expect(partial.locator("[data-group-key]")).toHaveCount(0);
  await expect(
    partial.getByText("Cleared · ready for input", { exact: true }),
  ).toHaveCount(2);
  await expect(card.getByTestId("pipeline-states-out")).toHaveText("8");
  await expect(card.getByTestId("pipeline-results-out")).toHaveText("0");
  await expect(card.locator('[data-transfer="partial"]')).toHaveCount(2);
  await slider.fill("4.1");
  await expect(partial.locator("[data-group-key]")).toHaveCount(8);
  await expect(partial.locator('[data-state-partition="0"]')).toContainText(
    "E · Σ 22",
  );
  await expect(card.getByTestId("pipeline-states-out")).toHaveText("8");
  await finish(page);
  expect(
    Number(await card.getByTestId("pipeline-states-out").textContent()),
  ).toBeGreaterThan(18);
  await expect(card.getByTestId("pipeline-results")).toContainText(
    "A · 209 / D · 98 / G · 134",
  );
  await page.getByLabel("Function", { exact: true }).selectOption("SUM");
  await page.getByLabel("Input partitions", { exact: true }).selectOption("3");
  await finish(page);
  await expect(card.getByTestId("pipeline-results")).toContainText(
    "A · 335 / D · 177 / G · 332",
  );
  await page.getByRole("button", { name: "Single", exact: true }).click();
  await expect(page.getByLabel("Simulate memory pressure")).toHaveCount(0);
  await expect(page.getByTestId("time")).toContainText("0.0");
});
test("pipeline scenarios show ordered merge waits, early final values and identical answers", async ({
  page,
}) => {
  await open(page);
  await page
    .getByRole("button", {
      name: "Partial + Repartition + FinalPartitioned",
      exact: true,
    })
    .click();
  const card = page.getByTestId("aggregate-pipeline");
  const slider = page.getByRole("slider", { name: "Simulation time" });
  const scenarios = page.getByRole("group", { name: "Pipeline scenarios" });
  await expect(scenarios.getByRole("button")).toHaveCount(3);
  let expectedResults = "";
  for (const name of [
    "Unordered input",
    "Sorted input · ordinary hash",
    "Sorted input · preserve order",
  ]) {
    await scenarios.getByRole("button", { name, exact: true }).click();
    await expect(page.getByTestId("time")).toContainText("0.0");
    await expect(
      scenarios.getByRole("button", { name, exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    const sorted = name.startsWith("Sorted");
    const ordered = name.endsWith("preserve order");
    await expect(page.getByLabel("Simulate memory pressure")).toHaveCount(
      sorted ? 0 : 1,
    );
    await expect(
      card.locator(
        '[data-pipeline-stage="partial"] [data-state-kind="active-group"]',
      ),
    ).toHaveCount(sorted ? 2 : 0);
    await expect(
      card.locator(
        '[data-pipeline-stage="final"] [data-state-kind="active-group"]',
      ),
    ).toHaveCount(ordered ? 3 : 0);
    await slider.fill("6.5");
    if (ordered) {
      await expect(card.locator("[data-merge-input]")).toHaveCount(6);
      await expect(
        card.locator('[data-merge-output="0"][data-merge-input="0"]'),
      ).toContainText("A · Σ 21");
      await expect(
        card.locator('[data-merge-output="0"][data-merge-input="1"]'),
      ).toHaveAttribute("data-merge-waiting", "true");
      await expect(card.getByTestId("pipeline-results-out")).toHaveText("0");
    }
    await slider.fill("15.5");
    await expect(card.getByTestId("pipeline-results-out")).toHaveText(
      ordered ? "2" : "0",
    );
    await expect(
      card.locator('[data-pipeline-stage="final"] [data-stage-streaming]'),
    ).toHaveAttribute("data-stage-streaming", String(ordered));
    await finish(page);
    await expect(card.getByTestId("pipeline-results-out")).toHaveText("9");
    await expect(card.locator("[data-output-batch]")).toHaveCount(0);
    const results = await card.getByTestId("pipeline-results").textContent();
    if (expectedResults) expect(results).toBe(expectedResults);
    else expectedResults = results!;
  }
  await page.getByLabel("Function", { exact: true }).selectOption("AVG");
  await page.getByLabel("Input partitions", { exact: true }).selectOption("3");
  await page.getByLabel("Rows per batch", { exact: true }).selectOption("2");
  await expect(card.locator("[data-merge-input]")).toHaveCount(9);
  await finish(page);
  await expect(card.getByTestId("pipeline-results-out")).toHaveText("9");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Default example" }).click();
  await expect(
    scenarios.getByRole("button", { name: "Unordered input", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Simulate memory pressure")).toBeChecked();
});

test("guide, keyboard batch inspection and stepping are optional and accessible", async ({
  page,
}) => {
  await open(page);
  await page.getByRole("button", { name: "How to read this" }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "Sorted input alone cannot guarantee that",
  );
  await page.keyboard.press("Escape");
  await page
    .getByTestId("aggregate-sorted")
    .getByRole("button", { name: /Inspect batch/ })
    .first()
    .focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toContainText(
    "Contributing raw rows: R1, R3, R5, R8",
  );
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Data inspector" })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Next event" })
    .click();
  await expect(page.getByTestId("time")).toContainText("2.0");
  await expect(page.getByRole("dialog")).toContainText("Active: A: sum 100");
});
test("motion moves batches upward, pauses, emerges through the top and cleans up on navigation", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await open(page);
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  const slider = page.getByRole("slider", { name: "Simulation time" });
  const card = page.getByTestId("aggregate-sorted");
  await slider.fill("1.1");
  const moving = card.locator('[data-input-batch="I0·B1"]');
  const before = (await moving.boundingBox())!;
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(400);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const after = (await moving.boundingBox())!;
  expect(after.y).toBeLessThan(before.y);
  await page.clock.runFor(300);
  expect(await moving.boundingBox()).toEqual(after);
  await slider.fill("8.1");
  const operator = (await card
    .getByTestId("aggregate-operator")
    .boundingBox())!;
  const batch = (await card
    .locator("[data-output-batch] rect")
    .first()
    .boundingBox())!;
  expect(batch.y).toBeLessThan(operator.y);
  expect(batch.y + batch.height).toBeGreaterThan(operator.y);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.getByLabel("Basic operators").selectOption("repartition-exec");
  await page.clock.runFor(1000);
  await expect(page.getByTestId("aggregate-sorted")).toHaveCount(0);
  await expect(page.getByTestId("time")).toContainText("0.0");
  await page.getByLabel("Basic operators").selectOption("aggregate-exec");
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("time")).toContainText("0.0");
});
test("comparison boxes align when headings wrap and mobile stacks without overflow", async ({
  page,
}) => {
  await open(page);
  for (const width of [1440, 1200, 1000, 821]) {
    await page.setViewportSize({ width, height: 1080 });
    for (const stage of ["Single", "SinglePartitioned"]) {
      await page.getByRole("button", { name: stage, exact: true }).click();
      const boxes = await page
        .getByTestId("aggregate-operator")
        .evaluateAll((elements) =>
          elements.map((element) => {
            const { y, height } = element.getBoundingClientRect();
            return { y, height };
          }),
        );
      expect(boxes).toHaveLength(3);
      for (const box of boxes.slice(1)) {
        expect(
          Math.abs(box.y - boxes[0].y),
          `${stage} at ${width}px`,
        ).toBeLessThan(1);
        expect(Math.abs(box.height - boxes[0].height)).toBeLessThan(1);
      }
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const a = (await page.getByTestId("aggregate-unordered").boundingBox())!;
  const b = (await page.getByTestId("aggregate-sorted").boundingBox())!;
  expect(b.y).toBeGreaterThan(a.y + a.height);
  await page.getByRole("button", { name: "Sorted Input", exact: true }).click();
  await expect(page.getByTestId("aggregate-unordered")).toHaveCount(0);
  await page.getByRole("button", { name: "Next event", exact: true }).click();
  await expect(page.getByTestId("time")).toContainText("2.0");
  await page
    .getByRole("button", { name: "SinglePartitioned", exact: true })
    .click();
  await page.getByRole("button", { name: "Sorted Input", exact: true }).click();
  await page.getByLabel("Input partitions", { exact: true }).selectOption("3");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const flow = page.locator(".aggregate-flow").first();
  expect(await flow.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
    true,
  );
});

test("pipeline playback pauses, tab changes reset it and mobile contains wide streams", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await open(page);
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  await page
    .getByRole("button", {
      name: "Partial + Repartition + FinalPartitioned",
      exact: true,
    })
    .click();
  await page.getByRole("slider", { name: "Simulation time" }).fill("2.9");
  const moving = page.locator('[data-transfer="partial"]').first();
  const before = (await moving.boundingBox())!;
  const edge = (await page
    .locator('[data-pipeline-stage="partial"] > rect')
    .boundingBox())!;
  const emerging = (await moving.locator("rect").first().boundingBox())!;
  expect(emerging.y).toBeLessThan(edge.y);
  expect(emerging.y + emerging.height).toBeGreaterThan(edge.y);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(400);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const after = (await moving.boundingBox())!;
  expect(after.y).toBeLessThan(before.y);
  await page.clock.runFor(300);
  expect(await moving.boundingBox()).toEqual(after);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page
    .getByRole("button", { name: "Sorted input · preserve order", exact: true })
    .click();
  await page.clock.runFor(500);
  await expect(page.getByTestId("time")).toContainText("0.0");
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.getByRole("button", { name: "Single", exact: true }).click();
  await page.clock.runFor(500);
  await expect(page.getByTestId("time")).toContainText("0.0");
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("button", {
      name: "Partial + Repartition + FinalPartitioned",
      exact: true,
    })
    .click();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(
    await page
      .locator(".aggregate-pipeline-flow")
      .evaluate((el) => el.scrollWidth > el.clientWidth),
  ).toBe(true);
});

test("new defaults briefly pause input queues between batches and route individual hash states", async ({
  page,
}) => {
  await open(page);
  await expect(page.getByLabel("Function", { exact: true })).toHaveValue("SUM");
  await expect(page.getByLabel("Rows per batch", { exact: true })).toHaveValue(
    "4",
  );
  const slider = page.getByRole("slider", { name: "Simulation time" });
  const checkQueue = async (selector: string) => {
    const batch = page.locator(selector).locator('[data-input-batch="I0·B2"]');
    const rect = batch.locator("[data-row-id] rect").first();
    expect(Number(await rect.getAttribute("height"))).toBeLessThanOrEqual(20);
    expect(Number(await rect.getAttribute("width"))).toBeLessThanOrEqual(120);
    await slider.fill("0.2");
    const start = (await batch.boundingBox())!;
    await slider.fill("0.6");
    const next = (await batch.boundingBox())!;
    expect(next.y).toBeLessThan(start.y - 5);
    await slider.fill("1.9");
    const beforeBoundary = (await batch.boundingBox())!;
    await slider.fill("2.1");
    const afterBoundary = (await batch.boundingBox())!;
    expect(afterBoundary.y).toBeLessThan(beforeBoundary.y);
    expect(beforeBoundary.y - afterBoundary.y).toBeLessThan(25);
    await slider.fill("2");
    const paused = (await batch.boundingBox())!;
    await slider.fill("2.1");
    expect(await batch.boundingBox()).toEqual(paused);
    await slider.fill("2.5");
    expect((await batch.boundingBox())!.y).toBeLessThan(paused.y - 5);
  };
  await checkQueue('[data-testid="aggregate-unordered"]');
  await page
    .getByRole("button", {
      name: "Partial + Repartition + FinalPartitioned",
      exact: true,
    })
    .click();
  await expect(page.getByLabel("Simulate memory pressure")).toBeChecked();
  await checkQueue('[data-testid="aggregate-pipeline"]');
  await slider.fill("5");
  const route = page
    .locator(
      '[data-pipeline-route][data-route-input="0"][data-route-output="2"]',
    )
    .first();
  await expect(route).toBeVisible();
  const row = route.locator('[data-key="C"] rect').first();
  const start = (await row.boundingBox())!;
  await slider.fill("5.4");
  const later = (await row.boundingBox())!;
  expect(later.x).toBeGreaterThan(start.x + 20);
  expect(later.y).toBeLessThan(start.y);
  await page.getByLabel("Simulate memory pressure").uncheck();
  await expect(page.getByLabel("Simulate memory pressure")).not.toBeChecked();
  await page.getByRole("button", { name: "Default example" }).click();
  await expect(page.getByLabel("Simulate memory pressure")).toBeChecked();
});
