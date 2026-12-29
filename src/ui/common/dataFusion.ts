import { dataFusion } from "../../core/datafusionRecording.ts";
import type {
  DataFusion,
  DataFusionOptions,
  DataFusionRecording,
} from "../../core/datafusionRecording.ts";

let module: Promise<DataFusion> | undefined;
let attempt = 0;

async function initialize() {
  const base = new URL(
    `${import.meta.env.BASE_URL}datafusion/`,
    window.location.origin,
  );
  // Browsers can remember failed module imports for the document lifetime.
  // Give both the module and its binary fresh URLs on explicit retry.
  const suffix = attempt ? `?retry=${attempt}` : "";
  const url = new URL(`plan_sim_datafusion.js${suffix}`, base).href;
  const bindings = await import(/* @vite-ignore */ url);
  if (typeof bindings.run_sql !== "function")
    throw new Error("Missing recording binding.");
  await bindings.default({
    module_or_path: new URL(`plan_sim_datafusion_bg.wasm${suffix}`, base).href,
  });
  return dataFusion(bindings.run_sql);
}

/** Share pending and successful loads, but never cache an initialization error. */
export const loadDataFusion = () =>
  (module ??= initialize().catch(() => {
    module = undefined;
    attempt++;
    throw new Error("Could not load DataFusion.");
  }));

/** Loads DataFusion if needed, then runs `sql`; see `DataFusion`. */
export async function runDataFusion(
  sql: string,
  options: DataFusionOptions = {},
): Promise<DataFusionRecording> {
  return (await loadDataFusion())(sql, options);
}
