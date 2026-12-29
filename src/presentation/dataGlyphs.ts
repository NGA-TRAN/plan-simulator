import { DATA_COLORS } from "./colors.ts";

function dimensions(width: number, height: number) {
  if (!Number.isFinite(width) || width <= 0)
    throw new Error("Data glyph width must be positive and finite");
  if (!Number.isFinite(height) || height <= 0)
    throw new Error("Data glyph height must be positive and finite");
}

/** Geometry only. A glyph never decides native batch boundaries or row counts. */
export function batchGlyphLayout(width: number, height: number) {
  dimensions(width, height);
  return {
    width,
    height,
    radius: Math.min(3, height / 3),
    bandWidth: Math.min(5, width / 8),
    compact: height < 10,
    marker: width >= 34 && height >= 14,
  };
}

export function fileGlyphLayout(width: number, height: number) {
  dimensions(width, height);
  const fold = Math.min(9, width / 4, height / 3);
  return {
    width,
    height,
    fold,
    outline: `M0 0 H${width - fold} L${width} ${fold} V${height} H0 Z`,
  };
}

export function fileDataColor(fileId: number) {
  if (!Number.isSafeInteger(fileId) || fileId <= 0)
    throw new Error("File identity must be a positive integer");
  return DATA_COLORS[(fileId - 1) % DATA_COLORS.length];
}
