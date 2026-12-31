import { expect, test } from "@playwright/test";

test("batch coalescing gates probes, buffers projected matches and flushes the tail", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  await page.getByRole("tab", { name: "CollectLeft" }).press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Partitioned" })).toBeFocused();
  await page.getByLabel("Input data").selectOption("stations");
  await expect(page.getByRole("tab", { name: "Partitioned" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(
    page.getByRole("button", { name: "DataFusion replay" }),
  ).toHaveCount(0);
  await page.getByText("Equivalent SQL").click();
  await expect(page.locator(".join-preview code")).toContainText(
    "SELECT hour, name",
  );
  await page.getByText("Equivalent SQL").click();
  const slider = page.getByRole("slider");
  const first = page.locator('[data-join-probe="0"]');
  const second = page.locator('[data-join-probe="1"]');
  const build = page.locator('[data-join-table="0"]');
  const output = page.locator('[data-output-lane="0"]');
  const dialog = page.getByRole("dialog");
  await slider.fill("2");
  await expect(build).toContainText("Indexing keys");
  await expect(build).not.toContainText("1 → B1.1");
  await expect(first).toContainText("0 probed");
  await page.getByRole("button", { name: "Next event" }).click();
  await expect(build).toContainText("1 → B1.1");
  await expect(build.locator("[data-matched-build]")).toHaveCount(2);
  await build.press("Enter");
  await expect(dialog).toContainText("Logical hash index");
  await expect(dialog).toContainText("Park");
  await page.keyboard.press("Escape");
  await expect(first).toContainText("Buffered · 2 / 4");
  await expect(first).toContainText("9 Park · 9 Pier");
  await expect(second).toContainText("waiting for build");
  await expect(output).toContainText("Output P0 · 0 rows");
  await expect(page.locator("[data-join-emitting]")).toHaveCount(0);
  await first.press("Enter");
  await expect(
    dialog.getByRole("table").first().getByRole("columnheader"),
  ).toHaveText(["id", "hour", "name", "source IDs"]);
  await expect(dialog).toContainText("B1.1, R1.1");
  await page.keyboard.press("Escape");
  await slider.fill("5");
  await expect(output).toContainText("Output P0 · 4 rows");
  await expect(page.getByTestId("join-output")).toHaveText("4");
  await expect(page.getByTestId("join-probed")).toHaveText("4");
  await expect(page.locator('[data-join-table="1"]')).toContainText(
    "Collecting rows",
  );
  await expect(second).toContainText("No lookup yet");
  await page.getByRole("button", { name: "Joined rows" }).click();
  await expect(dialog).toContainText("Park");
  await page.keyboard.press("Escape");
  await slider.fill("7");
  await expect(first).toContainText("no match");
  await expect(second).toContainText("Buffered · 2 / 4");
  await slider.fill("11");
  await expect(first).toContainText("probe EOF");
  await expect(output).toContainText("Output P0 · 5 rows");
  await expect(output).toContainText("2 batches");
  await expect(page.getByTestId("join-output")).toHaveText("9");
  await page.getByRole("button", { name: "Compact view" }).click();
  await expect(page.locator(".operator-result-card")).toContainText("Pier");
  await page.getByRole("button", { name: "Detailed view" }).click();
  await slider.fill("3");
  await expect(first).toContainText("Buffered · 2 / 4");
  await page.getByRole("checkbox", { name: "Project hour, name" }).uncheck();
  await expect(slider).toHaveValue("0");
  await page.getByLabel("Probe partitions").selectOption("1");
  await page.getByLabel("Output batch target").selectOption("2");
  await slider.fill("3");
  await expect(second).toHaveCount(0);
  await page.getByRole("button", { name: "Inspect output P0 batch" }).click();
  await expect(dialog.getByRole("columnheader")).toHaveText([
    "id",
    "station",
    "name",
    "ref",
    "hour",
    "source IDs",
  ]);
  await page.keyboard.press("Escape");
  await page.getByLabel("Input data").selectOption("keys");
  await expect(page.getByLabel("Join type")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "DataFusion replay" }),
  ).toHaveCount(0);
});

