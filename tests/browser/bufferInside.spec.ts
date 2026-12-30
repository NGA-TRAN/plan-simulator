import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

async function seek(page: Page, time: string) {
  await page.getByRole("slider", { name: "Simulation time" }).fill(time);
}

test("Buffer settings replace a playing run at zero without losing focus or speed", async ({
  page,
}) => {
  await page.goto("/?lesson=buffer-exec");
  await expect(
    page.getByRole("button", { name: "Apply", exact: true }),
  ).toHaveCount(0);
  const speed = page.getByLabel("Playback speed");
  const interval = page.getByLabel("Consumer interval");
  const play = page.getByRole("button", { name: "Play", exact: true });
  const slider = page.getByRole("slider", { name: "Simulation time" });
  await speed.selectOption("2");
  await seek(page, "7");
  await expect(page.getByTestId("buffer-output")).toHaveText("1");
  await play.click();
  await expect(
    page.getByRole("button", { name: "Pause", exact: true }),
  ).toBeVisible();
  await interval.focus();
  await interval.selectOption("1");
  await expect(interval).toBeFocused();
  await expect(slider).toHaveValue("0");
  await expect(play).toBeVisible();
  await expect(speed).toHaveValue("2");
  await expect(page.getByTestId("buffer-output")).toHaveText("0");
  await seek(page, "7");
  await expect(page.getByTestId("buffer-output")).toHaveText("2");
  await page.getByRole("button", { name: /Default example/ }).click();
  await expect(interval).toHaveValue("4");
  await expect(slider).toHaveValue("0");
  await seek(page, "7");
  await expect(page.getByTestId("buffer-output")).toHaveText("1");
});

test("Buffer shows permits, held memory and dequeue-to-producer resumption without changing counts", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await page.goto("/?lesson=buffer-exec");
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  const lane = page.locator('[data-buffer-partition="0"]');
  await seek(page, "4.4");
  await expect(lane.locator("[data-buffer-permits]")).toHaveText(
    "192/192 B permits",
  );
  await expect(lane.locator("[data-buffer-resident-parts]")).toHaveText(
    "192 queued + 64 held",
  );
  await expect(lane.locator("[data-buffer-resident]")).toHaveText(
    "= 256 B here",
  );
  await expect(lane.locator("[data-buffer-held]")).toHaveAttribute(
    "data-buffer-held",
    "P0-B4",
  );
  await expect(lane.locator("[data-buffer-producer]")).toContainText(
    "Waiting for permits",
  );
  await expect(page.getByTestId("buffer-output")).toHaveText("0");
  const upcoming = lane.locator('[data-flow-input] [role="button"]').first();
  const frozen = await upcoming.getAttribute("transform");
  await seek(page, "5");
  await expect(upcoming).toHaveAttribute("transform", frozen!);
  await seek(page, "6.2");
  await expect(lane.locator("[data-buffer-consumer]")).toHaveText(
    "P0-B1 out · releases 64 B",
  );
  await expect(lane.locator("[data-buffer-admitted]")).toHaveText(
    "Queued P0-B4",
  );
  expect(
    await lane
      .locator("[data-buffer-queued]")
      .evaluateAll((els) =>
        els.map((el) => el.getAttribute("data-buffer-queued")),
      ),
  ).toEqual(["P0-B2", "P0-B3", "P0-B4"]);
  const cells = await lane
    .locator('[data-buffer-queued] [role="button"]')
    .evaluateAll((els) =>
      els.map((el) => {
        const rect = el.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom };
      }),
    );
  for (let i = 1; i < cells.length; i++)
    expect(cells[i - 1].bottom).toBeLessThanOrEqual(cells[i].top);
  await expect(page.getByTestId("buffer-output")).toHaveText("1");
  const front = lane.locator('[data-buffer-queued="P0-B2"] [role="button"]');
  const before = await front.getAttribute("transform");
  const pulse = lane.locator("[data-buffer-release] circle");
  const beforePulse = await pulse.getAttribute("cy");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await page.clock.runFor(100);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  expect(await front.getAttribute("transform")).not.toBe(before);
  expect(await pulse.getAttribute("cy")).not.toBe(beforePulse);
  const paused = await lane.innerHTML();
  await page.clock.runFor(300);
  expect(await lane.innerHTML()).toBe(paused);
  await front.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toContainText("P0-B2");
  await expect(page.getByRole("dialog")).toContainText("2 rows");
  await page.keyboard.press("Escape");
  await seek(page, "14.2");
  await expect(lane.locator("[data-buffer-producer]")).toContainText(
    "Upstream ended",
  );
  await expect(page.getByTestId("buffer-output")).toHaveText("3");
  await expect(lane.locator("[data-buffer-queued]")).toHaveCount(3);
  await seek(page, "27.8");
  await expect(lane.locator("[data-buffer-consumer]")).toHaveText(
    "Stream drained",
  );
  await expect(page.getByTestId("buffer-output")).toHaveText("6");
  await expect(lane.locator("[data-buffer-resident]")).toHaveText("= 0 B here");
});

