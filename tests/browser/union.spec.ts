import { expect, test, type Page } from "@playwright/test";

const url = "/?lesson=union-exec";
const slider = (page: Page) =>
  page.getByRole("slider", { name: "Simulation time" });

test("union maps three output partitions directly to input partitions with inspection and rewind", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Basic operators").selectOption("union-exec");
  await expect(page.getByTestId("flow-operator")).toHaveCount(1);
  await expect(page.getByTestId("union-lane-map")).toHaveText([
    "P0 ← A·P0",
    "P1 ← A·P1",
    "P2 ← B·P0",
  ]);
  await expect(page.getByTestId("union-input-group-A")).toContainText(
    "Input A · 2 partitions",
  );
  await expect(page.getByTestId("union-input-group-B")).toContainText(
    "Input B · 1 partition",
  );

  const next = page.getByRole("button", { name: "Next event" });
  const firstInput = page.getByRole("button", {
    name: "Inspect A·P0 input batch 1",
  });
  const color = await firstInput
    .locator("[data-data-color]")
    .getAttribute("data-data-color");

  await next.click();
  await expect(firstInput).toHaveCount(0);
  await expect(
    page.locator("[data-flow-forwarding] [data-row-id]"),
  ).toHaveCount(2);
  await expect(page.locator("[data-flow-output]")).toHaveCount(0);

  // Advance to 2.0u so P0 returns its first batch.
  await slider(page).fill("2");
  const firstOutput = page.getByRole("button", {
    name: "Inspect Output P0 batch 1 from A·P0",
  });
  await expect(firstOutput.locator("[data-data-color]")).toHaveAttribute(
    "data-data-color",
    color!,
  );
  await firstOutput.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("tbody td:first-child")).toHaveText(["1", "2"]);
  await page.keyboard.press("Escape");

  // Complete the run and inspect all returned rows.
  await slider(page).fill((await slider(page).getAttribute("max"))!);
  await expect(page.getByTestId("union-row-count")).toHaveText("8");
  await page.getByRole("button", { name: "Returned rows" }).click();
  await expect(dialog.locator("tbody td:first-child")).toHaveText([
    "1",
    "2",
    "3",
    "4",
    "5",
    "10",
    "11",
    "12",
  ]);
  await page.keyboard.press("Escape");

  // Rewind to zero and inspect an input batch with Space.
  await slider(page).fill("0");
  await expect(page.locator("[data-flow-output]")).toHaveCount(0);
  await firstInput.press("Space");
  await expect(dialog.locator("tbody td:nth-child(2)")).toHaveText([
    "10",
    "20",
  ]);
});

test("empty input partitions and three-way union update immediately and pause at zero", async ({
  page,
}) => {
  await page.goto(url);
  await expect(
    page.getByRole("button", { name: "Apply", exact: true }),
  ).toHaveCount(0);
  const inputB = page.getByLabel("Input B partitions", { exact: true });
  await slider(page).fill("2");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await inputB.focus();
  await inputB.selectOption("2");
  await expect(slider(page)).toHaveValue("0");
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await expect(inputB).toBeFocused();
  await expect(page.getByTestId("union-lane-map")).toHaveText([
    "P0 ← A·P0",
    "P1 ← A·P1",
    "P2 ← B·P0",
    "P3 ← B·P1",
  ]);

  const emptyStatus = page.getByTestId("union-lane").last();
  await slider(page).fill("0.5");
  await expect(emptyStatus).toHaveText("Waiting");
  await slider(page).fill("0.8");
  await expect(emptyStatus).toHaveText("Empty");

  await page.getByLabel("Input C", { exact: true }).selectOption("1");
  await expect(slider(page)).toHaveValue("0");
  await expect(page.getByTestId("union-lane-map")).toHaveText([
    "P0 ← A·P0",
    "P1 ← A·P1",
    "P2 ← B·P0",
    "P3 ← B·P1",
    "P4 ← C·P0",
  ]);
  await expect(page.getByTestId("union-input-group-C")).toContainText(
    "Input C · 1 partition",
  );
  await slider(page).fill((await slider(page).getAttribute("max"))!);
  await expect(page.getByTestId("union-row-count")).toHaveText("10");

  await page.getByRole("button", { name: "Default example" }).click();
  await expect(
    page.getByLabel("Input B partitions", { exact: true }),
  ).toHaveValue("1");
  await expect(page.getByLabel("Input C", { exact: true })).toHaveValue("0");
  await expect(page.getByTestId("union-lane-map")).toHaveCount(3);
});

test("embedded union lanes scroll together on mobile and preserve state across theme and visibility changes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/tests/browser/fixtures/local-workspace.html");
  await page.getByRole("button", { name: "Open Union lesson" }).click();
  await page.getByLabel("Input C", { exact: true }).selectOption("1");
  await slider(page).fill("2.5");

  await page.getByRole("button", { name: "Dark theme" }).click();
  const toggle = page.getByRole("button", { name: "Toggle active" });
  await toggle.click();
  await expect(slider(page)).toBeHidden();
  await toggle.click();
  await expect(slider(page)).toHaveValue("2.5");

  const lastLane = page.getByTestId("union-lane-map").last();
  await lastLane.scrollIntoViewIfNeeded();
  await expect(page.locator(".sort-shared-heading text")).toBeInViewport();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("forwarding batches travel straight up their lane and snap under reduced motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(url);
  await slider(page).fill("1");
  const batch = page.locator("[data-flow-forwarding]").first();
  const start = (await batch.boundingBox())!;
  await slider(page).fill("1.5");
  const middle = (await batch.boundingBox())!;
  expect(middle.x).toBeCloseTo(start.x, 1);
  expect(middle.y).toBeLessThan(start.y);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect
    .poll(async () => (await batch.boundingBox())!.y)
    .toBeLessThan(middle.y);
  await expect(slider(page)).toHaveValue("1.5");
});
