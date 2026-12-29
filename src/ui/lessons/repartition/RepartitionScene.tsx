import type {
  RepartitionComparison,
  RepartitionMode,
  Row,
} from "../../../core/repartition.ts";
import { RepartitionRunCard } from "./RepartitionRunCard.tsx";
import { KEY_COLORS, repartitionModeName } from "./repartitionPresentation.ts";
import type { prepareRepartitionPresentation } from "./repartitionPresentation.ts";

export type RepartitionView = "compare" | RepartitionMode;

const VIEWS = ["compare", "round-robin", "hash"] as const;

/** The view selector and key legend, then one run card per visible mode. */
export const RepartitionScene = ({
  comparison,
  presentation,
  view,
  onViewChange,
  time,
  finished,
  onInspectOutput,
  onSelectRows,
}: {
  comparison: RepartitionComparison;
  presentation: ReturnType<typeof prepareRepartitionPresentation>;
  view: RepartitionView;
  onViewChange: (view: RepartitionView) => void;
  time: number;
  finished: boolean;
  onInspectOutput: (mode: RepartitionMode, output: number) => void;
  onSelectRows: (rows: Row[]) => void;
}) => (
  <>
    <div className="repartition-viewbar">
      <div className="view-selector" role="group" aria-label="Comparison view">
        {VIEWS.map((v) => (
          <button
            key={v}
            aria-pressed={view === v}
            onClick={() => onViewChange(v)}
          >
            {v === "compare" ? "Compare" : repartitionModeName(v)}
          </button>
        ))}
      </div>
      <div className="key-legend">
        <span>Color = key</span>
        {["A", "B", "C"].map((key) => (
          <span key={key}>
            <i style={{ background: KEY_COLORS[key] }} />
            {key}
          </span>
        ))}
      </div>
    </div>
    <section
      className={`repartition-grid ${view !== "compare" ? "focused" : ""}`}
      aria-label="Repartition comparison"
    >
      {comparison.runs
        .filter((run) => view === "compare" || view === run.mode)
        .map((run) => (
          <RepartitionRunCard
            key={run.mode}
            comparison={comparison}
            run={run}
            time={time}
            finished={finished}
            flights={presentation.flights.get(run.mode)!}
            onInspect={(output) => onInspectOutput(run.mode, output)}
            onSelectRows={onSelectRows}
          />
        ))}
    </section>
  </>
);
