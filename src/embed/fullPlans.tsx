import type { FullPlanLessonProps } from "../fullPlans/contract.ts";
import planStyles from "../ui/fullPlans/peakHour.css?inline";
import joinStyles from "../ui/fullPlans/joinPreview.css?inline";
import { QueryPlans } from "./QueryPlans.tsx";
import { ShadowSurface } from "./ShadowSurface.tsx";

export type * from "../fullPlans/contract.ts";

export const FullPlanLesson = (props: FullPlanLessonProps) => (
  <ShadowSurface theme={props.theme} extraStyles={planStyles + joinStyles}>
    {() => <QueryPlans {...props} />}
  </ShadowSurface>
);
