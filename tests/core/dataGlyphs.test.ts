import test from "node:test";
import assert from "node:assert/strict";
import {
  batchGlyphLayout,
  fileGlyphLayout,
  fileDataColor,
} from "../../src/presentation/dataGlyphs.ts";
import { DATA_COLORS } from "../../src/presentation/colors.ts";

test("RecordBatch geometry fits compact, detailed and partial batches without moving their bounds", () => {
  for (const [width, height] of [
    [36, 3],
    [36, 16],
    [180, 24],
    [300, 92],
  ]) {
    const glyph = batchGlyphLayout(width, height);
    assert.ok(glyph.radius <= height / 2);
    assert.ok(glyph.bandWidth > 0 && glyph.bandWidth < width);
    assert.equal(glyph.compact, height < 10);
    assert.equal(glyph.width, width);
    assert.equal(glyph.height, height);
  }
  assert.throws(() => batchGlyphLayout(0, 5), /width/);
  assert.throws(() => batchGlyphLayout(30, NaN), /height/);
});

test("file shape is a folded document, distinct from a flat batch at either display size", () => {
  for (const [width, height] of [
    [41, 35],
    [190, 28],
  ]) {
    const file = fileGlyphLayout(width, height);
    assert.ok(file.fold > 0 && file.fold < Math.min(width, height));
    assert.ok(file.outline.includes("L"));
    assert.equal(file.width, width);
    assert.equal(file.height, height);
  }
});

test("file colors come from one identity mapping, independent of the consuming operator", () => {
  assert.equal(fileDataColor(1), DATA_COLORS[0]);
  assert.equal(fileDataColor(4), DATA_COLORS[3]);
  assert.equal(fileDataColor(9), fileDataColor(1));
  assert.throws(() => fileDataColor(0), /positive/);
});
