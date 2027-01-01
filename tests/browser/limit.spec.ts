import { expect, test, type Page } from "@playwright/test";

const slider = (page: Page) =>
  page.getByRole("slider", { name: "Simulation time" });
const finish = async (page: Page) =>
  slider(page).fill((await slider(page).getAttribute("max"))!);

test("local counters advance only on return and stop independently", async ({
  page,
}) => {
  await page.goto("/?lesson=local-limit-exec");
  const counts = page.getByTestId("limit-returned");
  const explanation = page.getByTestId("limit-decision");
  await slider(page).fill("2.2");
  await expect(counts).toHaveText(Array(3).fill("Returned 0 / 2"));
  await expect(explanation).toContainText("5 rows ready");
  await slider(page).fill("4.9");
  await expect(counts).toHaveText([
    "Returned 2 / 2",
    "Returned 1 / 2",
    "Returned 2 / 2",
  ]);
  await expect(explanation).toContainText("2 + 1 + 2 = 5 rows returned");
  await expect(page.getByTestId("limit-phase").nth(1)).toHaveText(
    "P1 · 1 row ready",
  );
  await finish(page);
  await expect(explanation).toContainText("2 + 2 + 2 = 6 rows returned");
  await slider(page).fill("3.4");
  await expect(explanation).toContainText("P1 still needs 1 row");
  await page.getByLabel("Partitions", { exact: true }).selectOption("4");
  await finish(page);
  await expect(counts.last()).toHaveText("Returned 0 / 2");
  await expect(explanation).toContainText("2 + 2 + 2 + 0 = 6 rows returned");
});

test("global skip crosses batches before a selected slice becomes output", async ({
  page,
}) => {
  await page.goto("/?lesson=global-limit-exec");
  await page.getByLabel("Skip (OFFSET)").selectOption("4");
  const skipped = page.getByTestId("limit-skipped");
  const returned = page.getByTestId("limit-returned");
  const explanation = page.getByTestId("limit-decision");
  await slider(page).fill("2");
  await expect(skipped).toHaveText("Skipped 3 / 4");
  await expect(explanation).toContainText("1 row left to skip");
  await slider(page).fill("4");
  await expect(skipped).toHaveText("Skipped 4 / 4");
  await expect(returned).toHaveText("Returned 0 / 3");
  await expect(explanation).toContainText("IDs 1, 8 ready");
  await page.getByRole("button", { name: "Next event" }).click();
  await expect(returned).toHaveText("Returned 2 / 3");
  await finish(page);
  await expect(explanation).toContainText(
    "4 skipped · 3 returned · 1 excluded",
  );
  await slider(page).fill("2");
  await expect(skipped).toHaveText("Skipped 3 / 4");
  await expect(returned).toHaveText("Returned 0 / 3");
});

test("zero fetch, no cap and an offset beyond input have distinct stops", async ({
  page,
}) => {
  await page.goto("/?lesson=global-limit-exec");
  const skip = page.getByLabel("Skip (OFFSET)");
  const fetch = page.getByLabel("Fetch", { exact: true });
  const explanation = page.getByTestId("limit-decision");
  await skip.selectOption("3");
  await fetch.selectOption("0");
  await slider(page).fill("2");
  await expect(explanation).toContainText("before checking Fetch 0");
  await finish(page);
  await expect(explanation).toContainText(
    "3 skipped · 0 returned · 3 excluded",
  );
  await expect(page.getByTestId("limit-returned")).toHaveText("Fetch 0");
  await skip.selectOption("10");
  await fetch.selectOption("all");
  await finish(page);
  await expect(explanation).toContainText(
    "Input ended with 2 rows left to skip",
  );
  await expect(page.getByTestId("limit-returned")).toHaveText(
    "Returned 0 · No cap",
  );
  await expect(page.getByTestId("limit-phase")).toHaveText("P0 · Input ended");
});

