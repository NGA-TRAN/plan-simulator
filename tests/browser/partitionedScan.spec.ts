import { test, expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
async function open(page: Page) {
  await page.goto("/");
  await page
    .getByRole("button", { name: "File partitioning & order", exact: true })
    .click();
}
async function inspectFile(page: Page, partition: number, file: number) {
  await page.getByRole("button", { name: "Inspect data" }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByText(new RegExp(`^Partition ${partition} · (range|hash) keys$`))
    .click();
  const details = dialog.locator(`[data-file-details="${file}"]`);
  await details.locator("summary").focus();
  await page.keyboard.press("Enter");
  return details;
}
test("custom file and batch counts apply to both scans, filtering and the inspector", async ({
  page,
}) => {
  await open(page);
  const files = page.getByLabel("Files per partition", { exact: true });
  const batches = page.getByLabel("Input batches per file", { exact: true });
  const apply = page.getByRole("button", { name: "Apply", exact: true });
  const slider = page.getByRole("slider", { name: "Simulation time" });
  await expect(files).toHaveValue("6");
  await expect(batches).toHaveValue("2");
  await slider.fill("3.2");
  await files.fill("5");
  await batches.fill("3");
  await page.getByLabel("Filter while reading").check();
  await apply.click();
  await expect(page.getByTestId("time")).toContainText("0.0");
  await expect(
    page.getByRole("button", { name: "P1 · keys 20–39" }),
  ).toBeVisible();
  await slider.fill((await slider.getAttribute("max"))!);
  for (const order of ["sorted", "unordered"]) {
    const card = page.getByTestId(`partition-scan-${order}`);
    await expect(card.getByTestId("partition-scan-files")).toHaveText("10/10");
    await expect(card.getByTestId("partition-scan-batches")).toHaveText("10");
    await expect(card.getByTestId("partition-scan-rows")).toHaveText("450");
  }
  const details = await inspectFile(page, 0, 1);
  await expect(details).toContainText("Each file has 150 rows");
  await expect(
    details.locator("table").first().locator("tbody tr"),
  ).toHaveCount(3);
  await expect(details.locator("table").last()).toContainText("45");
  await page.keyboard.press("Escape");
  await page.getByLabel("Partitioning", { exact: true }).selectOption("hash");
  await page.getByLabel("Partitions per scan").selectOption("4");
  await page.getByLabel("Filter while reading").uncheck();
  await files.fill("9");
  await batches.fill("8");
  await apply.click();
  await expect(page.getByTestId("time")).toContainText("0.0");
  await expect(
    page.getByRole("button", { name: "P0 · 0, 4, …, 140" }),
  ).toBeVisible();
  await slider.fill("48.1");
  const shade = await page
    .getByTestId("partition-scan-sorted")
    .getByTestId("queue-0")
    .locator('[data-file-id="9"] rect')
    .getAttribute("fill");
  expect(shade).toBe("hsl(214 56% 33%)");
  await slider.fill((await slider.getAttribute("max"))!);
  await expect(
    page
      .getByTestId("partition-scan-sorted")
      .getByTestId("partition-scan-batches"),
  ).toHaveText("288");
  await expect(
    page
      .getByTestId("partition-scan-sorted")
      .getByTestId("partition-scan-rows"),
  ).toHaveText("14,400");
  for (const [field, value] of [
    [files, ""],
    [files, "0"],
    [files, "101"],
    [files, "1.5"],
    [batches, "9"],
  ] as const) {
    await files.fill("9");
    await batches.fill("8");
    await field.fill(value);
    await apply.click();
    expect(
      await field.evaluate((el: HTMLInputElement) => el.validity.valid),
    ).toBe(false);
    await expect(
      page
        .getByTestId("partition-scan-sorted")
        .getByTestId("partition-scan-files"),
    ).toHaveText("36/36");
  }
  await page.getByRole("button", { name: "Default example" }).click();
  await expect(files).toHaveValue("6");
  await expect(batches).toHaveValue("2");
  await files.fill("1");
  await batches.fill("1");
  await page.getByLabel("Filter while reading").check();
  await page.getByLabel("Rows kept (%)").fill("1");
  await apply.click();
  await expect(
    page.getByText(
      "One file per partition. Both scans use the same file order.",
    ),
  ).toBeVisible();
  await expect(page.getByLabel("Sorted input", { exact: true })).toHaveCount(2);
  await expect(page.getByLabel("Empty output", { exact: true })).toHaveCount(2);
  await slider.fill((await slider.getAttribute("max"))!);
  await expect(
    page
      .getByTestId("partition-scan-sorted")
      .getByTestId("partition-scan-files"),
  ).toHaveText("2/2");
  await expect(
    page
      .getByTestId("partition-scan-sorted")
      .getByTestId("partition-scan-rows"),
  ).toHaveText("0");
});
test("partitioned scans keep identical files but show mixed and increasing shades", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await open(page);
  const sorted = page.getByTestId("partition-scan-sorted");
  const unordered = page.getByTestId("partition-scan-unordered");
  for (const card of [sorted, unordered]) {
    const order = card === sorted ? "Sorted" : "Unsorted";
    for (const stage of ["input", "output"]) {
      const label = card.getByLabel(`${order} ${stage}`, { exact: true });
      await expect(label.locator("tspan")).toHaveText([order, stage]);
    }
  }
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await expect(sorted.locator(".partition-lane")).toHaveCount(2);
  await expect(
    page.getByText("File read order →", { exact: true }),
  ).toHaveCount(2);
  await expect(
    page.getByText("Files · read in order ↑", { exact: true }),
  ).toHaveCount(0);
  const queue = (card: Locator) =>
    card.getByTestId("queue-0").locator("[data-file-id]");
  const files = (card: Locator) =>
    queue(card).evaluateAll((es) =>
      es.map((e) => Number(e.getAttribute("data-file-id"))),
    );
  const colors = (card: Locator) =>
    queue(card).evaluateAll((es) =>
      es.map((e) => ({
        file: Number(e.getAttribute("data-file-id")),
        color: e.querySelector("rect")!.getAttribute("fill"),
      })),
    );
  expect(await files(sorted)).toEqual([1, 2, 3, 4, 5, 6]);
  expect(await files(unordered)).toEqual([1, 5, 2, 6, 3, 4]);
  const order = (card: Locator) =>
    card.locator('.partition-order-row[data-partition="0"]');
  await expect(order(sorted).getByRole("button")).toHaveText([
    "F1",
    "F2",
    "F3",
    "F4",
    "F5",
    "F6",
  ]);
  await expect(order(unordered).getByRole("button")).toHaveText([
    "F1",
    "F5",
    "F2",
    "F6",
    "F3",
    "F4",
  ]);
  await expect(order(sorted).locator('[data-read="true"]')).toHaveCount(0);
  await order(sorted)
    .getByRole("button", { name: "Inspect sorted file F3", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toContainText("File F3 · P0");
  await expect(page.getByRole("dialog")).toContainText(
    "Each file has 100 rows",
  );
  await page.keyboard.press("Escape");
  const sortedColors = await colors(sorted);
  const unorderedColors = await colors(unordered);
  await page.getByRole("slider", { name: "Simulation time" }).fill("4.1");
  expect(await files(sorted)).toEqual([3, 4, 5, 6]);
  await expect(order(sorted).locator('[data-read="true"]')).toHaveText([
    "F1",
    "F2",
  ]);
  await expect(order(unordered).locator('[data-read="true"]')).toHaveText([
    "F1",
    "F5",
  ]);
  expect(await files(unordered)).toEqual([2, 6, 3, 4]);
  const byFile = new Map(
    [...sortedColors, ...(await colors(sorted))].map(({ file, color }) => [
      file,
      color,
    ]),
  );
  for (const { file, color } of [
    ...unorderedColors,
    ...(await colors(unordered)),
  ]) {
    expect(color).toEqual(byFile.get(file));
  }
  await page.getByRole("slider", { name: "Simulation time" }).fill("3.2");
  for (const card of [sorted, unordered]) {
    await expect(card.getByTestId("partition-scan-batches")).toHaveText("6");
    const id = card === sorted ? 2 : 5;
    const output = card.locator(
      `[data-batch-id="F${id}-B1"] [data-batch-frame]`,
    );
    const file = card
      .getByTestId("queue-0")
      .locator(`[data-file-id="${id}"] rect`);
    expect(await output.locator("..").getAttribute("data-data-color")).toEqual(
      await file.getAttribute("fill"),
    );
  }
  expect(errors).toEqual([]);
});
test("hash with four partitions preserves totals and exposes exact disjoint keys", async ({
  page,
}) => {
  await open(page);
  await page.getByLabel("Partitioning", { exact: true }).selectOption("hash");
  await page.getByLabel("Partitions per scan").selectOption("4");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  for (const order of ["unordered", "sorted"])
    await expect(
      page.getByTestId(`partition-scan-${order}`).locator(".partition-lane"),
    ).toHaveCount(4);
  await page.getByRole("slider", { name: "Simulation time" }).fill("3.2");
  await inspectFile(page, 1, 7);
  await expect(page.getByRole("dialog")).toContainText("keys 1, 5, 9, 13");
  await page.keyboard.press("Escape");
  const s = page.getByRole("slider", { name: "Simulation time" });
  await s.fill((await s.getAttribute("max"))!);
  for (const order of ["unordered", "sorted"]) {
    const card = page.getByTestId(`partition-scan-${order}`);
    await expect(card.getByTestId("partition-scan-files")).toHaveText("24/24");
    await expect(card.getByTestId("partition-scan-batches")).toHaveText("48");
  }
  await page.getByRole("button", { name: "How to read this" }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "The scan does not sort",
  );
  await expect(page.getByRole("dialog")).toContainText(
    "key sets remain disjoint",
  );
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Inspect data" }).click();
  await page.getByText("Partition 0 · hash keys", { exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("0, 4, 8, 12");
  await expect(
    page
      .getByRole("dialog")
      .getByRole("heading", { name: "Sorted: low to high" }),
  ).toBeVisible();
});
test("file queues and batches move with the same color; switching scan examples stops playback", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await open(page);
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  const slider = page.getByRole("slider", { name: "Simulation time" });
  await slider.fill("0.2");
  const file = page
    .getByTestId("partition-scan-sorted")
    .getByTestId("queue-0")
    .locator('[data-file-id="1"]');
  const before = (await file.boundingBox())!;
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(400);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const after = (await file.boundingBox())!;
  expect(after.y).toBeLessThan(before.y);
  await page.clock.runFor(300);
  expect(await file.boundingBox()).toEqual(after);
  await slider.fill("1.1");
  const card = page.getByTestId("partition-scan-sorted");
  const box = (await card.getByTestId("operator-box").boundingBox())!;
  const output = (await card
    .locator('[data-batch-id="F1-B1"] [data-batch-frame]')
    .boundingBox())!;
  expect(output.y).toBeLessThan(box.y);
  expect(output.y + output.height).toBeGreaterThan(box.y);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page
    .getByRole("button", { name: "Parallel file scans", exact: true })
    .click();
  await page.clock.runFor(300);
  await expect(page.getByTestId("time")).toContainText("0 u");
  await expect(page.getByTestId("run-4")).toBeVisible();
  await expect(page.getByTestId("partition-scan-sorted")).toHaveCount(0);
});
test("mobile stacks comparisons and keeps four partition streams readable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.getByLabel("Partitions per scan").selectOption("4");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const a = (await page.getByTestId("partition-scan-unordered").boundingBox())!;
  const b = (await page.getByTestId("partition-scan-sorted").boundingBox())!;
  expect(b.y).toBeGreaterThan(a.y + a.height);
  await page.getByRole("slider", { name: "Simulation time" }).fill("3.2");
  await page.getByLabel("Files per partition", { exact: true }).fill("100");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  const row = page
    .getByTestId("partition-scan-sorted")
    .locator('.partition-order-row[data-partition="0"]');
  await expect(row.getByRole("button")).toHaveCount(100);
  await row
    .getByRole("button", { name: "Inspect sorted file F100", exact: true })
    .scrollIntoViewIfNeeded();
  await row
    .getByRole("button", { name: "Inspect sorted file F100", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toContainText("File F100 · P0");
  await page.keyboard.press("Escape");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("partitioned filtering applies to both orders and exposes retained keys and partial batches", async ({
  page,
}) => {
  await open(page);
  await expect(page.getByLabel("Rows kept (%)")).toHaveCount(0);
  await page.getByLabel("Filter while reading").check();
  await expect(page.getByLabel("Rows kept (%)")).toHaveValue("30");
  await expect(page.getByTestId("filter-badge")).toHaveCount(0);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByTestId("time")).toContainText("0.0");
  const slider = page.getByRole("slider", { name: "Simulation time" });
  for (const order of ["unordered", "sorted"]) {
    const card = page.getByTestId(`partition-scan-${order}`);
    await expect(card.getByTestId("filter-badge")).toHaveText(
      "Filter · keep 30%",
    );
    await expect(card.getByTestId("partitioning-badge")).toHaveText(
      "Range partitioned",
    );
  }
  await slider.fill((await slider.getAttribute("max"))!);
  for (const order of ["unordered", "sorted"]) {
    const card = page.getByTestId(`partition-scan-${order}`);
    await expect(card.getByTestId("partition-scan-files")).toHaveText("12/12");
    await expect(card.getByTestId("partition-scan-batches")).toHaveText("12");
    await expect(card.getByTestId("partition-scan-rows")).toHaveText("360");
  }
  const details = await inspectFile(page, 0, 1);
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Output after filtering · keep 30%");
  await expect(details.locator("table").last()).toContainText(
    "0 × 7, 1 × 8, 2 × 7, 3 × 8",
  );
  await page.keyboard.press("Escape");
  await page.getByLabel("Rows kept (%)").fill("75");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByTestId("time")).toContainText("0.0");
  const card = page.getByTestId("partition-scan-sorted");
  const fileColor = await card
    .getByTestId("queue-0")
    .locator('[data-file-id="1"] rect')
    .getAttribute("fill");
  await slider.fill("2.1");
  const full = card.locator('[data-batch-id="F1-B1"] [data-batch-frame]');
  const tail = card.locator('[data-batch-id="F1-B2"] [data-batch-frame]');
  expect(Number(await tail.getAttribute("height"))).toBeLessThan(
    Number(await full.getAttribute("height")),
  );
  expect(await tail.getAttribute("fill")).toEqual(
    await full.getAttribute("fill"),
  );
  expect(await full.locator("..").getAttribute("data-data-color")).toEqual(
    fileColor,
  );
  await slider.fill((await slider.getAttribute("max"))!);
  await expect(card.getByTestId("partition-scan-batches")).toHaveText("24");
  await expect(card.getByTestId("partition-scan-rows")).toHaveText("900");
});

test("hash filtering supports zero retention on mobile and defaults clear the filter", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.getByLabel("Partitioning", { exact: true }).selectOption("hash");
  await page.getByLabel("Partitions per scan").selectOption("4");
  await page.getByLabel("Filter while reading").check();
  await page.getByLabel("Rows kept (%)").fill("0");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByTestId("time")).toContainText("0.0");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const slider = page.getByRole("slider", { name: "Simulation time" });
  await slider.fill((await slider.getAttribute("max"))!);
  for (const order of ["unordered", "sorted"]) {
    const card = page.getByTestId(`partition-scan-${order}`);
    await expect(card.getByTestId("partition-scan-files")).toHaveText("24/24");
    await expect(card.getByTestId("partition-scan-batches")).toHaveText("0");
    await expect(card.getByTestId("partition-scan-rows")).toHaveText("0");
    await expect(
      card.getByLabel("Empty output", { exact: true }),
    ).toBeVisible();
    await expect(card.getByTestId("partitioning-badge")).toHaveText(
      "Hash partitioned",
    );
  }
  await inspectFile(page, 0, 1);
  await expect(page.getByRole("dialog")).toContainText(
    "No rows kept; no output batches.",
  );
  await page.keyboard.press("Escape");
  await page.getByLabel("Filter while reading").uncheck();
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByTestId("time")).toContainText("0.0");
  await expect(page.getByTestId("filter-badge")).toHaveCount(0);
  await slider.fill((await slider.getAttribute("max"))!);
  await expect(
    page
      .getByTestId("partition-scan-sorted")
      .getByTestId("partition-scan-rows"),
  ).toHaveText("2,400");
  await page.getByRole("button", { name: "Default example" }).click();
  await expect(page.getByLabel("Partitioning", { exact: true })).toHaveValue(
    "range",
  );
  await expect(page.getByLabel("Partitions per scan")).toHaveValue("2");
  await expect(page.getByLabel("Filter while reading")).not.toBeChecked();
  await page.getByLabel("Filter while reading").check();
  await expect(page.getByLabel("Rows kept (%)")).toHaveValue("30");
});

test("one and twenty percent keep visible output in both partition schemes and file orders", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page);
  await page.getByLabel("Filter while reading").check();
  for (const [scheme, partitions] of [
    ["range", 2],
    ["hash", 4],
  ] as const) {
    await page.getByLabel("Partitioning", { exact: true }).selectOption(scheme);
    await page
      .getByLabel("Partitions per scan")
      .selectOption(String(partitions));
    for (const percent of [1, 20]) {
      await page.getByLabel("Rows kept (%)").fill(String(percent));
      await page.getByRole("button", { name: "Apply", exact: true }).click();
      await expect(page.getByTestId("time")).toContainText("0.0");
      const slider = page.getByRole("slider", { name: "Simulation time" });
      await slider.fill("2.2");
      for (const order of ["unordered", "sorted"]) {
        const card = page.getByTestId(`partition-scan-${order}`);
        await expect(card.getByTestId("partition-scan-batches")).toHaveText(
          String(partitions),
        );
        await expect(card.getByTestId("partition-scan-rows")).toHaveText(
          String(partitions * percent),
        );
        const batch = card.locator('[data-batch-id="F1-B1"]');
        await expect(batch.locator("title")).toHaveText(
          `F1, batch 1: ${percent} rows`,
        );
        await expect(batch.locator("[data-batch-frame]")).toBeVisible();
        expect(
          (await batch.locator("[data-batch-frame]").boundingBox())!.height,
        ).toBeGreaterThan(0);
      }
      await slider.fill((await slider.getAttribute("max"))!);
      for (const order of ["unordered", "sorted"]) {
        const card = page.getByTestId(`partition-scan-${order}`);
        await expect(card.getByTestId("partition-scan-rows")).toHaveText(
          (partitions * 6 * percent).toLocaleString("en-US"),
        );
        await expect(card.getByTestId("partition-scan-files")).toHaveText(
          `${partitions * 6}/${partitions * 6}`,
        );
      }
      const details = await inspectFile(page, 0, 1);
      const output = details.locator("table").last();
      const keyStep = scheme === "hash" ? partitions : 1;
      await expect(output).toContainText(
        percent === 1
          ? String(3 * keyStep)
          : [0, 1, 2, 3].map((key) => `${key * keyStep} × 5`).join(", "),
      );
      await expect(output.locator("tbody tr td").nth(1)).toHaveText(
        String(percent),
      );
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).not.toBeVisible();
    }
  }
});
