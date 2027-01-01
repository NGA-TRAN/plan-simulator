import { expect, test, type Page } from "@playwright/test";

const url = "/?lesson=sort-merge-join-exec";
const slider = (page: Page) =>
  page.getByRole("slider", { name: "Simulation time" });

test("navigates to SortMergeJoinExec, steps through duplicate key buffering, inspects batches, and rewinds", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Basic operators").selectOption("sort-merge-join-exec");
  await expect(page.getByTestId("flow-operator")).toHaveCount(1);
  await expect(page.getByTestId("smj-lane")).toHaveCount(2);

  // Inspect a sorted input batch via keyboard before stepping.
  const firstLeft = page.getByRole("button", {
    name: "Inspect P0 left batch 1",
  });
  await firstLeft.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("tbody td:first-child")).toHaveText([
    "NULL",
    "1",
    "7",
  ]);
  await page.keyboard.press("Escape");

  // Seek to t=8.4 where P1 buffers duplicate key 2 and emits before reading remaining batches.
  await slider(page).fill("8.4");
  await expect(page.getByTestId("smj-row-count")).toHaveText("4");
  await expect(page.getByTestId("smj-buffer").nth(1)).toHaveText(
    "Key buffer (k=2): R2a, R2b",
  );
  // P1 still has unread sorted batches waiting below the operator.
  await expect(
    page.getByRole("button", { name: "Inspect P1 right batch 2" }),
  ).toHaveCount(1);

  // Inspect an emitted output batch with Space.
  const p1Out = page.getByRole("button", {
    name: "Inspect P1 output batch 1",
  });
  await p1Out.press("Space");
  await expect(dialog.locator("tbody tr")).toHaveCount(3);
  await page.keyboard.press("Escape");

  // Seek to end: all 6 rows emitted, buffers released.
  await slider(page).fill((await slider(page).getAttribute("max"))!);
  await expect(page.getByTestId("smj-row-count")).toHaveText("6");
  await expect(page.getByTestId("smj-buffer").nth(1)).toHaveText(
    "Key buffer: empty",
  );

  // Rewind to 0 clears emitted outputs and restores input previews.
  await slider(page).fill("0");
  await expect(page.getByTestId("smj-row-count")).toHaveText("0");
  await expect(firstLeft).toHaveCount(1);
});

test("join types, NULL equality, and 3-partition execution apply immediately and pause at zero", async ({
  page,
}) => {
  await page.goto(url);
  await expect(
    page.getByRole("button", { name: "Apply", exact: true }),
  ).toHaveCount(0);

  // Enable IS NOT DISTINCT FROM while stepped forward: resets to 0 and Inner count increases from 6 to 7.
  await slider(page).fill("8.4");
  await page.getByLabel("NULL keys", { exact: true }).selectOption("equal");
  await expect(slider(page)).toHaveValue("0");
  await slider(page).fill((await slider(page).getAttribute("max"))!);
  await expect(page.getByTestId("smj-row-count")).toHaveText("7");

  // Switch to Full outer join with NULL unmatched (=): 12 rows.
  await page.getByLabel("Join type", { exact: true }).selectOption("Full");
  await page.getByLabel("NULL keys", { exact: true }).selectOption("unmatched");
  await expect(slider(page)).toHaveValue("0");
  await slider(page).fill((await slider(page).getAttribute("max"))!);
  await expect(page.getByTestId("smj-row-count")).toHaveText("12");

  // Switch to Right outer join: Right becomes the streamed side.
  await page.getByLabel("Join type", { exact: true }).selectOption("Right");
  await expect(page.getByTestId("sort-merge-join-lesson")).toContainText(
    "Right streamed",
  );
  await slider(page).fill((await slider(page).getAttribute("max"))!);
  await expect(page.getByTestId("smj-row-count")).toHaveText("9");

  // Switch to Left semi join with 3 partitions: 3 lanes and 4 rows.
  await page.getByLabel("Join type", { exact: true }).selectOption("LeftSemi");
  await page.getByLabel("Partitions", { exact: true }).selectOption("3");
  await expect(page.getByTestId("smj-lane")).toHaveCount(3);
  await slider(page).fill((await slider(page).getAttribute("max"))!);
  await expect(page.getByTestId("smj-row-count")).toHaveText("4");

  // Default example resets all controls.
  await page.getByRole("button", { name: "Default example" }).click();
  await expect(page.getByLabel("Join type", { exact: true })).toHaveValue(
    "Inner",
  );
  await expect(page.getByLabel("Partitions", { exact: true })).toHaveValue("2");
});

test("mobile layout scrolls lanes together without page overflow and inspector summarizes state", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  await slider(page).fill("8.4");
  await page.getByRole("button", { name: "Inspect data" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Buffered key group (k=2): R2a, R2b");
  await page.keyboard.press("Escape");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
