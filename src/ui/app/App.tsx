import { lazy, Suspense, useState } from "react";
import { LESSONS } from "../../catalog.ts";
import type { LessonId } from "../../catalog.ts";
import type { FullPlanManifest } from "../../fullPlans/contract.ts";
import catalog from "../../fullPlans/full-plans.manifest.json" with { type: "json" };
import { LessonPicker } from "./LessonPicker.tsx";
import { lessonViews } from "../lessons/views.ts";

const QueryPlansPage = lazy(() => import("./PeakHourPage.tsx"));
const plans = (catalog as FullPlanManifest).lessons;

export const App = () => {
  const [lesson, setLesson] = useState(() => {
    const id = new URLSearchParams(window.location.search).get("lesson");
    if (import.meta.env.DEV && id === "join-preview")
      return "bike-share-hourly-peak-join";
    return id ?? "datasource-exec";
  });
  const choose = (id: string) => {
    setLesson(id);
    const url = new URL(window.location.href);
    url.searchParams.set("lesson", id);
    url.searchParams.delete("example");
    window.history.replaceState(null, "", url);
  };
  const plan = plans.find((entry) => entry.id === lesson);
  if (plan)
    return (
      <Suspense fallback={<main>Loading {plan.label}…</main>}>
        <QueryPlansPage plan={plan} onChange={choose} />
      </Suspense>
    );
  if (!LESSONS.some((entry) => entry.id === lesson))
    return (
      <main>
        <h1>Lesson unavailable</h1>
        <p>This lesson is not implemented.</p>
        <button
          className="button secondary"
          onClick={() => choose("datasource-exec")}
        >
          Open Scan
        </button>
      </main>
    );
  const id = lesson as LessonId;
  const Lesson = lessonViews[id];
  return (
    <Lesson
      picker={<LessonPicker value={id} onChange={choose} />}
      initialExample={new URLSearchParams(window.location.search).get(
        "example",
      )}
    />
  );
};
