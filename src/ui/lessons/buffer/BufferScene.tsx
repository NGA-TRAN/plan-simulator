import type { ReactNode } from "react";
import type {
  BufferConfig,
  BufferMachine,
  BufferState,
} from "../../../core/buffer.ts";
import { BufferDiagram } from "./BufferDiagram.tsx";

/** The buffer at one moment: its queues and the batch counts. */
export const BufferScene = ({
  run,
  config,
  state,
  time,
  inspect,
}: {
  run: BufferMachine;
  config: BufferConfig;
  state: BufferState;
  time: number;
  inspect: (content: ReactNode) => void;
}) => (
  <article className="run-card operator-card" data-testid="buffer-lesson">
    <div className="run-title">
      <h2>
        {state.waiting.some(Boolean)
          ? "Producer waiting for room"
          : "Ordered batch queue"}
      </h2>
      <span className="run-subtitle">
        Consumer starts at {config.consumerStart}u
      </span>
    </div>
    <BufferDiagram run={run} time={time} inspect={inspect} />
    <div className="run-stats">
      <div>
        <strong data-testid="buffer-queued">
          {state.queues.flat().length}
        </strong>
        <span>queued batches</span>
      </div>
      <div>
        <strong data-testid="buffer-inflight">
          {state.inFlight.filter(Boolean).length}
        </strong>
        <span>in flight</span>
      </div>
      <div>
        <strong data-testid="buffer-output">
          {state.outputs.flat().length}
        </strong>
        <span>batches out</span>
      </div>
    </div>
  </article>
);
