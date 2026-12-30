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
  const layout = (title: string, groups: FixtureBatch[][]) => (
    <section aria-label={title}>
      <h3>{title}</h3>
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
                  <svg key={batch.id} width="43" height="32">
                    <DataBatch
                      x={21}
                      y={2}
                      width={39}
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
                              {batch.rows.toLocaleString("en-US")} rides.
                              Planning assigns the whole batch without reading
                              it.
                            </p>
                          </>,
                        )
                      }
                    >
                      <text
                        fill={COLORS.ink}
                        x="21"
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
    </section>
  );
  return (
    <div className="memory-assignments">
      {layout("Input data", input)}
      <p>
        ↓ Planning assigns the same 16 batches to {batches.length} scan
        partitions. No RepartitionExec is needed.
      </p>
      {layout("Physical plan", batches)}
    </div>
  );
};
