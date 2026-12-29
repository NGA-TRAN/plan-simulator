import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { dataFusion } from "../../src/core/datafusionRecording.ts";

// Permit a clean-room build check without replacing a working public bundle.
const outDir = process.env.DATAFUSION_WASM_OUT_DIR;
const bindings = outDir
  ? pathToFileURL(join(outDir, "plan_sim_datafusion"))
  : new URL("../../public/datafusion/plan_sim_datafusion", import.meta.url);
if (!existsSync(new URL(`${bindings.href}_bg.wasm`)))
  throw new Error(
    "DataFusion is not built. Run `npm run build:datafusion` first.",
  );
const { default: init, run_sql } = await import(`${bindings.href}.js`);
await init({
  module_or_path: readFileSync(new URL(`${bindings.href}_bg.wasm`)),
});

/** Instantiate the browser bindings in Node. */
export const runDataFusion = dataFusion(run_sql);
