import { useId, useMemo } from "react";
import { transfer, type Batch, type Field } from "../../core/physical/types.ts";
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
import {
  buildActivity,
  buildReferences,
  display,
  previewSize,
  probeActivity,
} from "./joinActivity.ts";
import { rows as rowCount, short } from "./presentation.ts";

const rowsOf = (batches: Batch[]) => batches.flatMap((b) => b.rows);
// Flatten potentially large outputs only while the inspector is open.
const JoinedRows = ({
  schema,
  batches,
}: {
  schema: Field[];
  batches: Batch[];
}) => <PhysicalTable schema={schema} data={rowsOf(batches)} />;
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
  const [build, probe] = stage.children;
  const tables = useMemo(
    () =>
      op.operator === "HashJoinExec"
        ? build.batches.map((batches) => buildReferences(batches, op.buildKey))
        : [],
    [build, op],
  );
  if (op.operator !== "HashJoinExec") return null;
  const shared = op.mode === "CollectLeft";
  const buildKey = `${short(build.node.schema[op.buildKey].name, 13)}@${op.buildKey}`;
  const probeKey = `${short(probe.node.schema[op.probeKey].name, 13)}@${op.probeKey}`;
  const lanes = stage.batches.map((_, p) =>
    probeActivity(stage, tables[shared ? 0 : p], p, time, op.probeKey),
  );
  const builds = tables.map((table, p) =>
    buildActivity(
      stage,
      table,
      p,
      time,
      op.buildKey,
      shared
        ? new Set(lanes.flatMap((lane) => [...lane.active]))
        : lanes[p].active,
    ),
  );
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
                incoming,
                table,
                active,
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
                      ? `${shared ? "Shared build" : `Build P${p}`} · sample`
                      : undefined
                  }
                  status={status}
                  capacity={previewSize}
                  count={retained}
                  rows={rows}
                  index={index}
                  active={active}
                  chips={rows.map(({ key }) => ({ text: key }))}
                  summary={
                    retained > previewSize ? `${status} · sample` : status
                  }
                  open={() =>
                    open(
                      `${shared ? "Shared build" : `Build P${p}`} · ${status}`,
                      <>
                        {incoming && (
                          <>
                            <h3>Collecting · not retained yet</h3>
                            <PhysicalTable
                              schema={build.node.schema}
                              data={incoming.rows}
                            />
                          </>
                        )}
                        <h3>Retained build rows</h3>
                        <PhysicalTable
                          schema={build.node.schema}
                          data={table.rows.slice(0, retained)}
                          annotation={{
                            title: "Build row",
                            value: (_, i) => `#${i + 1}`,
                          }}
                        />
                        {ready && (
                          <>
                            <h3>Logical hash index · {buildKey}</h3>
                            <p>
                              References point to retained rows in this table.
                              NULL keys are not indexed.
                            </p>
                            <PhysicalTable
                              schema={[
                                {
                                  name: "Key",
                                  type: build.node.schema[op.buildKey].type,
                                  nullable: false,
                                },
                              ]}
                              data={Array.from(
                                table.index.keys(),
                                (key, i) => ({ id: String(i), cells: [key] }),
                              )}
                              annotation={{
                                title: "Build rows",
                                value: (row) =>
                                  table.index.get(row.cells[0])!.join(", "),
                              }}
                            />
                          </>
                        )}
                      </>,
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
                readyRows,
                keys,
                match,
                lookups,
                refs,
                returned,
                output,
              }) => {
                const last = buffered.at(-1);
                const caption = bufferCaption(buffered.length, batchSize);
                const preview =
                  keys.join(", ") +
                  ((input?.rows.length ?? 0) > keys.length ? " …" : "");
                return (
                  <g
                    key={p}
                    data-matched={matched}
                    data-ready-rows={readyRows.length}
                  >
                    <ProbeLane
                      {...common}
                      column={layout.probes[p]}
                      status={status}
                      detail={`${match} · ${matched} matched · ${returned} returned`}
                      count={probed}
                      input={
                        input
                          ? `${probing ? "Now" : "Last"}: ${short(preview, 14) || "Empty batch"}`
                          : status
                      }
                      label={`${shared ? "Shared" : `P${p}`} index · ${short(probeKey, 12)}`}
                      match={match}
                      progress={1}
                      showOutput={
                        matched > 0 || buffered.length > 0 || returned > 0
                      }
                      result={{
                        held: buffered.length,
                        target: batchSize,
                        value: readyRows.length
                          ? `${rowCount(readyRows.length)} ready`
                          : last
                            ? short(last.cells.map(display).join(" · "), 19) ||
                              "No columns"
                            : ended
                              ? "Drained"
                              : "Empty",
                      }}
                      chips={keys.map((key) => ({ text: short(key, 5) }))}
                      summary={
                        readyRows.length
                          ? `${buffered.length} buffered · ${readyRows.length} ready`
                          : match
                      }
                      open={() =>
                        open(
                          `Probe P${p} · ${matched} matched · ${returned} returned`,
                          <>
                            {input && (
                              <>
                                <h3>
                                  {probing ? "Current" : "Latest"} probe batch ·{" "}
                                  {input.id}
                                </h3>
                                <PhysicalTable
                                  schema={probe.node.schema}
                                  data={input.rows}
                                  annotation={
                                    lookups
                                      ? {
                                          title: shared
                                            ? "Shared build rows"
                                            : `Build P${p} rows`,
                                          value: (_, i) =>
                                            lookups[i].buildIds
                                              .map(
                                                (id) => `#${refs.get(id)! + 1}`,
                                              )
                                              .join(", ") || "miss",
                                        }
                                      : undefined
                                  }
                                />
                              </>
                            )}
                            <h3>{caption}</h3>
                            <PhysicalTable schema={schema} data={buffered} />
                            {readyRows.length > 0 && (
                              <>
                                <h3>Ready to return</h3>
                                <PhysicalTable
                                  schema={schema}
                                  data={readyRows}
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
