import { useState } from "react";
import { repartitionSnapshot } from "../../../core/repartition.ts";
import type {
  RepartitionComparison,
  RepartitionEvent,
  RepartitionMode,
} from "../../../core/repartition.ts";

export type PollingSelection = { mode: RepartitionMode; output: number };

const eventLabel = (e: RepartitionEvent) => {
  switch (e.kind) {
    case "output":
      return `Return ${e.batchId} · ${e.rows!.length} rows`;
    case "buffer":
      return `Assembly holds ${e.rows!.length} rows`;
    case "route":
      return `Route ${e.rows!.length} rows from ${e.batchId}`;
    case "input":
      return `Read ${e.batchId}`;
    case "input-end":
      return `I${e.input} ended`;
    case "output-end":
      return "End of output · Ready(None)";
    case "pending":
      return "Pending · waiting for data";
    case "wake":
      return "Wake consumer";
    case "enqueue":
      return `Queue ${e.batchId}`;
    default:
      return "Consumer polls";
  }
};

/** One output stream's recent events and totals at `time`. It starts on
 * `initialSelection`, and its own selectors change the mode and output.
 */
export const PollingInspector = ({
  comparison,
  initialSelection,
  time,
}: {
  comparison: RepartitionComparison;
  initialSelection: PollingSelection;
  time: number;
}) => {
  const [selection, setSelection] = useState(initialSelection);
  const selectedRun = comparison.runs.find((r) => r.mode === selection.mode)!;
  const outputState = repartitionSnapshot(selectedRun, time).outputs[
    selection.output
  ];
  const recentEvents = selectedRun.events
    .filter(
      (e) =>
        e.at <= time &&
        (e.output === selection.output ||
          e.kind === "input" ||
          e.kind === "input-end"),
    )
    .slice(-10);
  return (
    <div className="repartition-polling">
      <h2>Demand, routing and assembly</h2>
      <div className="inspector-selectors">
        <label>
          Routing mode
          <select
            aria-label="Routing mode"
            value={selection.mode}
            onChange={(e) =>
              setSelection({
                ...selection,
                mode: e.target.value as RepartitionMode,
              })
            }
          >
            <option value="round-robin">Round-robin</option>
            <option value="hash">Hash by key</option>
          </select>
        </label>
        <label>
          Output stream
          <select
            aria-label="Output stream"
            value={selection.output}
            onChange={(e) =>
              setSelection({
                ...selection,
                output: Number(e.target.value),
              })
            }
          >
            {Array.from({ length: comparison.input.outputs }, (_, i) => (
              <option key={i} value={i}>
                O{i}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="inspector-explanation">
        A waiting consumer is woken when a batch is queued. Several inputs can
        contribute before one output batch is ready.
      </p>
      <div className="inspector-totals">
        <span>
          <strong>{outputState.rows.length}</strong> rows returned
        </span>
        <span>
          <strong>{outputState.buffered.length}</strong> rows assembling
        </span>
        <span>
          <strong>{outputState.batches}</strong> batches
        </span>
      </div>
      <ol className="event-list">
        {recentEvents.map((e) => (
          <li
            key={e.sequence}
            className={e.kind === "output" ? "batch-event" : ""}
          >
            <time>{e.at.toFixed(1)}</time>
            <span>{eventLabel(e)}</span>
          </li>
        ))}
      </ol>
      <p className="inspector-explanation">
        The native shared gate closes when all live output queues are nonempty.
        This eager-consumer example drains each ready batch immediately.
        Animation may space pieces apart; these events show semantic time.
      </p>
      <details>
        <summary>All input queues</summary>
        <ul className="lineage-list">
          {comparison.inputs.map((batches, input) => (
            <li key={input}>
              I{input}: {batches.filter((b) => b.readyAt <= time).length}/
              {batches.length} batches read ·{" "}
              {batches
                .filter((b) => b.readyAt > time)
                .reduce((n, b) => n + b.rows.length, 0)}{" "}
              rows queued
            </li>
          ))}
        </ul>
      </details>
      <details>
        <summary>Returned row IDs</summary>
        <p className="row-id-list">
          {outputState.rows.map((r) => `${r.id} (${r.key})`).join(", ") ||
            "No rows returned yet."}
        </p>
      </details>
    </div>
  );
};
