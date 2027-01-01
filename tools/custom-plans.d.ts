// Host-facing ports. The host supplies these packages, not the player.
import type { ComponentType } from "react";
import type { QueryRun, ResolvedSimulationInputs } from "plan-query-engine";
import type { parsePhysicalPlanStrict } from "plan-viz/parser";

export type CustomPlanRequestV1 = Readonly<{
  version: 1;
  origin: "query-engine";
  /** Original completed Run, Explain or Explain Analyze, never a mutable editor draft. */
  completed: QueryRun;
  /** Resolve that same run. Discard stale responses; pass unavailable results through. */
  resolved: ResolvedSimulationInputs;
  /** Match the completed dataset ID and version. Display only. */
  learning?: Readonly<{
    order: number;
    focus: string;
    description: string;
    objectives: readonly string[];
  }>;
}>;

export interface CustomPlanSimulationProps {
  readonly request: CustomPlanRequestV1;
  readonly parsePhysicalPlanStrict: typeof parsePhysicalPlanStrict;
  /** Fresh per explicit Simulate action, stable on ordinary navigation. Not a React key. */
  readonly navigationRequestId: string;
  readonly theme: "light" | "dark";
  /** Keep mounted while inactive. Returning restores the paused playhead, focus and viewport. */
  readonly active: boolean;
  /** Open the host's editor without submitting SQL or clearing this session. */
  readonly onNewPlan?: () => void;
}

export declare const CustomPlanSimulation: ComponentType<CustomPlanSimulationProps>;
