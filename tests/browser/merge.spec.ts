import { expect, test, type Page } from "@playwright/test";

const url = "/?lesson=sort-preserving-merge-exec";
const slider = (page: Page) =>
  page.getByRole("slider", { name: "Simulation time" });

test("picks move only the winning head and are not returned until the batch arrives", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page
    .getByLabel("Basic operators")
    .selectOption("sort-preserving-merge-exec");
  await expect(page.getByTestId("flow-operator")).toHaveCount(1);
  await expect(
    page.getByRole("group", { name: "Merged output P0" }),
  ).toHaveCount(1);
  const lanes = page.getByTestId("merge-lane");
  const decision = page.getByTestId("merge-decision");
  const builder = page.getByTestId("merge-builder");
  const next = page.getByRole("button", { name: "Next event" });
  await next.click();
  await expect(lanes).toHaveText(["P0 · Head 3", "P1 · Waiting"]);
  await expect(decision).toContainText("Waiting for P1");
  await next.click();
  await expect(lanes).toHaveText(["P0 · Head 3", "P1 · Head 1"]);
  await next.click();
  await expect(lanes).toHaveText(["P0 · Head 3", "P1 · Won 1 · Next 2"]);
  await expect(decision).toContainText("P1 won with 1 (e) · lowest key");
  await expect(builder).toHaveText("Building M1 · 1 / 4");
  const assembling = page.getByRole("button", { name: /not returned/ });
  await expect(
    assembling.locator('[data-data-kind="batch-fragment"]'),
  ).toHaveCount(1);
  await expect(assembling.locator("[data-picked] text")).toHaveText([
    "1",
    "e",
    "P1 · B2",
  ]);
  await slider(page).fill("4.4");
  await expect(builder).toHaveText("Ready M1 · 4 / 4 · Batch full");
  await expect(
    assembling.locator('[data-data-kind="record-batch"]'),
  ).toHaveCount(1);
  await expect(assembling.locator("[data-merge-row]")).toHaveCount(4);
  await expect(page.locator("[data-flow-output]")).toHaveCount(0);
  await expect(page.getByTestId("merge-row-count")).toHaveText("0");
  await assembling.press("Space");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    "Ready M1 · 4 / 4 · Batch full · not returned",
  );
  await page.keyboard.press("Escape");
  await next.click();
  await expect(assembling).toHaveCount(0);
  await expect(builder).toHaveText("M1 returned · 4 rows");
  await expect(page.getByTestId("merge-row-count")).toHaveText("4");
  await page.locator("[data-flow-output]").press("Enter");
  await expect(dialog.locator("tbody td:first-child")).toHaveText([
    "1",
    "2",
    "3",
    "3",
  ]);
  await expect(dialog.locator("tbody td:nth-child(3)")).toHaveText([
    "P1",
    "P1",
    "P0",
    "P0",
  ]);
  await page.keyboard.press("Escape");
  await slider(page).fill("4.4");
  await expect(builder).toContainText("Ready M1");
  await expect(page.locator("[data-flow-output]")).toHaveCount(0);
  await expect(page.getByTestId("merge-row-count")).toHaveText("0");
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(page.locator("[data-flow-output], [data-head]")).toHaveCount(0);
  await page.locator("[data-flow-input]").first().press("Space");
  await expect(dialog.locator("tbody td:first-child")).toHaveText([
    "3",
    "3",
    "4",
    "5",
  ]);
});

test("a tied pick waits for the winning input to refill, including on rewind", async ({
  page,
}) => {
  await page.goto(url);
  const decision = page.getByTestId("merge-decision");
  const lanes = page.getByTestId("merge-lane");
  const picked = page.locator("[data-picked]");
  await slider(page).fill("6");
  await expect(page.locator("[data-head] text:first-of-type")).toHaveText([
    "5",
    "5",
  ]);
  await expect(decision).not.toContainText("Tie");

  const checkWait = async () => {
    await expect(lanes).toHaveText(["P0 · Won 5 · Waiting", "P1 · Head 5"]);
    await expect(decision).toContainText(
      "Tie on 5 with P1. P0 won this run (d).",
    );
    await expect(decision).toContainText("Waiting for P0: next head or end");
    await expect(picked).toHaveAttribute("data-merge-row", "d");
    await expect(page.getByTestId("merge-builder")).toHaveText(
      "Building M2 · 2 / 4",
    );
    await expect(page.getByTestId("merge-row-count")).toHaveText("4");
  };
  const next = page.getByRole("button", { name: "Next event" });
  await next.click();
  await checkWait();
  await next.click();
  await expect(lanes).toHaveText(["P0 · Head 6", "P1 · Head 5"]);
  await expect(picked).toHaveCount(0);
  await next.click();
  await expect(picked).toHaveAttribute("data-merge-row", "f");
  await expect(decision).toContainText("P1 won with 5 (f) · lowest key");
  await slider(page).fill("6.6");
  await checkWait();
});

