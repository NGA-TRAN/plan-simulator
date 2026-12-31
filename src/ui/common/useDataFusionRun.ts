import { useEffect, useMemo, useState } from "react";
import type { DataFusion } from "../../core/datafusionRecording.ts";
import { loadDataFusion } from "./dataFusion.ts";

type Engine = { dataFusion: DataFusion } | { error: string };
export type RunStatus =
  { error: string; retry?: () => void } | { loading: true };

/** Loads DataFusion once per page and builds a lesson run from `config`. */
export const useDataFusionRun = <Config, Run>(
  config: Config,
  build: (dataFusion: DataFusion, config: Config) => Run,
  enabled = true,
): { run: Run } | RunStatus => {
  const [engine, setEngine] = useState<Engine>();
  useEffect(() => {
    if (!enabled || engine) return;
    let isCurrent = true;
    loadDataFusion().then(
      (dataFusion) => isCurrent && setEngine({ dataFusion }),
      (cause: Error) => isCurrent && setEngine({ error: cause.message }),
    );
    return () => {
      isCurrent = false;
    };
  }, [enabled, engine]);
  return useMemo(() => {
    if (!enabled || !engine) return { loading: true };
    if ("error" in engine)
      return { ...engine, retry: () => setEngine(undefined) };
    try {
      return { run: build(engine.dataFusion, config) };
    } catch (cause) {
      return { error: (cause as Error).message };
    }
  }, [build, config, engine, enabled]);
};
