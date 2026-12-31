import { test, expect } from "@playwright/test";

test("standalone switches between teaching steps and physical batches without mixing their clocks", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  await page.getByRole("tab", { name: "Partitioned", exact: true }).click();
  const slider = page.getByRole("slider", { name: "Simulation time" });
  await slider.fill("6");
  await page.getByRole("button", { name: "DataFusion replay" }).click();
  await expect(slider).toHaveValue("0");
  const recorded = page.getByTestId("recorded-join");
  await expect(recorded).toContainText("Partitioned");
  await expect(recorded.locator("[data-join-table]")).toHaveCount(2);
  await slider.fill((await slider.getAttribute("max"))!);
  await expect(page.getByTestId("join-output")).toHaveText("7");
  await page.getByRole("button", { name: "Teaching steps" }).click();
  await expect(slider).toHaveValue("0");
  await expect(page.getByTestId("join-output")).toHaveText("0");
  await expect(page.locator("[data-join-row]").first()).toBeVisible();
});

test("open input streams line up with their own build tables and probe lanes in both views", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  for (const example of ["CollectLeft", "Partitioned", "stations"]) {
    if (example === "stations")
      await page.getByLabel("Input data").selectOption("stations");
    else await page.getByRole("tab", { name: example, exact: true }).click();
    for (const count of example === "stations" ? [1, 2] : [1, 2, 3]) {
      await page.getByLabel("Probe partitions").selectOption(String(count));
      for (const nextView of ["Compact view", "Detailed view"]) {
        const expected = [example === "CollectLeft" ? 1 : count, count];
        await expect(page.locator("[data-join-input] > rect")).toHaveCount(0);
        const centers = await page
          .locator("[data-join-input]")
          .evaluateAll((groups) =>
            groups.map((group) =>
              Array.from(
                group.querySelectorAll<SVGLineElement>("[data-input-arrow]"),
                (arrow) => {
                  const card = document.getElementById(
                    arrow.getAttribute("aria-controls")!,
                  )!;
                  const bounds = card.getBoundingClientRect();
                  const line = arrow.getBoundingClientRect();
                  return {
                    x: line.x,
                    offset: Math.abs(line.x - bounds.x - bounds.width / 2),
                    gap: line.top - bounds.bottom,
                    pointsUp: arrow.y1.baseVal.value > arrow.y2.baseVal.value,
                    target:
                      card.getAttribute("data-join-table") ??
                      card.getAttribute("data-join-probe"),
                  };
                },
              ),
            ),
          );
        expect(centers.map((group) => group.length)).toEqual(expected);
        for (const group of centers)
          for (const [p, lane] of group.entries()) {
            expect(lane.offset).toBeLessThan(1);
            expect(Math.abs(lane.gap)).toBeLessThan(3);
            expect(lane.pointsUp).toBe(true);
            expect(lane.target).toBe(String(p));
          }
        const xs = centers.flat().map((lane) => lane.x);
        expect(xs.every((x, i) => !i || x > xs[i - 1])).toBe(true);
        const outputs = await page
          .locator("[data-output-arrow]")
          .evaluateAll((arrows) =>
            arrows.map((arrow) => ({
              partition: Number(arrow.getAttribute("data-output-arrow")),
              x: arrow.getBoundingClientRect().x,
              up:
                Number(arrow.getAttribute("y1")) >
                Number(arrow.getAttribute("y2")),
            })),
          );
        expect(outputs).toEqual(
          centers[1].map(({ x }, partition) => ({ partition, x, up: true })),
        );
        await page.getByRole("button", { name: nextView }).click();
      }
    }
  }
});

