import { useEffect, useState } from "react";
import { QueryPlans } from "../../embed/QueryPlans.tsx";
import type {
  FullPlanLayout,
  FullPlanLessonId,
  FullPlanMetadata,
} from "../../fullPlans/contract.ts";
import catalog from "../../fullPlans/full-plans.manifest.json" with { type: "json" };
import "../fullPlans/peakHour.css";
import "../fullPlans/joinPreview.css";

const QueryPlansPage = ({
  plan,
  onChange,
}: {
  plan: FullPlanMetadata;
  onChange: (id: string) => void;
}) => {
  const [layouts, setLayouts] = useState<
    Partial<Record<FullPlanLessonId, FullPlanLayout>>
  >({});
  const [media] = useState(() =>
    window.matchMedia("(prefers-color-scheme: dark)"),
  );
  const [dark, setDark] = useState(media.matches);
  useEffect(() => {
    const update = () => setDark(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [media]);
  useEffect(() => {
    const before = document.title;
    document.title = `${plan.label} · Plan Simulator`;
    return () => {
      document.title = before;
    };
  }, [plan.label]);
  return (
    <>
      <header className="masthead fp-header">
        <a className="brand" href="./">
          <span className="brand-mark">▤</span>Plan Simulator
        </a>
        <label className="lesson-picker">
          Query Plans
          <select value={plan.id} onChange={(e) => onChange(e.target.value)}>
            {catalog.lessons.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </header>
      <main className="fp-main">
        <QueryPlans
          id={plan.id}
          theme={dark ? "dark" : "light"}
          layout={layouts[plan.id] ?? plan.defaultLayout}
          onLayoutChange={(layout) =>
            setLayouts((prev) => ({ ...prev, [plan.id]: layout }))
          }
          active
        />
      </main>
    </>
  );
};

export default QueryPlansPage;
