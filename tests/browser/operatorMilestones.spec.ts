import { expect, test } from "@playwright/test";

for (const [lesson, start, ordinary, label] of [
  ["filter-exec", "First output", "5", "Evaluate filter"],
  ["hash-join-exec", "First match", "9", "Buffer update"],
  ["aggregate-exec", "First group", "4", "Input batch"],
] as const) {
  test(`${lesson}: the menu follows unnamed events in both directions`, async ({
    page,
  }) => {
    await page.goto(`/?lesson=${lesson}`);
    const menu = page.getByLabel("Jump to milestone");
    const selected = menu.locator("option:checked");
    const next = page.getByRole("button", { name: "Next event" });
    const previous = page.getByRole("button", { name: "Previous event" });
    const clock = page.getByRole("slider");
    await menu.selectOption({ label: start });
    await next.click();
    await expect(clock).toHaveValue(ordinary);
    await expect(menu).toHaveValue(`event:${ordinary}`);
    await expect(selected).toContainText(`${ordinary}u · ${label}`);
    const caption = await selected.textContent();
    await next.click();
    await previous.click();
    await expect(selected).toHaveText(caption!);
    await previous.click();
    await expect(selected).toHaveText(start);
    await clock.fill(`${ordinary}.3`);
    await expect(selected).toHaveText(caption!);
    await clock.fill((await clock.getAttribute("max"))!);
    await expect(selected).toHaveText("Complete");
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await expect(selected).toHaveText("Jump to milestone…");
  });
}

test("Filter jumps pause and step over simultaneous events as one frame", async ({
  page,
}) => {
  await page.goto("/?lesson=filter-exec");
  const clock = page.getByRole("slider", { name: "Simulation time" });
  const previous = page.getByRole("button", { name: "Previous event" });
  const next = page.getByRole("button", { name: "Next event" });
  const jump = page.getByRole("combobox", { name: "Jump to milestone" });
  await expect(previous).toBeDisabled();
  await page.getByLabel("Playback speed").selectOption("2");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await jump.selectOption({ label: "First output" });
  await expect(clock).toHaveValue("4");
  await expect(page.getByTestId("operator-status")).toHaveText("Paused");
  await previous.click();
  await expect(clock).toHaveValue("2");
  await expect(page.locator("[data-flow-output]")).toHaveCount(0);
  await next.click();
  await expect(clock).toHaveValue("4");
  await clock.fill("3.5");
  await previous.click();
  await expect(clock).toHaveValue("2");
  await previous.click();
  await previous.click();
  await expect(previous).toBeDisabled();
  await expect(page.getByLabel("Playback speed")).toHaveValue("2");

  await clock.fill((await clock.getAttribute("max"))!);
  await previous.click();
  await expect(clock).toHaveValue("12");
  await next.click();
  await expect(next).toBeDisabled();
  await page.getByLabel("Threshold").selectOption("60");
  await expect(clock).toHaveValue("0");
  await expect(jump.locator("option")).toHaveCount(2);
  await expect(jump).not.toContainText("First match");
});

test("station readiness and its first match share a frame, not a return", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec&example=stations");
  const jump = page.getByLabel("Jump to milestone");
  const clock = page.getByRole("slider");
  await jump.selectOption({ label: "First build ready" });
  await expect(clock).toHaveValue("3");
  await jump.selectOption({ label: "First match" });
  await expect(jump).toHaveValue("first-match");
  await expect(clock).toHaveValue("3");
  await expect(page.getByTestId("join-output")).toHaveText("0");
  await page.getByRole("button", { name: "Inspect data" }).click();
  const dialog = page.getByRole("dialog");
  const inside = dialog.getByLabel("Jump to milestone");
  await expect(inside).toHaveValue("first-match");
  await inside.selectOption({ label: "First build ready" });
  await page.keyboard.press("Escape");
  await expect(jump).toHaveValue("first-build-ready");
  await jump.selectOption({ label: "First output" });
  await expect(page.getByTestId("join-output")).toHaveText("4");
  await page.getByRole("button", { name: "Inspect data" }).click();
  await dialog.getByRole("button", { name: "Previous event" }).click();
  await expect(dialog.locator(".event-list")).not.toContainText("Return batch");
  await page.keyboard.press("Escape");
  await expect(clock).toHaveValue("3");
  await expect(page.getByTestId("join-output")).toHaveText("0");
});

test("Aggregate milestones track the visible input and stage", async ({
  page,
}) => {
  await page.goto("/?lesson=aggregate-exec");
  const jump = page.getByLabel("Jump to milestone");
  const clock = page.getByRole("slider");
  await jump.selectOption({ label: "First station change" });
  await expect(clock).toHaveValue("6");
  await page
    .getByRole("button", { name: "Unordered Input", exact: true })
    .click();
  await expect(jump).not.toContainText("First station change");
  await expect(jump.locator("option:checked")).toHaveText(
    "6u · Input batch +1",
  );
  await expect(jump).toHaveAttribute(
    "title",
    "6u · Input batch, Update groups",
  );
  await page.getByRole("button", { name: "Inspect data" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(".event-list")).not.toContainText("sorted ·");
  await page.keyboard.press("Escape");
  await jump.selectOption({ label: "First output" });
  await expect(clock).toHaveValue("10");
  await page
    .getByRole("button", { name: "Partial + Repartition + FinalPartitioned" })
    .click();
  await page.getByLabel("Simulate memory pressure").check();
  await jump.selectOption({ label: "First pressure flush" });
  const flush = Number(await clock.inputValue());
  await jump.selectOption({ label: "First merge" });
  expect(Number(await clock.inputValue())).toBeGreaterThan(flush);
});

for (const lesson of ["aggregate-exec", "hash-join-exec", "filter-exec"]) {
  test(`${lesson}: jump, rewind and restore the same event on mobile`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/?lesson=${lesson}`);
    const controls = page.getByRole("region", { name: "Playback controls" });
    const jump = controls.getByLabel("Jump to milestone");
    await expect(jump).toBeVisible();
    expect(
      await controls.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await jump.selectOption({ index: 1 });
    const clock = controls.getByRole("slider");
    const at = Number(await clock.inputValue());
    expect(at).toBeGreaterThan(0);
    await controls.getByRole("button", { name: "Previous event" }).click();
    expect(Number(await clock.inputValue())).toBeLessThan(at);
    await controls.getByRole("button", { name: "Next event" }).click();
    expect(Number(await clock.inputValue())).toBe(at);
  });
}
