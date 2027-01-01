import { useMemo, type ReactNode } from "react";
import type { Row, Stage } from "../../core/physical/types.ts";
import { COLORS, DATA_COLORS, dataInk } from "../../presentation/colors.ts";
import { staggeredSortProgress } from "../../presentation/motion.ts";
import { InspectMark } from "../common/Inspection.tsx";
import { inspectAction } from "../common/inspectAction.ts";
import {
  PhysicalTransfer,
  showRows,
  type PhysicalScene,
} from "./PhysicalBatch.tsx";
import { rows, short } from "./presentation.ts";

const pitch = 286,
  bottom = 350,
  visible = 6;

// Index each row once. During playback only the committed prefix is visible.
function indexLanes(stage: Stage) {
  return stage.batches.map((outputs, p) => {
    const updates = stage.updates.filter((u) => u.partition === p);
    const input = stage.children[0].batches[p].flatMap((b) => b.rows);
    return {
      input,
      position: new Map(input.map((r, i) => [r.id, i])),
      output: outputs.flatMap((b) => b.rows),
      reads: updates.filter((u) => u.input),
      sort: updates.find((u) => !u.input),
    };
  });
}

const Inspect = ({
  label,
  action,
  y,
  children,
}: {
  label: string;
  action?: () => void;
  y: number;
  children: ReactNode;
}) => {
  return (
    <g
      {...(action && inspectAction(action))}
      aria-label={action ? `Inspect ${label}` : undefined}
    >
      <title>{label}</title>
      {children}
      {action && <InspectMark x={115} y={y} />}
    </g>
  );
};

