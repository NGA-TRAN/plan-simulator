import {
  createContext,
  useContext,
  useId,
  useRef,
  useLayoutEffect,
  useState,
  type Dispatch,
  type ReactNode,
  type SVGProps,
  type SetStateAction,
} from "react";
import { InspectIcon } from "../common/Inspection.tsx";

const TreeDefault = createContext(false);

/** Measure the entire lesson, not the browser or one half of Compare. */
export const PlanShell = ({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) => {
  const shell = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const el = shell.current!;
    const measure = () => setWide(el.clientWidth >= 980);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={shell} className={`fp-shell ${className}`.trim()}>
      <TreeDefault.Provider value={wide}>{children}</TreeDefault.Provider>
    </div>
  );
};

export type View = {
  zoom: number;
  // Fractions of the scrollable extent survive a change in pane width.
  left: number;
  top?: number;
  follow: boolean;
  jump: number;
  // Unset until the user chooses, independently for each lesson and layout.
  treeOpen?: boolean;
};
export const initialView = (follow: boolean): View => ({
  zoom: 1,
  left: 0,
  follow,
  jump: 0,
});

export type PlanControls<Id extends string> = {
  reduced: boolean;
  selected: Id;
  select: (node: Id) => void;
  comparing: boolean;
  focus: (node: Id, tree?: boolean) => void;
  restoreFocus: boolean;
  restoreTree: boolean;
  view: View;
  setView: Dispatch<SetStateAction<View>>;
};

