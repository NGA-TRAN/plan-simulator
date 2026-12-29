import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import {
  COLORS,
  DATA_COLORS,
  shadedDataAppearance,
} from "../../src/presentation/colors.ts";
import {
  MOTION,
  progressWithin,
  presentationEnd,
} from "../../src/presentation/motion.ts";
import { createComparison, DEFAULT_INPUT } from "../../src/core/source.ts";

test("presentation roles use theme variables; operator views cannot introduce local color literals", () => {
  assert.equal(COLORS.operatorSurface, "var(--operator-surface)");
  assert.equal(COLORS.activitySurface, "var(--activity-surface)");
  assert.equal(new Set(DATA_COLORS).size, DATA_COLORS.length);
  const files = readdirSync(new URL("../../src/ui/", import.meta.url), {
    recursive: true,
    encoding: "utf8",
  }).filter((file) => /\.(tsx?|css)$/.test(file));
  assert.ok(files.length > 50, "expected to scan every UI file");
  for (const file of files) {
    const contents = readFileSync(
      new URL(`../../src/ui/${file}`, import.meta.url),
      "utf8",
    );
    assert.equal(
      /#[0-9a-f]{3,8}\b|["'](?:white|black)["']|\bhsl\(/i.test(contents),
      false,
      `${file} has a local paint value`,
    );
  }
});

test("theme text and meaningful operator outlines retain contrast on each shared surface", () => {
  const css = readFileSync(
    new URL("../../src/presentation/theme.css", import.meta.url),
    "utf8",
  );
  const luminance = (hex: string) => {
    const channels = hex
      .match(/[a-f0-9]{2}/gi)!
      .map((c) => parseInt(c, 16) / 255)
      .map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4));
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  const pair = (name: string) => {
    const match = css.match(
      new RegExp(
        `--${name}:\\s*light-dark\\((#[0-9a-f]{6}),\\s*(#[0-9a-f]{6})\\)`,
      ),
    );
    assert.ok(match, name);
    return [match[1], match[2]];
  };
  const ratio = (a: string, b: string) => {
    const values = [luminance(a), luminance(b)].sort((a, b) => b - a);
    return (values[0] + 0.05) / (values[1] + 0.05);
  };
  const dataText = css.match(/--on-data:\s*(#[0-9a-f]{6})/)![1];
  for (const token of DATA_COLORS) {
    const name = token.match(/--([a-z-]+)\)/)![1];
    const fill = css.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`))![1];
    assert.ok(ratio(dataText, fill) >= 4.5, `labels on ${name}`);
  }
  for (const theme of [0, 1]) {
    for (const surface of [
      "page",
      "surface",
      "operator-surface",
      "activity-surface",
      "batch-surface",
    ])
      for (const text of ["ink", "muted"])
        assert.ok(
          ratio(pair(text)[theme], pair(surface)[theme]) >= 4.5,
          `${text} on ${surface}, theme ${theme}`,
        );
    assert.ok(
      ratio(pair("operator-border")[theme], pair("operator-surface")[theme]) >=
        3,
    );
  }
});

test("shared motion profiles separate input, activity and output without changing model events", () => {
  assert.equal(MOTION.playback.unitsPerSecond, 1);
  assert.ok(
    MOTION.projection.entryFraction +
      3 * MOTION.projection.expressionFraction +
      MOTION.projection.resultFraction <=
      MOTION.projection.fadeStart + 1e-10,
    "three expressions must finish before the fade",
  );
  assert.ok(MOTION.projection.fadeStart < 1);
  for (const duration of [
    MOTION.flow.input,
    MOTION.flow.output,
    MOTION.repartition.routing,
    MOTION.aggregate.activity,
    MOTION.projection.poll,
    MOTION.buffer.dequeue,
  ]) {
    assert.ok(Number.isFinite(duration) && duration > 0);
    assert.equal(progressWithin(8, 10, duration), 0);
    assert.ok(
      Math.abs(progressWithin(10 + duration / 2, 10, duration) - 0.5) < 1e-10,
    );
    assert.equal(progressWithin(12 + duration, 10, duration), 1);
  }
  assert.throws(() => progressWithin(1, 0, 0), /positive/);
  assert.equal(
    presentationEnd(6, 3.2),
    9.2,
    "a longer stage gets its complete final flight",
  );
  assert.equal(
    presentationEnd(6, 0.6),
    7.8,
    "short highlights retain the shared inspection tail",
  );
  assert.throws(() => presentationEnd(6, Infinity), /finite/);

  // Presentation helpers inspect time, not mutable model state.
  const run = createComparison({ ...DEFAULT_INPUT, fileCount: 4 });
  const before = structuredClone(run);
  for (const time of [0, 0.2, 2, 20])
    progressWithin(time, 1, MOTION.flow.output);
  assert.deepEqual(run, before);
});

test("shaded data retains identity and chooses legible text independently of page theme", () => {
  const first = shadedDataAppearance(0, 78);
  const last = shadedDataAppearance(0, 33);
  assert.notEqual(first.color, last.color);
  assert.equal(first.labelColor, "var(--data-label-dark)");
  assert.equal(last.labelColor, "var(--data-label-light)");
});
