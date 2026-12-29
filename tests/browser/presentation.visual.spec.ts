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

for (const [lesson, time] of [
  ["datasource-exec", "1.2"],
  ["repartition-exec", "3"],
  ["aggregate-exec", "4.2"],
  ["projection-exec", "1.7"],
  ["buffer-exec", "6.2"],
  ["hash-join-exec", "12.3"],
  ["sort-exec", "4.5"],
]) {
  test(`${lesson} uses shared dark surfaces and readable data`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`/?lesson=${lesson}`);
    await settle(page, time);
    await expect(page).toHaveScreenshot(`${lesson}-dark.png`, {
      fullPage: true,
    });
  });
}

test("dark Scan partition shades and expanded inspector", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/?lesson=datasource-exec");
  await page
    .getByRole("button", { name: "Partitioning & file order", exact: true })
    .click();
  await settle(page, "3.2");
  await expect(page).toHaveScreenshot("partitioned-scan-dark.png", {
    fullPage: true,
  });
  await page.getByRole("button", { name: "How to read this" }).click();
  await page.mouse.move(0, 0);
  await expect(page.getByRole("dialog")).toHaveScreenshot(
    "scan-guide-dark.png",
  );
});

test("dark Aggregate connected stages share their operator surfaces", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/?lesson=aggregate-exec");
  await page
    .getByRole("button", {
      name: "Partial + Repartition + FinalPartitioned",
      exact: true,
    })
    .click();
  await settle(page, "6.5");
  await expect(page).toHaveScreenshot("aggregate-pipeline-dark.png", {
    fullPage: true,
  });
});

test("dark HashJoin has three vertical probe lanes and separate output batches", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/?lesson=hash-join-exec");
  await page.getByLabel("Probe partitions").selectOption("3");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await settle(page, "9.3");
  await expect(page.locator("[data-join-probe-frame]")).toHaveCount(3);
  await expect(page.locator("[data-join-emitting]")).toHaveCount(3);
  await expect(page.locator(".hashjoin-flow")).toHaveScreenshot(
    "join-vertical-three-dark.png",
  );
});

test("dark compact HashJoin shows the shared filter at each source", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/?lesson=hash-join-exec");
  await page.getByRole("tab", { name: "Dynamic filtering" }).click();
  await page.getByLabel("Join mode").selectOption("collect-left");
  await page.getByLabel("Probe partitions").selectOption("3");
  await page.locator(".join-options summary").click();
  await page.getByLabel("Include NULL keys").check();
  await page.getByLabel("NULL equals NULL").check();
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await page.getByRole("button", { name: "Compact view" }).click();
  await settle(page, "13.1");
  await expect(page.locator('[data-filter-from="0"]')).toHaveCount(3);
  await expect(page.locator("[data-join-pruned-row]")).toHaveCount(3);
  await expect(page.locator(".hashjoin-flow")).toHaveScreenshot(
    "join-filter-compact-dark.png",
  );
});

test("dark mobile Date bin keeps values and optional details legible", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/?lesson=projection-exec");
  await page.getByRole("tab", { name: "Date bin", exact: true }).click();
  await settle(page, "3.3");
  await expect(page).toHaveScreenshot("projection-mobile-dark.png", {
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Projected rows", exact: true })
    .click();
  await page.mouse.move(0, 0);
  await expect(page.getByRole("dialog")).toHaveScreenshot(
    "projection-results-dark.png",
  );
});
