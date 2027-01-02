import { expect, test, type Locator } from "@playwright/test";

const peak = "/?lesson=bike-share-hourly-peak";
const lane = '[data-state-partition="0"]';

async function expectLookup(part: Locator, key: string) {
  await expect(part).toHaveAttribute("data-activity-key", key);
  await expect(part.locator("[data-aggregate-source]")).toHaveAttribute(
    "data-source-key",
    key,
  );
  await expect(part.locator("[data-aggregate-calculation]")).toHaveAttribute(
    "data-aggregate-calculation",
    key,
  );
  const path = part.locator("[data-aggregate-key-path]");
  await expect(path).toHaveAttribute("data-aggregate-key-path", key);
  const selected = part.locator('[data-aggregate-highlight="true"]');
  await expect(selected).toHaveAttribute("data-group-key", key);
  const row = await selected.locator("rect").boundingBox();
  const end = await path
    .locator("path")
    .evaluate(
      (el: SVGPathElement) =>
        el
          .getPointAtLength(el.getTotalLength())
          .matrixTransform(el.getScreenCTM()!).y,
    );
  expect(end).toBeCloseTo(row!.y + row!.height / 2, 1);
}

test("mixed COUNT follows the incoming group outside the sample through the next commit", async ({
  page,
}) => {
  await page.goto(peak);
  await page.getByRole("radio", { name: /mixed/ }).check();
  await page.locator('[data-plan-node="partial-count"]').press("Enter");
  const p = page.locator(lane);
  const slider = page.getByRole("slider", { name: "Checkpoint" });
  await slider.fill("4");
  await expectLookup(p, "1@12");
  const group = p.locator('[data-group-key="1@12"]');
  await expect(group).toContainText("count 17");
  await expect(p.locator("[data-aggregate-calculation]")).toContainText(
    "17 + 17",
  );
  await expect(p).not.toContainText("17 + 17 = 34");
  await p.locator("[data-aggregate-source]").press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Station 1 · 12:00");
  await expect(dialog).toContainText("Not yet committed");
  await dialog
    .getByRole("button", { name: "Inspect full input batch" })
    .click();
  await expect(dialog).toHaveAccessibleName("RecordBatch B2");
  await expect(dialog.locator("tbody tr")).toHaveCount(486);
  await page.keyboard.press("Escape");
  await slider.fill("6");
  await expectLookup(p, "1@01");
  await expect(group).toContainText("count 34");
  await expect(p).toContainText("Last · 1@12 · 17 + 17 = 34");
  await group.press("Enter");
  await expect(dialog).toContainText("17 + 17 = 34");
  await page.keyboard.press("Escape");
  await slider.fill("4");
  await expect(group).toContainText("count 17");
});

test("mixed join Final COUNT previews partial rows on input and distinct groups on output", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(`${peak}-join`);
  await page.getByRole("radio", { name: /mixed/ }).check();
  await page.locator('[data-plan-node="count"]').press("Enter");
  const slider = page.getByRole("slider");
  const p0 = page.locator('.fp-streams [data-partition="0"]');
  const dialog = page.getByRole("dialog");
  for (const [step, stage, rows, first] of [
    [48, "transfer", 480, 25],
    [49, "output", 120, 98],
  ] as const) {
    await slider.fill(String(step));
    const batch = p0.locator(`[data-stage="${stage}"]`);
    await expect(batch).toContainText(`Station 12 · 00:00 · ${first}`);
    await expect(batch).toContainText(`… ${rows - 2} more rows`);
    await expect(
      page.locator(`.fp-streams [data-stage="${stage}"]`),
    ).toHaveCount(4);
    await batch.getByText(`… ${rows - 2} more rows`).click();
    await expect(dialog.locator("tbody tr")).toHaveCount(rows);
    await page.keyboard.press("Escape");
  }
  await expect(p0).toContainText("480 partial counts → 120 groups");
  await expect(page.locator('.fp-streams [data-partition="1"]')).toContainText(
    "488 partial counts → 122 groups",
  );
  await slider.fill("48");
  await expect(p0).not.toContainText("120 groups");
});

test("mixed FinalPartitioned merges all four matching states, not the four leading rows", async ({
  page,
}) => {
  await page.goto(peak);
  await page.getByRole("radio", { name: /mixed/ }).check();
  await page.locator('[data-plan-node="count"]').press("Enter");
  const slider = page.getByRole("slider", { name: "Checkpoint" });
  const p = page.locator(lane);
  await slider.fill("47");
  await expect(p).toContainText("Merging 480 partial counts");
  await expect(p).toContainText("4 of 480 states");
  await expect(p).toContainText("25 + 24 + 25 + 24");
  await expect(p.locator("[data-aggregate-completed]")).toHaveCount(0);
  await slider.fill("48");
  await expect(p).toContainText("25 + 24 + 25 + 24 = 98");
  await page.getByLabel("Focus operator").selectOption("max");
  await slider.fill("56");
  await expect(p).toContainText("MAX(98, 195, 195, 195) = 195");
});

