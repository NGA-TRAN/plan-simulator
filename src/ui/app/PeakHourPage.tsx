import { useEffect, useState } from "react";
import type { FullPlanLayout } from "../../fullPlans/contract.ts";
import { PeakHourLesson } from "../fullPlans/PeakHourPage.tsx";
import "../fullPlans/peakHour.css";

const PeakHourPage = () => {
  const [layout, setLayout] = useState<FullPlanLayout>("ranges");
  useEffect(() => {
    const before = document.title;
    document.title = "Peak hour counts · Plan Simulator";
    return () => {
      document.title = before;
    };
  }, []);
  return (
    <>
      <header className="masthead fp-header">
        <a className="brand" href="./">
          <span className="brand-mark">▤</span>Plan Simulator
        </a>
        <span>
          Full Plans <span aria-hidden="true">/</span> Bike share
        </span>
      </header>
      <main className="fp-main">
        <PeakHourLesson layout={layout} onLayoutChange={setLayout} active />
      </main>
    </>
  );
};

export default PeakHourPage;
