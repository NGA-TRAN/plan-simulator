import type { FullPlanLessonProps } from "../fullPlans/contract.ts";
import { PeakHourLesson } from "../ui/fullPlans/PeakHourPage.tsx";
import styles from "../ui/fullPlans/peakHour.css?inline";
import { ShadowSurface } from "./ShadowSurface.tsx";

export type * from "../fullPlans/contract.ts";

export const FullPlanLesson = ({
  id,
  theme,
  ...props
}: FullPlanLessonProps) => {
  if (
    id !== "bike-share-hourly-peak" ||
    (props.layout !== "ranges" && props.layout !== "original")
  )
    return <p role="status">This plan or layout is not available.</p>;
  return (
    <ShadowSurface theme={theme} extraStyles={styles}>
      {() => <PeakHourLesson {...props} />}
    </ShadowSurface>
  );
};
