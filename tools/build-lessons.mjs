// Local review only. Never package a checkout or copy the entire bindings dir.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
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
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";
import process from "node:process";
import { gzipSync } from "node:zlib";
import { build, version as vite } from "vite";

const { WebAssembly } = globalThis;
const repo = resolve(import.meta.dirname, "..");
const git = (...args) =>
  execFileSync("git", args, { cwd: repo, maxBuffer: 32 * 1024 * 1024 });
const sha = (bytes) => createHash("sha256").update(bytes).digest();
assert.equal(process.version, "v24.21.0", "Use the pinned Node version");
assert.equal(git("status", "--porcelain").length, 0, "Commit changes first");
const revision = git("rev-parse", "HEAD").toString().trim();
assert.match(revision, /^[0-9a-f]{40}$/);
const parent = join(repo, ".local/basic-operators", revision);
mkdirSync(parent, { recursive: true });
const review = mkdtempSync(join(parent, "review-"));
const root = join(review, "snapshot");
const bindings = join(root, "bindings");
const bundle = join(review, "bundle");

async function lessons() {
  const { output } = await build({
    root,
    publicDir: false,
    configFile: false,
    envFile: false,
    define: { "import.meta.env.BASE_URL": "__SIMULATOR_BASE__" },
    esbuild: { jsx: "automatic" },
    build: {
      write: false,
      sourcemap: false,
      minify: "esbuild",
      rollupOptions: {
        input: join(root, "src/embed/localLessons.tsx"),
        preserveEntrySignatures: "strict",
        external: /^react(?:-dom)?(?:\/|$)/,
        output: { format: "es", inlineDynamicImports: true },
      },
    },
  });
  assert.equal(output.length, 1);
  const [chunk] = output;
  assert.equal(chunk.type, "chunk");
  assert.deepEqual(chunk.exports.toSorted(), ["LESSONS", "OperatorLesson"]);
  assert.deepEqual(chunk.imports.toSorted(), [
    "react",
    "react-dom",
    "react/jsx-runtime",
  ]);
  const modules = chunk.moduleIds.map((id) => relative(root, id)).sort();
  for (const id of modules) {
    assert.match(
      id,
      /^src\/(?:catalog\.ts$|core\/(?!query|planRecording|planPlayback)|presentation\/|ui\/(?:lessons|common)\/|embed\/(?:ShadowSurface\.tsx|localLessons\.tsx|localLessons\.css\?inline)$)/,
    );
  }
  assert.match(chunk.code, /__SIMULATOR_BASE__\}datafusion\//);
  assert.match(chunk.code, /basic-operators/);
  assert.doesNotMatch(
    chunk.code,
    /join-agg-sort|filter-agg-sort|join-project|join-misses|FROM orders|react-flow|@xyflow|PlanPlayback|recordQuery|build\/simulator|Plan Simulator|lesson-picker|masthead|query_sql|#plan=v1/,
  );
  return { code: chunk.code, modules };
}

try {
  mkdirSync(root);
  execFileSync("tar", ["-xf", "-"], {
    cwd: root,
    input: git("archive", revision, "src", "datafusion-wasm"),
  });
  const { code, modules } = await lessons();
  const cwd = join(root, "datafusion-wasm");
  const sysroot = execFileSync("rustc", ["--print", "sysroot"], {
    cwd,
    encoding: "utf8",
  }).trim();
  const cargo = process.env.CARGO_HOME || join(homedir(), ".cargo");
  execFileSync("sh", ["datafusion-wasm/build.sh"], {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      PATH: `${process.env.PATH}:${repo}/datafusion-wasm/target/wasm-tools/bin`,
      CARGO_TARGET_DIR: join(root, "target"),
      DATAFUSION_WASM_OUT_DIR: bindings,
      // ahash's wasm compile-time-rng otherwise embeds fresh constants on
      // each clean build. Only for these fixed, synthetic teaching inputs;
      // this public value is not entropy for untrusted workloads.
      CONST_RANDOM_SEED: revision,
      CARGO_ENCODED_RUSTFLAGS: [
        "--cfg",
        'getrandom_backend="wasm_js"',
        `--remap-path-prefix=${homedir()}=/build`,
        `--remap-path-prefix=${cargo}/registry/src=/crates`,
        `--remap-path-prefix=${sysroot}=/toolchain`,
        `--remap-path-prefix=${root}=/source`,
      ].join("\x1f"),
    },
  });
  const js = readFileSync(join(bindings, "plan_sim_datafusion.js"));
  const wasm = readFileSync(join(bindings, "plan_sim_datafusion_bg.wasm"));
  const binary = new WebAssembly.Module(wasm);
  assert(WebAssembly.Module.exports(binary).some((e) => e.name === "run_sql"));
  assert(WebAssembly.Module.imports(binary).every((i) => i.module === "wbg"));
  assert.match(js.toString(), /export function run_sql\(/);
  assert.doesNotMatch(js.toString(), /\bimport\s*[('"{}*]/);

  // Host review digest uses the full ASCII revision and binary file hashes.
  const hash = createHash("sha256").update(revision);
  const files = [];
  mkdirSync(bundle);
  for (const [name, bytes] of [
    ["lessons.js", Buffer.from(code)],
    ["plan_sim_datafusion.js", js],
    ["plan_sim_datafusion_bg.wasm", wasm],
  ]) {
    assert(bytes.length && bytes.length <= 64 * 1024 * 1024, name);
    assert.doesNotMatch(
      bytes.toString("latin1"),
      /\/Users\/|\/home\/|\/private\/|\.cargo\/|\.rustup\/|\.local\/|sourceMappingURL=|query_sql|query_ipc/,
    );
    const digest = sha(bytes);
    hash.update(digest);
    files.push({
      name,
      sha256: digest.toString("hex"),
      bytes: bytes.length,
      gzip9: gzipSync(bytes, { level: 9 }).length,
    });
    writeFileSync(join(bundle, name), bytes, { flag: "wx" });
  }
  const { LESSONS, OperatorLesson } = await import(join(bundle, "lessons.js"));
  assert.equal(typeof OperatorLesson, "function");
  assert.equal(LESSONS.length, 12);
  assert.equal(new Set(LESSONS.map((l) => l.id)).size, 12);
  assert(LESSONS.every((l) => l.category === "basic-operators"));
  const report = {
    revision,
    reviewDigest: hash.digest("hex"),
    files,
    node: process.version,
    vite,
  };
  writeFileSync(
    join(review, "review.json"),
    JSON.stringify({ ...report, modules }, null, 2) + "\n",
  );
  console.log(relative(repo, bundle), report);
} catch (error) {
  rmSync(review, { recursive: true, force: true });
  throw error;
} finally {
  rmSync(root, { recursive: true, force: true });
}
