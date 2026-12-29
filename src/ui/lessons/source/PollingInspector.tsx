import { useState } from "react";
import { eventCountAt, snapshotAfter } from "../../../core/source.ts";
import type { Comparison, ScanEvent } from "../../../core/source.ts";

export type StreamSelection = { runId: string; partition: number };

const format = (value: number) => value.toLocaleString("en-US");

const eventDescription = (event: ScanEvent): string => {
  switch (event.kind) {
    case "create":
      return "Create the output stream";
    case "poll":
      return "Consumer polls for the next batch";
    case "file-open":
      return `Start reading file F${event.fileId}`;
    case "pending":
      return "Pending · yield while data is unavailable";
    case "io-ready":
      return "Data becomes available";
    case "wake":
      return "Wake the waiting consumer";
    case "read":
      return `Read F${event.fileId} · chunk ${event.inputBatchIndex} · ${format(event.rows)} rows`;
    case "filter":
      return `Filter F${event.fileId} · keep ${format(event.rows)} rows from this chunk`;
    case "batch":
      return `Return F${event.fileId}·B${event.batchIndex} · ${format(event.rows)} rows`;
    case "file-end":
      return `Finish file F${event.fileId}`;
    case "end":
      return "End of stream · Ready(None)";
  }
};

/** One partition stream's latest events and totals at `time`. It starts on
 * `initialSelection`, and its own selectors change the run and partition.
 */
export const PollingInspector = ({
  comparison,
  initialSelection,
  time,
}: {
  comparison: Comparison;
  initialSelection: StreamSelection;
  time: number;
}) => {
  const [selected, setSelected] = useState(initialSelection);
  const count = time === 0 ? 0 : eventCountAt(comparison, time);
  const runIndex = comparison.runs.findIndex((r) => r.id === selected.runId);
  const run = comparison.runs[runIndex];
  const lane = snapshotAfter(comparison, count)[runIndex].lanes[
    selected.partition
  ];
  const events = comparison.events
    .filter(
      (e) =>
        e.runId === selected.runId &&
        e.partition === selected.partition &&
        e.sequence <= count,
    )
    .slice(-7);
  return (
    <div className="inspector-content">
      <h2 id="panel-title">Follow a batch request</h2>
      <p>
        The consumer asks this partition for a batch. These are its latest
        events at the current time.
      </p>
      <div className="inspector-selection">
        <label>
          Comparison
          <select
            aria-label="Comparison"
            value={selected.runId}
            onChange={(event) =>
              setSelected({ runId: event.target.value, partition: 0 })
            }
          >
            {comparison.runs.map((item) => (
              <option key={item.id} value={item.id}>
                {item.target} {item.target === 1 ? "partition" : "partitions"}
              </option>
            ))}
          </select>
        </label>
        <label>
          Partition
          <select
            aria-label="Partition"
            value={selected.partition}
            onChange={(event) =>
              setSelected({
                ...selected,
                partition: Number(event.target.value),
              })
            }
          >
            {run.groups.map((_, partition) => (
              <option key={partition} value={partition}>
                P{partition}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="poll-flow" aria-label="Illustrative polling sequence">
        <span>Poll</span>
        <b>→</b>
        <span>Pending</span>
        <b>→</b>
        <span>Wake</span>
        <b>→</b>
        <span>Poll</span>
        <b>→</b>
        <span>Batch</span>
      </div>
      <ol className="event-list" aria-label="Selected partition events">
        {events.length === 0 ? (
          <li className="empty-event">No events yet. Play or seek to begin.</li>
        ) : (
          events.map((event) => (
            <li
              key={event.sequence}
              className={event.kind === "batch" ? "batch-event" : ""}
            >
              <time>{event.at} u</time>
              <span>{eventDescription(event)}</span>
            </li>
          ))
        )}
      </ol>
      <div className="inspector-totals">
        <span>
          <strong>
            {lane.completedFiles}/{run.groups[selected.partition].length}
          </strong>{" "}
          files read
        </span>
        <span>
          <strong>{lane.outputBatches}</strong> batches
        </span>
        <span>
          <strong data-testid="inspector-rows">
            {format(lane.outputRows)}
          </strong>{" "}
          rows
        </span>
      </div>
      {comparison.input.filterEnabled && (
        <div className="inspector-totals" aria-label="Filtering row counts">
          <span>
            <strong>{format(lane.readRows)}</strong> read
          </span>
          <span>
            <strong>{format(lane.retainedRows)}</strong> kept
          </span>
          <span>
            <strong>{format(lane.removedRows)}</strong> removed
          </span>
          <span>
            <strong>{format(lane.bufferedRows)}</strong> buffered
          </span>
        </div>
      )}
      <p className="inspector-hint">
        Illustrative trace: this example waits before each input chunk.
        Filtering may read several chunks before returning a batch. A native
        stream can return a ready batch immediately, and one I/O preparation can
        supply several batches.
      </p>
    </div>
  );
};
