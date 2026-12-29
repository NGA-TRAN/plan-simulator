import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
async function settle(page: Page, time: string) {
  await page.getByRole("slider", { name: "Simulation time" }).fill(time);
  await page.mouse.move(0, 0);
  await page.evaluate(() => {
    (document.activeElement as HTMLElement)?.blur();
    return document.fonts.ready;
  });
}
test("operators projection emerges with transformed columns", async ({
  page,
}) => {
  await page.goto("/?lesson=projection-exec");
  await settle(page, "3.3");
  await expect(
    page.locator('[data-flow-output] [data-projection-row="R2"] text'),
  ).toHaveText(["2", "6", "8"]);
  await expect(page).toHaveScreenshot("projection.png", { fullPage: true });
});
test("operators projection inline arithmetic flow and partial upstream batches", async ({
  page,
}) => {
  await page.goto("/?lesson=projection-exec");
  await settle(page, "1.7");
  await expect(
    page.locator('[data-inline-output="a + b"] [data-vector-value]'),
  ).toHaveText(["3", "6"]);
  await expect(page.locator(".projection-flow")).toHaveScreenshot(
    "projection-inline-arithmetic.png",
  );
});
test("operators projection inline Date bin flow includes NULL", async ({
  page,
}) => {
  await page.goto("/?lesson=projection-exec");
  await page.getByRole("tab", { name: "Date bin", exact: true }).click();
  await settle(page, "5.7");
  await expect(
    page.locator(
      '[data-inline-output="date_bin(timestamp)"] [data-vector-value]',
    ),
  ).toHaveText(["60", "NULL"]);
  await expect(page.locator(".projection-flow")).toHaveScreenshot(
    "projection-inline-date-bin.png",
  );
});
test("operators projection mobile values and parallel partitions", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?lesson=projection-exec");
  await settle(page, "3.3");
  await expect(page).toHaveScreenshot("projection-mobile.png", {
    fullPage: true,
  });
  await page.getByLabel("Partitions", { exact: true }).selectOption("3");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await settle(page, "3.3");
  await expect(page).toHaveScreenshot("projection-mobile-partitions.png", {
    fullPage: true,
  });
});
test("operators projection Date bin values and optional projected rows", async ({
  page,
}) => {
  await page.goto("/?lesson=projection-exec");
  await page.getByRole("tab", { name: "Date bin", exact: true }).click();
  await settle(page, "3.3");
  await expect(
    page.locator('[data-flow-output] [data-projection-row="R1"] text'),
  ).toHaveText(["A", "-60", "10"]);
  await expect(page).toHaveScreenshot("projection-date-bin.png", {
    fullPage: true,
  });
  await page.getByRole("slider", { name: "Simulation time" }).fill("8.5");
  await page
    .getByRole("button", { name: "Projected rows", exact: true })
    .click();
  await page.mouse.move(0, 0);
  await expect(page.getByRole("dialog").locator("tbody tr")).toHaveCount(8);
  await expect(page.getByRole("dialog")).toHaveScreenshot(
    "projection-date-bin-results.png",
  );
});
test("operators projection Date bin three partitions fit desktop", async ({
  page,
}) => {
  await page.goto("/?lesson=projection-exec");
  await page.getByRole("tab", { name: "Date bin", exact: true }).click();
  await page.getByLabel("Partitions", { exact: true }).selectOption("3");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await settle(page, "5.7");
  expect(
    await page
      .locator(".operator-flow-scroll")
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  await expect(page).toHaveScreenshot("projection-date-bin-partitions.png", {
    fullPage: true,
  });
});
test("operators projection Date bin fits mobile and keeps parallel lanes scrollable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?lesson=projection-exec");
  await page.getByRole("tab", { name: "Date bin", exact: true }).click();
  await settle(page, "3.3");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await expect(page).toHaveScreenshot("projection-date-bin-mobile.png", {
    fullPage: true,
  });
  await page.getByLabel("Partitions", { exact: true }).selectOption("3");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await settle(page, "3.3");
  expect(
    await page
      .locator(".operator-flow-scroll")
      .evaluate((e) => e.scrollWidth > e.clientWidth),
  ).toBe(true);
  await expect(page).toHaveScreenshot(
    "projection-date-bin-mobile-partitions.png",
    { fullPage: true },
  );
});
test("operators projection inside arithmetic dependencies and assembled batch", async ({
  page,
}) => {
  await page.goto("/?lesson=projection-exec");
  await settle(page, "3.3");
  await page
    .getByRole("button", { name: "Inspect inside", exact: true })
    .click();
  const panel = page.getByRole("dialog");
  await panel
    .getByRole("button", { name: "Explain a + b", exact: true })
    .click();
  await page.mouse.move(0, 0);
  await panel.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect(panel.locator('[data-output-column="a + b"] li')).toHaveText([
    "3",
    "6",
  ]);
  await expect(panel).toHaveScreenshot("projection-inside-arithmetic.png");
  await panel
    .getByRole("button", { name: "Explain batch assembly", exact: true })
    .click();
  await page.mouse.move(0, 0);
  await panel.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect(panel).toHaveScreenshot("projection-inside-assembly.png");
});
test("operators projection inside Date bin input arrays and NULL results", async ({
  page,
}) => {
  await page.goto("/?lesson=projection-exec");
  await page.getByRole("tab", { name: "Date bin", exact: true }).click();
  await settle(page, "6.5");
  await page
    .getByRole("button", { name: "Inspect inside", exact: true })
    .click();
  const panel = page.getByRole("dialog");
  await panel
    .getByRole("button", { name: "Explain date_bin(timestamp)", exact: true })
    .click();
  await page.mouse.move(0, 0);
  await panel.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await expect(
    panel.locator('[data-output-column="date_bin(timestamp)"] li'),
  ).toHaveText(["60", "NULL"]);
  await expect(panel).toHaveScreenshot("projection-inside-date-bin.png");
});
test("operators projection inside mobile computation and assembly", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?lesson=projection-exec");
  await page.getByRole("tab", { name: "Date bin", exact: true }).click();
  await settle(page, "6.5");
  await page
    .getByRole("button", { name: "Inspect inside", exact: true })
    .click();
  const panel = page.getByRole("dialog");
  await panel
    .getByRole("button", { name: "Explain date_bin(timestamp)", exact: true })
    .click();
  await page.mouse.move(0, 0);
  await panel.evaluate((element) => {
    (document.activeElement as HTMLElement)?.blur();
    element.scrollTop = 0;
  });
  await expect(panel).toHaveScreenshot("projection-inside-mobile.png");
  await panel
    .getByRole("button", { name: "Explain batch assembly", exact: true })
    .click();
  await page.mouse.move(0, 0);
  await panel.evaluate((element) => {
    (document.activeElement as HTMLElement)?.blur();
    element.scrollTop = element.scrollHeight;
  });
  await expect(panel).toHaveScreenshot("projection-inside-mobile-assembly.png");
});
test("operators buffer queue and in-flight batch", async ({ page }) => {
  await page.goto("/?lesson=buffer-exec");
  await settle(page, "4");
  await expect(page).toHaveScreenshot("buffer-full.png", { fullPage: true });
});
test("operators hash join shows build state and duplicate pairs", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  await settle(page, "11.3");
  await expect(page.getByTestId("join-output")).toHaveText("7");
  await expect(page).toHaveScreenshot("hash-join.png", { fullPage: true });
});
test("operators hash join compact view shares the plan tray", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  await page.getByRole("tab", { name: "Partitioned", exact: true }).click();
  await page.getByRole("button", { name: "Compact view" }).click();
  await settle(page, "7.8");
  await expect(page.locator("[data-join-table]")).toHaveCount(2);
  await expect(page.locator("[data-join-probe]")).toHaveCount(2);
  await expect(page.getByTestId("join-output")).toHaveText("3");
  await expect(page.getByTestId("hashjoin-lesson")).toHaveScreenshot(
    "join-compact.png",
  );
});
test("operators shared build with three probe partitions", async ({ page }) => {
  await page.goto("/?lesson=hash-join-exec");
  await page.getByLabel("Probe partitions").selectOption("3");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await settle(page, "9.3");
  await expect(page).toHaveScreenshot("join-shared.png", { fullPage: true });
});
test("operators hash join collection and indexing are separate phases", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  await settle(page, "3.6");
  await expect(page.locator(".hashjoin-flow")).toHaveScreenshot(
    "join-build-collect.png",
  );
  await settle(page, "6.2");
  await expect(page.locator(".hashjoin-flow")).toHaveScreenshot(
    "join-build-index.png",
  );
});
test("operators hash join partition progress and final outer rows", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  await page.getByRole("tab", { name: "Partitioned", exact: true }).click();
  await settle(page, "4.8");
  await expect(page.locator(".hashjoin-flow")).toHaveScreenshot(
    "join-partition-progress.png",
  );
  await page.getByLabel("Join type").selectOption("full");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  const slider = page.getByRole("slider", { name: "Simulation time" });
  await settle(page, (await slider.getAttribute("max"))!);
  await expect(page.locator(".hashjoin-flow")).toHaveScreenshot(
    "join-full-remainder.png",
  );
});
test("operators dynamic filter waits then prunes at the probe source", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  await page
    .getByRole("tab", { name: "Dynamic filtering", exact: true })
    .click();
  await settle(page, "4.8");
  await expect(page.locator(".hashjoin-flow")).toHaveScreenshot(
    "join-filter-wait.png",
  );
  await settle(page, "10.1");
  await expect(page.locator('[data-probe-filter="0"]')).toContainText(
    "Sending R3: A",
  );
  await expect(page.locator('[data-join-pruned-row="R5"] text')).toHaveText([
    "R5",
    "D",
    "500",
    "Drop",
  ]);
  await expect(page.locator(".hashjoin-flow")).toHaveScreenshot(
    "join-filter-prune.png",
  );
  await page
    .getByLabel("Dynamic filter", { exact: true })
    .selectOption("hash-lookup");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await settle(page, "14.6");
  await expect(page.locator("[data-join-pruned-row]")).toHaveCount(4);
  await expect(page.locator(".hashjoin-flow")).toHaveScreenshot(
    "join-filter-hash.png",
  );
});
test("operators hash join mobile three partitions and NULL-equal semi shape", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?lesson=hash-join-exec");
  await page.getByRole("tab", { name: "Partitioned", exact: true }).click();
  await page.getByLabel("Probe partitions").selectOption("3");
  await page.getByLabel("Join type").selectOption("left-semi");
  await page.locator(".join-options summary").click();
  await page.getByLabel("Include NULL keys").check();
  await page.getByLabel("NULL equals NULL").check();
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  const slider = page.getByRole("slider", { name: "Simulation time" });
  await settle(page, (await slider.getAttribute("max"))!);
  await expect(page).toHaveScreenshot("join-mobile-three.png", {
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Joined rows", exact: false })
    .first()
    .click();
  await page.mouse.move(0, 0);
  await expect(page.getByRole("dialog")).toHaveScreenshot(
    "join-semi-null-results.png",
  );
});
test("operators mobile state and optional details", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?lesson=buffer-exec");
  await page.getByLabel("Partitions", { exact: true }).selectOption("3");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await settle(page, "4");
  await expect(page).toHaveScreenshot("mobile-buffer.png", { fullPage: true });
  await page.getByRole("button", { name: "How to read this" }).click();
  await page.mouse.move(0, 0);
  await expect(page.getByRole("dialog")).toHaveScreenshot("buffer-guide.png");
});