test("a sorted COUNT receipt is separate from the next live lookup; MAX includes losing candidates", async ({
  page,
}) => {
  await page.emulateMedia({
    colorScheme: "dark",
    reducedMotion: "no-preference",
  });
  await page.goto(peak);
  await page.locator('[data-plan-node="count"]').press("Enter");
  const p = page.locator(lane);
  const slider = page.getByRole("slider", { name: "Checkpoint" });
  await slider.fill("5");
  await expectLookup(p, "1@00");
  await expect(p).toContainText("1,024 + 342");
  await expect(p).not.toContainText("1,366");
  await slider.fill("6");
  await expectLookup(p, "1@01");
  await expect(page.locator('[data-batch-id="count:P0:2"]')).not.toContainText(
    "more rows",
  );
  await expect(p.locator('[data-aggregate-completed="1@00"]')).toContainText(
    "1@00",
  );
  await expect(p.locator("[data-aggregate-calculation]")).toContainText(
    "682 + 1",
  );
  await expect(p.locator("[data-aggregate-count-update]")).toContainText(
    "1,024 + 342 = 1,366",
  );
  await page.getByLabel("Focus operator").selectOption("max");
  await slider.fill("22");
  await expectLookup(p, "1");
  await expect(p).toContainText("MAX(1,366, 683, 683)");
  await slider.fill("25");
  await expect(p).toContainText("MAX(1,366, 683, 683) = 1,366");
});

test("pressure clears the old lifetime and a later merge retains every repeated count state", async ({
  page,
}) => {
  await page.goto(peak);
  await page.getByRole("radio", { name: /mixed/ }).check();
  await page.getByText("What if?", { exact: true }).click();
  await page
    .getByRole("checkbox", { name: "Simulate memory pressure" })
    .check();
  await page.locator('[data-plan-node="partial-count"]').press("Enter");
  const slider = page.getByRole("slider", { name: "Checkpoint" });
  const p = page.locator(lane);
  await slider.fill("5");
  await expect(p.locator("[data-group-key]")).toHaveCount(0);
  await expect(p.locator('[data-aggregate-completed="1@00"]')).toContainText(
    "pressure",
  );
  await expect(p).toContainText("New key · 1@12");
  await slider.fill("7");
  await expect(p.locator('[data-group-key="1@12"]')).toContainText("count 17");
  await page.getByLabel("Focus operator").selectOption("count");
  await slider.fill("29");
  await expectLookup(p, "19@13");
  await p.locator("[data-aggregate-source]").press("Enter");
  await expect(page.getByRole("dialog")).toContainText(
    "1 + 1 + 1 + 2 + 2 + 1 + 1 + 1 + 1",
  );
  await page.keyboard.press("Escape");
  await slider.fill("32");
  await expect(p.locator('[data-aggregate-highlight="true"]')).toContainText(
    "count 21",
  );
  await slider.fill("74");
  await expect(p.locator('[data-aggregate-completed="21@11"]')).toHaveText(
    "Station 21 · 11:00 → 97",
  );
  await expect(p).toContainText("9,600 partial counts → 120 groups");
});

test("join MAX keeps both key columns and all candidate values through station changes and EOF", async ({
  page,
}) => {
  await page.goto(`${peak}-join`);
  await page.locator('[data-plan-node="max"]').press("Enter");
  const slider = page.getByRole("slider", { name: "Checkpoint" });
  const p = page.locator(lane);
  await slider.fill("130");
  const chip = p.locator("[data-aggregate-source]");
  await expect(chip).toHaveAttribute("data-source-key", "1 · Dock 1");
  await expect(p).toContainText("New key · 1 · Dock 1");
  await expect(p).toContainText("24 of 46 hourly counts");
  await chip.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("1 · Dock 1");
  await expect(dialog).toContainText("1,364, 682, 682, 682");
  await page.keyboard.press("Escape");
  await slider.fill("131");
  await expect(p.locator("[data-aggregate-completed]")).toContainText(
    "1 · Dock 1",
  );
  await expect(p.locator("[data-group-key]")).toHaveAttribute(
    "data-group-key",
    "2 · Dock 2",
  );
  await chip.press("Enter");
  await expect(dialog).toContainText("Last committed batch");
  await expect(dialog).toContainText("1,364, 682, 682, 682) = 1,366");
  await page.keyboard.press("Escape");
  await slider.fill("134");
  await expect(p).toContainText("Input complete");
  await expect(p.locator("[data-aggregate-key-path]")).toHaveCount(0);
  await expect(p.locator("[data-aggregate-completed]")).toContainText(
    "2 · Dock 2",
  );
});
