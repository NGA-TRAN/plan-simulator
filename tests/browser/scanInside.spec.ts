import { expect, test } from "@playwright/test";

test("Scan explains only consumed reads, retained rows and actual batch returns", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await page.goto("/");
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  const slider = page.getByRole("slider", { name: "Simulation time" });
  const card = page.getByTestId("run-1");
  const inside = card.locator('[data-scan-inside="0"]');
  await slider.fill("0.5");
  await expect(inside.locator("[data-scan-read-rows]")).toHaveText(
    "Await data",
  );
  await expect(inside.locator("[data-scan-flow-particle]")).toHaveCount(0);
  await expect(card.getByTestId("batches")).toHaveText("0/80");
  await slider.fill("1.2");
  await expect(inside.locator("[data-scan-read]")).toHaveText("Read F1·1");
  await expect(inside.locator("[data-scan-read-rows]")).toHaveText("300 rows");
  await expect(inside.locator("[data-scan-output]")).toHaveText("300 rows");
  const particle = inside.locator("[data-scan-flow-particle]");
  const before = await particle.getAttribute("cy");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(100);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const moved = await particle.getAttribute("cy");
  expect(moved).not.toEqual(before);
  await page.clock.runFor(300);
  await expect(particle).toHaveAttribute("cy", moved!);
  await slider.fill("2.2");
  await expect(inside).toHaveAttribute("data-scan-read-file", "1");
  await expect(inside.locator("[data-scan-read]")).toHaveText("Read F1·2");
  await expect(inside.locator('[data-scan-node="read"]')).toHaveAttribute(
    "stroke",
    (await card
      .locator('[data-batch-id="F1-B2"] [data-data-band]')
      .getAttribute("fill")) as string,
  );
  await page.getByLabel("Filter while reading", { exact: true }).check();
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await slider.fill("1.2");
  await expect(inside.locator("[data-scan-filter]")).toHaveText("90 kept");
  await expect(inside.locator("[data-scan-removed]")).toHaveText("210 removed");
  await expect(inside.locator("[data-scan-buffer]")).toHaveText("90/300 held");
  await expect(inside.locator("[data-scan-packing]")).toHaveText("0 + 90 = 90");
  await expect(inside.locator("[data-scan-output]")).toHaveText("No output");
  await expect(card.getByTestId("batches")).toHaveText("0/40");
  await slider.fill("2.2");
  await expect(inside.locator("[data-scan-output]")).toHaveText("180 rows");
  await expect(inside.locator("[data-scan-packing]")).toHaveText(
    "90 + 90 = 180",
  );
  await expect(inside.locator("[data-scan-buffer]")).toHaveText("0/300 held");
  await expect(inside).toContainText("File ended");
  await expect(card.getByTestId("batches")).toHaveText("1/40");
  await page.getByLabel("Rows kept (%)", { exact: true }).fill("0");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await slider.fill("1.2");
  await expect(inside.locator("[data-scan-filter]")).toHaveText("0 kept");
  await expect(inside.locator("[data-scan-output]")).toHaveText("No output");
  await expect(card.locator("[data-batch-id]")).toHaveCount(0);
  await slider.fill("80");
  await expect(card.getByTestId("files")).toHaveText("40/40");
  await expect(card.getByTestId("batches")).toHaveText("0/0");
  await expect(inside).toContainText("End of stream");
});

test("Scan internal stages fit collapsed streams and four ordered partitions on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("Third partition target").fill("16");
  await page.getByLabel("Rows per batch", { exact: true }).fill("8192");
  await page.getByLabel("Filter while reading", { exact: true }).check();
  await page.getByLabel("Rows kept (%)", { exact: true }).fill("75");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await page.getByRole("slider", { name: "Simulation time" }).fill("2.2");
  const collapsed = page.getByTestId("run-16");
  await expect(collapsed.locator("[data-scan-inside]")).toHaveCount(4);
  await expect(
    collapsed.locator('[data-scan-inside="0"] [data-scan-output]'),
  ).toHaveText("8192 + 4096");
  await expect(
    collapsed.getByText("12 more streams", { exact: true }),
  ).toBeVisible();
  for (const label of await collapsed
    .locator("[data-scan-inside] text")
    .all()) {
    expect(
      await label.evaluate((el) => (el as SVGGraphicsElement).getBBox().width),
    ).toBeLessThanOrEqual(64);
  }
  await page
    .getByRole("button", { name: "Partitioning & file order", exact: true })
    .click();
  await page.getByLabel("Partitions per scan").selectOption("4");
  await page.getByLabel("Filter while reading", { exact: true }).check();
  await page.getByLabel("Rows kept (%)", { exact: true }).fill("75");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await page.getByRole("slider", { name: "Simulation time" }).fill("2.2");
  for (const order of ["sorted", "unordered"]) {
    const card = page.getByTestId(`partition-scan-${order}`);
    await expect(card.locator("[data-scan-inside]")).toHaveCount(4);
    await expect(card.locator("[data-scan-output]")).toHaveText(
      Array(4).fill("50 + 25"),
    );
    await expect(card.locator("[data-scan-packing]")).toHaveText(
      Array(4).fill("37 + 38 = 75"),
    );
    const box = (await card.getByTestId("operator-box").boundingBox())!;
    for (const flow of await card.locator("[data-scan-inside]").all()) {
      const bounds = (await flow.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(box.x);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(box.x + box.width);
      expect(bounds.y).toBeGreaterThan(box.y);
      expect(bounds.y + bounds.height).toBeLessThan(box.y + box.height);
    }
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
