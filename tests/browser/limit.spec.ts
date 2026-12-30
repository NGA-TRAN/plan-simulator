import { expect, test, type Page } from "@playwright/test";

const slider = (page: Page) =>
  page.getByRole("slider", { name: "Simulation time" });
const finish = async (page: Page) =>
  slider(page).fill((await slider(page).getAttribute("max"))!);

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
