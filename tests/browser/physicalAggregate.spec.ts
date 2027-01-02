import { expect, test } from "@playwright/test";

test("physical COUNT input, route, committed group and inspectors follow one key", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/tests/browser/fixtures/custom-plans.html");
  await page.getByRole("button", { name: "Branching plan" }).click();
  await page.locator('[data-plan-node="0"]').press("Enter");
  const slider = page.getByRole("slider");
  const lane = page.locator('[data-state-partition="0"]');
  const chip = lane.locator("[data-aggregate-source]");
  const group = lane.locator('[data-aggregate-highlight="true"]');
  await slider.fill("23");
  await expect(chip).toHaveAttribute("data-source-key", "40");
  await expect(lane.locator("[data-aggregate-key-path]")).toHaveAttribute(
    "data-aggregate-key-path",
    "40",
  );
  await expect(lane).toContainText("New key · 40");
  await expect(group).toHaveCount(0);
  const visible = await lane.evaluate((element) => {
    const entry = element.querySelector<SVGGraphicsElement>(
      "[data-aggregate-source]",
    )!;
    const clip = element.querySelector<SVGRectElement>("clipPath rect")!;
    return (
      entry.transform.baseVal.getItem(0).matrix.f + entry.getBBox().height <=
      clip.y.baseVal.value + clip.height.baseVal.value
    );
  });
  expect(visible).toBe(true);
  await chip.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Input rows for this key");
  await expect(dialog.locator("tbody").first().locator("tr")).toHaveCount(1);
  await expect(dialog.locator("tbody").first()).toHaveText("40");
  await page.keyboard.press("Escape");
  await slider.fill("24");
  await expect(group).toHaveAttribute("data-group-key", "40");
  await expect(group).toContainText("40 · COUNT 1");
  await expect(lane.locator("[data-aggregate-calculation]")).toHaveAttribute(
    "data-aggregate-calculation",
    "40",
  );
  await group.press("Enter");
  await expect(dialog).toContainText("Input rows processed for this key");
  await expect(dialog.locator("tbody").first()).toHaveText("40");
  await page.keyboard.press("Escape");
  await slider.fill("23");
  await expect(group).toHaveCount(0);
});
