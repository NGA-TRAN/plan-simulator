import { lazy, Suspense, useState } from "react";
import { LESSONS } from "../../catalog.ts";
import type { LessonId } from "../../catalog.ts";
import { LessonPicker } from "./LessonPicker.tsx";
import { lessonViews } from "../lessons/views.ts";

const PeakHourPage = lazy(() => import("./PeakHourPage.tsx"));
const JoinPreview = import.meta.env.DEV
  ? lazy(() => import("../fullPlans/JoinPreview.tsx"))
  : null;

export const App = () => {
  const [lesson, setLesson] = useState(
    () =>
      new URLSearchParams(window.location.search).get("lesson") ??
      "datasource-exec",
  );
  const choose = (id: LessonId) => {
    setLesson(id);
    const url = new URL(window.location.href);
    url.searchParams.set("lesson", id);
    url.searchParams.delete("example");
    window.history.replaceState(null, "", url);
  };
  if (JoinPreview && lesson === "join-preview")
    return (
      <Suspense fallback={<main>Loading join preview…</main>}>
        <JoinPreview />
      </Suspense>
    );
  if (lesson === "bike-share-hourly-peak")
    return (
      <Suspense fallback={<main>Loading Peak hour counts…</main>}>
        <PeakHourPage />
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
