import { test, expect } from "@playwright/test";

const lessons = [
  "datasource-exec",
  "filter-exec",
  "repartition-exec",
  "aggregate-exec",
  "projection-exec",
  "buffer-exec",
  "hash-join-exec",
  "sort-exec",
  "sort-preserving-merge-exec",
  "coalesce-partitions-exec",
  "local-limit-exec",
  "global-limit-exec",
  "bounded-window-agg-exec",
];

test("the lesson picker lists the supported operators in order", async ({
  page,
}) => {
  await page.goto("/");
  const options = page.getByLabel("Basic operators").getByRole("option");
  await expect(options).toHaveCount(lessons.length);
  expect(
    await options.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("value")),
    ),
  ).toEqual(lessons);
});

for (const scheme of ["light", "dark"] as const) {
  test(`every lesson shares opaque operator and activity surfaces in ${scheme} mode`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    let operatorPaint: string | undefined;
    let activityPaint: string | undefined;
    for (const lesson of lessons) {
      await page.goto(`/?lesson=${lesson}`);
      const operator = page.locator('[data-surface="operator"]');
      await expect(operator.first(), lesson).toBeAttached();
      const paints = await operator.evaluateAll((nodes) =>
        nodes.map((node) => ({
          fill: getComputedStyle(node).fill,
          opacity: getComputedStyle(node).fillOpacity,
        })),
      );
      operatorPaint ??= paints[0].fill;
      for (const paint of paints) {
        expect(paint.fill, lesson).toBe(operatorPaint);
        expect(paint.opacity).toBe("1");
      }
      const work = page.locator('[data-surface="activity"]');
      expect(await work.count(), lesson).toBeGreaterThan(0);
      const activities = await work.evaluateAll((nodes) =>
        nodes.map((node) => ({
          fill: getComputedStyle(node).fill,
          opacity: getComputedStyle(node).fillOpacity,
        })),
      );
      activityPaint ??= activities[0].fill;
      for (const paint of activities) {
        expect(paint.fill, lesson).toBe(activityPaint);
        expect(paint.opacity).toBe("1");
      }
      expect(operatorPaint).not.toBe(activityPaint);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      if (lesson === "datasource-exec") {
        const lane = page
          .getByTestId("run-1")
          .locator(".lane-backdrop")
          .first();
        const beforeHover = await lane.evaluate(
          (node) => getComputedStyle(node).fill,
        );
        await lane.hover({ position: { x: 10, y: 10 } });
        const hover = await lane.evaluate((node) => {
          const swatch = document.createElement("span");
          swatch.style.backgroundColor = "var(--accent-surface)";
          document.body.append(swatch);
          const expected = getComputedStyle(swatch).backgroundColor;
          swatch.remove();
          return { actual: getComputedStyle(node).fill, expected };
        });
        expect(hover.actual).toBe(hover.expected);
        expect(hover.actual).not.toBe(beforeHover);
        await page.mouse.move(0, 0);
      }
      if (lesson === "aggregate-exec") {
        await page
          .getByRole("button", {
            name: "Partial + Repartition + FinalPartitioned",
            exact: true,
          })
          .click();
        const stages = page.locator('[data-surface="operator"]');
        await expect(stages).toHaveCount(3);
        expect(
          await stages.evaluateAll((nodes) =>
            nodes.map((node) => getComputedStyle(node).fill),
          ),
        ).toEqual([operatorPaint, operatorPaint, operatorPaint]);
      }
    }
  });
}

test("theme follows system changes and accepts an explicit host override without losing playback position", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/?lesson=projection-exec");
  const frame = page.locator('[data-surface="operator"]');
  const slider = page.getByRole("slider", { name: "Simulation time" });
  await slider.fill("3.3");
  const light = await frame.evaluate((node) => getComputedStyle(node).fill);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect
    .poll(() => frame.evaluate((node) => getComputedStyle(node).fill))
    .not.toBe(light);
  await expect(slider).toHaveValue("3.3");
  await page
    .locator(".app-shell")
    .evaluate((node) => node.setAttribute("data-theme", "light"));
  await expect
    .poll(() => frame.evaluate((node) => getComputedStyle(node).fill))
    .toBe(light);
  await expect(slider).toHaveValue("3.3");
});

test("one-times playback advances at the same rate in every lesson and changing speed preserves position", async ({
  page,
}) => {
  const start = Date.parse("2026-01-01T00:00:00Z");
  await page.clock.install({ time: new Date(start) });
  for (const [index, lesson] of lessons.entries()) {
    await page.goto(`/?lesson=${lesson}`);
    await page.clock.pauseAt(new Date(start + (index + 1) * 60_000));
    const slider = page.getByRole("slider", { name: "Simulation time" });
    await slider.fill("2");
    await page.getByRole("button", { name: "Play", exact: true }).click();
    await page.clock.runFor(600);
    // Read the precise controlled value: the range thumb rounds to its step.
    const normal = Number(await slider.getAttribute("value"));
    expect(normal, lesson).toBeCloseTo(2.6, 1);
    await page
      .getByRole("combobox", { name: "Playback speed" })
      .selectOption("2");
    expect(Number(await slider.getAttribute("value"))).toBe(normal);
    await page.clock.runFor(600);
    expect(Number(await slider.getAttribute("value")), lesson).toBeCloseTo(
      normal + 1.2,
      1,
    );
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    const paused = await slider.inputValue();
    await page.clock.runFor(600);
    await expect(slider).toHaveValue(paused);
  }
});
