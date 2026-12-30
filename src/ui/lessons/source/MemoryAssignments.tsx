import type { ReactNode } from "react";
import type { memoryScanExamples } from "../../../core/memoryScan.ts";
import { COLORS, PARTITION_COLORS } from "../../../presentation/colors.ts";
import { DataBatch } from "../../common/DataBatch.tsx";

type FixtureBatch = (typeof memoryScanExamples.four.batches)[number][number];

/** Both views refer to the same fixture batches. Never infer lineage from counts. */
export const MemoryAssignments = ({
  batches,
  inspect,
}: {
  batches: FixtureBatch[][];
  inspect: (content: ReactNode) => void;
}) => {
  const input: FixtureBatch[][] = [];
  const destinations = new Map<FixtureBatch, number>();
  batches.forEach((group, p) =>
    group.forEach((batch) => {
      (input[batch.lineage.partition] ??= []).push(batch);
      destinations.set(batch, p);
    }),
  );
  const layout = (groups: FixtureBatch[][]) => (
    <div className="memory-groups">
      {groups.map((group, p) => (
        <div key={p}>
          <strong>
            Partition {p} · {group.length} batches
          </strong>
          <div>
            {group.map((batch) => {
              const origin = batch.lineage.partition;
              const label = `${batch.id} · Input partition ${origin} → Scan partition ${destinations.get(batch)}`;
              return (
                <svg key={batch.id} width="35" height="32">
                  <DataBatch
                    x={17.5}
                    y={2}
                    width={31}
                    height={28}
                    marker={false}
                    label={`Inspect ${label}`}
                    title={label}
                    className="flow-token"
                    color={PARTITION_COLORS[origin]}
                    onInspect={() =>
                      inspect(
                        <>
                          <h2>{label}</h2>
                          <p>
                            {batch.rows.toLocaleString("en-US")} rides. Planning
                            assigns the whole batch without reading it.
                          </p>
                        </>,
                      )
                    }
                  >
                    <text
                      fill={COLORS.ink}
                      x="17.5"
                      y="18"
                      textAnchor="middle"
                      fontSize="12"
                    >
                      {batch.id}
                    </text>
                  </DataBatch>
                </svg>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
  return (
    <div className="memory-assignments">
      <section aria-label="Input data">
        <h3>Input data</h3>
        {layout(input)}
      </section>
      <p>
        ↓ Planning assigns the same {destinations.size} batches to{" "}
        {batches.length} scan partitions. No RepartitionExec is needed.
      </p>
      <section aria-label="Physical plan">
        <h3>Physical plan</h3>
        <div className="memory-plan" data-surface="operator">
          <h4>DataSourceExec</h4>
          {layout(batches)}
        </div>
      </section>
    </div>
  );
};