test("queues wait for demand, duplicate keys light up before output, and a miss sends no batch", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  const seek = (at: string) =>
    page.getByRole("slider", { name: "Simulation time" }).fill(at);
  const probe = page.locator('[data-join-input="probe"]');
  const first = probe.locator('[data-join-row="R1"]');
  await seek("1");
  const queued = await first.getAttribute("transform");
  await seek("7");
  await expect(first).toHaveAttribute("transform", queued!);
  await seek("7.6");
  await expect(first).not.toHaveAttribute("transform", queued!);
  await expect(probe).toContainText("Pull R1");
  await seek("8.5");
  await expect(page.locator('[data-join-probe="0"]')).toContainText(
    "A → L1, L2",
  );
  await expect(page.locator("[data-matched-build]")).toHaveCount(2);
  await expect(page.getByTestId("join-output")).toHaveText("0");
  await seek("9.2");
  await expect(page.locator("[data-join-emitting]")).toHaveCount(0);
  await expect(page.locator('[data-join-probe="0"]')).toContainText(
    "Buffered · 2 / 4",
  );
  await seek("11.2");
  await expect(page.locator("[data-join-emitting]")).toHaveAttribute(
    "data-rows",
    "4",
  );
  await expect(page.getByTestId("join-output")).toHaveText("4");
  await seek("12.3");
  await expect(page.locator('[data-join-probe="0"]')).toContainText(
    "D → no match",
  );
  await expect(page.locator('[data-join-probe="0"]')).toContainText(
    "R5 · no output",
  );
  await expect(page.locator("[data-join-emitting]")).toHaveAttribute(
    "data-partition",
    "1",
  );
  await seek("12.9");
  await expect(page.locator("[data-join-emitting]")).toHaveCount(0);
  await expect(page.getByTestId("join-output")).toHaveText("7");
});

test("filter links expose only published keys and explain actual read decisions", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  await page.getByRole("tab", { name: "Dynamic filtering" }).click();
  const seek = (at: string) =>
    page.getByRole("slider", { name: "Simulation time" }).fill(at);
  const gates = page.locator("[data-probe-filter]");
  await seek("4.7");
  await expect(page.locator("[data-source-row]")).toHaveCount(8);
  const r2 = page.locator('[data-source-row="R2"]');
  const originalSlot = await r2.getAttribute("transform");
  await expect(page.locator("[data-filter-from]")).toHaveCount(0);
  await expect(gates).toHaveText([/Waiting/, /Waiting/]);
  await seek("5.5");
  await expect(gates).toHaveText([/P0.*\{A, C\}/, /P1.*\{B\}/]);
  await expect(gates.nth(1)).toContainText("Check R4: B");
  await expect(page.locator("[data-filter-from]")).toHaveCount(2);
  for (const nextView of ["Compact view", "Detailed view"]) {
    const offsets = await page
      .locator("[data-filter-to]")
      .evaluateAll((links) =>
        links.map((link) => {
          const path = link as SVGPathElement;
          const tip = path.getPointAtLength(path.getTotalLength());
          const p = link.getAttribute("data-filter-to");
          const gate = document
            .querySelector<SVGRectElement>(`[data-probe-filter="${p}"] rect`)!
            .getBBox();
          const row = document.querySelector<SVGGraphicsElement>(
            `[data-source-partition="${p}"] [data-source-row]`,
          )!;
          return {
            dx: gate.x - tip.x,
            dy: gate.y + gate.height / 2 - tip.y,
            above:
              link.getBoundingClientRect().bottom <
              row.getBoundingClientRect().top,
          };
        }),
      );
    for (const { dx, dy, above } of offsets) {
      expect(Math.abs(dx)).toBeLessThan(3);
      expect(Math.abs(dy)).toBeLessThan(1);
      expect(above).toBe(true);
    }
    await page.getByRole("button", { name: nextView }).click();
  }
  await seek("7.5");
  await expect(page.locator("[data-join-pruned-row]")).toHaveCount(0);
  await seek("8.2");
  await expect(
    page.locator('[data-join-input="probe"] [data-join-row]'),
  ).toHaveCount(0);
  await seek("8.8");
  await expect(gates.nth(0)).toContainText("Drop R2: E");
  await expect(gates.nth(1)).toContainText("Drop R5: D");
  await expect(page.locator("[data-join-pruned-row]")).toHaveCount(2);
  await expect(page.locator("[data-source-row]")).toHaveCount(6);
  await expect(page.locator('[data-source-row="R1"]')).toHaveCount(0);
  await expect(r2).toHaveAttribute("transform", originalSlot!);
  await expect(r2.locator("line")).toHaveCount(1);
  await page
    .getByRole("button", { name: "Inspect source P1 R5" })
    .press("Enter");
  await expect(page.getByRole("dialog")).toContainText(
    "Dropped before probing.",
  );
  await page.keyboard.press("Escape");
  await seek("10.2");
  await expect(
    page.locator('[data-join-input="probe"] [data-join-row]'),
  ).toHaveAttribute("data-join-row", "R3");
  await expect(page.locator('[data-source-row="R3"]')).toHaveCount(0);
  await expect(
    page.locator('[data-source-partition="1"] [data-join-pruned-row="R5"]'),
  ).toContainText("Drop");
  await seek("4.7");
  await expect(page.locator("[data-source-row]")).toHaveCount(8);
  await expect(page.locator("[data-join-pruned-row]")).toHaveCount(0);
  await expect(gates.nth(1)).not.toContainText("Drop");
  await page.getByLabel("Join mode").selectOption("collect-left");
  await seek("9.2");
  await expect(page.locator('[data-filter-from="0"]')).toHaveCount(2);
  await expect(gates).toHaveText([
    /Shared.*\{A, B, C\}/,
    /Shared.*\{A, B, C\}/,
  ]);
  await page.getByLabel("Probe source accepts filter").uncheck();
  await expect(page.locator("[data-filter-from]")).toHaveCount(0);
  await expect(gates).toHaveCount(0);
});