test("fetch stops on a partial return; descending and source settings re-record", async ({
  page,
}) => {
  await page.goto(url);
  await page.getByLabel("Fetch", { exact: true }).selectOption("5");
  const builder = page.getByTestId("merge-builder");
  const rows = page.getByTestId("merge-row-count");
  await slider(page).fill("6");
  await expect(builder).toHaveText("Ready M2 · 1 / 4 · Fetch 5");
  await expect(rows).toHaveText("4");
  await expect(page.locator("[data-head]")).toHaveCount(0);
  await page.getByRole("button", { name: "Next event" }).click();
  await expect(builder).toHaveText("M2 returned · 1 row");
  await expect(rows).toHaveText("5");
  await slider(page).fill("7.4");
  await expect(page.getByTestId("merge-lane")).toHaveText([
    "P0 · Stopped · 1 left",
    "P1 · Stopped · 1 left",
  ]);
  await expect(page.getByTestId("merge-lesson")).toContainText("TopK");
  await page.getByRole("button", { name: "Inspect data" }).click();
  await expect(page.getByRole("dialog")).toContainText("Stopped · end unknown");
  await page.keyboard.press("Escape");
  await page.getByLabel("Direction").selectOption("desc");
  await slider(page).fill("2.6");
  await expect(page.getByTestId("merge-decision")).toContainText(
    "NULL sorts first",
  );
  await slider(page).fill("3.2");
  await expect(page.getByTestId("merge-decision")).toContainText("highest key");
  await page.getByLabel("Input batches").selectOption("6");
  await page.getByLabel("Rows per batch").selectOption("2");
  await expect(slider(page)).toHaveValue("0");
  await slider(page).fill((await slider(page).getAttribute("max"))!);
  await page.getByRole("button", { name: "Merged rows" }).click();
  await expect(
    page.getByRole("dialog").locator("tbody td:first-child"),
  ).toHaveText(["NULL", "9", "8", "7", "6"]);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Default example" }).click();
  await expect(page.getByLabel("Fetch", { exact: true })).toHaveValue("all");
  await expect(page.getByLabel("Direction")).toHaveValue("asc");
});

