/** A cue inside an existing target, not a separate tab stop. */
export const InspectMark = ({
  x,
  y,
  size = 14,
}: {
  x: number;
  y: number;
  size?: number;
}) => (
  <g
    aria-hidden="true"
    data-inspect-mark=""
    transform={`translate(${x} ${y}) scale(${size / 16})`}
  >
    <circle r="8" fill="var(--surface)" />
    <path
      d="M1.8 1.8 5.5 5.5 M3 -1 A4 4 0 1 1 -5 -1 A4 4 0 1 1 3 -1"
      fill="none"
      stroke="var(--accent)"
      strokeLinecap="round"
      strokeWidth="1.8"
    />
  </g>
);

export const InspectIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <InspectMark x={8} y={8} size={16} />
  </svg>
);

export const InspectHint = () => (
  <span className="inspect-hint">
    <InspectIcon />
    Select a marked item for details.
  </span>
);
