import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";

function playbackControls(page: Page) {
  return {
    play: page.getByRole("button", { name: "Play", exact: true }),
    pause: page.getByRole("button", { name: "Pause", exact: true }),
    reset: page.getByRole("button", { name: "Reset", exact: true }),
    replay: page.getByRole("button", { name: "Replay", exact: true }),
    speed: page.getByRole("combobox", { name: "Playback speed" }),
    timeline: page.getByRole("slider", { name: "Simulation time" }),
  };
}

async function playbackTime(page: Page) {
  return Number(await playbackControls(page).timeline.inputValue());
}

for (const lesson of [
  "repartition-exec",
  "aggregate-exec",
  "projection-exec",
]) {
  test.describe(`${lesson} playback`, () => {
    test.beforeEach(async ({ page }) => {
      await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
      await page.goto(`/?lesson=${lesson}`);
      await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
    });

    test("changing speed preserves position", async ({ page }) => {
      const { play, speed, timeline } = playbackControls(page);
      await timeline.fill("2");
      await play.click();
      await page.clock.runFor(600);
      const normalSpeedTime = await playbackTime(page);
      expect(normalSpeedTime).toBeCloseTo(2.6, 1);

      await speed.selectOption("2");
      expect(await playbackTime(page)).toBe(normalSpeedTime);
      await page.clock.runFor(600);
      expect(await playbackTime(page)).toBeCloseTo(normalSpeedTime + 1.2, 1);
    });

    test("pause freezes the playhead", async ({ page }) => {
      const { play, pause } = playbackControls(page);
      await play.click();
      await page.clock.runFor(300);
      await pause.click();
      const pausedTime = await playbackTime(page);
      expect(pausedTime).toBeGreaterThan(0);

      await page.clock.runFor(600);
      expect(await playbackTime(page)).toBe(pausedTime);
    });

    test("seeking pauses playback", async ({ page }) => {
      const { play, timeline } = playbackControls(page);
      await play.click();
      await page.clock.runFor(300);

      await timeline.fill("1");
      await expect(play).toBeVisible();
      await page.clock.runFor(600);
      expect(await playbackTime(page)).toBe(1);
    });

    test("reset returns to zero and preserves speed", async ({ page }) => {
      const { play, reset, speed } = playbackControls(page);
      await speed.selectOption("2");
      await play.click();
      await page.clock.runFor(300);
      expect(await playbackTime(page)).toBeGreaterThan(0);

      await reset.click();
      await expect(play).toBeVisible();
      await expect(speed).toHaveValue("2");
      await page.clock.runFor(600);
      expect(await playbackTime(page)).toBe(0);
    });

    test("playback stops at the end and replay starts at zero", async ({
      page,
    }) => {
      const { play, replay, speed, timeline } = playbackControls(page);
      const end = Number(await timeline.getAttribute("max"));
      await speed.selectOption("2");
      await timeline.fill((end - 0.1).toFixed(1));
      await play.click();
      await page.clock.runFor(600);
      await expect(replay).toBeVisible();
      expect(await playbackTime(page)).toBe(end);

      await replay.click();
      expect(await playbackTime(page)).toBe(0);
      await page.clock.runFor(300);
      expect(await playbackTime(page)).toBeCloseTo(0.6, 1);
    });

    test("switching lessons starts the new lesson paused at zero", async ({
      page,
    }) => {
      const { play } = playbackControls(page);
      await play.click();
      await page.clock.runFor(300);
      expect(await playbackTime(page)).toBeGreaterThan(0);

      await page.getByLabel("Basic operators").selectOption("datasource-exec");
      await page.clock.runFor(600);
      expect(await playbackTime(page)).toBe(0);
      await expect(play).toBeVisible();
    });
  });
}