test("Buffer keeps per-partition oversized and zero-capacity accounting readable on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?lesson=buffer-exec");
  await page.getByLabel("Partitions", { exact: true }).selectOption("3");
  await page.getByLabel("Queue capacity (B)").selectOption("32");
  await page.getByLabel("Bytes per batch").selectOption("256");
  await seek(page, "4");
  await expect(page.locator("[data-buffer-permits]")).toHaveText(
    Array(3).fill("32/32 B permits"),
  );
  await expect(page.locator("[data-buffer-permit-rule]")).toHaveText(
    Array(3).fill("min(256, 32) = 32 B"),
  );
  await expect(page.locator("[data-buffer-resident]")).toHaveText(
    Array(3).fill("= 512 B here"),
  );
  await expect(page.getByTestId("buffer-queued")).toHaveText("3");
  await expect(page.getByTestId("buffer-inflight")).toHaveText("3");
  const scroller = page.locator(".operator-flow-scroll");
  await scroller.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
  });
  const held = page.getByRole("button", {
    name: "Inspect held outside queue P2-B2",
    exact: true,
  });
  await held.scrollIntoViewIfNeeded();
  await expect(held).toBeInViewport();
  await page.getByLabel("Queue capacity (B)").selectOption("0");
  await page.getByLabel("Consumer starts at").selectOption("10");
  await seek(page, "7");
  await expect(page.locator("[data-buffer-permits]")).toHaveText(
    Array(3).fill("0 B permits · unthrottled"),
  );
  await expect(page.getByTestId("buffer-queued")).toHaveText("18");
  await expect(page.getByTestId("buffer-inflight")).toHaveText("0");
  await expect(page.getByTestId("buffer-output")).toHaveText("0");
  await expect(page.locator("[data-buffer-resident]")).toHaveText(
    Array(3).fill("= 1536 B here"),
  );
  const last = page.locator(
    '[data-buffer-partition="2"] [data-buffer-queued="P2-B6"]',
  );
  await last.scrollIntoViewIfNeeded();
  await last.getByRole("button").click();
  await expect(page.getByRole("dialog")).toContainText("P2-B6");
  await page.keyboard.press("Escape");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await seek(page, "7");
  await page.getByRole("button", { name: "Inspect data" }).click();
  await expect(page.getByRole("dialog")).toContainText(
    "Queue permits charged: 0 / 0",
  );
});

test("Buffer consumer waits for real data and input batches move continuously at a fetch boundary", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/?lesson=buffer-exec");
  await page.getByLabel("Producer interval").selectOption("4");
  await page.getByLabel("Consumer starts at").selectOption("0");
  const lane = page.locator('[data-buffer-partition="0"]');
  await seek(page, "3.9");
  await expect(lane.locator("[data-buffer-consumer]")).toHaveText(
    "Waiting for data",
  );
  await expect(page.getByTestId("buffer-output")).toHaveText("0");
  await expect(lane.locator("[data-buffer-release]")).toHaveCount(0);
  const second = lane.getByRole("button", {
    name: "Inspect upstream P0-B2",
    exact: true,
  });
  const before = await second.getAttribute("transform");
  await seek(page, "4");
  const after = await second.getAttribute("transform");
  const y = (value: string) => Number(value.match(/ ([-\d.]+)\)/)![1]);
  expect(Math.abs(y(before!) - y(after!))).toBeLessThan(2);
  await expect(page.getByTestId("buffer-output")).toHaveText("1");
  await expect(page.getByTestId("buffer-queued")).toHaveText("0");
  await expect(lane.locator("[data-buffer-consumer]")).toHaveText(
    "P0-B1 out · releases 64 B",
  );
});
