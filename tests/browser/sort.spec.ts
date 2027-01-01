import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";

async function seek(page: Page, time: string) {
  await page.getByRole("slider", { name: "Simulation time" }).fill(time);
}
async function finish(page: Page) {
  const slider = page.getByRole("slider", { name: "Simulation time" });
  await slider.fill((await slider.getAttribute("max"))!);
}
const chipKeys = (page: Page) =>
  page.locator("[data-sort-chip] [data-sort-key]").allTextContents();

async function partitions(page: Page, count: string) {
  await page.getByLabel("Partitions", { exact: true }).selectOption(count);
}

test("declared order switches from buffering to forwarding and a local limit", async ({
  page,
}) => {
  await page.goto("/?lesson=sort-exec");
  const order = page.getByLabel("Input order", { exact: true });
  const card = page.getByTestId("sort-lesson");
  const p0 = page.getByRole("group", { name: "Partition 0" });
  await seek(page, "4");
  await expect(p0.getByTestId("sort-peak")).toHaveText("Peak: 8 rows");
  await order.selectOption("sorted");
  await expect(card).toContainText("Pass-through");
  await expect(page.getByTestId("sort-buffer")).toHaveCount(0);
  await expect(
    p0.locator("[data-flow-input]").first().locator("[data-sort-key]"),
  ).toHaveText(["3", "3", "4", "5"]);
  await seek(page, "2");
  await expect(page.getByTestId("sort-row-count")).toHaveText("8");
  await expect(page.getByTestId("sort-buffered-count")).toHaveText("0");
  await expect(p0.locator("[data-flow-output] [data-sort-key]")).toHaveText([
    "3",
    "3",
    "4",
    "5",
  ]);
  await page.getByLabel("Fetch", { exact: true }).selectOption("3");
  await finish(page);
  await expect(card).toContainText("Limit only");
  await expect(p0).toContainText("B1 → 3 of 4 rows");
  await expect(p0).toContainText("1 batch not requested");
  await expect(p0).not.toContainText("End of input");
  await expect(page.getByTestId("sort-row-count")).toHaveText("6");
  await seek(page, "0");
  await expect(card).not.toContainText("Fetch reached");
  await expect(page.getByTestId("sort-row-count")).toHaveText("0");
  await order.selectOption("unordered");
  await finish(page);
  await expect(card).toContainText("TopK · K = 3");
  await expect(p0.getByTestId("sort-peak")).toHaveText("Peak: 3 candidates");
  await expect(page.getByTestId("sort-row-count")).toHaveText("5");
});

test("live TopK edits preserve focus, ignore invalid drafts and restart paused", async ({
  page,
}) => {
  await page.goto("/?lesson=sort-exec");
  const fetch = page.getByLabel("Fetch", { exact: true });
  await fetch.selectOption("custom");
  await expect(
    page.getByRole("button", { name: "Apply", exact: true }),
  ).toHaveCount(0);
  const rows = page.getByLabel("Rows to fetch");
  await seek(page, "2");
  for (const draft of ["", "0", "25", "1.5"]) {
    await rows.fill(draft);
    await expect(rows).toHaveValue(draft);
    await expect(
      page.getByRole("slider", { name: "Simulation time" }),
    ).toHaveValue("2");
    await expect(page.getByTestId("sort-lesson")).toContainText("TopK · K = 3");
  }
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await rows.fill("7");
  await expect(rows).toBeFocused();
  await expect(page.getByTestId("sort-lesson")).toContainText("TopK · K = 7");
  await expect(page.getByTestId("operator-status")).toHaveText("Ready");
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Default example" }).click();
  await expect(rows).toHaveCount(0);
  await expect(fetch).toHaveValue("all");
});

