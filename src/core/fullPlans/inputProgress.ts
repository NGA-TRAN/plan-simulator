type ScanEvent = { step: number; output?: { rows: number } };

/** Index a complete scan in playback order. Partitions committing at the
 * same step are one seekable prefix, even if only one crosses the target. */
export function inputProgress(scan: readonly ScanEvent[]) {
  const prefixes = new Map<number, number>();
  let totalRows = 0;
  for (const { step, output } of scan) {
    if (!output) continue;
    totalRows += output.rows;
    prefixes.set(step, totalRows);
  }
  return {
    totalRows,
    stepAt(percent: number) {
      if (!totalRows || !(percent > 0 && percent <= 100)) return undefined;
      const target = Math.ceil((totalRows * percent) / 100);
      for (const [step, rows] of prefixes) {
        if (rows >= target) return step;
      }
    },
  };
}
