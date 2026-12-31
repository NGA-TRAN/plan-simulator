import { lazy, StrictMode, Suspense, useState } from "react";
import { createRoot } from "react-dom/client";
import type {
  FullPlanLayout,
  FullPlanLessonId,
  FullPlanManifest,
  FullPlansModule,
  QuerySampleReference,
} from "../../../src/fullPlans/contract.ts";
import catalog from "../../../src/fullPlans/full-plans.manifest.json" with { type: "json" };

const { lessons } = catalog as FullPlanManifest;
const Lesson = lazy(async () => {
  const module: FullPlansModule =
    await import("../../../src/embed/fullPlans.tsx");
  return { default: module.FullPlanLesson };
});

const Host = () => {
  const [id, setId] = useState<FullPlanLessonId>("bike-share-hourly-peak");
  const [layouts, setLayouts] = useState<
    Partial<Record<FullPlanLessonId, FullPlanLayout>>
  >({});
  const layout = layouts[id] ?? lessons.find((l) => l.id === id)!.defaultLayout;
  const setLayout = (next: FullPlanLayout) =>
    setLayouts((prev) => ({ ...prev, [id]: next }));
  const [active, setActive] = useState(true);
  const [request, setRequest] = useState(0);
  const [dark, setDark] = useState(false);
  const [opened, setOpened] = useState<QuerySampleReference>();
  return (
    <>
      <label>
        Query Plans
        <select
          value={id}
          onChange={(e) => setId(e.target.value as FullPlanLessonId)}
        >
          {lessons.map((lesson) => (
            <option key={lesson.id} value={lesson.id}>
              {lesson.label}
            </option>
          ))}
        </select>
      </label>
      <button onClick={() => setActive(!active)}>
        {active ? "Hide" : "Return"}
      </button>
      <button onClick={() => setRequest(request + 1)}>New request</button>
      <button
        onClick={() => setLayout(layout === "ranges" ? "original" : "ranges")}
      >
        Host switch
      </button>
      <button onClick={() => setDark(!dark)}>Theme</button>
      <output aria-label="Primary">{layout}</output>
      <output aria-label="Opened" style={{ overflowWrap: "anywhere" }}>
        {JSON.stringify(opened)}
      </output>
      <div hidden={!active}>
        <Suspense fallback="Loading">
          <Lesson
            id={id}
            active={active}
            theme={dark ? "dark" : "light"}
            layout={layout}
            onLayoutChange={setLayout}
            navigationRequestId={String(request)}
            onOpenInQueryEngine={(reference) => {
              setOpened(reference);
              setActive(false);
            }}
          />
        </Suspense>
      </div>
    </>
  );
};

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Host />
  </StrictMode>,
);
