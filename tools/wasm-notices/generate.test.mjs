import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { URL } from "node:url";
const arrowVersion = "60.2.0",
  datafusionVersion = "56.0.0";
import {
  collectCrates,
  generateNotices,
  renderNotices,
  verifyInputs,
} from "./generate.mjs";

const crates = collectCrates();

test("collects notices for the lesson WASM target, including bundled works", () => {
  assert.equal(crates.filter((c) => c.runtime).length, 178);
  assert.equal(crates.length, 216);
  const flatbuffers = crates.find((c) => c.name === "flatbuffers");
  assert.doesNotMatch(flatbuffers.files[0].text, /arrow-array\/src/);
  const { text, inventory } = renderNotices(crates, []);
  for (const marker of [
    "Oliver Margetts",
    "Apache DataFusion",
    "Apache Arrow Object Store",
    "The humantime Developers",
    "arrow-array/src/delta.rs: MIT",
    "UNICODE LICENSE V3",
    "src/unicode_tables/LICENSE-UNICODE",
    "tz/LICENSE",
    "src/spin/LICENSE",
    "LICENSE.BSD-2-Clause",
    "Meta Platforms",
    "flatbuffers 25.12.19",
  ])
    assert.ok(text.includes(marker), marker);
  assert.doesNotMatch(
    text,
    /\/Users\/|\/home\/|plan-sim-datafusion|\.cargo\/registry/,
  );
  assert.doesNotMatch(
    JSON.stringify(inventory),
    /\/Users\/|\/home\/|\.cargo\/registry/,
  );
  assert.deepEqual(renderNotices(crates.toReversed(), []), { text, inventory });
});

test("includes the full Apache notices for the locked engine", () => {
  const { text, inventory } = generateNotices();
  assert.equal(inventory.target, "wasm32-unknown-unknown");
  assert.equal(inventory.supplemental.length, 37);
  for (const [name, upstream, version] of [
    ["datafusion", "datafusion", datafusionVersion],
    ["arrow", "arrow-rust", arrowVersion],
    ["object_store", "object_store", "0.14.3"],
  ]) {
    const crate = crates.find((c) => c.name === name);
    assert.equal(crate.version, version);
    const filename = `apache-${upstream}-${version}-NOTICE.txt`;
    const file = new URL(`./supplemental/${filename}`, import.meta.url);
    const notice = readFileSync(file, "utf8");
    assert.equal(notice, crate.files.find((f) => f.name === "NOTICE.txt").text);
    assert.ok(text.includes(notice), filename);
  }
});

test("missing license material and unreviewed license changes fail closed", () => {
  const crate = crates.find((c) => c.name === "arrow-array");
  assert.throws(
    () =>
      renderNotices(
        [
          {
            ...crate,
            files: crate.files.filter((f) => f.name !== "LICENSE-MIT"),
          },
        ],
        [],
      ),
    /arrow-array.*MIT/,
  );
  assert.throws(
    () => renderNotices([{ ...crate, license: "UNLICENSED" }], []),
    /UNLICENSED/,
  );
});

test("refuses an incomplete or altered inventory even if terms still match", () => {
  const { inventory } = renderNotices(crates, []);
  assert.throws(() => verifyInputs(inventory), /supplemental/);
  inventory.packages[0].files.pop();
  assert.throws(() => verifyInputs(inventory), /packages/);
});
