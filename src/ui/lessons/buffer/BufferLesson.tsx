import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  BufferMachine,
  DEFAULT_BUFFER,
  bufferUsage,
} from "../../../core/buffer.ts";
import type { BufferConfig } from "../../../core/buffer.ts";
import { lessonSnapshot, runLesson } from "../../../core/lessonTrace.ts";
import { MOTION, presentationEnd } from "../../../presentation/motion.ts";
import { DataTable, OperatorFrame } from "../../common/OperatorFrame.tsx";
import { BufferGuide } from "./BufferGuide.tsx";
import { BufferScene } from "./BufferScene.tsx";
import { BufferSettings } from "./BufferSettings.tsx";

export const BufferLesson = ({ picker }: { picker: ReactNode }) => {
  const [config, setConfig] = useState(DEFAULT_BUFFER);
  const [draft, setDraft] = useState(config);
  const run = useMemo(() => runLesson(new BufferMachine(config)), [config]);
  const apply = (next: BufferConfig) => {
    setDraft(next);
    setConfig({ ...next });
  };
  return (
    <OperatorFrame
      key={JSON.stringify(config)}
      picker={picker}
      operator="BufferExec"
      title="Let the producer work ahead."
      subtitle="Watch a byte-limited queue fill, pause its producer, and drain when the consumer is ready."
      playbackEnd={presentationEnd(run.time, ...Object.values(MOTION.buffer))}
      run={run}
      onDefault={() => apply(DEFAULT_BUFFER)}
      settings={
        <BufferSettings
          draft={draft}
          onChange={setDraft}
          onApply={() => apply(draft)}
        />
      }
      guide={<BufferGuide />}
      inspector={(time) => {
        const s = lessonSnapshot(run, time);
        return (
          <>
            <h2>Queue and in-flight memory</h2>
            {s.queues.map((q, p) => {
              const usage = bufferUsage(s, config, p);
              return (
                <section key={p}>
                  <h3>P{p}</h3>
                  <p>
                    {usage.queuedBytes} queued bytes + {usage.heldBytes} held
                    outside the queue = {usage.residentBytes} B here. Queue
                    permits charged: {usage.charged} / {config.capacity}
                    {config.capacity === 0 ? " (unthrottled)" : ""}.
                  </p>
                  <DataTable columns={["id", "rows", "bytes"]} rows={q} />
                  <p>
                    Held batch: {s.inFlight[p]?.id ?? "none"}. Free permits:{" "}
                    {usage.free} B.
                  </p>
                  <p>
                    Returned:{" "}
                    {s.outputs[p].map((b) => b.id).join(", ") || "none"}
                  </p>
                </section>
              );
            })}
          </>
        );
      }}
    >
      {(time, inspect) => (
        <BufferScene
          run={run}
          config={config}
          state={lessonSnapshot(run, time)}
          time={time}
          inspect={inspect}
        />
      )}
    </OperatorFrame>
  );
};
