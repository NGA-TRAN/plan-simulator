import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

async function settle(page: Page, time: string) {
  await page.getByRole("slider", { name: "Simulation time" }).fill(time);
  await page.mouse.move(0, 0);
  await page.evaluate(() => {
    (document.activeElement as HTMLElement)?.blur();
    return document.fonts.ready;
  });
}
async function apply(page: Page) {
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByTestId("time")).toContainText("0.0");
}

test("Buffer inline return releases permits and resumes the held batch", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/?lesson=buffer-exec");
  await settle(page, "6.2");
  await expect(page.locator("[data-buffer-consumer]")).toHaveText(
    "P0-B1 out · releases 64 B",
  );
  await expect(page.locator("[data-buffer-admitted]")).toHaveText(
    "Queued P0-B4",
  );
  await expect(page.locator(".buffer-flow")).toHaveScreenshot(
    "release-and-resume.png",
  );
});

test("Buffer distinguishes oversized memory from permits and zero capacity", async ({
  page,
}) => {
  await page.goto("/?lesson=buffer-exec");
  await page.getByLabel("Queue capacity (B)").selectOption("32");
  await page.getByLabel("Bytes per batch").selectOption("256");
  await apply(page);
  await settle(page, "4");
  await expect(page.locator("[data-buffer-resident]")).toHaveText(
    "= 512 B here",
  );
  await expect(page.locator(".buffer-flow")).toHaveScreenshot(
    "oversized-permits.png",
  );
  await page.getByLabel("Queue capacity (B)").selectOption("0");
  await page.getByLabel("Consumer starts at").selectOption("10");
  await apply(page);
  await settle(page, "7");
  await expect(page.getByTestId("buffer-queued")).toHaveText("6");
  await expect(page.locator("[data-buffer-permits]")).toHaveText(
    "0 B permits · unthrottled",
  );
  await expect(page.locator(".buffer-flow")).toHaveScreenshot(
    "zero-capacity.png",
  );
});

test("Buffer shows an early consumer waiting without any returned batch", async ({
  page,
}) => {
  await page.goto("/?lesson=buffer-exec");
  await page.getByLabel("Producer interval").selectOption("4");
  await page.getByLabel("Consumer starts at").selectOption("0");
  await apply(page);
  await settle(page, "3.9");
  await expect(page.locator("[data-buffer-consumer]")).toHaveText(
    "Waiting for data",
  );
  await expect(page.getByTestId("buffer-output")).toHaveText("0");
  await expect(page.locator(".buffer-flow")).toHaveScreenshot(
    "waiting-for-data.png",
  );
});