test("batch coalescing moves whole batches and keeps waiting probes upstream", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/?lesson=hash-join-exec&example=stations");
  const slider = page.getByRole("slider");
  const first = page.getByRole("button", { name: "Inspect probe P0 R1" });
  const second = page.getByRole("button", { name: "Inspect probe P1 R5" });
  const queued = await second.getAttribute("transform");
  await first.press("Space");
  await expect(page.getByRole("dialog").locator("tbody tr")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await slider.fill("2.8");
  await expect(page.locator('[data-join-input="probe"]')).toContainText(
    "Pull R1",
  );
  await slider.fill("3");
  await expect(first).toHaveCount(0);
  await expect(page.locator("[data-probe-moving]")).toHaveCount(1);
  await slider.fill("5");
  await expect(second).toHaveAttribute("transform", queued!);
  await expect(page.locator("[data-join-emitting]")).toHaveAttribute(
    "data-rows",
    "4",
  );
  await page
    .getByRole("button", { name: "Inspect all rows from output P0" })
    .click();
  await expect(page.getByRole("dialog").locator("tbody tr")).toHaveCount(4);
});

test("default comparison names the grouping key and shows the supplied input columns in order", async ({
  page,
}) => {
  await page.goto("/?lesson=aggregate-exec");
  await expect(page.getByLabel("Group by")).toHaveValue("stations");
  const cards = page.locator(".aggregate-grid .run-card");
  const inputs = [
    "Unordered Input",
    "Sorted Input",
    "Fully Clustered Input",
    "Partially Clustered Input",
  ];
  const controls = page.getByRole("group", { name: "Comparison view" });
  await expect(controls.getByRole("button")).toHaveText([
    "Compare Inputs",
    ...inputs,
  ]);
  await expect(cards.locator(".aggregate-heading")).toHaveText(inputs);
  await expect(cards.locator(".aggregate-order-rule")).toHaveText([
    "No ordering guarantee",
    "Sorted by (stationID, time)",
    "Clustered by (stationID, time)",
    "Clustered by stationID only",
  ]);
  await expect(page.locator(".aggregate-schema > span")).toHaveText([
    "Execution mode: Single (one input partition)",
    "Group by: stationID, time",
    "Aggregation: COUNT(*)",
  ]);
  await expect(cards.getByText("Mode: Single", { exact: true })).toHaveCount(4);
  await expect(cards.getByText("COUNT(*)", { exact: true })).toHaveCount(4);
  await expect(
    cards.getByText("GROUP BY (stationID, time)", { exact: true }),
  ).toHaveCount(4);
  for (const [index, expected] of [
    [
      ["1", "09:00"],
      ["2", "09:00"],
      ["3", "10:00"],
    ],
    [
      ["1", "09:00"],
      ["1", "09:00"],
      ["1", "10:00"],
    ],
    [
      ["2", "08:00"],
      ["2", "08:00"],
      ["3", "10:00"],
    ],
    [
      ["1", "09:00"],
      ["1", "10:00"],
      ["1", "09:00"],
    ],
  ].entries()) {
    const card = cards.nth(index);
    await expect(card.locator("[data-input-columns] tspan")).toHaveText([
      "stationID",
      "time",
    ]);
    await expect(
      card.locator("[data-input-batch]").first().locator("[data-row-id] tspan"),
    ).toHaveText(expected.flat());
  }
  await page.getByRole("slider").fill("6.9");
  const partial = cards.nth(3);
  await expect(partial.locator("[data-output-columns] tspan")).toHaveText([
    "stationID",
    "time",
    "count",
  ]);
  await expect(
    partial.locator("[data-output-batch] [data-row-id] tspan"),
  ).toHaveText(["1", "09:00", "2", "1", "10:00", "2", "1", "11:00", "1"]);
});

