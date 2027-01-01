// Build a local, revision-pinned candidate. No host, dataset or WASM assets.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import console from "node:console";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative, resolve } from "node:path";
import process from "node:process";
import { build } from "vite";

const repo = resolve(import.meta.dirname, "..");
const git = (...args) =>
  execFileSync("git", args, { cwd: repo, maxBuffer: 32 * 1024 * 1024 });
const sha = (data) => createHash("sha256").update(data).digest("hex");
assert.equal(process.version, "v24.21.0", "Use the pinned Node version");
assert.equal(git("status", "--porcelain").length, 0, "Commit changes first");
const revision = git("rev-parse", "HEAD").toString().trim();
const parent = join(repo, ".local/custom-plans", revision);
mkdirSync(parent, { recursive: true });
const review = mkdtempSync(join(parent, "review-"));
const root = join(review, "snapshot");
const bundle = join(review, "bundle");
const checksums = [];
function write(name, data) {
  writeFileSync(join(bundle, name), data, { flag: "wx" });
  checksums.push(`${sha(data)}  ${name}\n`);
}

try {
  mkdirSync(root);
  mkdirSync(bundle);
  execFileSync("tar", ["-xf", "-"], {
    cwd: root,
    input: git(
      "archive",
      revision,
      "src",
      "tools/custom-plans.d.ts",
      "LICENSE",
      "NOTICE",
    ),
  });
  const { output } = await build({
    root,
    publicDir: false,
    configFile: false,
    envFile: false,
    esbuild: { jsx: "automatic" },
    build: {
      write: false,
      rollupOptions: {
        input: join(root, "src/embed/customPlans.tsx"),
        preserveEntrySignatures: "strict",
        external: /^react(?:-dom)?(?:\/|$)/,
        output: { format: "es", inlineDynamicImports: true },
      },
    },
  });
  assert.equal(output.length, 1);
  const [chunk] = output;
  assert.equal(chunk.type, "chunk");
  assert.deepEqual(chunk.exports, ["CustomPlanSimulation"]);
  assert.deepEqual(chunk.imports.toSorted(), [
    "react",
    "react-dom",
    "react/jsx-runtime",
  ]);
  for (const id of chunk.moduleIds) {
    const path = relative(root, id);
    assert.match(path, /^src\/(?:core|presentation|planImport|ui|embed)\//);
    assert.doesNotMatch(
      path,
      /ui\/app\/|localLessons|datafusionRecording|\/views\.ts/,
    );
  }
  assert.doesNotMatch(
    chunk.code,
    /\.wasm\b|sourceMappingURL=|\/Users\/|\/home\/|\.local\/|bike-share-hourly-peak|plan-query-engine/,
  );
  write("custom-plans.js", chunk.code);
  write(
    "custom-plans.d.ts",
    readFileSync(join(root, "tools/custom-plans.d.ts")),
  );
  for (const name of ["LICENSE", "NOTICE"])
    write(name, readFileSync(join(root, name)));
  write("REVISION", `${revision}\n`);
  const inventory = checksums.join("");
  writeFileSync(join(bundle, "SHA256SUMS"), inventory, { flag: "wx" });
  const module = await import(join(bundle, "custom-plans.js"));
  assert.equal(typeof module.CustomPlanSimulation, "function");
  console.log("Custom Plans review:", relative(repo, bundle));
  console.log("SHA256SUMS digest:", sha(inventory));
} catch (error) {
  rmSync(review, { recursive: true, force: true });
  throw error;
} finally {
  rmSync(root, { recursive: true, force: true });
}
