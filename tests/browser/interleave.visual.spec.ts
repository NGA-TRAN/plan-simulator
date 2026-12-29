import { expect, test, type Page } from "@playwright/test";

async function settle(page: Page, at?: string) {
  const slider = page.getByRole("slider", { name: "Simulation time" });
  await slider.fill(at ?? (await slider.getAttribute("max"))!);
  await page.mouse.move(0, 0);
  await page.evaluate(() => {
    (document.activeElement as HTMLElement)?.blur();
    return document.fonts.ready;
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto("/?lesson=interleave-exec");
});

test("InterleaveExec mid-run in light mode", async ({ page }) => {
  await settle(page, "3");
  await expect(page.getByTestId("interleave-output-partitions")).toHaveText(
    "3",
  );
  await expect(page.getByTestId("interleave-row-count")).toHaveText("6");
  await expect(page).toHaveScreenshot("interleave-light.png", {
    fullPage: true,
  });
});

test("InterleaveExec with three inputs and empty C P2 in dark mode", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.getByLabel("Inputs", { exact: true }).selectOption("3");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await settle(page);
  await expect(page.getByTestId("interleave-row-count")).toHaveText("20");
  await expect(
    page.getByRole("group", { name: "Output partition 2" }),
  ).toContainText("Empty");
  await expect(page.getByTestId("interleave-lesson")).toHaveScreenshot(
    "interleave-dark.png",
  );
});

test("UnionExec contrast with six output partitions", async ({ page }) => {
  await page.getByLabel("Operator", { exact: true }).selectOption("union");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await settle(page);
  await expect(page.getByTestId("interleave-output-partitions")).toHaveText(
    "6",
  );
  await expect(page.getByTestId("interleave-row-count")).toHaveText("16");
  await expect(page.getByTestId("interleave-lesson")).toHaveScreenshot(
    "union-contrast.png",
  );
});

test("InterleaveExec two partitions on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel("Partitions", { exact: true }).selectOption("2");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await settle(page, "3");
  await expect(page.getByTestId("interleave-output-partitions")).toHaveText(
    "2",
  );
  await expect(page).toHaveScreenshot("interleave-mobile.png", {
    fullPage: true,
  });
});
