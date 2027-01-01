import { expect, test, type Page } from "@playwright/test";

const url = "/?lesson=interleave-exec";
const slider = (page: Page) =>
  page.getByRole("slider", { name: "Simulation time" });

test("InterleaveExec preserves hash partitions with stepping, inspection, and rewind", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Basic operators").selectOption("interleave-exec");
  await expect(page.getByTestId("flow-operator")).toHaveCount(1);
  await expect(page.getByTestId("interleave-lane")).toHaveCount(3);
  await expect(page.getByTestId("interleave-output-partitions")).toHaveText(
    "3",
  );

  const next = page.getByRole("button", { name: "Next event" });
  const outputs = page.locator("[data-flow-output]");
  await expect(outputs).toHaveCount(0);

  // First event reads a batch into P0.
  await next.click();
  const received = page.locator("[data-flow-received]");
  await expect(received).toHaveCount(1);
  const color = await received
    .first()
    .locator("[data-data-color]")
    .getAttribute("data-data-color");
  await expect(outputs).toHaveCount(0);

  // Advance until the first output batch appears.
  await slider(page).fill("2");
  await expect(outputs.first()).toBeVisible();
  await expect(outputs.first().locator("[data-data-color]")).toHaveAttribute(
    "data-data-color",
    color!,
  );

  // Keyboard inspection with Enter and close with Escape.
  await outputs.first().press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("tbody tr")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // Complete run: 16 rows returned across 3 hash partitions.
  await slider(page).fill((await slider(page).getAttribute("max"))!);
  await expect(page.getByTestId("interleave-row-count")).toHaveText("16");
  const keyTexts = await page
    .getByTestId("interleave-lane-keys")
    .allTextContents();
  const allKeys = keyTexts.flatMap((t) =>
    t
      .replace(/^Keys:\s*/, "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  // Every key 1..8 appears in exactly one output partition.
  expect(allKeys.length).toBe(8);
  expect(new Set(allKeys).size).toBe(8);

  // Rewind back to 0 and inspect a pending input with Space.
  await slider(page).fill("0");
  await expect(outputs).toHaveCount(0);
  const firstInput = page.locator("[data-flow-input]").first();
  await firstInput.press("Space");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
});

test("UnionExec contrast doubles output partitions and splits keys across lanes", async ({
  page,
}) => {
  await page.goto(url);
  await expect(
    page.getByRole("button", { name: "Apply", exact: true }),
  ).toHaveCount(0);
  const operator = page.getByLabel("Operator", { exact: true });
  await slider(page).fill("2");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await operator.focus();
  await operator.selectOption("union");
  await expect(operator).toBeFocused();
  await expect(slider(page)).toHaveValue("0");
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("interleave-output-partitions")).toHaveText(
    "6",
  );
  await expect(page.getByTestId("interleave-lane")).toHaveCount(6);

  await slider(page).fill((await slider(page).getAttribute("max"))!);
  await expect(page.getByTestId("interleave-row-count")).toHaveText("16");
  const keyTexts = await page
    .getByTestId("interleave-lane-keys")
    .allTextContents();
  const allKeys = keyTexts.flatMap((t) =>
    t
      .replace(/^Keys:\s*/, "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  // Each of the 8 keys appears in 2 separate UnionExec output partitions.
  expect(allKeys.length).toBe(16);
  expect(new Set(allKeys).size).toBe(8);

  await page.getByRole("button", { name: "Default example" }).click();
  await expect(page.getByLabel("Operator", { exact: true })).toHaveValue(
    "interleave",
  );
  await expect(page.getByTestId("interleave-output-partitions")).toHaveText(
    "3",
  );
});

test("three inputs show branch C empty in P2 while A and B still supply P2", async ({
  page,
}) => {
  await page.goto(url);
  await page.getByLabel("Inputs", { exact: true }).selectOption("3");
  await slider(page).fill((await slider(page).getAttribute("max"))!);
  await expect(page.getByTestId("interleave-row-count")).toHaveText("20");
  const p2 = page.getByRole("group", { name: "Output partition 2" });
  await expect(p2).toContainText("C P2");
  await expect(p2).toContainText("Empty");
});

test("embedded narrow dark layout scrolls lanes together and preserves playhead", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/tests/browser/fixtures/local-workspace.html");
  await page.getByRole("button", { name: "Open Interleave lesson" }).click();
  await expect(page.getByTestId("interleave-lesson")).toBeVisible();
  await slider(page).fill("3");
  await page.getByRole("button", { name: "Dark theme" }).click();
  const toggle = page.getByRole("button", { name: "Toggle active" });
  await toggle.click();
  await expect(slider(page)).toBeHidden();
  await toggle.click();
  await expect(slider(page)).toHaveValue("3");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("in-flight batch travels upward in normal motion and snaps in reduced motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(url);
  await slider(page).fill("1");
  const batch = page.locator("[data-flow-received]").first();
  const start = (await batch.boundingBox())!;
  await slider(page).fill("1.5");
  const middle = (await batch.boundingBox())!;
  expect(middle.y).toBeLessThan(start.y);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect
    .poll(async () => (await batch.boundingBox())!.y)
    .toBeLessThanOrEqual(middle.y);
});
