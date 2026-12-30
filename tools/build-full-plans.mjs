// Local host review only. Build the committed React entry without the app,
// Basic Operators catalog, recorder, Query Engine, or any public/ assets.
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
import { dirname, join, relative, resolve } from "node:path";
import process from "node:process";
import { build } from "vite";

const repo = resolve(import.meta.dirname, "..");
const git = (...args) =>
  execFileSync("git", args, { cwd: repo, maxBuffer: 32 * 1024 * 1024 });
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
assert.equal(process.version, "v24.21.0", "Use the pinned Node version");
assert.equal(git("status", "--porcelain").length, 0, "Commit changes first");
const revision = git("rev-parse", "HEAD").toString().trim();
const parent = join(repo, ".local/full-plans", revision);
mkdirSync(parent, { recursive: true });
const review = mkdtempSync(join(parent, "review-"));
const root = join(review, "snapshot");
const bundle = join(review, "bundle");
const read = (file) => readFileSync(join(root, "src/fullPlans", file));
const checksums = [];
function write(name, data) {
  const file = join(bundle, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data, { flag: "wx" });
  checksums.push(`${sha256(data)}  ${name}\n`);
}

try {
  mkdirSync(root);
  execFileSync("tar", ["-xf", "-"], {
    cwd: root,
    input: git("archive", revision, "src", "LICENSE", "NOTICE"),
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
        input: join(root, "src/embed/fullPlans.tsx"),
        preserveEntrySignatures: "strict",
        external: /^react(?:-dom)?(?:\/|$)/,
        output: { format: "es", inlineDynamicImports: true },
      },
    },
  });
  assert.equal(output.length, 1);
  const [chunk] = output;
  assert.equal(chunk.type, "chunk");
  assert.deepEqual(chunk.exports, ["FullPlanLesson"]);
  assert.deepEqual(chunk.imports.toSorted(), [
    "react",
    "react-dom",
    "react/jsx-runtime",
  ]);
  for (const id of chunk.moduleIds) {
    const path = relative(root, id);
    assert.match(path, /^src\/(?:core|presentation|ui|embed|fullPlans)\//);
    assert.doesNotMatch(
      path,
      /ui\/app\/|localLessons|datafusionRecording|\/views\.ts/,
    );
  }
  assert.doesNotMatch(
    chunk.code,
    /\.wasm\b|sourceMappingURL=|\/Users\/|\/home\/|\.local\//,
  );
  write("full-plans.js", chunk.code);
  // The public contract is already declaration-only. Keep its types in the
  // same file as the component declaration so there are no repo-relative imports.
  write(
    "full-plans.d.ts",
    `${read("contract.ts")}\nexport declare const FullPlanLesson: FullPlansModule["FullPlanLesson"];\n`,
  );
  const manifest = read("full-plans.manifest.json");
  write("full-plans.manifest.json", manifest);
  const { lessons } = JSON.parse(manifest);
  assert.equal(lessons.length, 1);
  const [sample] = lessons;
  assert.equal(sha256(sample.sql.text), sample.sql.sha256);
  const evidence = (name, digest) => {
    assert.match(
      name,
      /^evidence\/hourly-peak\/(?:original\.txt|ranges\.txt|result\.json)$/,
    );
    const bytes = read(name);
    assert.equal(sha256(bytes), digest, name);
    write(name, bytes);
  };
  for (const layout of sample.layouts)
    evidence(layout.physicalPlan, layout.physicalPlanSha256);
  evidence(sample.result, sample.resultSha256);
  for (const file of ["LICENSE", "NOTICE"])
    write(file, readFileSync(join(root, file)));
  write("REVISION", `${revision}\n`);
  writeFileSync(join(bundle, "SHA256SUMS"), checksums.join(""), { flag: "wx" });
  const module = await import(join(bundle, "full-plans.js"));
  assert.equal(typeof module.FullPlanLesson, "function");
  console.log("Full Plans review:", relative(repo, bundle));
} catch (error) {
  rmSync(review, { recursive: true, force: true });
  throw error;
} finally {
  rmSync(root, { recursive: true, force: true });
}