export const PhysicalSort = (props: PhysicalScene) => {
  const { stage, time, open, reduced, batchSize } = props;
  const { op, schema } = stage.node;
  const lanes = useMemo(() => indexLanes(stage), [stage]);
  if (op.operator !== "SortExec") return null;
  const child = stage.children[0];
  const { inputOrdered, fetch, keys } = op;
  const topK = !inputOrdered && fetch !== undefined;
  const width = Math.max(424, lanes.length * pitch + 16);
  const order = keys.map(
    ({ slot, descending, nullsFirst }) =>
      `${schema[slot].name}@${slot} ${descending ? "DESC" : "ASC"} NULLS ${nullsFirst ? "FIRST" : "LAST"}`,
  );
  const tuple = (r: Row) =>
    keys.map(({ slot }) => r.cells[slot] ?? "NULL").join(" · ");
  const mode = inputOrdered ? "Already ordered" : topK ? "TopK" : "Full sort";
  const publication = stage.updates
    .filter((u) => u.at <= time && u.publishedCutoff)
    .at(-1);
  const scope =
    topK && lanes.length > 1
      ? publication?.publishedCutoff
        ? `Shared cutoff · ${short(tuple(publication.publishedCutoff), 31)} from P${publication.partition}`
        : `Shared cutoff · waiting for one partition to hold ${fetch} rows`
      : op.preservePartitioning
        ? "Per partition"
        : "Single partition";
  return (
    <div className="operator-flow-scroll">
      <svg
        className="fp-streams"
        viewBox={`0 -120 ${width} ${bottom + 236}`}
        textAnchor="middle"
        role="group"
        aria-label="SortExec flow"
      >
        <rect
          x={8}
          width={width - 16}
          height={bottom}
          rx={12}
          data-surface="operator"
          data-testid="flow-operator"
          fill={COLORS.operatorSurface}
          stroke={COLORS.operatorBorder}
        />
        <text x={width / 2} y={22} fontWeight={650}>
          SortExec · {mode}
          {fetch !== undefined ? ` · Fetch ${fetch}` : ""}
        </text>
        <text x={width / 2} y={41} fontSize={12} fill={COLORS.muted}>
          {scope} ·{" "}
          {inputOrdered ? "No sort buffer" : `Batch target ${batchSize}`}
        </text>
        <g
          {...inspectAction(() =>
            open(
              "Sort keys",
              <>
                <ol>
                  {order.map((item, i) => (
                    <li key={i}>
                      {item} · {schema[keys[i].slot].type}
                    </li>
                  ))}
                </ol>
                {topK && lanes.length > 1 && (
                  <p>
                    Each partition keeps up to {fetch} candidates. Only the
                    cutoff is shared. New rows must sort before it to qualify.
                    {publication?.publishedCutoff &&
                      ` P${publication.partition} set the current cutoff to ${tuple(publication.publishedCutoff)}.`}
                  </p>
                )}
              </>,
            ),
          )}
          aria-label="Inspect sort keys"
        >
          <title>{order.join(", ")}</title>
          <rect
            x={width / 2 - 192}
            y={49}
            width={384}
            height={24}
            rx={5}
            fill={COLORS.lane}
          />
          <text x={width / 2 - 8} y={65} fontSize={12}>
            {short(order.join(", "), 45)}
          </text>
          <InspectMark x={width / 2 + 178} y={61} />
        </g>
        {lanes.map(({ reads, sort, input, output, position }, p) => {
          const x = width / 2 + (p - (lanes.length - 1) / 2) * pitch;
          const ink = dataInk(DATA_COLORS[p]);
          const sent = stage.batches[p].filter((b) => b.at <= time);
          const returned = sent.reduce((n, b) => n + b.rows.length, 0);
          const done = time >= stage.endAt[p];
          const latest = reads.filter((u) => u.start <= time).at(-1);
          const committed = reads.filter((u) => u.at <= time).at(-1);
          const current = latest?.input;
          const working = latest && time < latest.at;
          const sorted = sort && time >= sort.at;
          const sorting = sort && time >= sort.start && !sorted;
          const held = (committed?.retained ?? 0) - (sorted ? returned : 0);
          function status() {
            if (inputOrdered && returned === fetch) return "Fetch reached";
            if (done) return "Done";
            if (inputOrdered) return working ? "Forwarding" : "Pass-through";
            if (sorting) return "Sorting";
            if (sorted) return held ? "Sorted" : "Draining";
            if (working) return "Reading";
            if (!committed) return "Waiting";
            return topK ? "Selecting" : "Buffering";
          }
          function emptyState() {
            if (done) return "No rows held";
            if (sorted) return "Buffer empty";
            if (inputOrdered)
              return sent.length ? "Empty batch" : "No return yet";
            if (!committed) return "Waiting for input";
            return topK ? "No candidates" : "Empty batch";
          }
          function contents() {
            if (inputOrdered)
              return { label: "Last return", data: sent.at(-1)?.rows ?? [] };
            if (sorted) return { label: "Ready", data: output };
            if (topK)
              return { label: "Candidates", data: committed?.buffered ?? [] };
            return { label: "Buffered", data: input };
          }
          const { label, data } = contents();
          const start = sorted ? returned : 0;
          const count = inputOrdered ? data.length : held;
          const preview = data.slice(start, start + Math.min(visible, count));
          const receipt = `P${p} · ${rows(returned)} returned`;
          const source = current
            ? `${working ? "Reading" : "Last input"} · ${current.id} · ${rows(current.rows.length)}`
            : "Waiting for input";
          const cutoff =
            topK && !sorted && held === fetch
              ? tuple(data[held - 1])
              : undefined;
          return (
            <g
              key={p}
              transform={`translate(${x} 0)`}
              role="group"
              aria-label={`Partition ${p}`}
            >
              <g data-output-partition={p} data-returned={returned}>
                <Inspect
                  label={`P${p} returned rows`}
                  y={-103}
                  action={
                    sent.length
                      ? () =>
                          showRows(
                            open,
                            receipt,
                            schema,
                            output.slice(0, returned),
                          )
                      : undefined
                  }
                >
                  <text y={-99} fontWeight={600} fill={ink}>
                    {receipt}
                  </text>
                </Inspect>
                <PhysicalTransfer {...props} p={p} x={0} y={-90} />
              </g>
              <g
                data-testid={inputOrdered ? "sort-forward" : "sort-buffer"}
                data-buffered={held}
                data-ready={sorted ? held : 0}
              >
                <rect
                  x={-135}
                  width={270}
                  y={83}
                  height={255}
                  rx={8}
                  data-surface="activity"
                  fill={COLORS.activitySurface}
                  stroke={COLORS.border}
                />
                <text
                  y={105}
                  fill={ink}
                  fontWeight={650}
                  data-testid="sort-caption"
                >
                  P{p} · {status()}
                </text>
                <Inspect
                  label={`P${p} ${label.toLowerCase()} rows`}
                  y={123}
                  action={
                    count
                      ? () =>
                          showRows(
                            open,
                            `P${p} · ${label}`,
                            schema,
                            data.slice(start, start + count),
                          )
                      : undefined
                  }
                >
                  <text y={127} fontSize={12} fontWeight={600}>
                    {label} · {rows(count)}
                  </text>
                  {count ? (
                    <g fontSize={12}>
                      <text x={-33} y={147} fill={COLORS.muted}>
                        Key
                      </text>
                      <text x={85} y={147} fill={COLORS.muted}>
                        Input #
                      </text>
                      {preview.map((row, i) => {
                        const from = position.get(row.id)!;
                        const moving =
                          !reduced &&
                          sorted &&
                          !topK &&
                          !returned &&
                          output.length <= visible;
                        const progress = moving
                          ? staggeredSortProgress(
                              time - sort.at,
                              i,
                              preview.length,
                            )
                          : 1;
                        const offset = (from - i) * (1 - progress);
                        return (
                          <g
                            key={row.id}
                            transform={`translate(0 ${154 + 22 * (i + offset)})`}
                            data-sort-chip={row.id}
                            data-row-id={row.id}
                          >
                            <rect
                              x={-122}
                              width={244}
                              height={20}
                              rx={5}
                              fill={COLORS.lane}
                            />
                            <text
                              x={-33}
                              y={14}
                              data-sort-key=""
                              fontWeight={600}
                            >
                              {short(tuple(row), 22)}
                            </text>
                            <text x={85} y={14} fill={ink}>
                              {from + 1}
                            </text>
                          </g>
                        );
                      })}
                    </g>
                  ) : (
                    <text y={208} fill={COLORS.muted}>
                      {emptyState()}
                    </text>
                  )}
                </Inspect>
                <text y={302} fontSize={12} fill={COLORS.muted}>
                  {cutoff !== undefined
                    ? `Local cutoff · ${short(cutoff, 21)}`
                    : count > visible
                      ? `+${count - visible} more · inspect all`
                      : inputOrdered
                        ? "Input order preserved"
                        : sorted || sorting
                          ? "End of input"
                          : "Waiting for end of input"}
                </text>
                <Inspect
                  label={`P${p} · ${source}`}
                  y={320}
                  action={
                    current
                      ? () =>
                          showRows(
                            open,
                            `P${p} · ${source}`,
                            child.node.schema,
                            current.rows,
                          )
                      : undefined
                  }
                >
                  <text x={-6} y={324} fontSize={12} fill={ink}>
                    {done && !current ? "Empty input" : short(source, 31)}
                  </text>
                </Inspect>
              </g>
              <g data-input-partition={p}>
                <PhysicalTransfer
                  {...props}
                  stage={child}
                  p={p}
                  x={0}
                  y={bottom}
                />
                <text y={bottom + 107} fontSize={12} fill={ink}>
                  P{p} · From {child.node.op.operator}
                </text>
              </g>
            </g>
          );
        })}
      </svg>
    </div>
  );
};
