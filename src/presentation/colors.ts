/** Semantic paint roles. Values and light/dark alternatives live in theme.css.
 * No DOM access: CSS resolves these at render time, including on theme changes.
 */
export const COLORS = {
  operatorSurface: "var(--operator-surface)",
  operatorBorder: "var(--operator-border)",
  activitySurface: "var(--activity-surface)",
  batchSurface: "var(--batch-surface)",
  batchBorder: "var(--batch-border)",
  fileBorder: "var(--file-border)",
  surface: "var(--surface)",
  lane: "var(--lane)",
  ink: "var(--ink)",
  muted: "var(--muted)",
  border: "var(--border)",
  edge: "var(--edge)",
  accent: "var(--accent)",
  accentSurface: "var(--accent-surface)",
  accentBorder: "var(--accent-border)",
  success: "var(--success)",
  successSurface: "var(--success-surface)",
  successBorder: "var(--success-border)",
  warning: "var(--warning)",
  warningSurface: "var(--warning-surface)",
  warningBorder: "var(--warning-border)",
  computed: "var(--computed)",
  computedSurface: "var(--computed-surface)",
  computedBorder: "var(--computed-border)",
  onData: "var(--on-data)",
  dataLabelDark: "var(--data-label-dark)",
  dataLabelLight: "var(--data-label-light)",
} as const;

export const DATA_COLORS = [
  "var(--data-blue)",
  "var(--data-amber)",
  "var(--data-purple)",
  "var(--data-teal)",
  "var(--data-pink)",
  "var(--data-olive)",
  "var(--data-cyan)",
  "var(--data-red)",
] as const;
export const PARTITION_COLORS = DATA_COLORS.slice(0, 4);
export const KEY_COLORS: Record<string, string> = {
  A: DATA_COLORS[0],
  B: DATA_COLORS[3],
  C: DATA_COLORS[1],
};
export const DATA_HUES = [214, 32, 275, 160] as const;

/** Use a matching text ink when a data color labels a path, rather than fills a tile. */
export function dataInk(color: string) {
  return color.startsWith("var(--data-") ? color.replace(")", "-ink)") : color;
}

/** Fixed data shades preserve lineage across themes. Choose black/white label ink
 * from sRGB luminance, not from rank: different hues have different contrast.
 */
export function shadedDataAppearance(
  partition: number,
  lightness: number,
  saturation = 56,
) {
  const hue = DATA_HUES[partition % DATA_HUES.length];
  const s = saturation / 100;
  const l = lightness / 100;
  const a = s * Math.min(l, 1 - l);
  const channels = [0, 8, 4].map((n) => {
    const k = (n + hue / 30) % 12;
    const value = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance =
    channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  return {
    color: `hsl(${hue} ${saturation}% ${lightness}%)`,
    labelColor:
      1.05 / (luminance + 0.05) >= 4.5
        ? COLORS.dataLabelLight
        : COLORS.dataLabelDark,
  };
}