test("fetch alone caps the merge; Skip adds the recorded sort and limit stages", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(url);
  const skip = page.getByLabel("Skip", { exact: true });
  const fetch = page.getByLabel("Fetch", { exact: true });
  const bodies = page.getByTestId("flow-operator");
  const merged = page.getByTestId("merge-row-count");
  const result = page.getByTestId("limit-row-count");
  await expect(skip).toHaveValue("0");
  await fetch.selectOption("3");
  await expect(
    page.getByRole("button", { name: "Apply", exact: true }),
  ).toHaveCount(0);
  await expect(bodies).toHaveCount(1);
  await expect(result).toHaveCount(0);
  await slider(page).fill((await slider(page).getAttribute("max"))!);
  await expect(merged).toHaveText("3");

  await page.getByRole("button", { name: "Replay" }).click();
  await skip.focus();
  await skip.selectOption("2");
  await expect(skip).toBeFocused();
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await expect(slider(page)).toHaveValue("0");
  await expect(bodies).toHaveCount(3);
  await expect(page.locator(".sort-shared-heading text")).toHaveText([
    "GlobalLimitExec · Skip 2 · Fetch 3",
    "SortExec (TopK) · Fetch 5",
    "SortPreservingMergeExec · Fetch 5",
  ]);
  await slider(page).fill("2.4");
  await expect(page.getByTestId("merge-sort-count")).toHaveText([
    "P0 · 8 read · 0 out",
    "P1 · 0 read · 0 out",
  ]);
  await expect(page.locator("[data-flow-output]")).toHaveCount(0);
  await slider(page).fill("5.8");
  await expect(page.getByTestId("merge-sort-count")).toHaveText([
    "P0 · 8 read · 4 out",
    "P1 · 4 read · 3 out",
  ]);
  await expect(merged).toHaveText("0");
  const held = page
    .getByRole("group", { name: "GlobalLimit input" })
    .locator("[data-merge-row]");
  const status = page.getByTestId("merge-limit-status");
  await slider(page).fill("8.2");
  await expect(page.getByTestId("merge-builder")).toContainText("Ready M1");
  await expect(held).toHaveCount(0);
  await slider(page).fill("9.2");
  await expect(merged).toHaveText("4");
  await expect(result).toHaveText("0");
  await expect(status).toHaveText("2 skipped · 2 ready · 0 returned");
  await expect(held).toHaveCount(4);
  await expect(page.locator("[data-skipped] text:first-of-type")).toHaveText([
    "1",
    "2",
  ]);
  await page.getByRole("button", { name: "Next event" }).click();
  await expect(result).toHaveText("2");
  await expect(held).toHaveCount(0);
  await page
    .getByRole("button", { name: "Inspect Result batch L1" })
    .press("Enter");
  const dialog = page.getByRole("dialog");
  const keys = dialog.locator("tbody td:first-child");
  await expect(keys).toHaveText(["3", "3"]);
  await page.keyboard.press("Escape");
  await slider(page).fill("11.8");
  await expect(status).toHaveText("2 skipped · 1 ready · 2 returned");
  await expect(held).toHaveCount(1);
  await slider(page).fill("9.2");
  await expect(status).toHaveText("2 skipped · 2 ready · 0 returned");
  await expect(held).toHaveCount(4);
  await expect(
    page.getByRole("button", { name: "Inspect Result batch L1" }),
  ).toHaveCount(0);
  await slider(page).fill((await slider(page).getAttribute("max"))!);
  await expect(held).toHaveCount(0);
  await expect(merged).toHaveText("5");
  await expect(result).toHaveText("3");
  await expect(page.getByTestId("merge-decision")).toContainText(
    "No merge end was observed",
  );
  await page.getByRole("button", { name: "Result rows" }).click();
  await expect(keys).toHaveText(["3", "3", "4"]);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Merged rows" }).click();
  await expect(keys).toHaveText(["1", "2", "3", "3", "4"]);
  await expect(dialog).toContainText("End not observed");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(page.locator("[data-flow-output], [data-skipped]")).toHaveCount(
    0,
  );
  await expect(result).toHaveText("0");
  await page.getByRole("button", { name: "Default example" }).click();
  await expect(skip).toHaveValue("0");
  await expect(bodies).toHaveCount(1);
});

test("OFFSET alone can skip every row without a TopK or a result batch", async ({
  page,
}) => {
  await page.goto(url);
  await page.getByLabel("Skip", { exact: true }).selectOption("12");
  await slider(page).fill("9.2");
  await expect(page.getByTestId("merge-decision")).toContainText(
    "skipped all of M1",
  );
  await expect(page.getByTestId("merge-limit-status")).toHaveText(
    "4 skipped · 0 returned",
  );
  await slider(page).fill((await slider(page).getAttribute("max"))!);
  await expect(page.getByTestId("merge-lesson")).not.toContainText("TopK");
  await expect(page.getByTestId("merge-limit-status")).toHaveText(
    "12 skipped · 0 returned",
  );
  await expect(
    page.getByRole("group", { name: "GlobalLimit output P0" }),
  ).toContainText("No output rows");
  await expect(page.getByTestId("merge-decision")).toContainText(
    "The merge ended",
  );
});

test("embedded four-way merge scrolls together and survives theme and activity changes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/tests/browser/fixtures/local-workspace.html");
  await page.getByRole("button", { name: "Open Merge lesson" }).click();
  await page.getByLabel("Partitions", { exact: true }).selectOption("4");
  await slider(page).fill("1");
  const empty = page.getByTestId("merge-lane").last();
  await expect(empty).toHaveText("P3 · Waiting");
  await slider(page).fill("1.4");
  await expect(empty).toHaveText("P3 · Empty");
  await page.getByRole("button", { name: "Dark theme" }).click();
  const toggle = page.getByRole("button", { name: "Toggle active" });
  await toggle.click();
  await expect(slider(page)).toBeHidden();
  await toggle.click();
  await expect(slider(page)).toHaveValue("1.4");
  await empty.scrollIntoViewIfNeeded();
  await expect(page.locator(".sort-shared-heading text")).toBeInViewport();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("normal motion moves one row into the builder and reduced motion snaps", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(url);
  const row = page.locator('[data-merge-row="e"]');
  await slider(page).fill("2.6");
  const start = (await row.boundingBox())!.y;
  await slider(page).fill("2.8");
  const middle = (await row.boundingBox())!.y;
  expect(middle).toBeLessThan(start);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect
    .poll(async () => (await row.boundingBox())!.y)
    .toBeLessThan(middle);
  await expect(slider(page)).toHaveValue("2.8");
});
