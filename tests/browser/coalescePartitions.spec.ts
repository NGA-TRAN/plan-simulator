import { expect, test, type Page } from "@playwright/test";

const url = "/?lesson=coalesce-partitions-exec";
const slider = (page: Page) =>
  page.getByRole("slider", { name: "Simulation time" });
const returnedIds = (page: Page) =>
  page.getByRole("group", { name: "Returned IDs by source batch" });

test("order breaks only when a lower ID returns, and stays visible after the batch scrolls away", async ({
  page,
}) => {
  await page.goto(url);
  const history = returnedIds(page);
  const batches = history.locator("strong");
  await slider(page).fill("2");
  await expect(batches).toHaveText(["P0 [1, 2, 3]"]);
  await expect(page.getByTestId("coalesce-lane").last()).toHaveText(
    "P2 · Waiting",
  );
  await slider(page).fill("7");
  await expect(
    page.locator("[data-flow-received] [data-row-id='4']"),
  ).toBeVisible();
  await expect(batches).toHaveText(["P0 [1, 2, 3]", "P1 [6, 7]", "P2 [11]"]);
  await expect(history).not.toContainText("Not sorted");
  await page.getByRole("button", { name: "Next event" }).click();
  await expect(history).toContainText("Not sorted: 11 → 4");
  await slider(page).fill((await slider(page).getAttribute("max"))!);
  await expect(batches).toHaveText([
    "P0 [1, 2, 3]",
    "P1 [6, 7]",
    "P2 [11]",
    "P0 [4, 5]",
    "P1 [8, 9, 10]",
  ]);
  await expect(history).toContainText("Not sorted: 11 → 4");
  await slider(page).fill("0");
  await expect(batches).toHaveCount(0);
  await expect(history).not.toContainText("Not sorted");
  await page.getByLabel("Partitions", { exact: true }).selectOption("2");
  await slider(page).fill("6");
  await expect(history).toContainText("Not sorted: 7 → 4");
});

test("one gather forwards intact batches with source identity, history and rewind", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByLabel("Basic operators")
    .selectOption("coalesce-partitions-exec");
  await expect(page.getByTestId("flow-operator")).toHaveCount(1);
  await expect(page.getByTestId("coalesce-lane")).toHaveCount(3);
  await expect(
    page.getByRole("group", { name: "Gathered output P0" }),
  ).toHaveCount(1);
  const next = page.getByRole("button", { name: "Next event" });
  const output = page.locator("[data-flow-output]");
  const first = page.getByRole("button", { name: "Inspect P0 input batch 1" });
  const color = await first
    .locator("[data-data-color]")
    .getAttribute("data-data-color");
  await next.click();
  await expect(first).toHaveCount(0);
  await expect(page.locator("[data-flow-received] [data-row-id]")).toHaveCount(
    3,
  );
  await expect(output).toHaveCount(0);
  await next.click();
  await expect(page.locator("[data-flow-received]")).toHaveCount(0);
  await expect(output.locator("[data-data-color]")).toHaveAttribute(
    "data-data-color",
    color!,
  );
  await output.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("tbody td:first-child")).toHaveText([
    "1",
    "2",
    "3",
  ]);
  await page.keyboard.press("Escape");
  await slider(page).fill((await slider(page).getAttribute("max"))!);
  await expect(page.getByTestId("coalesce-row-count")).toHaveText("11");
  await page.getByRole("button", { name: "Returned rows" }).click();
  await expect(dialog.locator("tbody td:first-child")).toHaveText([
    "1",
    "2",
    "3",
    "6",
    "7",
    "11",
    "4",
    "5",
    "8",
    "9",
    "10",
  ]);
  await page.keyboard.press("Escape");
  await slider(page).fill("0");
  await expect(output).toHaveCount(0);
  await first.press("Space");
  await expect(dialog.locator("tbody td:nth-child(2)")).toHaveText([
    "10",
    "20",
    "30",
  ]);
});

test("a sliced batch and an extra read are different fetch stops", async ({
  page,
}) => {
  await page.goto(url);
  const control = page.getByLabel("Fetch", { exact: true });
  await expect(
    page.getByRole("button", { name: "Apply", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  for (const fetch of ["4", "5"]) {
    await control.focus();
    await control.selectOption(fetch);
    await expect(control).toBeFocused();
    await expect(slider(page)).toHaveValue("0");
    await expect(
      page.getByRole("button", { name: "Play", exact: true }),
    ).toBeVisible();
    await slider(page).fill((await slider(page).getAttribute("max"))!);
    await expect(page.getByTestId("coalesce-row-count")).toHaveText(fetch);
    await expect(returnedIds(page).locator("strong")).toHaveText([
      "P0 [1, 2, 3]",
      fetch === "4" ? "P1 [6]" : "P1 [6, 7]",
    ]);
    await expect(returnedIds(page)).not.toContainText("Not sorted");
    await expect(page.getByTestId("coalesce-lane").last()).toHaveText(
      "P2 · End unknown",
    );
    await expect(
      page.locator("[data-flow-output]").last().locator("[data-row-id]"),
    ).toHaveCount(fetch === "4" ? 1 : 2);
    await page.getByRole("button", { name: "Inspect data" }).click();
    await expect(page.getByRole("dialog")).toContainText(
      `Read but not returned · IDs ${fetch === "4" ? 7 : 11}`,
    );
    await page.keyboard.press("Escape");
  }
  await page.getByRole("button", { name: "Default example" }).click();
  await expect(control).toHaveValue("all");
  await expect(slider(page)).toHaveValue("0");
});

test("embedded lanes scroll together and only an observed end confirms empty", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/tests/browser/fixtures/local-workspace.html");
  await page.getByRole("button", { name: "Open Coalesce lesson" }).click();
  await page.getByLabel("Partitions", { exact: true }).selectOption("4");
  const empty = page.getByTestId("coalesce-lane").last();
  await slider(page).fill("6");
  await expect(empty).toHaveText("P3 · Waiting");
  await slider(page).fill("6.4");
  await expect(empty).toHaveText("P3 · Empty");
  await page.getByRole("button", { name: "Dark theme" }).click();
  const toggle = page.getByRole("button", { name: "Toggle active" });
  await toggle.click();
  await expect(slider(page)).toBeHidden();
  await toggle.click();
  await expect(slider(page)).toHaveValue("6.4");
  await empty.scrollIntoViewIfNeeded();
  await expect(page.locator(".sort-shared-heading text")).toBeInViewport();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("the received batch travels toward the output and reduced motion snaps", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(url);
  await page.getByLabel("Partitions", { exact: true }).selectOption("2");
  const batch = page.locator("[data-flow-received]");
  await slider(page).fill("1");
  const start = (await batch.boundingBox())!;
  await slider(page).fill("1.5");
  const middle = (await batch.boundingBox())!;
  expect(middle.x).toBeGreaterThan(start.x);
  expect(middle.y).toBeLessThan(start.y);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect
    .poll(async () => (await batch.boundingBox())!.x)
    .toBeGreaterThan(middle.x);
  await expect(page.locator("[data-flow-output]")).toHaveCount(0);
  await expect(slider(page)).toHaveValue("1.5");
});
