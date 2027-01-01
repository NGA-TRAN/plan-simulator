import { MOTION, presentationEnd } from "../../presentation/motion.ts";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { LessonHost } from "./lessonHost.ts";
import { InspectHint } from "./Inspection.tsx";
import type { ReactNode } from "react";
import type { LessonState, LessonEvent } from "../../core/lessonTrace.ts";
import {
  eventWindowAt,
  type OperatorMilestone,
} from "../../core/operatorMilestones.ts";
import { usePlayback } from "./usePlayback.ts";
export type FrameRun = {
  time: number;
  events: (LessonEvent<LessonState> & { stage?: string })[];
  initial: LessonState;
};
type FrameChrome =
  | { embedded: true; modelNote: string; active?: boolean; settings: ReactNode }
  | {
      embedded?: false;
      picker: ReactNode;
      settings: ReactNode;
      onDefault: () => void;
      navigation?: ReactNode;
      modelNote?: string;
    };

const eventNames: Record<string, string> = {
  input: "Input batch",
  evaluate: "Evaluate filter",
  output: "Return batch",
  build: "Build row",
  "hash-build": "Index row",
  "build-input-end": "Build input ended",
  "build-ready": "Build ready",
  "build-remainder": "Build remainder",
  probe: "Probe row",
  "probe-end": "Probe ended",
  "filter-publish": "Filter published",
  "filter-drop": "Filter drop",
  buffer: "Buffer update",
  "input-end": "Input ended",
  "output-end": "Output ended",
  groups: "Update groups",
  end: "Partition ended",
  pressure: "Memory pressure",
  "file-open": "Open file",
  "file-end": "File ended",
  "io-ready": "Read ready",
  "Scan partition ready": "Scan ready",
  "FilterExec → no matches": "No matches",
  "FilterExec → hold matches": "Hold matches",
  "FilterExec → batch": "Filter output",
  "waiting-for-room": "Producer waits",
  "pick (inferred)": "Pick a row",
  "read after fetch": "Extra read",
};

// Compact the recorder's descriptive text for the closed menu only. Keep
// the complete event descriptions in the inspector and on hover.
function compactAction(label: string) {
  if (label.startsWith("Skip ")) return "Decide rows";
  if (label.startsWith("TopK evict")) return "TopK eviction";
  if (label.startsWith("TopK ")) return label.replace(" (inferred)", "");
  if (label.startsWith("DataSourceExec "))
    return label.endsWith(" end") ? "Input ended" : "Input batch";
  if (label.startsWith("SortExec"))
    return label.endsWith(" end") ? "Output ended" : "Return batch";
  return label;
}

function eventCaption(events: FrameRun["events"]) {
  const at = events[0].at;
  const kinds = new Set(events.map((e) => e.kind));
  const actions = Array.from(
    kinds,
    (kind) =>
      eventNames[kind] ??
      kind[0].toUpperCase() + kind.slice(1).replaceAll("-", " "),
  );
  const when = `${Number(at.toFixed(1))}u`;
  return {
    value: `event:${at}`,
    label: `${when} · ${compactAction(actions[0])}${actions.length > 1 ? ` +${actions.length - 1}` : ""}`,
    title: `${when} · ${actions.join(", ")}`,
  };
}