test("one SortExec holds two independent vertical buffers and returns locally sorted rows", async ({
  page,
}) => {
  await page.goto("/?lesson=sort-exec");
  await expect(page.getByLabel("Partitions", { exact: true })).toHaveValue("2");
  await expect(page.getByTestId("flow-operator")).toHaveCount(1);
  await expect(page.getByTestId("sort-buffer")).toHaveCount(2);
  const p0 = page.getByRole("group", { name: "Partition 0" });
  const p1 = page.getByRole("group", { name: "Partition 1" });
  const input = p1.locator("[data-flow-input]");
  const inputX = (await input.boundingBox())!.x;
  const color = await input
    .locator("[data-data-color]")
    .getAttribute("data-data-color");
  await seek(page, "2");
  const chips = p1.locator("[data-sort-chip]");
  const first = (await chips.first().boundingBox())!;
  const second = (await chips.nth(1).boundingBox())!;
  expect(first.x).toBe(second.x);
  expect(first.y + first.height).toBeLessThan(second.y);
  await seek(page, "3.9");
  await expect(p1.getByTestId("sort-caption")).toContainText("Sorted");
  await expect(page.locator("[data-flow-output]")).toHaveCount(0);
  expect((await p1.locator('[data-sort-chip="h"]').boundingBox())!.y).toBe(
    second.y,
  );
  await seek(page, "4");
  await expect(p0.getByTestId("sort-caption")).toContainText(
    "Buffering · 8 held",
  );
  await expect(p0.locator("[data-flow-output]")).toHaveCount(0);
  await expect(chips).toHaveCount(0);
  const output = p1.locator("[data-flow-output]");
  expect((await output.boundingBox())!.x).toBe(inputX);
  await expect(output.locator("[data-data-color]")).toHaveAttribute(
    "data-data-color",
    color!,
  );
  await expect(output.locator("[data-sort-key]")).toHaveText([
    "1",
    "2",
    "5",
    "9",
  ]);
  await output.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("tbody tr td:last-child")).toHaveText([
    "B2",
    "B2",
    "B2",
    "B2",
  ]);
  await page.keyboard.press("Escape");
  await finish(page);
  await page.getByRole("button", { name: "Sorted rows" }).click();
  const tables = dialog.locator("table");
  await expect(tables).toHaveCount(2);
  await expect(tables.first().locator("tbody tr td:first-child")).toHaveText([
    "3",
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
    "NULL",
  ]);
  await expect(tables.last().locator("tbody tr td:first-child")).toHaveText([
    "1",
    "2",
    "5",
    "9",
  ]);
  await page.keyboard.press("Escape");
  await seek(page, "0");
  await expect(
    page.locator("[data-sort-chip], [data-flow-output]"),
  ).toHaveCount(0);
  await expect(input).toBeVisible();
});

test("empty lanes, reduced motion and local scrolling keep four partitions aligned", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?lesson=sort-exec");
  await partitions(page, "4");
  await expect(page.getByTestId("sort-buffer")).toHaveCount(4);
  await page.locator(".sort-shared-heading text").scrollIntoViewIfNeeded();
  const scroller = page.locator(".operator-flow-scroll");
  await scroller.evaluate((e) => {
    e.scrollLeft = e.scrollWidth;
  });
  await expect(page.locator(".sort-shared-heading text")).toBeInViewport();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const empty = page.getByRole("group", { name: "Partition 3" });
  await seek(page, "1.5");
  await expect(empty).toContainText("Empty input");
  await expect(
    empty.locator("[data-flow-input], [data-flow-output], [data-sort-chip]"),
  ).toHaveCount(0);
  const row = page.locator('[data-sort-chip="a"]');
  await seek(page, "3.4");
  const snapped = (await row.boundingBox())!.y;
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect
    .poll(async () => (await row.boundingBox())!.y)
    .toBeLessThan(snapped);
  await seek(page, "3.9");
  expect((await row.boundingBox())!.y).toBe(snapped);
  await finish(page);
  await expect(page.getByTestId("sort-row-count")).toHaveText("12");
  await expect(empty.locator("[data-flow-output]")).toHaveCount(0);
});

