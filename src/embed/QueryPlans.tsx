import { useState, type ComponentType } from "react";
import type {
  FullPlanLessonId,
  FullPlanLessonProps,
  FullPlanManifest,
} from "../fullPlans/contract.ts";
import catalog from "../fullPlans/full-plans.manifest.json" with { type: "json" };
import JoinPreview from "../ui/fullPlans/JoinPreview.tsx";
import { PeakHourLesson } from "../ui/fullPlans/PeakHourPage.tsx";

const { lessons } = catalog as FullPlanManifest;
const views: Record<FullPlanLessonId, ComponentType<FullPlanLessonProps>> = {
  "bike-share-hourly-peak": PeakHourLesson,
  "bike-share-hourly-peak-join": JoinPreview,
};

type Visit = Pick<FullPlanLessonProps, "layout" | "navigationRequestId">;

/** Keep each visited player mounted. Only the selected lesson gets new host inputs. */
export const QueryPlans = (props: FullPlanLessonProps) => {
  const { id, layout, navigationRequestId } = props;
  const [visits, setVisits] = useState<
    Partial<Record<FullPlanLessonId, Visit>>
  >({});
  const available = lessons.some(
    (lesson) =>
      lesson.id === id && lesson.layouts.some((item) => item.id === layout),
  );
  // An ordinary lesson switch carries the last host request ID. Bind a fresh
  // request to its original target, even if it won't be active until later.
  const fresh =
    navigationRequestId !== undefined &&
    !Object.values(visits).some(
      (visit) => visit.navigationRequestId === navigationRequestId,
    );
  const current = visits[id];
  if (available && (current?.layout !== layout || fresh)) {
    setVisits({
      ...visits,
      [id]: {
        layout,
        navigationRequestId: fresh
          ? navigationRequestId
          : current?.navigationRequestId,
      },
    });
  }
  return (
    <>
      {!available && <p role="status">This plan or layout is not available.</p>}
      {lessons.map((lesson) => {
        const visit = visits[lesson.id];
        if (!visit) return null;
        const Lesson = views[lesson.id];
        return (
          <Lesson
            key={lesson.id}
            {...props}
            {...visit}
            id={lesson.id}
            active={props.active && available && id === lesson.id}
          />
        );
      })}
    </>
  );
};
