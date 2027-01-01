import { expect, test, type Page } from "@playwright/test";
import catalog from "../../src/fullPlans/full-plans.manifest.json" with { type: "json" };

const peak = "bike-share-hourly-peak";
const join = "bike-share-hourly-peak-join";
const host = "/tests/browser/fixtures/full-plans.html";
const picker = (page: Page) =>
  page.getByRole("combobox", { name: "Query Plans" });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

test("standalone query plans use manifest labels, routes and per-lesson layouts", async ({
  page,
}) => {
  await page.goto(`/?lesson=${join}`);
  const plans = picker(page);
  await expect(plans.getByRole("option")).toHaveText(
    catalog.lessons.map((lesson) => lesson.label),
  );
  await expect(plans).toHaveValue(join);
  await expect(page.getByRole("radio", { name: /sorted/ })).toBeChecked();
  await expect(page.locator('[data-plan-node="join"]')).toHaveCount(1);
  await expect(button(page, "Open in Query Engine")).toHaveCount(0);
  await page.getByRole("radio", { name: /mixed/ }).check();
  const step = page.getByRole("slider");
  await step.fill("5");

  await plans.selectOption(peak);
  await expect(page).toHaveURL(`/?lesson=${peak}`);
  await expect(page.getByRole("radio", { name: /sorted/ })).toBeChecked();
  await expect(page.locator("[data-plan-node]")).toHaveCount(5);
  await expect(step).toHaveValue("0");
  await plans.selectOption(join);
  await expect(page).toHaveURL(`/?lesson=${join}`);
  await expect(page.getByRole("radio", { name: /mixed/ })).toBeChecked();
  await expect(step).toHaveValue("5");

  await page.goto("/?lesson=join-preview");
  await expect(plans).toHaveValue(join);
  await expect(page.getByRole("radio", { name: /sorted/ })).toBeChecked();
});

test("one embed restores each lesson's paused playhead, layout, zoom and focus", async ({
  page,
}) => {
  await page.goto(host);
  const plans = picker(page);
  const step = page.getByRole("slider");
  const play = button(page, "Play");
  await page.getByRole("radio", { name: /mixed/ }).check();
  await step.fill("4");
  await button(page, "Zoom in").click();
  await page.locator('[data-plan-node="partial-count"]').press("Enter");
  await play.click();

  await plans.selectOption(join);
  await expect(page.getByLabel("Primary")).toHaveText("ranges");
  await expect(step).toHaveValue("0");
  await button(page, "Theme").click();
  await expect(page.locator(".fp-page")).toHaveCSS("color-scheme", "dark");
  await button(page, "Plan tree").click();
  await button(page, "Zoom out").click();
  const zoom = page.locator(".fp-zoom output");
  const joinZoom = await zoom.innerText();
  await step.fill("8");
  await play.click();

  await plans.selectOption(peak);
  await expect(page.getByLabel("Primary")).toHaveText("original");
  await expect(play).toBeVisible();
  expect(Number(await step.inputValue())).toBeGreaterThanOrEqual(4);
  await expect(page.getByLabel("Operator details")).toContainText(
    "AggregateExec",
  );
  await button(page, "Back to plan").click();
  await expect(zoom).toHaveText("125%");

  await plans.selectOption(join);
  await expect(play).toBeVisible();
  expect(Number(await step.inputValue())).toBeGreaterThanOrEqual(8);
  await expect(zoom).toHaveText(joinZoom);
  await expect(button(page, "Plan tree")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await play.click();
  await button(page, "Hide").click();
  await button(page, "Return").click();
  await expect(play).toBeVisible();
  await button(page, "Host switch").click();
  await expect(step).toHaveValue("0");
  await button(page, "Open in Query Engine").click();
  expect(JSON.parse((await page.getByLabel("Opened").innerText())!)).toEqual({
    version: 1,
    lessonId: join,
    sampleVersion: 1,
    datasetId: "bike-share",
    datasetVersion: "1",
    presetId: "hourly-peak-join",
    settingsProfileId: "hourly-peak-join-df56-v1",
    layout: "original",
  });
});

test("a hidden navigation request belongs only to the lesson that received it", async ({
  page,
}) => {
  await page.goto(host);
  const plans = picker(page);
  const compare = button(page, "Compare plans by layout");
  const sliders = page.getByRole("slider");
  await sliders.fill("6");
  await compare.click();
  await plans.selectOption(join);
  await sliders.fill("3");
  await compare.click();
  await button(page, "Hide").click();
  await button(page, "New request").click();
  await plans.selectOption(peak);
  await button(page, "Return").click();
  await expect(sliders).toHaveCount(2);
  await plans.selectOption(join);
  await expect(sliders).toHaveValue("3");
  await compare.click();
  await plans.selectOption(peak);
  await expect(sliders).toHaveCount(2);
  await button(page, "New request").click();
  await expect(sliders).toHaveValue("6");
  await plans.selectOption(join);
  await expect(sliders).toHaveCount(2);
});
