import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

async function ready(page: Page, time: string) {
  await page.goto("/?lesson=repartition-exec");
  await page.getByRole("slider", { name: "Simulation time" }).fill(time);
  await page.mouse.move(0, 0);
  await page.evaluate(() => {
    (document.activeElement as HTMLElement)?.blur();
    return document.fonts.ready;
  });
}
test("repartition inline cues explain waiting and assembled output", async ({
  page,
}) => {
  await ready(page, "3.5");
  const diagram = page
    .getByTestId("repartition-hash")
    .locator(".repartition-diagram");
  await expect(diagram.locator("[data-assembly-held]")).toHaveText(
    Array(3).fill("2/6 held"),
  );
  await expect(diagram).toHaveScreenshot("inline-waiting.png");
  await page.getByRole("slider", { name: "Simulation time" }).fill("6.9");
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect(diagram.locator("[data-assembly-reason]")).toHaveText(
    Array(3).fill("Sent 6 · assembled"),
  );
  await expect(diagram).toHaveScreenshot("inline-assembled.png");
});
test("repartition mobile cues distinguish whole pieces and EOF tails", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page, "0");
  await page
    .getByRole("combobox", { name: "Input partitions", exact: true })
    .selectOption("2");
  await page.getByLabel("Key distribution").selectOption("mostly-a");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await page.getByRole("button", { name: "Hash by key", exact: true }).click();
  const diagram = page
    .getByTestId("repartition-hash")
    .locator(".repartition-diagram");
  await page.getByRole("slider", { name: "Simulation time" }).fill("3");
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect(diagram.locator('[data-assembly-output="0"]')).toHaveAttribute(
    "data-assembly-send",
    "whole",
  );
  await expect(diagram).toHaveScreenshot("inline-mobile-whole-piece.png");
  await page.getByRole("slider", { name: "Simulation time" }).fill("13.1");
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect(diagram.locator('[data-assembly-output="1"]')).toHaveAttribute(
    "data-assembly-send",
    "tail",
  );
  await expect(diagram).toHaveScreenshot("inline-mobile-eof-tail.png");
});
test("repartition comparison shows whole batches and split key rows", async ({
  page,
}) => {
  await ready(page, "2.3");
  await expect(
    page.getByTestId("repartition-hash").locator("[data-route-output]"),
  ).toHaveCount(3);
  await expect(page).toHaveScreenshot("comparison-routing.png", {
    fullPage: true,
  });
});
test("repartition hash holds small fragments inside the operator", async ({
  page,
}) => {
  await ready(page, "3.5");
  await expect(
    page.getByTestId("repartition-hash").getByTestId("rows-emitted"),
  ).toHaveText("0/36");
  await expect(page.getByTestId("repartition-hash")).toHaveScreenshot(
    "hash-assembly.png",
  );
});
test("repartition skew exposes output imbalance and partial batches", async ({
  page,
}) => {
  await ready(page, "0");
  await page
    .getByRole("combobox", { name: "Input partitions", exact: true })
    .selectOption("2");
  await page.getByLabel("Key distribution").selectOption("mostly-a");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await page.getByRole("slider", { name: "Simulation time" }).fill("13.1");
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect(
    page.getByTestId("repartition-hash").getByTestId("output-0-rows"),
  ).toHaveText("54 rows");
  await expect(page).toHaveScreenshot("skew-final-batches.png", {
    fullPage: true,
  });
});
test("repartition three inputs keep dense batches and controls readable", async ({
  page,
}) => {
  await ready(page, "0");
  await page
    .getByRole("combobox", { name: "Input partitions", exact: true })
    .selectOption("3");
  await page.getByLabel("Rows per batch", { exact: true }).fill("12");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await page.getByRole("slider", { name: "Simulation time" }).fill("4.5");
  const flights = page
    .getByTestId("repartition-hash")
    .locator('[data-output-batch^="O0"]');
  await expect(flights).toHaveCount(3);
  for (let i = 1; i < 3; i++) {
    const previousBottom = (await flights
      .nth(i - 1)
      .locator("[data-row-id] rect")
      .last()
      .boundingBox())!;
    const nextTop = (await flights
      .nth(i)
      .locator("[data-row-id] rect")
      .first()
      .boundingBox())!;
    expect(nextTop.y).toBeGreaterThan(previousBottom.y + previousBottom.height);
  }
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect(page).toHaveScreenshot("three-inputs.png", { fullPage: true });
});
test("repartition mobile focus keeps controls and batch flow accessible", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page, "3.5");
  await page.getByRole("button", { name: "Hash by key", exact: true }).click();
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot("mobile-hash.png", { fullPage: true });
});
test("repartition optional polling panel shows assembly and stepping", async ({
  page,
}) => {
  await ready(page, "2");
  await page
    .getByTestId("repartition-hash")
    .getByRole("button", { name: "Inspect output 0", exact: true })
    .click();
  await page.mouse.move(0, 0);
  await expect(page.getByRole("dialog")).toHaveScreenshot(
    "polling-inspector.png",
  );
});
test("repartition controlled motion emerges across the operator boundary", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  // One input has no routing stagger: its first output starts at 2.7.
  await ready(page, "2.7");
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(64);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.mouse.move(0, 0);
  const card = page.getByTestId("repartition-round-robin");
  const operator = (await card
    .getByTestId("repartition-operator")
    .boundingBox())!;
  const cell = (await card
    .locator('[data-output-batch="O0·B1"] g g rect')
    .first()
    .boundingBox())!;
  expect(cell.y).toBeLessThan(operator.y);
  expect(cell.y + cell.height).toBeGreaterThan(operator.y);
  await expect(card).toHaveScreenshot("batch-emerging.png");
});
