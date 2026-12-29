import { expect, test } from "@playwright/test";

test("Repartition explains per-input round-robin and retained Hash rows on the same clock", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await page.goto("/?lesson=repartition-exec");
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  await page
    .getByRole("combobox", { name: "Input partitions", exact: true })
    .selectOption("2");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  const slider = page.getByRole("slider", { name: "Simulation time" });
  const rr = page.getByTestId("repartition-round-robin");
  const hash = page.getByTestId("repartition-hash");
  await slider.fill("2.1");
  await expect(
    rr.locator('[data-route-cue="0"] [data-route-destination]'),
  ).toHaveText("→ O0 · batch");
  await expect(rr.locator('[data-route-cue="1"]')).toContainText("waiting");
  await expect(rr.locator('[data-assembly-send="whole"]')).toHaveCount(0);
  await slider.fill("2.3");
  await expect(
    rr.locator('[data-route-cue="1"] [data-route-destination]'),
  ).toHaveText("→ O1 · batch");
  await expect(
    hash.locator('[data-assembly-output="1"] [data-assembly-held]'),
  ).not.toBeVisible();
  await expect(hash.locator('[data-assembly-output="1"]')).toContainText(
    "routing",
  );
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(100);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const paused = await hash.locator(".repartition-diagram").innerHTML();
  await page.clock.runFor(300);
  expect(await hash.locator(".repartition-diagram").innerHTML()).toBe(paused);
  await slider.fill("3");
  await expect(
    rr.locator('[data-assembly-output="0"] [data-assembly-reason]'),
  ).toHaveText("Sent 6 · whole batch");
  await expect(hash.locator("[data-assembly-held]")).toHaveText(
    Array(3).fill("4/6 held"),
  );
  await expect(hash.locator("[data-assembly-reason]")).toHaveText(
    Array(3).fill("Waiting for rows"),
  );
  await expect(hash.getByTestId("rows-emitted")).toHaveText("0/72");
  await slider.fill("4.3");
  await expect(
    rr.locator('[data-route-cue="0"] [data-route-destination]'),
  ).toHaveText("→ O1 · batch");
  await expect(
    rr.locator('[data-route-cue="1"] [data-route-destination]'),
  ).toHaveText("→ O2 · batch");
  await slider.fill("5");
  await expect(hash.locator("[data-assembly-reason]")).toHaveText(
    Array(3).fill("Sent 6 · assembled"),
  );
  await expect(hash.getByTestId("rows-emitted")).toHaveText("18/72");
  await slider.fill("3");
  await expect(hash.locator("[data-assembly-held]")).toHaveText(
    Array(3).fill("4/6 held"),
  );
  await hash
    .getByRole("button", { name: "Inspect output 0", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    hash.locator('[data-assembly-output="0"] [data-assembly-held]'),
  ).toHaveText("4/6 held");
});

test("Repartition distinguishes hot whole pieces and EOF tails on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?lesson=repartition-exec");
  await page
    .getByRole("combobox", { name: "Input partitions", exact: true })
    .selectOption("2");
  await page.getByLabel("Key distribution").selectOption("mostly-a");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await page.getByRole("button", { name: "Hash by key", exact: true }).click();
  const card = page.getByTestId("repartition-hash");
  const slider = page.getByRole("slider", { name: "Simulation time" });
  await slider.fill("3");
  await expect(
    card.locator('[data-assembly-output="0"] [data-assembly-reason]'),
  ).toHaveText("Sent 4 · whole piece");
  await expect(
    card.locator('[data-assembly-output="1"] [data-assembly-held]'),
  ).toHaveText("2/6 held");
  await expect(card.getByTestId("rows-emitted")).toHaveText("9/72");
  const operator = (await card
    .getByTestId("repartition-operator")
    .boundingBox())!;
  for (const cue of await card.locator("[data-assembly-output]").all()) {
    const box = (await cue.boundingBox())!;
    expect(box.x).toBeGreaterThan(operator.x);
    expect(box.x + box.width).toBeLessThan(operator.x + operator.width);
    expect(box.y + box.height).toBeLessThan(operator.y + operator.height);
  }
  await slider.fill("13.1");
  await expect(
    card.locator('[data-assembly-output="1"] [data-assembly-reason]'),
  ).toHaveText("Sent 3 · EOF tail");
  await expect(
    card.locator('[data-assembly-output="2"] [data-assembly-reason]'),
  ).toHaveText("Sent 3 · EOF tail");
  await expect(card.getByTestId("rows-emitted")).toHaveText("72/72");
  await expect(card.locator("[data-assembly-held]")).toHaveText(
    Array(3).fill("0/6 held"),
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