test("disabling pushdown sends the same eight rows and preserves the inner result", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  await page.getByRole("tab", { name: "Dynamic filtering" }).click();
  const rows = page.locator("[data-source-row]");
  const input = await rows.allTextContents();
  expect(input).toHaveLength(8);
  await page.getByLabel("Dynamic filter", { exact: true }).selectOption("off");
  await expect(page.getByLabel("Probe source accepts filter")).toHaveCount(0);
  await expect(rows).toHaveText(input);
  await expect(page.locator("[data-probe-filter]")).toHaveCount(0);
  const slider = page.getByRole("slider", { name: "Simulation time" });
  await slider.fill((await slider.getAttribute("max"))!);
  await expect(page.getByTestId("join-probed")).toHaveText("8");
  await expect(rows).toHaveCount(0);
  await expect(page.getByTestId("join-pruned")).toHaveText("0");
  await expect(page.getByTestId("join-output")).toHaveText("7");
});

test("a ready build index still holds probe input behind the dynamic filter barrier", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  await page
    .getByRole("tab", { name: "Dynamic filtering", exact: true })
    .click();
  await page.getByRole("slider", { name: "Simulation time" }).fill("4.7");
  const lane = page.locator('[data-join-probe="1"]');
  await expect(lane).toContainText("Index ready");
  await expect(lane).toContainText("Wait for filter");
  await expect(lane).not.toContainText("Ready to read");
  await expect(page.getByTestId("join-probed")).toHaveText("0");
  await expect(page.getByTestId("join-output")).toHaveText("0");
});

