import { DATA_COLORS } from "../../../presentation/colors.ts";

export const BUILD = DATA_COLORS[0];
export const PROBE = DATA_COLORS[1];

/** The plan card and its React Flow ports share one horizontal grid. */
export const JOIN_LANE_PITCH = 159;
export function planJoinGrid(builds: number, probes: number) {
  const column = (p: number, start: number) => ({
    p,
    x: (start + p + 0.5) * JOIN_LANE_PITCH,
    width: JOIN_LANE_PITCH - 9,
  });
  return {
    width: (builds + probes) * JOIN_LANE_PITCH,
    builds: Array.from({ length: builds }, (_, p) => column(p, 0)),
    probes: Array.from({ length: probes }, (_, p) => column(p, builds)),
  };
}

/** A column owns the table or lookup, the data arrow and the input queue. */
export function joinLayout(
  buildSizes: number[],
  probes: number,
  compact: boolean,
  sourceRows?: number,
  extraOutputHeight = 0,
) {
  const builds = buildSizes.length;
  const dynamic = sourceRows !== undefined;
  // The four-partition station join has three-digit output counts and
  // a four-digit buffer target even in compact view.
  const compactPitch = probes >= 4 ? 156 : dynamic ? 148 : 130;
  const pitch = compact ? compactPitch : probes >= 3 ? 166 : 194;
  const buildPitch = builds === 1 ? (compact ? 180 : 232) : pitch;
  const margin = 24;
  const gap = 22;
  const split = margin + builds * buildPitch + gap;
  const width = split + probes * pitch + margin;
  const columns = (count: number, start: number, spacing: number) =>
    Array.from({ length: count }, (_, p) => ({
      p,
      x: start + spacing * (p + 0.5),
      width: spacing - 12,
    }));
  const top = 88 + extraOutputHeight;
  const cardY = top + (dynamic ? 90 : 70);
  // Reserve space for each input row and at most one index entry per row.
  // Use the supplied input size, not the current snapshot, so arrows stay put.
  const cardHeight = compact
    ? 78
    : Math.max(214, 78 + 32 * Math.max(...buildSizes));
  const buildHeight = buildSizes.map((size) =>
    Math.min(cardHeight, 78 + 32 * size),
  );
  const bottom = cardY + cardHeight + 14;
  const queueY = bottom + (dynamic ? 62 : 46);
  const sourceY = queueY + (dynamic ? 49 : 0);
  const queueEnd = dynamic
    ? sourceY + sourceRows * 30
    : queueY + (compact ? 60 : 90);
  return {
    builds: columns(builds, margin, buildPitch),
    probes: columns(probes, split, pitch).map((column) => ({
      ...column,
      gateWidth: Math.min(152, column.width - 12),
    })),
    width,
    top,
    cardY,
    cardHeight,
    buildHeight,
    bottom,
    queueY,
    sourceY,
    queueEnd,
    height: queueEnd + 70,
  };
}

export type JoinLayout = ReturnType<typeof joinLayout>;
export type JoinColumn = JoinLayout["builds"][number];