test("local limits stop independently and preserve the source of every row", async ({
  page,
}) => {
  await page.goto("/?lesson=local-limit-exec");
  await expect(page.getByTestId("flow-operator")).toHaveCount(1);
  await expect(page.getByTestId("limit-phase")).toHaveCount(3);
  await slider(page).fill("2.2");
  await expect(page.locator('[data-decision="Selected"]')).toHaveCount(5);
  await expect(page.locator("[data-flow-output]")).toHaveCount(0);
  await slider(page).fill("3.4");
  await expect(page.getByTestId("limit-row-count")).toHaveText("5");
  await expect(page.getByTestId("limit-phase").first()).toHaveText(
    "P0 · Limit reached",
  );
  await finish(page);
  await expect(page.getByTestId("limit-row-count")).toHaveText("6");
  await expect(page.getByTestId("limit-lesson")).toContainText(
    "2 batches not requested",
  );
  await page.locator("[data-flow-output]").first().press("Enter");
  await expect(
    page.getByRole("dialog").locator("tbody td:first-child"),
  ).toHaveText(["7", "3"]);
  await page.keyboard.press("Escape");
  const partitions = page.getByLabel("Partitions", { exact: true });
  await partitions.focus();
  await partitions.selectOption("4");
  await expect(partitions).toBeFocused();
  await expect(slider(page)).toHaveValue("0");
  await expect(page.getByTestId("limit-phase")).toHaveCount(4);
  await page.getByLabel("Fetch", { exact: true }).selectOption("0");
  await expect(slider(page)).toHaveValue("0");
  await finish(page);
  await expect(page.getByTestId("limit-phase").last()).toHaveText(
    "P3 · Empty input",
  );
  await expect(page.getByTestId("limit-row-count")).toHaveText("0");
  await expect(page.locator("[data-flow-output]")).toHaveCount(0);
});

test("global limit shows skipped, excluded and unread rows separately", async ({
  page,
}) => {
  await page.goto("/?lesson=global-limit-exec");
  await expect(page.getByLabel("Partitions", { exact: true })).toHaveCount(0);
  await slider(page).fill("2");
  await expect(page.locator('[data-decision="Skipped"]')).toContainText("7");
  await expect(page.getByTestId("limit-row-count")).toHaveText("0");
  await finish(page);
  await expect(page.getByTestId("limit-row-count")).toHaveText("3");
  await page.getByRole("button", { name: "Inspect data" }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.locator("table").first().locator("tbody td:last-child"),
  ).toHaveText([
    "Skipped",
    "Returned",
    "Returned",
    "Returned",
    "Excluded",
    "Excluded",
    "Not requested",
    "Not requested",
  ]);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(page.locator("[data-decision]")).toHaveCount(0);
  await page.getByLabel("Skip (OFFSET)").selectOption("5");
  await page.getByLabel("Fetch", { exact: true }).selectOption("all");
  await finish(page);
  await page.getByRole("button", { name: "Returned rows" }).click();
  await expect(dialog.locator("tbody td:first-child")).toHaveText([
    "8",
    "4",
    "6",
  ]);
});

test("custom fetch updates live only when valid and resets to the default", async ({
  page,
}) => {
  await page.goto("/?lesson=global-limit-exec");
  const fetch = page.getByLabel("Fetch", { exact: true });
  await fetch.selectOption("custom");
  await expect(
    page.getByRole("button", { name: "Apply", exact: true }),
  ).toHaveCount(0);
  const count = page.getByRole("spinbutton", { name: "Rows to fetch" });
  await slider(page).fill("2");
  await count.fill("25");
  await expect(slider(page)).toHaveValue("2");
  await expect(count).not.toHaveJSProperty("validationMessage", "");
  await expect(page.getByTestId("limit-lesson")).toContainText("Fetch 3");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await count.fill("7");
  await expect(count).toBeFocused();
  await expect(slider(page)).toHaveValue("0");
  await expect(
    page.getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("limit-lesson")).toContainText("Fetch 7");
  await finish(page);
  await expect(page.getByTestId("limit-row-count")).toHaveText("7");
  await page.getByRole("button", { name: "Default example" }).click();
  await expect(fetch).toHaveValue("3");
  await expect(count).toHaveCount(0);
  await fetch.selectOption("custom");
  await count.fill("");
  await page.getByRole("button", { name: "Default example" }).click();
  await expect(count).toHaveCount(0);
  await expect(fetch).toHaveValue("3");
});

test("a global input approaches the box and a partial output emerges only on return", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/?lesson=global-limit-exec");
  const input = page.locator("[data-flow-input]").first();
  const start = (await input.boundingBox())!;
  await slider(page).fill("0.6");
  expect((await input.boundingBox())!.y).toBeLessThan(start.y);
  await slider(page).fill("3.2");
  const box = (await page.getByTestId("flow-operator").boundingBox())!;
  const output = (await page.locator("[data-flow-output]").boundingBox())!;
  expect(output.y).toBeLessThan(box.y);
  expect(output.y + output.height).toBeGreaterThan(box.y);
});
