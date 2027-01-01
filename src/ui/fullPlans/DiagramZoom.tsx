import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { PlanControls } from "./PlanViewport.tsx";

export type ZoomView = Pick<PlanControls<string>, "view" | "setView">;

export const DiagramZoom = ({
  zoom,
  scale,
  fit,
  label,
}: {
  zoom: number;
  scale: (value: number) => void;
  fit: () => void;
  label: string;
}) => (
  <div className="fp-zoom">
    <button
      aria-label="Zoom out"
      disabled={zoom <= 0.25}
      onClick={() => scale(Math.max(0.25, zoom - 0.25))}
    >
      −
    </button>
    <output>{Math.round(zoom * 100)}%</output>
    <button
      aria-label="Zoom in"
      disabled={zoom >= 2}
      onClick={() => scale(Math.min(2, zoom + 0.25))}
    >
      +
    </button>
    <button onClick={fit}>{label}</button>
  </div>
);

/** Measure the live diagram, not the lesson width: Compare, the tracker
 * and the join's compact view can all change the available space. */
export function useOperatorZoom(id: string, { view, setView }: ZoomView) {
  const panel = useRef<HTMLElement>(null);
  const [size, setSize] = useState({ width: 0, fit: 1 });
  useLayoutEffect(() => {
    const svg = panel.current!.querySelector<SVGSVGElement>(
      ".operator-flow-scroll > svg, .hashjoin-flow-scroll > svg",
    )!;
    const scroll = svg.parentElement!;
    const measure = () => {
      if (!scroll.clientWidth) return; // Inactive host tab.
      const { width, height } = svg.viewBox.baseVal;
      // Reserve space for the player and detail header without rescaling
      // each frame as captions or progress messages change.
      const available = Math.max(360, window.innerHeight - 350);
      const fit = Math.min(1, scroll.clientWidth / width, available / height);
      setSize((old) =>
        old.width === width && old.fit === fit ? old : { width, fit },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroll);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [id]);

  const zoom = view.operatorZoom?.[id] ?? size.fit;
  const scale = (value?: number) =>
    setView((prev) => ({
      ...prev,
      operatorZoom: { ...prev.operatorZoom, [id]: value },
    }));
  return {
    panel,
    style: {
      "--fp-operator-width": `${size.width * zoom}px`,
      "--fp-operator-scale": zoom,
    } as CSSProperties,
    controls: (
      <DiagramZoom
        zoom={zoom}
        scale={scale}
        fit={() => scale()}
        label="Fit operator"
      />
    ),
  };
}