test("sort buffers every input batch before returning sorted batches", async ({
  page,
}) => {
  await page.goto("/?lesson=sort-exec");
  await partitions(page, "1");
  await expect(page.getByLabel("Direction")).toHaveValue("asc");
  await expect(page.getByLabel("Input batches")).toHaveValue("3");
  await expect(page.getByLabel("Rows per batch")).toHaveValue("4");
  await expect(
    page.locator("[data-flow-input]").first().locator("[data-sort-key]"),
  ).toHaveText(["7", "3", "NULL", "5"]);

  await seek(page, "4");
  await expect(page.getByTestId("sort-buffered-count")).toHaveText("8");
  await expect(page.getByTestId("sort-row-count")).toHaveText("0");
  expect(await chipKeys(page)).toEqual([
    "7",
    "3",
    "NULL",
    "5",
    "1",
    "5",
    "9",
    "2",
  ]);
  await expect(page.getByTestId("sort-caption")).toContainText(
    "Buffering · 8 held",
  );

  await seek(page, "6");
  await expect(page.getByTestId("sort-row-count")).toHaveText("0");
  await expect(page.locator("[data-flow-output]")).toHaveCount(0);

  await seek(page, "7.9");
  await expect(page.getByTestId("sort-caption")).toContainText("Sorted");
  await expect(page.getByTestId("sort-row-count")).toHaveText("0");

  await seek(page, "8.5");
  await expect(page.locator("[data-flow-output] [data-sort-key]")).toHaveText([
    "1",
    "2",
    "3",
    "3",
  ]);
  await expect(page.getByTestId("sort-row-count")).toHaveText("4");
  await expect(page.getByTestId("sort-buffered-count")).toHaveText("8");

  await finish(page);
  await expect(page.getByTestId("sort-row-count")).toHaveText("12");
  await expect(page.getByTestId("sort-buffered-count")).toHaveText("0");
  await expect(page.getByTestId("operator-status")).toHaveText("Complete");
  await page.getByRole("button", { name: "Sorted rows" }).click();
  const rows = page.getByRole("dialog").locator("tbody tr td:first-child");
  await expect(rows).toHaveText([
    "1",
    "2",
    "3",
    "3",
    "4",
    "5",
    "5",
    "6",
    "7",
    "8",
    "9",
    "NULL",
  ]);
});

test("a 24-row buffer continues in a second column without losing a row", async ({
  page,
}) => {
  await page.goto("/?lesson=sort-exec");
  await page.getByLabel("Input batches").selectOption("6");
  await partitions(page, "1");
  await expect(page.getByTestId("sort-lesson")).toContainText(
    "+4 more upstream",
  );
  await seek(page, "13.9");
  const rows = page.locator("[data-sort-chip]");
  await expect(rows).toHaveCount(24);
  const positions = await rows.evaluateAll((chips) =>
    chips
      .map((chip) => {
        const { x, y } = chip.getBoundingClientRect();
        return {
          x: Math.round(x),
          y: Math.round(y),
          key: chip.querySelector("[data-sort-key]")?.textContent,
        };
      })
      .sort((a, b) => a.x - b.x || a.y - b.y),
  );
  expect(new Set(positions.map((row) => row.x)).size).toBe(2);
  expect(new Set(positions.map((row) => row.y)).size).toBe(12);
  expect(positions.map((row) => row.key)).toEqual(
    ["1", "2", "3", "3", "4", "5", "5", "6", "7", "8", "9", "NULL"].flatMap(
      (key) => [key, key],
    ),
  );
  await finish(page);
  await expect(rows).toHaveCount(0);
  await expect(page.getByTestId("sort-row-count")).toHaveText("24");
});

