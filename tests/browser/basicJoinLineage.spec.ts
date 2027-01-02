import { expect, test } from "@playwright/test";

test("CollectLeft keeps the last lookup separate from buffered and returned pairs", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  const time = page.getByRole("slider", { name: "Simulation time" });
  const probe = page.getByRole("button", {
    name: "Inspect probe P0",
    exact: true,
  });
  const dialog = page.getByRole("dialog");
  await time.fill("10");
  await probe.press("Enter");
  await expect(dialog).toContainText("Last lookup · R3: A, 300");
  await expect(dialog).toContainText("Source IDs: L1|R1, L2|R1");
  await expect(dialog).not.toContainText("L1|R3");
  const tables = dialog.getByRole("table");
  await expect(tables.nth(1).getByRole("columnheader")).toHaveText([
    "l.key",
    "l.value",
    "r.key",
    "r.value",
  ]);
  await expect(tables.nth(1).locator("tbody tr")).toHaveCount(2);
  await expect(tables.last().locator("tbody tr")).toHaveCount(0);

  await dialog.getByRole("button", { name: "Data inspector" }).click();
  await expect(dialog).toContainText("P0: R1, R3, R5");
  await expect(dialog).toContainText("P1: R2, R4");
  await expect(dialog.locator("section").first()).toContainText(
    "Source IDs: L1|R1, L2|R1",
  );
  await dialog.getByRole("button", { name: "Next event" }).click();
  const returned = dialog.locator("section").filter({ hasText: "Output P0" });
  await expect(returned).toContainText(
    "Source IDs: L1|R1, L2|R1, L1|R3, L2|R3",
  );
  await dialog.getByRole("button", { name: "Previous event" }).click();
  await expect(returned).not.toContainText("Source IDs");
});

test("Partitioned LeftSemi returns L3 for the earlier R4 match, not the R5 miss", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/?lesson=hash-join-exec");
  await page.getByRole("tab", { name: "Partitioned" }).click();
  await page.getByLabel("Join type").selectOption("left-semi");
  await page.getByRole("slider", { name: "Simulation time" }).fill("7.5");
  await page
    .getByRole("button", { name: "Inspect probe P1", exact: true })
    .press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    "Last lookup · R5: D, 500 → hash(key) → no match",
  );
  await expect(dialog).toContainText("After probe EOF → build rows L3");
  await expect(dialog).toContainText("Source IDs: L3|-");
  await expect(dialog).toContainText("L3 matched R4 (probe P1)");
  await expect(dialog).not.toContainText("L3|R5");
  const tables = dialog.getByRole("table");
  await expect(tables.first().locator("tbody tr")).toHaveCount(0);
  await expect(tables.last().getByRole("columnheader")).toHaveText([
    "l.key",
    "l.value",
  ]);
  await expect(tables.last().getByRole("cell")).toHaveText(["B", "30"]);
});

test("CollectLeft can return semi rows on a different partition from their matches", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  await page.getByLabel("Join type").selectOption("left-semi");
  await page.getByRole("slider", { name: "Simulation time" }).fill("14");
  await page
    .getByRole("button", { name: "Inspect probe P0", exact: true })
    .press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Returned rows · Output P0");
  await expect(dialog).toContainText("L3 matched R4 (probe P1)");
  await expect(dialog).toContainText(
    "L1 matched R1 (probe P0), R2 (probe P1), R3 (probe P0)",
  );
  await expect(
    dialog.getByRole("table").last().locator("tbody tr"),
  ).toHaveCount(3);
});
