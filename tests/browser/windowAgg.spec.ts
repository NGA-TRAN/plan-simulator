import { expect, test, type Page } from "@playwright/test";

const url = "/?lesson=window-agg-exec";
const slider = (page: Page) =>
  page.getByRole("slider", { name: "Simulation time" });
const apply = (page: Page) =>
  page.getByRole("button", { name: "Apply", exact: true }).click();

test("WindowAggExec buffers all input batches until EOF, emits one combined batch, and supports keyboard inspection and rewind", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Basic operators").selectOption("window-agg-exec");
  await expect(page.getByTestId("flow-operator")).toHaveCount(1);
  await expect(page.getByTestId("window-lane")).toHaveCount(1);
  await expect(page.getByTestId("window-buffered-count")).toHaveText("0");
  await expect(page.getByTestId("window-row-count")).toHaveText("0");

  const next = page.getByRole("button", { name: "Next event" });
  const output = page.locator("[data-flow-output]");
  const firstInput = page.getByRole("button", {
    name: "Inspect P0 input batch 1",
  });

  // Batch 1 buffered, 0 returned
  await next.click();
  await expect(page.getByTestId("window-buffered-count")).toHaveText("3");
  await expect(page.getByTestId("window-row-count")).toHaveText("0");
  await expect(output).toHaveCount(0);

  // Batch 2 buffered, still 0 returned
  await next.click();
  await expect(page.getByTestId("window-buffered-count")).toHaveText("6");
  await expect(page.getByTestId("window-row-count")).toHaveText("0");
  await expect(output).toHaveCount(0);

  // Input end observed, still 0 returned
  await next.click();
  await expect(page.getByTestId("window-row-count")).toHaveText("0");
  await expect(output).toHaveCount(0);

  // Compute step fills window values before output
  await next.click();
  await expect(page.getByTestId("window-lane")).toHaveText("P0 · Computed");
  await expect(output).toHaveCount(0);

  // Output emits one combined 6-row batch
  await next.click();
  await expect(page.getByTestId("window-batch-count")).toHaveText("1");
  await expect(page.getByTestId("window-row-count")).toHaveText("6");
  await expect(output).toHaveCount(1);

  // Keyboard inspection of emitted output batch
  await output.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("tbody tr")).toHaveCount(6);
  await expect(dialog.locator("tbody td:last-child")).toHaveText([
    "90",
    "90",
    "90",
    "90",
    "30",
    "30",
  ]);
  await page.keyboard.press("Escape");

  // Rewind to 0 and inspect input batch with Space
  await slider(page).fill("0");
  await expect(page.getByTestId("window-buffered-count")).toHaveText("0");
  await expect(output).toHaveCount(0);
  await firstInput.press("Space");
  await expect(dialog.locator("tbody tr")).toHaveCount(3);
  await page.keyboard.press("Escape");
});

test("two hash-partitioned lanes buffer and emit independently", async ({
  page,
}) => {
  await page.goto(url);
  await page.getByLabel("Partitions", { exact: true }).selectOption("2");
  await apply(page);
  await expect(page.getByTestId("window-lane")).toHaveCount(2);
  await slider(page).fill((await slider(page).getAttribute("max"))!);
  await expect(page.getByTestId("window-batch-count")).toHaveText("2");
  await expect(page.getByTestId("window-row-count")).toHaveText("6");
});

test("BoundedWindowAggExec contrast mode streams output before input EOF", async ({
  page,
}) => {
  await page.goto(url);
  await page
    .getByLabel("Window function", { exact: true })
    .selectOption("bounded-sum-running");
  await apply(page);
  await expect(page.getByTestId("window-operator-name")).toContainText(
    "BoundedWindowAggExec",
  );

  const next = page.getByRole("button", { name: "Next event" });
  // Input batch 1 arrives
  await next.click();
  await expect(page.getByTestId("window-buffered-count")).toHaveText("3");
  await expect(page.getByTestId("window-row-count")).toHaveText("0");

  // Output batch 1 leaves immediately before input batch 2 is read
  await next.click();
  await expect(page.getByTestId("window-buffered-count")).toHaveText("0");
  await expect(page.getByTestId("window-batch-count")).toHaveText("1");
  await expect(page.getByTestId("window-row-count")).toHaveText("3");

  // Complete run returns 6 rows across 2 batches
  await slider(page).fill((await slider(page).getAttribute("max"))!);
  await expect(page.getByTestId("window-batch-count")).toHaveText("2");
  await expect(page.getByTestId("window-row-count")).toHaveText("6");

  // Default example restores WindowAggExec
  await page.getByRole("button", { name: "Default example" }).click();
  await expect(page.getByTestId("window-operator-name")).toContainText(
    "WindowAggExec",
  );
});

test("SUM OVER () hides partition selector and mobile layout renders cleanly", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  await page
    .getByLabel("Window function", { exact: true })
    .selectOption("full-sum-all");
  await expect(page.getByLabel("Partitions", { exact: true })).toHaveCount(0);
  await apply(page);
  await slider(page).fill((await slider(page).getAttribute("max"))!);
  await expect(page.getByTestId("window-row-count")).toHaveText("6");
  await page.getByRole("button", { name: "Returned rows" }).click();
  await expect(page.getByRole("dialog")).toContainText("120");
  await page.keyboard.press("Escape");
});
