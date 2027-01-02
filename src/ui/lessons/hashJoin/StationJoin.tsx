import { useMemo, useState, type ReactNode } from "react";
import { hashJoinMilestones } from "../../../core/hashJoinMilestones.ts";
import { hashJoinFrame } from "../../../core/hashJoinPlan.ts";
import { stationJoin } from "../../../core/stationExamples.ts";
import {
  OperatorFrame,
  SelectSetting,
  ToggleSetting,
} from "../../common/OperatorFrame.tsx";
import { StationRows, stationTimeline } from "../../common/StationFlow.tsx";
import { JoinPreview } from "./HashJoinSettings.tsx";
import { StationJoinScene } from "./StationJoinScene.tsx";

const defaults = { partitions: 2 as 1 | 2, target: 4, project: true };

function prepare(settings: typeof defaults) {
  const join = stationJoin(
    settings.partitions,
    settings.target,
    settings.project,
  );
  const { build, probe, parts } = join.run;
  const timeline = stationTimeline(
    parts.flatMap(({ ready, endAt, outputs }, partition) => [
      ...build.batches[partition].map(({ at, id }) => ({
        partition,
        at,
        id,
        kind: "Build input",
      })),
      { partition, at: build.endAt[partition], kind: "Build EOF" },
      { partition, at: ready, kind: "Index ready" },
      ...probe.batches[partition].map(({ at, id }) => ({
        partition,
        at,
        id,
        kind: "Lookup",
      })),
      { partition, at: endAt, kind: "Probe EOF" },
      ...outputs.map(({ at, id }) => ({
        partition,
        at,
        id,
        kind: "Return batch",
      })),
    ]),
  );
  return { join, timeline };
}

export const StationJoin = ({
  picker,
  navigation,
  inputs,
  id,
}: {
  picker: ReactNode;
  navigation: ReactNode;
  inputs: ReactNode;
  id: string;
}) => {
  const [settings, set] = useState(defaults);
  const { join, timeline } = useMemo(() => prepare(settings), [settings]);
  const { plan, columns, run } = join;
  return (
    <OperatorFrame
      picker={picker}
      navigation={navigation}
      run={timeline}
      milestones={hashJoinMilestones(join)}
      operator="HashJoinExec"
      title="Build a table. Stream the other side."
      subtitle="Watch a partitioned join combine small sets of matches into one output batch."
      modelNote="Synthetic stations and rides · modeled DataFusion 56 behavior · illustrative schedule, not a replay"
      onDefault={() => set({ ...defaults })}
      settings={
        <form onSubmit={(e) => e.preventDefault()}>
          {inputs}
          <SelectSetting
            label="Probe partitions"
            value={settings.partitions}
            options={[1, 2]}
            onChange={(v) =>
              set({ ...settings, partitions: v === "1" ? 1 : 2 })
            }
          />
          <SelectSetting
            label="Output batch target"
            value={settings.target}
            options={[2, 4]}
            onChange={(v) => set({ ...settings, target: Number(v) })}
          />
          <ToggleSetting
            label="Project hour, name"
            checked={settings.project}
            onChange={(project) => set({ ...settings, project })}
          />
          <JoinPreview
            type={plan.type}
            explanation="Match each ride’s station ID (ref) to a station on the left. Both keys are Int32."
            example={
              settings.target === 4
                ? "P0 buffers two matches, then returns four rows together. The ride with ref 9 has no match."
                : "P0 returns the first two matches immediately. The ride with ref 9 has no match."
            }
            inputs="Left input: stations · Right input: rides"
            sql={`SELECT ${columns.join(", ")}\nFROM stations INNER JOIN rides\n  ON stations.station = rides.ref;`}
          />
        </form>
      }
      guide={
        <>
          <h2>Left builds; right probes</h2>
          <p>
            Blue batches on the left contain stations. Amber batches on the
            right contain rides. Each probe uses its own partition’s index,
            shown by the dashed link. With two partitions, P0 can return rows
            while P1 is still building.
          </p>
          <h3>Batch coalescing inside HashJoinExec</h3>
          <p>
            This is a Partitioned join, not a separate join mode. Each input
            tile is a batch. Select a build table to inspect the index or a
            probe lane to compare buffered matches with returned rows. Only
            returned batches move up the output arrows.
          </p>
          <p>
            The inner join matches station = ref. The ride with ref 9 has no
            matching station. Projection [3, 1] keeps hour and name from
            [station, name, ref, hour] without changing the matches.
          </p>
          <p>
            Small results share a buffer within each partition. A chunk larger
            than half the target can bypass an empty buffer. Probe EOF flushes
            the tail. Try a target of 2, then 4.
          </p>
        </>
      }
      inspector={(time) => {
        const state = hashJoinFrame(join, time).snapshot!;
        return (
          <>
            {run.parts.map((_, p) => (
              <section key={p}>
                <h2>
                  P{p} ·{" "}
                  {state.ended[p]
                    ? "Finished"
                    : state.probeReady[p]
                      ? "Probe enabled"
                      : "Building"}
                </h2>
                <StationRows
                  title="Build consumed"
                  columns={plan.build.columns}
                  rows={state.build[p].flatMap((b) => b.rows)}
                />
                <StationRows
                  title="Probe consumed"
                  columns={plan.probe.columns}
                  rows={state.probe[p].flatMap((b) => b.rows)}
                />
                <StationRows
                  title="Buffered inside join"
                  columns={columns}
                  rows={state.buffered[p]}
                />
                <StationRows
                  title="Returned"
                  columns={columns}
                  rows={state.outputs[p].flatMap((b) => b.rows)}
                />
              </section>
            ))}
          </>
        );
      }}
    >
      {(time, inspect) => {
        const { snapshot, working } = hashJoinFrame(join, time);
        return (
          <section
            role="tabpanel"
            id={`${id}-simulation`}
            aria-labelledby={`${id}-partitioned-tab`}
            data-testid="hashjoin-lesson"
          >
            <StationJoinScene
              join={join}
              state={snapshot!}
              working={working!}
              target={settings.target}
              time={time}
              inspect={inspect}
            />
          </section>
        );
      }}
    </OperatorFrame>
  );
};
