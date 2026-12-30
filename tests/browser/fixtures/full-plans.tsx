import { lazy, StrictMode, Suspense, useState } from "react";
import { createRoot } from "react-dom/client";
import type {
  FullPlanLayout,
  FullPlansModule,
  QuerySampleReference,
} from "../../../src/fullPlans/contract.ts";

const Lesson = lazy(async () => {
  const module: FullPlansModule =
    await import("../../../src/embed/fullPlans.tsx");
  return { default: module.FullPlanLesson };
});

const Host = () => {
  const [layout, setLayout] = useState<FullPlanLayout>("ranges");
  const [active, setActive] = useState(true);
  const [request, setRequest] = useState(0);
  const [dark, setDark] = useState(false);
  const [opened, setOpened] = useState<QuerySampleReference>();
  return (
    <>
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
      <output aria-label="Opened">{JSON.stringify(opened)}</output>
      <div hidden={!active}>
        <Suspense fallback="Loading">
          <Lesson
            id="bike-share-hourly-peak"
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
