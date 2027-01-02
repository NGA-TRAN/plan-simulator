import { expect, test } from "@playwright/test";

const preview = "/?lesson=bike-share-hourly-peak-join";

test("a probe moves from the connection into the join before its lookup commits", async ({
  page,
}) => {
  await page.goto(preview);
  const slider = page.getByRole("slider");
  await slider.fill("16");
  const overview = page.locator('[data-join-side="probe"]');
  await expect(overview).toContainText("3 batches in · 0 out");
  await page.locator('[data-plan-node="join"]').press("Enter");
  const lane = page.locator('[data-join-probe="1"]');
  const incoming = page.locator('[data-join-row="trips:P1:1"]');
  await expect(incoming).toHaveCount(0);
  await expect(lane).toContainText("Probing 7 rows");
  await expect(lane).toContainText("3 · 196 trips");
  await expect(lane).toContainText("Looking up 3");
  await expect(lane).toContainText("Buffered · 0 / 1,024");
  await expect(page.getByTestId("join-probed")).toHaveText("0");
  await expect(page.locator("[data-matched-build]")).toHaveCount(0);
  await lane.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Current probe batch · trips:P1:1");
  await expect(dialog.locator("tbody tr")).toHaveCount(7);
  await expect(dialog.locator("tbody tr").last().getByRole("cell")).toHaveText([
    "R7",
    "3",
    "196",
    "R7",
  ]);
  await page.keyboard.press("Escape");
  await slider.fill("19");
  await expect(lane).toContainText("3 → S3");
  await expect(lane).toContainText("Buffered · 7 / 1,024");
  await expect(page.getByTestId("join-probed")).toHaveText("22");
  await slider.fill("15");
  await expect(incoming).toHaveCount(1);
  await expect(incoming).toContainText("R7 · 3 · 196");
  await expect(lane).toContainText("Still upstream");
  await expect(lane).not.toContainText("196 trips");
});

test("current and latest probe examples agree across detailed and compact views", async ({
  page,
}) => {
  await page.goto(preview);
  await page.locator('[data-plan-node="join"]').press("Enter");
  const slider = page.getByRole("slider");
  const lane = page.locator('[data-join-probe="1"]');
  const build = page.locator('[data-join-table="1"]');
  await slider.fill("24");
  await expect(lane).toContainText("Looking up 4");
  await expect(lane).toContainText("Buffered · 15 / 1,024");
  await expect(build.locator("[data-matched-build]")).toHaveCount(0);
  await lane.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Current probe batch · trips:P1:3");
  await expect(dialog).toContainText(
    "Latest completed probe batch · trips:P1:2",
  );
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Compact view" }).click();
  await expect(lane.locator("text")).toContainText(["id 4", "Probing"]);
  await expect(lane).toContainText("23 in");
  await slider.fill("27");
  await expect(lane.locator("text")).toContainText(["id 4", "Latest"]);
  await expect(build).toContainText("4:S4");
  await expect(lane).not.toContainText("id 3");
  await expect(lane).toContainText("23 in");
  await page.getByRole("button", { name: "Detailed view" }).click();
  await expect(lane).toContainText("4 · 97 trips");
  await expect(lane).toContainText("4 → S4");
  await expect(lane).toContainText("Dock 4 · 97 trips");
  await expect(build.locator("[data-matched-build]")).toHaveAttribute(
    "data-matched-build",
    "S4",
  );
  await lane.press("Enter");
  await expect(dialog).not.toContainText("Current probe batch");
  await expect(dialog).toContainText(
    "Latest completed probe batch · trips:P1:3",
  );
  await expect(
    dialog.getByRole("table").nth(1).locator("tbody tr"),
  ).toHaveCount(8);
  await expect(
    dialog.getByRole("table").nth(2).locator("tbody tr"),
  ).toHaveCount(2);
});
