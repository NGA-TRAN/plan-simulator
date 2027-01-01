import { useId } from "react";
import {
  transfer,
  type Batch,
  type Field,
  type Update,
  type Value,
} from "../../core/physical/types.ts";
import { bufferCaption } from "../common/OutputBuffer.tsx";
import {
  BuildTable,
  ProbeLane,
} from "../lessons/hashJoin/HashJoinActivity.tsx";
import { JoinDiagram, OutputLane } from "../lessons/hashJoin/HashJoinFlow.tsx";
import { InputArrow } from "../lessons/hashJoin/HashJoinInputs.tsx";
import { JoinScene } from "../lessons/hashJoin/HashJoinScene.tsx";
import { joinLayout } from "../lessons/hashJoin/hashJoinLayout.ts";
import {
  PhysicalTable,
  PhysicalTransfer,
  showRows,
  type PhysicalScene,
} from "./PhysicalBatch.tsx";
import { short } from "./presentation.ts";

const display = (v: Value) =>
  v === null ? "NULL" : typeof v === "string" ? JSON.stringify(v) : String(v);
const count = (batches: Batch[]) =>
  batches.reduce((n, b) => n + b.rows.length, 0);
const rowsOf = (batches: Batch[]) => batches.flatMap((b) => b.rows);
// Flatten potentially large outputs only while the inspector is open.
const JoinedRows = ({
  schema,
  batches,
}: {
  schema: Field[];
  batches: Batch[];
}) => <PhysicalTable schema={schema} data={rowsOf(batches)} />;
const previewSize = 5;
const edge = 90;

// Keep room for the same transfer glyph as the adjacent operators, even
// when the standalone join would use its narrower four-partition layout.
function layoutFor(builds: number, probes: number, compact: boolean) {
  const layout = joinLayout(
    Array(builds).fill(previewSize),
    probes,
    compact,
    undefined,
    36,
  );
  let extra = 0;
  for (const col of [...layout.builds, ...layout.probes]) {
    const grow = Math.max(0, 182 - col.width);
    col.x += extra + grow / 2;
    col.width += grow;
    extra += grow;
  }
  layout.width += extra;
  layout.queueY = layout.bottom + 5;
  layout.queueEnd = layout.bottom + edge;
  layout.height = layout.queueEnd + 64;
  return layout;
}

// Ordinals refer to the displayed rows, not physical hash buckets or source IDs.
function buildPreview(batches: Batch[], slot: number, ready: boolean) {
  const rows = [];
  const keys = new Map<Value, string[]>();
  for (const batch of batches) {
    for (const row of batch.rows) {
      const key = row.cells[slot];
      const id: string = `#${rows.length + 1}`;
      const value = row.cells[slot === 0 ? 1 : 0];
      rows.push({
        id,
        key: short(display(key), 5),
        value: value === undefined ? "" : short(display(value), 10),
      });
      if (ready && key !== null) {
        const ids = keys.get(key) ?? [];
        ids.push(id);
        keys.set(key, ids);
      }
      if (rows.length === previewSize) break;
    }
    if (rows.length === previewSize) break;
  }
  const index = Array.from(keys, ([key, ids]) => ({
    key: short(display(key), 9),
    ids: ids.length > 2 ? [...ids.slice(0, 2), `+${ids.length - 2}`] : ids,
  }));
  return { rows, index };
}