test("sort settings change direction, batch counts and output chunks", async ({
  page,
}) => {
  await page.goto("/?lesson=sort-exec");
  await page.getByLabel("Direction").selectOption("desc");
  await page.getByLabel("Input batches").selectOption("6");
  await page.getByLabel("Rows per batch").selectOption("2");
  await partitions(page, "1");
  await expect(page.getByTestId("time")).toContainText("0.0");
  await expect(page.getByTestId("sort-lesson")).toContainText(
    "k DESC NULLS FIRST",
  );
  await seek(page, "14.5");
  await expect(page.locator("[data-flow-output] [data-sort-key]")).toHaveText([
    "NULL",
    "9",
  ]);
  await finish(page);
  await expect(page.getByTestId("sort-row-count")).toHaveText("12");
  await page.getByRole("button", { name: "Default example" }).click();
  await expect(page.getByLabel("Direction")).toHaveValue("asc");
  await expect(page.getByLabel("Rows per batch")).toHaveValue("4");
});

test("sort batches open their rows from the keyboard", async ({ page }) => {
  await page.goto("/?lesson=sort-exec");
  await page.locator("[data-flow-input]").first().focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "P0 input batch 1" }),
  ).toBeVisible();
  await expect(dialog.locator("tbody tr td:first-child")).toHaveText([
    "7",
    "3",
    "NULL",
    "5",
  ]);
});

test("TopK decisions are seekable, bounded and separate from recorded returns", async ({
  page,
}) => {
  await page.goto("/?lesson=sort-exec");
  const fetch = page.getByLabel("Fetch", { exact: true });
  await expect(fetch).toHaveValue("all");
  await fetch.selectOption("3");
  await partitions(page, "1");
  const card = page.getByTestId("sort-lesson");
  await expect(card).toContainText("TopK · K = 3");
  await expect(card).toContainText("inferred");
  const detail = page.getByTestId("topk-detail");
  await seek(page, "3.4");
  await expect(detail).toContainText("Local cutoff: NULL");
  await expect(page.getByTestId("sort-buffered-count")).toHaveText("3");
  await page.getByRole("button", { name: "Next event" }).click();
  await expect(detail).toContainText("Incoming: 5 · d · B1");
  await expect(detail).toContainText("Kept · evicted NULL · c");
  expect(await chipKeys(page)).toEqual(["3", "5", "7"]);
  await seek(page, "6.8");
  await expect(detail).toContainText("Local cutoff: 5");
  await expect(detail).toContainText("Rejected · local cutoff");
  expect(await chipKeys(page)).toEqual(["1", "3", "5"]);
  await seek(page, "13.6");
  await expect(detail).toContainText("Recorded return order");
  await expect(page.locator("[data-flow-output]")).toHaveCount(0);
  await finish(page);
  await expect(page.getByTestId("sort-buffered-count")).toHaveText("0");
  await expect(page.getByTestId("sort-row-count")).toHaveText("3");
  await expect(page.locator("[data-flow-output] [data-sort-key]")).toHaveText([
    "1",
    "2",
    "3",
  ]);
  await seek(page, "0");
  await expect(
    page.locator("[data-sort-chip], [data-flow-output]"),
  ).toHaveCount(0);
  await expect(detail).toContainText("Local cutoff: none");
  await page.getByRole("button", { name: "Default example" }).click();
  await expect(fetch).toHaveValue("all");
  await expect(card).toContainText("Full sort");
});

test("TopK shared cutoff can leave room in the next partition", async ({
  page,
}) => {
  await page.goto("/?lesson=sort-exec");
  await page.getByLabel("Fetch", { exact: true }).selectOption("3");
  await partitions(page, "2");
  const p1 = page.getByRole("group", { name: "Partition 1" });
  await seek(page, "13.1");
  await expect(p1.getByTestId("topk-detail")).toContainText(
    "Rejected · shared cutoff 4",
  );
  await expect(p1.locator("[data-sort-chip]")).toHaveCount(1);
  await finish(page);
  await expect(page.getByTestId("sort-row-count")).toHaveText("5");
  await page.getByRole("button", { name: "Sorted rows" }).click();
  const tables = page.getByRole("dialog").locator("table");
  await expect(tables.first().locator("tbody tr td:first-child")).toHaveText([
    "3",
    "3",
    "4",
  ]);
  await expect(tables.last().locator("tbody tr td:first-child")).toHaveText([
    "1",
    "2",
  ]);
});
