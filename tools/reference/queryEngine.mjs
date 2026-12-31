// Opt-in browser checks only. Never imported by a simulator or host.
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import process from "node:process";
import { chromium } from "@playwright/test";

export const sha256 = (data) => createHash("sha256").update(data).digest("hex");
export const version = "0.1.0-alpha.4";
export const digest =
  "6dd5bdb74d0adb2c0511c380a702c69d683ccedbe6e56c90de8813c885fd09dc";

async function loadArchive() {
  if (process.env.QUERY_ENGINE_TGZ)
    return readFileSync(process.env.QUERY_ENGINE_TGZ);
  const response = await globalThis.fetch(
    `https://registry.npmjs.org/plan-query-engine/-/plan-query-engine-${version}.tgz`,
    { redirect: "error" },
  );
  assert.ok(response.ok, `npm returned ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

export async function withQueryEngine(check) {
  // Verify the published bytes independently of the manifest before loading code.
  const archive = await loadArchive();
  assert.equal(sha256(archive), digest);
  const member = (name) =>
    execFileSync("tar", ["-xOzf", "-", `package/${name}`], {
      input: archive,
      maxBuffer: 128 * 1024 * 1024,
    });
  const metadata = JSON.parse(member("package.json"));
  assert.equal(metadata.name, "plan-query-engine");
  assert.equal(metadata.version, version);
  const assets = new Map();
  for (const name of [
    "index.js",
    "worker.js",
    "plan_query_engine.js",
    "plan_query_engine_bg.wasm",
  ]) {
    assets.set(`https://reference.invalid/${name}`, {
      body: member(name),
      contentType: name.endsWith(".wasm")
        ? "application/wasm"
        : "text/javascript",
    });
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route("**/*", (route) => {
      const url = route.request().url();
      if (url === "https://reference.invalid/")
        return route.fulfill({
          contentType: "text/html",
          body: "<title>Reference</title>",
        });
      const asset = assets.get(url);
      return asset ? route.fulfill(asset) : route.abort();
    });
    await page.goto("https://reference.invalid/");
    return await check(page);
  } finally {
    await browser.close();
  }
}