/** Adapt the plan's committed updates and actual returns, never run a second join. */
export const PhysicalJoin = ({
  stage,
  time,
  batchSize,
  reduced,
  open,
}: PhysicalScene) => {
  const id = useId().replace(/:/g, "");
  const { op, schema } = stage.node;
  if (op.operator !== "HashJoinExec") return null;
  const [build, probe] = stage.children;
  const shared = op.mode === "CollectLeft";
  const buildKey = `${short(build.node.schema[op.buildKey].name, 13)}@${op.buildKey}`;
  const probeKey = `${short(probe.node.schema[op.probeKey].name, 13)}@${op.probeKey}`;
  const builds = build.batches.map((batches, p) => {
    const received = batches.filter((b) => b.at + transfer <= time);
    const retained = count(received);
    const collected = stage.updates.reduce(
      (n, u) =>
        u.side === "build" && u.partition === p && u.at <= time
          ? n + (u.input?.rows.length ?? 0)
          : n,
      0,
    );
    const ready = time >= stage.readyAt![p];
    const indexing = !ready && time >= build.endAt[p] + transfer;
    const status = ready
      ? "Index ready"
      : indexing
        ? "Indexing"
        : received.length
          ? `${collected} collected`
          : "Waiting";
    const preview = buildPreview(received, op.buildKey, ready);
    return {
      p,
      ready,
      indexing,
      status,
      received,
      retained,
      ...preview,
    };
  });
  const lanes = stage.batches.map((batches, p) => {
    let latest: Update | undefined;
    let current: Update | undefined;
    let lastInput: Batch | undefined;
    let probed = 0;
    let lastMatches = 0;
    for (const u of stage.updates) {
      if (u.side !== "probe" || u.partition !== p || u.start > time) continue;
      if (u.at > time) {
        current = u;
        continue;
      }
      if (u.input) {
        lastInput = u.input;
        probed += u.input.rows.length;
        lastMatches = u.matched! - (latest?.matched ?? 0);
      }
      latest = u;
    }
    const input = current?.input ?? lastInput;
    const matched = latest?.matched ?? 0;
    const ended = time >= stage.endAt[p];
    const ready = time >= stage.readyAt![p];
    const receipt = latest?.input
      ? `Last batch · ${lastMatches} ${lastMatches === 1 ? "match" : "matches"}`
      : latest?.phase;
    const status = ended
      ? "Done"
      : !ready
        ? "Waiting for build"
        : (current?.phase ?? receipt ?? "Index ready");
    const buffered = latest?.buffered ?? [];
    const output = batches.filter((b) => b.at <= time);
    return {
      p,
      probed,
      matched,
      input,
      probing: !!current?.input,
      status,
      ended,
      buffered,
      output,
      returned: count(output),
    };
  });
  const returned = lanes.reduce((n, l) => n + l.returned, 0);
  const matched = lanes.reduce((n, l) => n + l.matched, 0);
  const connection = { time, reduced, open, height: edge };
  return (
    <JoinScene
      title={`${shared ? "Shared build" : "Partitioned build"} · ${matched} matched`}
      inlineResults={false}
      results={lanes.map(({ p, output }) => (
        <section key={p}>
          <h3>Output P{p}</h3>
          <JoinedRows schema={schema} batches={output} />
        </section>
      ))}
      inspect={(content) => open("Joined rows", content)}
      retained={builds.reduce((n, b) => n + b.retained, 0)}
      probed={lanes.reduce((n, l) => n + l.probed, 0)}
      returned={returned}
    >
      {(compact) => {
        const layout = layoutFor(builds.length, lanes.length, compact);
        const common = {
          id,
          compact,
          y: layout.cardY,
          height: layout.cardHeight,
        };
        return (
          <JoinDiagram
            layout={layout}
            id={id}
            shared={shared}
            subtitle={`${op.mode} · ${op.type} · ${buildKey} = ${probeKey}`}
            output={lanes.map(({ p, output, returned }) => (
              <g key={p} data-output-partition={p} data-returned={returned}>
                <OutputLane
                  column={layout.probes[p]}
                  id={id}
                  top={layout.top}
                  count={returned}
                  status={`${output.length} ${output.length === 1 ? "batch" : "batches"} returned`}
                  open={() =>
                    showRows(open, `Output P${p}`, schema, rowsOf(output))
                  }
                />
                <PhysicalTransfer
                  {...connection}
                  stage={stage}
                  p={p}
                  x={layout.probes[p].x}
                  y={layout.top - edge}
                />
              </g>
            ))}
          >
            {builds.map(
              ({
                p,
                ready,
                indexing,
                status,
                received,
                retained,
                rows,
                index,
              }) => (
                <BuildTable
                  key={p}
                  {...common}
                  column={layout.builds[p]}
                  shared={shared}
                  ready={ready}
                  indexing={indexing}
                  title={
                    retained > previewSize && !compact
                      ? `${shared ? "Shared build" : `Build P${p}`} · first ${previewSize}`
                      : undefined
                  }
                  status={status}
                  capacity={previewSize}
                  count={retained}
                  rows={rows}
                  index={index}
                  active={new Set()}
                  chips={rows.map(({ key }) => ({ text: key }))}
                  summary={
                    retained > previewSize
                      ? `${status} · first ${previewSize}`
                      : status
                  }
                  open={() =>
                    showRows(
                      open,
                      `${shared ? "Shared build" : `Build P${p}`} · ${status}`,
                      build.node.schema,
                      rowsOf(received),
                    )
                  }
                />
              ),
            )}
            {lanes.map(
              ({
                p,
                probed,
                matched,
                input,
                probing,
                status,
                ended,
                buffered,
                returned,
                output,
              }) => {
                const keys =
                  input?.rows
                    .slice(0, 3)
                    .map((row) => display(row.cells[op.probeKey])) ?? [];
                const last = buffered.at(-1);
                const caption = bufferCaption(buffered.length, batchSize);
                const preview =
                  keys.join(", ") +
                  ((input?.rows.length ?? 0) > keys.length ? " …" : "");
                return (
                  <g key={p} data-matched={matched}>
                    <ProbeLane
                      {...common}
                      column={layout.probes[p]}
                      status={status}
                      detail={`${status} · ${matched} matched · ${returned} returned`}
                      count={probed}
                      input={
                        input
                          ? `${probing ? "Now" : "Last"}: ${short(preview, 14) || "Empty batch"}`
                          : status
                      }
                      label={`${shared ? "Shared" : `P${p}`} index · ${short(probeKey, 12)}`}
                      match={`${matched} matched`}
                      progress={1}
                      showOutput={
                        matched > 0 || buffered.length > 0 || returned > 0
                      }
                      result={{
                        held: buffered.length,
                        target: batchSize,
                        value: last
                          ? short(last.cells.map(display).join(" · "), 19) ||
                            "No columns"
                          : ended
                            ? "Drained"
                            : "Empty",
                      }}
                      chips={keys.map((key) => ({ text: short(key, 5) }))}
                      summary={caption}
                      open={() =>
                        open(
                          `Probe P${p} · ${matched} matched · ${returned} returned`,
                          <>
                            <h3>{caption}</h3>
                            <PhysicalTable schema={schema} data={buffered} />
                            {input && (
                              <>
                                <h3>
                                  {probing ? "Current" : "Latest"} probe batch ·{" "}
                                  {input.id}
                                </h3>
                                <PhysicalTable
                                  schema={probe.node.schema}
                                  data={input.rows}
                                />
                              </>
                            )}
                            <h3>Returned rows</h3>
                            <JoinedRows schema={schema} batches={output} />
                          </>,
                        )
                      }
                    />
                  </g>
                );
              },
            )}
            {(["build", "probe"] as const).map((side) => {
              const left = side === "build";
              const child = left ? build : probe;
              const columns = left ? layout.builds : layout.probes;
              return (
                <g key={side} data-join-input={side} textAnchor="middle">
                  {columns.map(({ p, x }) => (
                    <g key={p} data-input-partition={p}>
                      <InputArrow
                        {...{ id, side, p, x }}
                        queueY={layout.queueY}
                        entryY={layout.cardY + layout.cardHeight}
                      />
                      <PhysicalTransfer
                        {...connection}
                        stage={child}
                        p={p}
                        x={x}
                        y={layout.bottom}
                      />
                      <text x={x} y={layout.queueEnd + 16} fontSize={11}>
                        P{p} ·{" "}
                        {time >= child.endAt[p] + transfer
                          ? "End of stream"
                          : child.node.op.operator}
                      </text>
                    </g>
                  ))}
                  <text
                    x={(columns[0].x + columns.at(-1)!.x) / 2}
                    y={layout.queueEnd + 38}
                    className="join-section-label"
                  >
                    {left ? `Build · ${buildKey}` : `Probe · ${probeKey}`}
                  </text>
                </g>
              );
            })}
          </JoinDiagram>
        );
      }}
    </JoinScene>
  );
};
