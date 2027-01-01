import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import type { PlanControls } from "./PlanViewport.tsx";

export type ZoomView = Pick<PlanControls<string>, "view" | "setView">;
const operatorDiagram =
  ".operator-flow-scroll > svg, .hashjoin-flow-scroll > svg";

/** Mac trackpads send Ctrl+wheel in Chromium/Firefox and cumulative
 * gesture scales in Safari. Intercept only pinches over the active diagram. */
export function useDiagramPinch(
  container: RefObject<HTMLElement>,
  { view, setView }: ZoomView,
  operator?: string,
  fit = 1,
) {
  const anchor = useRef<{
    svg: SVGSVGElement;
    x: number;
    y: number;
    u: number;
    v: number;
  }>();
  useLayoutEffect(() => {
    const svg = container.current!.querySelector<SVGSVGElement>(
      operator === undefined ? ":scope > svg" : operatorDiagram,
    )!;
    const pane = svg.parentElement!;
    let gestureScale = 0;
    function pinch(factor: number, { clientX, clientY }: MouseEvent) {
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = clientX ?? rect.left + rect.width / 2;
      const y = clientY ?? rect.top + rect.height / 2;
      anchor.current = {
        svg,
        x,
        y,
        u: (x - rect.left) / rect.width,
        v: (y - rect.top) / rect.height,
      };
      setView((prev) => {
        const current =
          operator === undefined
            ? prev.zoom
            : (prev.operatorZoom?.[operator] ?? fit);
        const next = Math.max(
          Math.min(0.25, fit),
          Math.min(2, current * factor),
        );
        return operator === undefined
          ? { ...prev, zoom: next, follow: false }
          : {
              ...prev,
              operatorZoom: { ...prev.operatorZoom, [operator]: next },
            };
      });
    }
    function wheel(event: WheelEvent) {
      if (!event.ctrlKey || !event.deltaY) return;
      event.preventDefault();
      if (!gestureScale) pinch(Math.exp(-event.deltaY / 100), event);
    }
    function gesture(event: Event) {
      event.preventDefault();
      if (event.type === "gesturestart") gestureScale = 1;
      else if (event.type === "gestureend") gestureScale = 0;
      else {
        const e = event as MouseEvent & { scale: number };
        if (gestureScale && Number.isFinite(e.scale) && e.scale > 0) {
          pinch(e.scale / gestureScale, e);
          gestureScale = e.scale;
        }
      }
    }
    const events = ["gesturestart", "gesturechange", "gestureend"];
    pane.addEventListener("wheel", wheel, { passive: false });
    for (const name of events)
      pane.addEventListener(name, gesture, { passive: false });
    return () => {
      pane.removeEventListener("wheel", wheel);
      for (const name of events) pane.removeEventListener(name, gesture);
      anchor.current = undefined;
    };
  }, [container, operator, setView, fit]);
  // After React sizes the SVG, keep the same diagram point under the cursor.
  useLayoutEffect(() => {
    const point = anchor.current;
    if (!point) return;
    anchor.current = undefined;
    const { svg, x, y, u, v } = point;
    const box = svg.getBoundingClientRect();
    svg.parentElement!.scrollBy({
      left: box.left + u * box.width - x,
      top: box.top + v * box.height - y,
      behavior: "instant",
    });
  }, [view]);
}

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
    const svg = panel.current!.querySelector<SVGSVGElement>(operatorDiagram)!;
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
  useDiagramPinch(panel, { view, setView }, id, size.fit);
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
