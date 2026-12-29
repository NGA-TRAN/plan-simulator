import { MOTION } from "../../../presentation/motion.ts";
import type {
  RepartitionEvent,
  RepartitionRun,
} from "../../../core/repartition.ts";
import {
  INPUT_ROUTE_STAGGER,
  routingDisplayDelay,
} from "./repartitionPresentation.ts";

/** Explain this standalone unordered profile's trace, using its existing visual delay. */
export function repartitionActivity(
  run: RepartitionRun,
  time: number,
  inputCount: number,
) {
  if (run.preserveOrder)
    throw new Error(
      "Repartition activity cues require the standalone unordered profile.",
    );
  const inputs = Array.from(
    { length: inputCount },
    () => [] as RepartitionEvent[],
  );
  const outputs = Array<
    | {
        event: RepartitionEvent;
        kind: "whole" | "assembled" | "tail";
      }
    | undefined
  >(run.outputCount).fill(undefined);
  const received = Array<boolean>(run.outputCount).fill(false);
  const keys = Array.from({ length: run.outputCount }, () => new Set<string>());
  const ended = new Set<number>();
  const assemblyTime = time - routingDisplayDelay(inputCount);
  let route: RepartitionEvent | undefined;
  for (const event of run.events) {
    if (event.at > time) break;
    if (
      event.kind === "route" &&
      event.at + event.input! * INPUT_ROUTE_STAGGER <= time
    ) {
      const previous = inputs[event.input!];
      if (previous[0]?.batchId !== event.batchId) previous.length = 0;
      previous.push(event);
      event.rows!.forEach((row) => keys[event.output!].add(row.key));
    }
    if (event.at > assemblyTime) continue;
    if (event.kind === "route") {
      route = event;
      received[event.output!] = true;
    } else if (event.kind === "input-end") {
      route = undefined;
      ended.add(event.input!);
    } else if (event.kind === "output") {
      const whole =
        route?.output === event.output &&
        route?.rows?.length === event.rows!.length &&
        route.rows.every((row, i) => row.id === event.rows![i].id);
      outputs[event.output!] = {
        event,
        kind:
          ended.size === inputCount ? "tail" : whole ? "whole" : "assembled",
      };
    }
  }
  return {
    inputs,
    received,
    keys: keys.map((seen) => [...seen]),
    endedInputs: ended.size,
    outputs: outputs.map((sent) =>
      sent && assemblyTime - sent.event.at < MOTION.repartition.receipt
        ? sent
        : undefined,
    ),
  };
}