test("hour groups remain inspectable until a station boundary or local EOF", async ({
  page,
}) => {
  await page.goto("/?lesson=aggregate-exec");
  await expect(
    page
      .getByRole("group", { name: "Aggregation examples" })
      .getByRole("button"),
  ).toHaveCount(3);
  await page
    .getByRole("button", { name: "Partially Clustered Input", exact: true })
    .click();
  await expect(page.getByLabel("Group by")).toHaveValue("stations");
  const slider = page.getByRole("slider");
  await page.getByRole("button", { name: "Next event" }).click();
  const card = page.getByTestId("aggregate-partially-clustered");
  const first = card.locator('[data-state-partition="0"]');
  await expect(first).toContainText("Station 1 · 2 open");
  await first
    .getByRole("button", { name: /Inspect group \(1, 09:00\)/ })
    .press("Space");
  await expect(page.getByRole("dialog")).toContainText("P0-B1.1, P0-B1.3");
  await page.keyboard.press("Escape");
  await slider.fill("4");
  await expect(first).toContainText("3 open");
  await expect(card).toContainText("First output: waiting");
  await expect(card.getByTestId("rows-emitted")).toHaveText("0");
  await slider.fill("6");
  await expect(first).toContainText("Station 2 · 2 open");
  await expect(first).toContainText("Station 1 closed · 3 counts");
  await expect(card).toContainText("First output: after 7 rows");
  await expect(card.getByTestId("rows-emitted")).toHaveText("3");
  await page
    .getByRole("button", { name: "SinglePartitioned", exact: true })
    .click();
  await expect(page.getByTestId("aggregate-operator")).toHaveCount(4);
  await expect(page.locator(".aggregate-schema")).toContainText(
    "SinglePartitioned (2 disjoint input partitions)",
  );
  await page
    .getByRole("button", { name: "Partially Clustered Input", exact: true })
    .click();
  await expect(
    card.getByText("Mode: SinglePartitioned", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("Output batch target").selectOption("2");
  await expect(slider).toHaveValue("0");
  await slider.fill("6");
  await expect(card).toContainText("2 batches · 3 rows");
  await page.getByRole("button", { name: "Inspect data ↗" }).click();
  const history = page
    .getByRole("dialog")
    .locator("section")
    .filter({
      has: page.getByRole("heading", {
        name: "Partially Clustered Input",
        exact: true,
      }),
    })
    .locator("details")
    .first();
  await history.locator("summary").click();
  await expect(history.locator("p")).toHaveCount(2);
  await expect(history).toContainText(
    "6u · station change: (1, 09:00) · 2 ← P0-B1.1, P0-B1.3",
  );
  await page.keyboard.press("Escape");
  await slider.fill("10");
  await expect(first).toContainText("Input complete");
  await expect(card.locator('[data-state-partition="1"]')).toContainText(
    "Station 6 · 2 open",
  );
  await slider.fill("4");
  await expect(first).toContainText("3 open");
  await expect(card).toContainText("First output: waiting");
  await page.getByRole("button", { name: "Single", exact: true }).click();
  await expect(page.getByTestId("aggregate-unordered")).toBeVisible();
});

test("station comparison shows different completion boundaries and the same final counts", async ({
  page,
}) => {
  await page.goto("/?lesson=aggregate-exec");
  await page.getByLabel("Group by").selectOption("letters");
  await page.getByLabel("Function", { exact: true }).selectOption("MAX");
  await page.getByLabel("Group by").selectOption("stations");
  await expect(page.getByLabel("Function", { exact: true })).toHaveValue(
    "COUNT",
  );
  const slider = page.getByRole("slider");
  await slider.fill("4");
  await expect(page.getByTestId("active-groups")).toHaveText([
    "5",
    "1",
    "1",
    "3",
  ]);
  await expect(page.getByTestId("rows-emitted")).toHaveText([
    "0",
    "2",
    "3",
    "0",
  ]);
  await slider.fill("10");
  await expect(page.getByTestId("rows-emitted")).toHaveText([
    "7",
    "7",
    "7",
    "7",
  ]);
  await expect(page.locator(".aggregate-first-output")).toHaveText(
    [10, 3, 3, 7].map((n) => `First output: after ${n} rows`),
  );
  for (const result of await page
    .getByTestId("aggregate-results")
    .locator("p")
    .allTextContents())
    expect(result.split(/\s+\/\s+/).sort()).toEqual([
      "(1, 09:00) · 2",
      "(1, 10:00) · 2",
      "(1, 11:00) · 1",
      "(2, 08:00) · 2",
      "(2, 09:00) · 1",
      "(3, 09:00) · 1",
      "(3, 10:00) · 1",
    ]);
  await page.getByLabel("Group by").selectOption("letters");
  await expect(page.getByLabel("Function", { exact: true })).toHaveValue("MAX");
  await expect(page.getByTestId("aggregate-operator")).toHaveCount(3);
});

for (const lesson of ["hash-join-exec", "aggregate-exec"]) {
  test(`${lesson} station link plays on narrow screens and stays contained`, async ({
    page,
  }) => {
    await page.emulateMedia({
      colorScheme: lesson === "hash-join-exec" ? "dark" : "light",
      reducedMotion: "no-preference",
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/?lesson=${lesson}&example=stations`);
    await expect(
      page.locator(
        lesson === "hash-join-exec" ? ".hashjoin-flow" : ".station-comparison",
      ),
    ).toBeVisible();
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await expect(page.getByRole("slider")).not.toHaveValue("0");
    await page.getByRole("button", { name: "Pause" }).click();
    await page.getByRole("slider").fill("6.5");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.getByRole("button", { name: "Inspect data ↗" }).click();
    await expect(page.getByRole("dialog")).toContainText("Recent events");
  });
}