const EventNavigation = ({
  milestones,
  choice,
  previous,
  next,
  time,
  end,
  events,
  seek,
  inDialog = false,
}: {
  milestones: readonly OperatorMilestone[];
  choice: string;
  previous?: number;
  next?: number;
  time: number;
  end: number;
  events: FrameRun["events"];
  seek: (at: number, choice?: string) => void;
  inDialog?: boolean;
}) => {
  const current =
    milestones.find((m) => m.id === choice && m.at === time) ??
    milestones.find((m) => m.at === time);
  const caption =
    current || time === 0 || !events.length
      ? { value: "", label: "Jump to milestone…", title: undefined }
      : time >= end
        ? { value: "end", label: "Complete", title: undefined }
        : eventCaption(events);
  return (
    <div className="event-navigation">
      <button
        className={inDialog ? "button secondary" : "text-button"}
        disabled={time === 0}
        onClick={() => seek(previous ?? 0)}
      >
        Previous event
      </button>
      <button
        className={inDialog ? "button secondary" : "text-button"}
        disabled={time >= end}
        onClick={() => seek(next ?? end)}
      >
        Next event
      </button>
      {milestones.length > 0 && (
        <select
          aria-label="Jump to milestone"
          title={caption.title}
          value={current?.id ?? caption.value}
          onChange={(event) => {
            const stop = milestones.find((m) => m.id === event.target.value);
            if (stop) seek(stop.at, stop.id);
          }}
        >
          <option disabled value={caption.value}>
            {caption.label}
          </option>
          {milestones.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      )}
    </div>
  );
};

/** Shared playback and inspection controls, not an execution engine. */
export const OperatorFrame = ({
  title,
  subtitle,
  operator,
  run,
  guide,
  inspector,
  children,
  playbackEnd,
  milestones,
  visibleStage,
  ...chrome
}: FrameChrome & {
  title: string;
  subtitle: string;
  operator: string;
  run: FrameRun;
  guide: ReactNode;
  inspector: (time: number) => ReactNode;
  children: (time: number, inspect: (content: ReactNode) => void) => ReactNode;
  playbackEnd?: number;
  /** Omit for playback only; an empty list still allows event stepping. */
  milestones?: readonly OperatorMilestone[];
  visibleStage?: string;
}) => {
  const [panel, setPanel] = useState<"guide" | "data" | null>(null);
  const [selection, setSelection] = useState<ReactNode>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const end = playbackEnd ?? presentationEnd(run.time);
  const {
    time,
    playing,
    speed,
    setSpeed,
    finished: done,
    pause,
    seek: seekTime,
    togglePlay,
  } = usePlayback(end, run);
  // Switching comparison views narrows the events without resetting the clock.
  const events = useMemo(
    () =>
      visibleStage
        ? run.events.filter((e) => e.stage === visibleStage)
        : run.events,
    [run.events, visibleStage],
  );
  const { first, count, previous, next } = eventWindowAt(events, time);
  const state = events[count - 1]?.state ?? run.initial;
  // Both menus must resolve ties the same way. A new step, scrub or reset
  // returns to the canonical milestone for that timestamp.
  const [choice, setChoice] = useState("");
  const seek = (at: number, milestone = "") => {
    setChoice(milestone);
    seekTime(at);
  };
  const [prevRun, setPrevRun] = useState(run);
  const host = useContext(LessonHost);
  const inactive =
    host?.active === false || (chrome.embedded && chrome.active === false);
  if (prevRun !== run || (inactive && (playing || panel))) {
    setPrevRun(run);
    seek(prevRun !== run ? 0 : time);
    setPanel(null);
    setSelection(null);
  }
  useEffect(() => {
    if (panel && !dialog.current?.open) dialog.current?.showModal();
    else if (!panel && dialog.current?.open) dialog.current.close();
  }, [panel]);
  const open = (next: "guide" | "data") => {
    pause();
    setSelection(null);
    setPanel(next);
  };
  const eventNavigation = host?.showEventNavigation !== false &&
    milestones && {
      milestones,
      choice,
      previous,
      next,
      events: events.slice(first, count),
      time,
      end,
      seek,
    };
  const Content = chrome.embedded || host ? "div" : "main";
  const Heading = chrome.embedded || host ? "h2" : "h1";
  const help = (
    <button className="help-button" onClick={() => open("guide")}>
      <span aria-hidden="true">?</span> How to read this
    </button>
  );
  const navigation =
    chrome.embedded || host ? (
      <>
        {chrome.embedded ? chrome.settings : chrome.navigation}
        {help}
      </>
    ) : (
      chrome.navigation
    );
  return (
    <div className="app-shell operator-lesson" hidden={inactive}>
      {import.meta.env.STANDALONE_DEMO && !chrome.embedded && !host && (
        <header className="masthead">
          <a href="./" className="brand">
            <span className="brand-mark">▤</span> Plan Simulator
          </a>
          {chrome.picker}
          {help}
        </header>
      )}
      <Content>
        <section className={`intro${navigation ? " lesson-intro-row" : ""}`}>
          <div>
            <Heading>{title}</Heading>
            <p>{subtitle}</p>
          </div>
          {navigation}
        </section>
        {!chrome.embedded && (
          <section
            className="settings-panel operator-settings"
            aria-label="Scenario settings"
          >
            <button className="default-button" onClick={chrome.onDefault}>
              <strong>Default example</strong>
              <span>{operator}</span>
            </button>
            {chrome.settings}
          </section>
        )}
        <section className="playback" aria-label="Playback controls">
          <div className="transport">
            <button className="button primary" onClick={togglePlay}>
              {playing ? "Pause" : done ? "Replay" : "Play"}
            </button>
            <button className="text-button" onClick={() => seek(0)}>
              Reset
            </button>
            <select
              aria-label="Playback speed"
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
            >
              {MOTION.playback.speeds.map((s) => (
                <option key={s} value={s}>
                  {s}× speed
                </option>
              ))}
            </select>
          </div>
          <div className="timeline">
            <input
              type="range"
              aria-label="Simulation time"
              min="0"
              max={end}
              step="0.1"
              value={time}
              onChange={(e) => seek(Number(e.target.value))}
            />
            <output data-testid="time">
              {time.toFixed(1)} <span>/ {end.toFixed(1)} u</span>
            </output>
          </div>
          {eventNavigation && <EventNavigation {...eventNavigation} />}
          <button className="text-button" onClick={() => open("data")}>
            Inspect data ↗
          </button>
        </section>
        <div className="operator-status">
          <span role="status" data-testid="operator-status">
            {state.status === "failed"
              ? state.error
              : time === 0
                ? "Ready"
                : done
                  ? "Complete"
                  : playing
                    ? "Running"
                    : "Paused"}
          </span>
          <InspectHint />
        </div>
        {children(time, (content) => {
          setSelection(content);
          setPanel("data");
          pause();
        })}
        <p className="model-note">
          {chrome.modelNote ??
            "Synthetic rows and timing · standalone operator · optional details explain the modeled choices"}
        </p>
      </Content>
      <dialog
        ref={dialog}
        className="lesson-panel operator-panel"
        aria-label={`${operator} details`}
        onCancel={() => setPanel(null)}
        onClose={() => {
          // A queued close event from an earlier opening must not close a new one.
          if (!dialog.current?.open) setPanel(null);
        }}
      >
        <div className="panel-content">
          <div className="panel-topbar">
            <nav aria-label="Lesson details">
              <button
                className={panel === "guide" ? "active" : ""}
                onClick={() => setPanel("guide")}
              >
                Reading guide
              </button>
              <button
                className={panel === "data" ? "active" : ""}
                onClick={() => {
                  setSelection(null);
                  setPanel("data");
                }}
              >
                Data inspector
              </button>
            </nav>
            <button
              className="close-button"
              aria-label="Close details"
              onClick={() => setPanel(null)}
            >
              ×
            </button>
          </div>
          <div className="operator-details">
            {panel === "guide" ? guide : (selection ?? inspector(time))}
          </div>
          {panel === "data" && !selection && (
            <>
              <h3>Recent events</h3>
              <ol className="event-list">
                {events.slice(Math.max(0, count - 7), count).map((e) => (
                  <li key={e.sequence}>
                    {e.at.toFixed(1)}u · P{e.partition} ·{" "}
                    {e.stage && `${e.stage} · `}
                    {e.kind}
                    {e.ids.length ? ` · ${e.ids.join(", ")}` : ""}
                  </li>
                ))}
              </ol>
              {eventNavigation && (
                <EventNavigation {...eventNavigation} inDialog />
              )}
            </>
          )}
        </div>
      </dialog>
    </div>
  );
};
export const SelectSetting = ({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string | number;
  options: readonly (string | number | { value: string; label: string })[];
  onChange: (value: string) => void;
}) => {
  return (
    <label>
      {label}
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((o) =>
          typeof o === "object" ? (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ) : (
            <option key={o} value={o}>
              {o}
            </option>
          ),
        )}
      </select>
    </label>
  );
};
export const ToggleSetting = ({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) => {
  return (
    <label className="operator-toggle">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
};
export const DataTable = ({
  columns,
  rows,
}: {
  columns: string[];
  rows: Record<string, unknown>[];
}) => {
  return (
    <div className="operator-table-scroll">
      <table className="operator-table">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {columns.map((c) => (
                <td key={c}>
                  {row[c] === null ? "NULL" : String(row[c] ?? "—")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="empty-state">No rows yet</p>}
    </div>
  );
};
