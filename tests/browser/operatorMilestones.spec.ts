import { expect, test } from "@playwright/test";
import { LESSONS } from "../../src/catalog.ts";

test("embedded lessons can hide event navigation without resetting playback or inspection", async ({
  page,
}) => {
  await page.goto("/tests/browser/fixtures/local-workspace.html");
  await page.locator("#root").evaluate((root) => (root.style.width = "390px"));
  await page.getByRole("button", { name: "Open Scan lesson" }).click();
  const toggle = page.getByRole("button", { name: "Toggle event navigation" });
  const controls = page.getByRole("region", { name: "Playback controls" });
  const jump = controls.getByLabel("Jump to milestone");
  const clock = controls.getByRole("slider");
  await jump.selectOption({ label: "First output" });
  await toggle.click();
  await expect(jump).toHaveCount(0);
  await expect(
    controls.getByRole("button", { name: /^(Previous|Next) event$/ }),
  ).toHaveCount(0);
  await expect(clock).toHaveValue("1");
  await clock.fill("2");
  await expect(
    controls.getByRole("button", { name: "Play", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Dark theme" }).click();
  expect(
    await controls.evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await controls.getByRole("button", { name: "Inspect data" }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Recent events" }),
  ).toBeVisible();
  await expect(dialog.getByLabel("Jump to milestone")).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: /^(Previous|Next) event$/ }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await toggle.click();
  await expect(clock).toHaveValue("2");
  await expect(jump.locator("option:checked")).toHaveText("First file ends");
  await controls.getByRole("button", { name: "Previous event" }).click();
  await expect(clock).toHaveValue("1");
});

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

test("Scan menus separate file reads, scan batches and filtered returns", async ({
  page,
}) => {
  await page.goto("/?lesson=datasource-exec");
  const jump = page.getByLabel("Jump to milestone");
  const clock = page.getByRole("slider", { name: "Simulation time" });
  await jump.selectOption({ label: "First output" });
  await expect(clock).not.toHaveValue("0");
  await page.getByRole("button", { name: "File partitioning & order" }).click();
  await jump.selectOption({ label: "File reads differ" });
  await page.getByLabel("Filter while reading").check();
  await page.getByLabel("Rows kept (%)").fill("0");
  await expect(jump).not.toContainText("First output");
  await jump.selectOption({ label: "First filter check" });
  await page.getByRole("button", { name: "In-memory scans" }).click();
  await page.getByLabel("Input information").selectOption("plan");
  await page.getByLabel("Filter after scan").check();
  await jump.selectOption({ label: "First scan batch" });
  await expect(clock).toHaveValue("1");
  await jump.selectOption({ label: "First filter output" });
  expect(Number(await clock.inputValue())).toBeGreaterThan(1);
  await page.getByLabel("Filter after scan").uncheck();
  await expect(jump).not.toContainText("First filter output");
});

test("a zero fetch offers actual reads and completion, never a phantom return", async ({
  page,
}) => {
  await page.goto("/?lesson=global-limit-exec");
  const jump = page.getByLabel("Jump to milestone");
  await page.getByLabel("Fetch", { exact: true }).selectOption("0");
  await expect(jump).not.toContainText("First output");
  await jump.selectOption({ label: "All outputs ended" });
  await expect(page.getByTestId("limit-row-count")).toHaveText("0");
  await page.getByRole("button", { name: "Previous event" }).click();
  await expect(jump.locator("option:checked")).not.toHaveText(
    "Jump to milestone…",
  );
});

test("Repartition follows the visible mode without resetting playback", async ({
  page,
}) => {
  await page.goto("/?lesson=repartition-exec");
  const jump = page.getByLabel("Jump to milestone");
  const clock = page.getByRole("slider", { name: "Simulation time" });
  await jump.selectOption({ label: "First hash output" });
  await expect(clock).toHaveValue("6");
  const views = page.getByRole("group", { name: "Comparison view" });
  await views.getByRole("button", { name: "Round-robin" }).click();
  await expect(jump).not.toContainText("First hash output");
  await expect(clock).toHaveValue("6");
  await views.getByRole("button", { name: "Hash by key" }).click();
  await expect(jump).toHaveValue("hash-output");
  await page.getByRole("button", { name: "Inspect data" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Routing mode")).toHaveValue("hash");
  await dialog.getByRole("button", { name: "Previous event" }).click();
  await expect(
    dialog.getByLabel("Jump to milestone").locator("option:checked"),
  ).toContainText("4u");
  await page.keyboard.press("Escape");
  await expect(clock).toHaveValue("4");
  await expect(jump.locator("option:checked")).toContainText("4u");
});

test("changing Sort mode removes inapplicable TopK stops and preserves shared return times", async ({
  page,
}) => {
  await page.goto("/?lesson=sort-exec");
  const jump = page.getByLabel("Jump to milestone");
  await page.getByLabel("Fetch", { exact: true }).selectOption("3");
  await jump.selectOption({ label: "First eviction" });
  await page.getByRole("button", { name: "Next event" }).click();
  await expect(jump.locator("option:checked")).not.toHaveText(
    "Jump to milestone…",
  );
  await page.getByLabel("Input order").selectOption("sorted");
  await expect(jump).not.toContainText("First eviction");
  await jump.selectOption({ label: "First output" });
  await expect(page.getByRole("slider")).toHaveValue("2");
  await page.getByRole("button", { name: "Previous event" }).click();
  await expect(page.getByRole("slider")).toHaveValue("0");
});

for (const { id: lesson } of LESSONS) {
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
    const clock = controls.getByRole("slider");
    for (const index of [1, (await jump.locator("option").count()) - 1]) {
      await jump.selectOption({ index });
      const at = Number(await clock.inputValue());
      expect(at).toBeGreaterThan(0);
      await controls.getByRole("button", { name: "Previous event" }).click();
      expect(Number(await clock.inputValue())).toBeLessThan(at);
      await controls.getByRole("button", { name: "Next event" }).click();
      expect(Number(await clock.inputValue())).toBe(at);
      await expect(jump.locator("option:checked")).not.toHaveText(
        "Jump to milestone…",
      );
    }
  });
}
