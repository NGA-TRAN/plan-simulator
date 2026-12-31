import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type {
  FullPlanLessonProps,
  FullPlanLayout,
} from "../../fullPlans/contract.ts";
import { MOTION } from "../../presentation/motion.ts";
import type { usePlayback } from "../common/usePlayback.ts";

type Navigation = Pick<
  FullPlanLessonProps,
  "layout" | "onLayoutChange" | "navigationRequestId" | "active"
>;

/** The host controls the primary layout, never the internal comparison.
 * A request queued while hidden is consumed once on activation. */
export function usePlanNavigation(
  { layout, onLayoutChange, active, navigationRequestId }: Navigation,
  pauseMixed: () => void,
  pauseRanges: () => void,
) {
  const [comparing, compare] = useState(false);
  const pause = useCallback(() => {
    pauseMixed();
    pauseRanges();
  }, [pauseMixed, pauseRanges]);
  const previous = useRef({ layout, navigationRequestId });
  useLayoutEffect(() => {
    const request =
      active &&
      navigationRequestId !== undefined &&
      navigationRequestId !== previous.current.navigationRequestId;
    if (request) compare(false);
    if (request || !active || layout !== previous.current.layout) pause();
    if (active) previous.current = { layout, navigationRequestId };
  }, [active, navigationRequestId, layout, pause]);
  const single = (next: FullPlanLayout) => {
    pause();
    compare(false);
    if (next !== layout) onLayoutChange(next);
  };
  return {
    layout,
    pause,
    single,
    comparing,
    toggle: () => {
      pause();
      compare(!comparing);
    },
  };
}

export const LayoutChoice = ({
  navigation,
  layouts,
  onToggle,
}: {
  navigation: ReturnType<typeof usePlanNavigation>;
  layouts: readonly { id: FullPlanLayout; label: string }[];
  onToggle?: () => void;
}) => {
  const group = useId();
  const { comparing, layout, single, toggle } = navigation;
  return (
    <div className="fp-layout-choice">
      {!comparing && (
        <>
          <strong>Data layout:</strong>
          <div role="radiogroup" aria-label="Data layout" className="fp-layout">
            {layouts.map(({ id, label }) => (
              <label key={id}>
                <input
                  type="radio"
                  name={group}
                  checked={layout === id}
                  onChange={() => single(id)}
                />
                {label}
              </label>
            ))}
          </div>
        </>
      )}
      <button
        className="button secondary"
        onClick={() => {
          onToggle?.();
          toggle();
        }}
      >
        {comparing ? "Single plan" : "Compare plans by layout"}
      </button>
    </div>
  );
};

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
