import { PARTITION_COLORS } from "../../presentation/colors.ts";
import { progressWithin } from "../../presentation/motion.ts";

/** Only moves during this lane's work, on the same clock as batch transfers. */
export const WorkDot = ({
  time,
  interval,
  p,
  pitch,
  reduced,
}: {
  time: number;
  interval?: { start?: number; at: number };
  p: number;
  pitch: number;
  reduced: boolean;
}) => {
  if (
    reduced ||
    interval?.start === undefined ||
    time < interval.start ||
    time >= interval.at
  )
    return null;
  const progress = progressWithin(
    time,
    interval.start,
    interval.at - interval.start,
  );
  return (
    <circle
      aria-hidden="true"
      data-work={p}
      cx={-pitch / 2 + 16}
      cy={48 - progress * 43}
      r={3.5}
      fill={PARTITION_COLORS[p]}
    />
  );
};
