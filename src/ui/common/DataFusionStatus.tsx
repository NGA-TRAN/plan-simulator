import type { ReactNode } from "react";
import type { RunStatus } from "./useDataFusionRun.ts";

export const DataFusionStatus = ({
  result,
  picker,
}: {
  result: RunStatus;
  picker: ReactNode;
}) => (
  <div className="app-shell">
    {picker}
    <p role="status">
      {"error" in result ? result.error : "Loading DataFusion…"}
    </p>
    {"retry" in result && result.retry && (
      <button type="button" className="button secondary" onClick={result.retry}>
        Retry
      </button>
    )}
  </div>
);
