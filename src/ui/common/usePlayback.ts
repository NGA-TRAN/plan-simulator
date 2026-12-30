import { MOTION } from "../../presentation/motion.ts";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Advances the animation playhead through precomputed simulation events.
 * Starts paused at time 0 with speed 1. Pending animation frames are cancelled
 * when paused or unmounted. The caller owns event stepping and scenario resets.
 *
 * @param end Playback end in simulated units, including any final animation tail.
 * @param run Stable run identity when settings can replace the current run.
 * @returns Playback state and controls.
 * - `time` is the current playhead position in simulated units.
 * - `playing` indicates whether the playhead is advancing.
 * - `speed` is the playback multiplier; 1 advances one simulated unit per second.
 * - `setSpeed` changes the multiplier without jumping to a different position.
 * - `finished` is true when `time` reaches or exceeds `end`.
 * - `pause()` stops playback without changing position.
 * - `seek(next)` pauses and moves to the supplied position. The caller must keep
 *   it between 0 and `end`. Seeking preserves speed.
 * - `togglePlay()` switches between play and pause. At the end, it restarts
 *   playback from 0. Playback pauses automatically when it reaches `end`.
 */
export function usePlayback(end: number, run?: object) {
  // Seeks are explicit positions. Animation ticks may already be queued in
  // React when settings change, so only accept ticks for the current run.
  const [position, setTime] = useState<number | { run: object; time: number }>(
    0,
  );
  const time =
    typeof position === "number"
      ? position
      : position.run === run
        ? position.time
        : 0;
  const timeRef = useRef(time);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const finished = time >= end;

  useEffect(() => {
    timeRef.current = time;
  }, [time]);

  useEffect(() => {
    if (!playing) return;
    const initial = timeRef.current;
    let start: number | undefined;
    let frame = 0;
    const animate = (now: number) => {
      start ??= now;
      const next = Math.min(
        end,
        initial +
          ((now - start) / 1000) * MOTION.playback.unitsPerSecond * speed,
      );
      setTime(run ? { run, time: next } : next);
      if (next >= end) setPlaying(false);
      else frame = requestAnimationFrame(animate);
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  }, [playing, speed, end, run]);

  const pause = useCallback(() => setPlaying(false), []);
  const seek = useCallback((next: number) => {
    setPlaying(false);
    setTime(next);
  }, []);
  const togglePlay = () => {
    if (finished) setTime(0);
    setPlaying(!playing);
  };

  return { time, playing, speed, setSpeed, finished, pause, seek, togglePlay };
}
