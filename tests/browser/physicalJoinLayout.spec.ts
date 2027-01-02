import { expect, test, type Locator } from "@playwright/test";

async function bounds(locator: Locator) {
  return locator.evaluate((el) => {
    const { left, width, top, bottom } = el.getBoundingClientRect();
    return { x: left + width / 2, top, bottom };
  });
}

test("probe paths connect each live batch to its own join lane across pan and fit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1080 });
  await page.goto("/tests/browser/fixtures/custom-plans.html");
  await page.getByText("Branching plan").click();
  await page.getByRole("slider").fill("8");
  const join = page.locator('[data-plan-node="2"]');
  const viewport = page.getByLabel("Scrollable plan");
  const checkRoutes = async () => {
    await expect(page.locator('[data-transfer="4"]')).toHaveCount(2);
    await expect(join.locator("[data-probe-route]")).toHaveCount(2);
    for (const p of [0, 1]) {
      const batch = await bounds(page.locator(`[data-batch-id="4:P${p}-B1"]`));
      const lane = await bounds(join.locator(`[data-partition="${p}"]`));
      const label = await bounds(
        join.getByText(`Probe P${p}`, { exact: true }),
      );
      const route = join.locator(`[data-probe-route="${p}"]`);
      const [start, end] = await route.evaluate((path: SVGPathElement) =>
        [0, path.getTotalLength()].map((length) => {
          const point = path.getPointAtLength(length);
          const { x, y } = point.matrixTransform(path.getScreenCTM()!);
          return { x, y };
        }),
      );
      expect(start.x).toBeCloseTo(batch.x, 1);
      expect(start.x).toBeCloseTo(label.x, 1);
      expect(end.x).toBeCloseTo(lane.x, 1);
      expect(start.y).toBeLessThan(label.top);
      expect(end.y).toBeLessThan(start.y);
      expect(end.y).toBeGreaterThanOrEqual(lane.bottom);
      expect(end.y - lane.bottom).toBeLessThan(8);
    }
  };
  await checkRoutes();
  await page.setViewportSize({ width: 390, height: 820 });
  await viewport.evaluate((el) => (el.scrollLeft = el.scrollWidth));
  expect(await viewport.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await checkRoutes();
  await page.getByRole("button", { name: "Fit plan" }).click();
  await expect
    .poll(() => viewport.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBe(0);
  await checkRoutes();
});