test("simultaneous join returns keep partition batch boundaries and probe inspection", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  await page.getByLabel("Probe partitions").selectOption("3");
  await page.getByLabel("Output batch target").selectOption("2");
  await page.getByRole("slider", { name: "Simulation time" }).fill("9.2");
  const batches = page.locator("[data-join-emitting]");
  await expect(batches).toHaveCount(3);
  expect(
    await batches.evaluateAll((nodes) =>
      nodes.map((node) => ({
        partition: node.getAttribute("data-partition"),
        rows: node.getAttribute("data-rows"),
        frames: node.querySelectorAll('[data-data-kind="record-batch"]').length,
      })),
    ),
  ).toEqual([
    { partition: "0", rows: "2", frames: 1 },
    { partition: "1", rows: "2", frames: 1 },
    { partition: "2", rows: "2", frames: 1 },
  ]);
  await page
    .getByRole("button", { name: "Inspect probe P2", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  const details = page.getByRole("dialog");
  await expect(details).toContainText("R3: A, 300");
  await expect(
    details.locator("table").first().locator("tbody tr"),
  ).toHaveCount(2);
  await expect(details.locator("table").last().locator("tbody tr")).toHaveCount(
    2,
  );
});

test("all three teaching tabs show an inspectable per-partition buffer before rows leave", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  await expect(page.getByRole("tab")).toHaveText([
    "CollectLeft",
    "Partitioned",
    "Dynamic filtering",
  ]);
  for (const [tab, at] of [
    ["CollectLeft", "9"],
    ["Partitioned", "7.5"],
    ["Dynamic filtering", "7.5"],
  ]) {
    await page.getByRole("tab", { name: tab }).click();
    await expect(page.getByLabel("Output batch target")).toHaveValue("4");
    await page.getByRole("slider").fill(at);
    const lane = page.locator('[data-join-probe="0"]');
    await expect(lane).toContainText("Buffered · 2 / 4");
    await expect(page.locator('[data-output-lane="0"]')).toContainText(
      "0 rows",
    );
    await lane.press("Enter");
    const tables = page.getByRole("dialog").getByRole("table");
    await expect(tables.nth(1).locator("tbody tr")).toHaveCount(2);
    await expect(tables.last().locator("tbody tr")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.getByLabel("Output batch target").selectOption("2");
    await page.getByRole("slider").fill(at);
    await expect(lane).toContainText("Buffered · 0 / 2");
    await expect(page.locator('[data-output-lane="0"]')).toContainText(
      "2 rows",
    );
    await page.getByLabel("Output batch target").selectOption("4");
  }
});

test("final build rows in the same partition leave as separate inspectable batches", async ({
  page,
}) => {
  await page.goto("/?lesson=hash-join-exec");
  await page.getByLabel("Join type").selectOption("left-semi");
  await page.getByLabel("Output batch target").selectOption("2");
  await page.getByRole("slider").fill("14");
  const batches = page.locator("[data-join-emitting]");
  await expect(batches).toHaveCount(2);
  const first = (await batches.first().boundingBox())!;
  const last = (await batches.last().boundingBox())!;
  expect(first.y + first.height).toBeLessThan(last.y);
  await batches.last().getByRole("button").press("Enter");
  await expect(page.getByRole("dialog").locator("tbody tr")).toHaveCount(1);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`HashJoin uses vertical probe lanes in ${colorScheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    for (const example of ["CollectLeft", "Partitioned"]) {
      for (const partitions of [1, 2, 3]) {
        await page.goto("/?lesson=hash-join-exec");
        await page.getByRole("tab", { name: example, exact: true }).click();
        await page
          .getByLabel("Probe partitions")
          .selectOption(String(partitions));
        const lanes = page.locator("[data-join-probe-frame]");
        await expect(lanes).toHaveCount(partitions);
        const boxes = await lanes.evaluateAll((nodes) =>
          nodes.map((node) => {
            const { x, y, width, height } = (
              node as SVGGraphicsElement
            ).getBBox();
            return { x, y, width, height };
          }),
        );
        for (const [index, box] of boxes.entries()) {
          expect(box.height).toBeGreaterThan(box.width);
          expect(box.y).toBe(boxes[0].y);
          if (index > 0)
            expect(box.x).toBeGreaterThan(
              boxes[index - 1].x + boxes[index - 1].width,
            );
          const lane = page.locator(`[data-join-probe="${index}"]`);
          const stages = await lane
            .locator("[data-probe-stage]")
            .evaluateAll((nodes) =>
              Object.fromEntries(
                nodes.map((node) => [
                  node.getAttribute("data-probe-stage"),
                  (() => {
                    const { x, y, width, height } = (
                      node as SVGGraphicsElement
                    ).getBBox();
                    return { x, y, width, height };
                  })(),
                ]),
              ),
            );
          expect(stages.output.y + stages.output.height).toBeLessThan(
            stages.lookup.y,
          );
          expect(stages.lookup.y + stages.lookup.height).toBeLessThan(
            stages.input.y,
          );
        }
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
      }
    }
  });
}
