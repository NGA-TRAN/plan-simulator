import { useEffect, useState } from "react";
import { MOTION } from "../../presentation/motion.ts";
import type { usePlayback } from "../common/usePlayback.ts";

export function useReducedMotion() {
  const [media] = useState(() =>
    window.matchMedia("(prefers-reduced-motion: reduce)"),
  );
  const [reduced, setReduced] = useState(media.matches);
  useEffect(() => {
    const update = () => setReduced(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [media]);
  return reduced;
}

export const PlanTransport = ({
  player,
  step,
  end,
  seek,
}: {
  player: ReturnType<typeof usePlayback>;
  step: number;
  end: number;
  seek: (next: number) => void;
}) => {
  const { playing } = player;
  return (
    <section className="fp-panel fp-transport" aria-label="Playback controls">
      <button className="button primary" onClick={player.togglePlay}>
        {playing ? "Pause" : player.finished ? "Replay" : "Play"}
      </button>
      <button className="button secondary" onClick={() => seek(0)}>
        Reset
      </button>
      <button
        className="button secondary"
        aria-label="Previous step"
        disabled={!step}
        onClick={() => seek(step - 1)}
      >
        ←
      </button>
      <button
        className="button secondary"
        aria-label="Next step"
        disabled={step === end}
        onClick={() => seek(step + 1)}
      >
        Next →
      </button>
      <div className="fp-seek">
        <input
          aria-label="Teaching step"
          type="range"
          min={0}
          max={end}
          value={step}
          onChange={(e) => seek(e.target.valueAsNumber)}
        />
        <output>
          Step {step} / {end}
        </output>
      </div>
      <select
        aria-label="Playback speed"
        value={player.speed}
        onChange={(e) => player.setSpeed(Number(e.target.value))}
      >
        {MOTION.playback.speeds.map((s) => (
          <option key={s} value={s}>
            {s}×
          </option>
        ))}
      </select>
    </section>
  );
};
