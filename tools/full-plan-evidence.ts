import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { FullPlanManifest } from "../src/fullPlans/contract.ts";

/** Validate the release allowlist before using any manifest path in the bundle. */
export function fullPlanEvidence(
  manifest: FullPlanManifest,
  read: (name: string) => Buffer,
) {
  const { lessons } = manifest;
  assert.deepEqual(lessons.map(({ id }) => id).sort(), [
    "bike-share-hourly-peak",
    "bike-share-hourly-peak-join",
  ]);
  const files = new Map<string, Buffer>();
  const sha256 = (bytes: Buffer | string) =>
    createHash("sha256").update(bytes).digest("hex");
  function add(name: string, expectedPath: string, digest: string) {
    assert.equal(name, expectedPath);
    const bytes = read(name);
    assert.equal(sha256(bytes), digest, name);
    files.set(name, bytes);
  }
  for (const sample of lessons) {
    assert.equal(sample.id, `bike-share-${sample.presetId}`);
    assert.equal(sha256(sample.sql.text), sample.sql.sha256, sample.id);
    const dir = `evidence/${sample.presetId}`;
    assert.deepEqual(sample.layouts.map(({ id }) => id).sort(), [
      "original",
      "ranges",
    ]);
    for (const layout of sample.layouts)
      add(
        layout.physicalPlan,
        `${dir}/${layout.id}.txt`,
        layout.physicalPlanSha256,
      );
    add(sample.result, `${dir}/result.json`, sample.resultSha256);
  }
  return files;
}