/** One scroll surface and selection for a physical tree, independent of its geometry. */
export const PlanViewport = <Id extends string>({
  reduced,
  selected,
  select,
  comparing,
  focus,
  restoreFocus,
  restoreTree,
  view,
  setView,
  outline,
  follow,
  width,
  h,
  children,
}: PlanControls<Id> & {
  outline: {
    node: { id: Id; op: string };
    depth: number;
    role?: "build" | "probe";
    detail: string;
    state: string;
  }[];
  follow: {
    id: Id;
    initial?: Id;
    margin: number;
    height: number;
    bottom?: boolean;
    horizontal?: boolean;
  };
  width: number;
  h: number;
  children: (nodeProps: (id: Id) => SVGProps<SVGGElement>) => ReactNode;
}) => {
  const clip = useId();
  const defaultOpen = useContext(TreeDefault);
  const treeOpen = view.treeOpen ?? defaultOpen;
  const toggleTree = () =>
    setView((prev) => ({
      ...prev,
      treeOpen: !(prev.treeOpen ?? defaultOpen),
    }));
  const target = follow.id;
  const viewport = useRef<HTMLDivElement>(null);
  const tree = useRef<HTMLElement>(null);
  const treeButton = useRef<HTMLButtonElement>(null);
  const treeTouch = useRef(false);
  const drag = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  const moved = useRef(false);
  const touch = useRef(false);
  const { zoom } = view;
  const mode = `${comparing}-${treeOpen}`;
  const lastMode = useRef<string>();
  useLayoutEffect(() => {
    if (lastMode.current === mode) return;
    const mounted = lastMode.current === undefined;
    lastMode.current = mode;
    const el = viewport.current!;
    el.scrollTo(
      view.left * (el.scrollWidth - el.clientWidth),
      (view.top ?? 1) * (el.scrollHeight - el.clientHeight),
    );
    // A branching plan starts at the build side, not the bottom of the
    // longer probe branch. Leave saved scroll positions alone.
    if (view.top === undefined && follow.initial) {
      const card = el.querySelector(`[data-plan-node="${follow.initial}"]`)!;
      el.scrollBy({
        top:
          card.getBoundingClientRect().top -
          el.getBoundingClientRect().top -
          90,
      });
    }
    if (mounted && restoreFocus) {
      const card = el.querySelector<SVGGElement>(
        `[data-plan-node="${selected}"]`,
      )!;
      const entry =
        restoreTree &&
        tree.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
      (entry || card).focus({ preventScroll: true });
      const bounds = card.getBoundingClientRect(),
        box = el.getBoundingClientRect();
      if (bounds.top < box.top || bounds.bottom > box.bottom)
        el.scrollBy({
          top: bounds.top - box.top - (box.height - bounds.height) / 2,
        });
    }
  }, [
    mode,
    restoreFocus,
    restoreTree,
    selected,
    view.left,
    view.top,
    follow.initial,
  ]);
  // Keep selection visible inside the outline without scrolling the host page.
  useLayoutEffect(() => {
    const list = tree.current;
    const entry = list?.querySelector<HTMLButtonElement>(
      '[aria-pressed="true"]',
    );
    if (!list || !entry) return;
    const box = list.getBoundingClientRect();
    const bounds = entry.getBoundingClientRect();
    if (bounds.top < box.top || bounds.bottom > box.bottom)
      list.scrollTop += bounds.top - box.top - (box.height - bounds.height) / 2;
  }, [selected, mode]);
  const previous = useRef({ target, follow: view.follow, jump: view.jump });
  useLayoutEffect(() => {
    const last = previous.current;
    previous.current = { target, follow: view.follow, jump: view.jump };
    const jumping = last.jump !== view.jump;
    if (!jumping && (!view.follow || (last.follow && last.target === target)))
      return;
    const el = viewport.current!;
    const node = el.querySelector(`[data-plan-node="${target}"]`)!;
    const card = node.getBoundingClientRect();
    const anchor =
      node.querySelector("[data-follow-anchor]")?.getBoundingClientRect() ??
      card;
    const box = el.getBoundingClientRect();
    const margin = follow.margin * (card.height / follow.height);
    const behavior = reduced || jumping ? "instant" : "smooth";
    const left =
      follow.horizontal && (anchor.left < box.left || anchor.right > box.right)
        ? anchor.left - box.left - Math.max(12, (box.width - anchor.width) / 2)
        : 0;
    const top = follow.bottom
      ? el.scrollHeight - el.scrollTop
      : (jumping && follow.horizontal) ||
          card.top < box.top + margin - 1 ||
          card.bottom > box.bottom
        ? card.top - box.top - Math.max(margin, el.clientHeight / 3)
        : 0;
    if (top || left) el.scrollBy({ left, top, behavior });
  }, [
    target,
    reduced,
    view.follow,
    view.jump,
    follow.bottom,
    follow.horizontal,
    follow.height,
    follow.margin,
  ]);
  const explore = () => {
    if (!view.follow) return;
    const el = viewport.current!;
    el.scrollTo({ top: el.scrollTop, behavior: "instant" });
    setView((prev) => ({ ...prev, follow: false }));
  };
  const locate = (id: Id) => {
    explore();
    select(id);
    const el = viewport.current!;
    const card = el
      .querySelector(`[data-plan-node="${id}"]`)!
      .getBoundingClientRect();
    const box = el.getBoundingClientRect();
    el.scrollBy({
      top: card.top - box.top - (box.height - card.height) / 2,
      // Keep the operator name in view when a whole row cannot fit.
      left: card.left - box.left - Math.max(12, (box.width - card.width) / 2),
      behavior: "instant",
    });
  };
  const scale = (value: number) => {
    setView((prev) => ({ ...prev, zoom: Math.max(0.25, Math.min(2, value)) }));
  };
  const fit = () => {
    const el = viewport.current!;
    const maxHeight = parseFloat(getComputedStyle(el).maxHeight) - 16;
    const base = el.querySelector("svg")!.getBoundingClientRect().width / zoom;
    scale(
      Math.min(
        1,
        (el.clientWidth - 34) / base,
        (maxHeight * width) / (h * base),
      ),
    );
  };
  const nodeProps = (
    id: Id,
  ): SVGProps<SVGGElement> & { "data-plan-node": Id } => ({
    role: "button",
    tabIndex: 0,
    "aria-pressed": selected === id,
    "data-plan-node": id,
    className: "fp-node",
    onClick: (event) => {
      explore();
      if (
        touch.current ||
        (event.target instanceof Element &&
          event.target.closest("[data-inspect-mark]"))
      )
        focus(id);
      else select(id);
    },
    onDoubleClick: () => focus(id),
    onKeyDown: (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        focus(id);
      }
    },
  });
  return (
    <section className="fp-panel fp-plan" aria-label="Physical plan">
      <div className="fp-heading">
        <div className="fp-plan-title">
          <h2>Physical plan</h2>
          <button
            className="button secondary"
            ref={treeButton}
            aria-expanded={treeOpen}
            aria-controls={treeOpen ? `${clip}-tree` : undefined}
            onClick={toggleTree}
          >
            Plan tree
          </button>
        </div>
        <label className="fp-follow">
          <input
            type="checkbox"
            checked={view.follow}
            onChange={(e) =>
              e.target.checked
                ? setView((prev) => ({ ...prev, follow: true }))
                : explore()
            }
          />
          Follow flow
        </label>
        <button className="button secondary" onClick={() => focus(selected)}>
          Inspect operator
        </button>
        <div className="fp-zoom">
          <button
            aria-label="Zoom out"
            disabled={zoom <= 0.25}
            onClick={() => scale(zoom - 0.25)}
          >
            −
          </button>
          <output>{Math.round(zoom * 100)}%</output>
          <button
            aria-label="Zoom in"
            disabled={zoom >= 2}
            onClick={() => scale(zoom + 0.25)}
          >
            +
          </button>
          <button onClick={fit}>Fit plan</button>
        </div>
      </div>
      <div className="fp-plan-guide">
        <span className="fp-flow-direction">
          <span aria-hidden="true">↑</span> Data flows from bottom to top
        </span>
        <span className="inspect-hint">
          <strong>
            <span className="fp-mouse-action">Double-click</span>
            <span className="fp-touch-action">Tap</span> an operator
          </strong>{" "}
          or select its magnifier <InspectIcon /> to see its live details.
        </span>
      </div>
      {treeOpen && (
        <nav
          className="fp-tree"
          aria-label="Physical operator tree"
          id={`${clip}-tree`}
          ref={tree}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              toggleTree();
              treeButton.current?.focus();
            }
          }}
        >
          <ol>
            {outline.map(({ node, depth, role, detail, state }) => (
              <li key={node.id} style={{ marginLeft: depth * 7 }}>
                <button
                  data-tree-node={node.id}
                  aria-pressed={selected === node.id}
                  onPointerDown={(e) => {
                    treeTouch.current = e.pointerType === "touch";
                  }}
                  onClick={(e) => {
                    if (treeTouch.current || e.detail === 0) {
                      explore();
                      focus(node.id, true);
                    } else locate(node.id);
                  }}
                  onDoubleClick={() => focus(node.id, true)}
                >
                  <strong>
                    {role && `${role === "build" ? "Build" : "Probe"} · `}
                    {node.op}
                  </strong>
                  <span data-state={state}>{state}</span>
                  <small>{detail}</small>
                </button>
              </li>
            ))}
          </ol>
        </nav>
      )}
      <div
        className="fp-viewport"
        ref={viewport}
        tabIndex={0}
        aria-label="Scrollable plan"
        onWheel={explore}
        onTouchMove={explore}
        onKeyDown={(e) => {
          if (
            [
              "ArrowUp",
              "ArrowDown",
              "PageUp",
              "PageDown",
              "Home",
              "End",
            ].includes(e.key)
          )
            explore();
        }}
        onScroll={(e) => {
          const el = e.currentTarget;
          const dx = el.scrollWidth - el.clientWidth;
          const dy = el.scrollHeight - el.clientHeight;
          const left = dx ? el.scrollLeft / dx : view.left;
          const top = dy ? el.scrollTop / dy : view.top;
          setView((prev) => ({ ...prev, left, top }));
        }}
        onPointerDown={(e) => {
          moved.current = false;
          touch.current = e.pointerType === "touch";
          if (e.pointerType !== "mouse" || e.button !== 0) return;
          const el = e.currentTarget;
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            left: el.scrollLeft,
            top: el.scrollTop,
          };
        }}
        onPointerMove={(e) => {
          const start = drag.current;
          if (!start || !(e.buttons & 1)) return;
          const dx = e.clientX - start.x,
            dy = e.clientY - start.y;
          if (!moved.current && Math.hypot(dx, dy) < 5) return;
          explore();
          moved.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          e.currentTarget.scrollTo(start.left - dx, start.top - dy);
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onClickCapture={(e) => {
          if (moved.current && e.detail) e.stopPropagation();
        }}
      >
        <svg
          viewBox={`0 0 ${width} ${h}`}
          style={{
            width: comparing
              ? `calc(clamp(640px, 100%, ${width}px) * ${zoom})`
              : width * zoom,
          }}
          aria-label="Four physical partitions"
        >
          {children(nodeProps)}
        </svg>
      </div>
    </section>
  );
};
