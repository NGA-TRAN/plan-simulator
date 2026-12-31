import { expect, test, type Page } from "@playwright/test";

const url = "/?lesson=bounded-window-agg-exec";
const slider = (page: Page) =>
  page.getByRole("slider", { name: "Simulation time" });

test("sliding window emits batches before EOF, supports keyboard inspection and rewind", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByLabel("Basic operators")
    .selectOption("bounded-window-agg-exec");
  await expect(page.getByTestId("flow-operator")).toHaveCount(1);
  await expect(page.getByRole("group", { name: "Partition 0" })).toHaveCount(1);

  const next = page.getByRole("button", { name: "Next event" });
  const outputs = page.locator("[data-flow-output]");
  const firstInput = page.getByRole("button", {
    name: "Inspect P0 input batch 1",
  });
  await expect(firstInput).toBeVisible();
  await expect(outputs).toHaveCount(0);

  // Step 1: first sorted input batch arrives
  await next.click();
  await expect(firstInput).toHaveCount(0);
  await expect(outputs).toHaveCount(0);

  // Step 2: first output batch emits before second input batch is read
  await next.click();
  await expect(outputs).toHaveCount(1);
  await expect(page.getByTestId("retained-state-p0")).toContainText(
    "Keeping 2 preceding rows: A2(20), A3(30)",
  );
  await expect(
    page.getByRole("button", { name: "Inspect P0 input batch 2" }),
  ).toBeVisible();

  await outputs.first().press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("tbody tr")).toHaveCount(3);
  await expect(dialog.locator("tbody td:last-child")).toHaveText([
    "10",
    "30",
    "60",
  ]);
  await page.keyboard.press("Escape");

  // Seek to end and inspect full history
  await slider(page).fill((await slider(page).getAttribute("max"))!);
  await expect(page.getByRole("group", { name: "Partition 0" })).toContainText(
    "9 in · 9 out · pruned A, B",
  );
  await page.getByRole("button", { name: "Inspect data" }).click();
  await expect(dialog.locator("tbody tr")).toHaveCount(18);
  await page.keyboard.press("Escape");

  // Rewind back to start
  await slider(page).fill("0");
  await expect(outputs).toHaveCount(0);
  await firstInput.press("Space");
  await expect(dialog.locator("tbody tr")).toHaveCount(3);
  await page.keyboard.press("Escape");
});

test("running sum and 1-following frames apply immediately, pause at zero, and show distinct buffering", async ({
  page,
}) => {
  await page.goto(url);
  await expect(
    page.getByRole("button", { name: "Apply", exact: true }),
  ).toHaveCount(0);

  const frameSelect = page.getByLabel("Window frame", { exact: true });
  await slider(page).fill("2");
  await frameSelect.focus();
  await frameSelect.selectOption("running");
  await expect(slider(page)).toHaveValue("0");
  await expect(frameSelect).toBeFocused();
  await slider(page).fill("2");
  await expect(page.getByTestId("retained-state-p0")).toContainText(
    "sum = 60 (3 rows) · 0 past rows buffered",
  );

  await frameSelect.selectOption("1-following");
  await expect(slider(page)).toHaveValue("0");
  await slider(page).fill("2");
  await expect(page.locator("[data-flow-output]")).toHaveCount(1);
  await expect(page.locator("[data-flow-output] [data-row-id]")).toHaveCount(1);
  await expect(page.getByTestId("retained-state-p0")).toContainText(
    "Held: A2, A3",
  );

  // Batch 2 introduces B1, flushing A2..A5 before EOF
  await slider(page).fill("5");
  await expect(page.locator("[data-flow-output]")).toHaveCount(2);
  await expect(page.getByTestId("retained-state-p0")).toContainText("Held: B1");

  await page.getByRole("button", { name: "Default example" }).click();
  await expect(frameSelect).toHaveValue("2-preceding");
  await expect(slider(page)).toHaveValue("0");
});

test("two partitions render parallel lanes in one operator box and scroll on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  await page.getByLabel("Partitions", { exact: true }).selectOption("2");

  await expect(page.getByTestId("flow-operator")).toHaveCount(1);
  await expect(page.getByRole("group", { name: "Partition 0" })).toHaveCount(1);
  await expect(page.getByRole("group", { name: "Partition 1" })).toHaveCount(1);

  await slider(page).fill("2");
  await expect(page.locator("[data-flow-output]")).toHaveCount(2);
  await page
    .getByRole("group", { name: "Partition 1" })
    .scrollIntoViewIfNeeded();
  await expect(page.locator(".filter-shared-heading text")).toBeInViewport();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
