# WASM third-party notices

After building the recorder, run these commands from the repository root
with Node 24. The generator works offline from locked Cargo sources.

```sh
node --test tools/wasm-notices/generate.test.mjs
node tools/wasm-notices/generate.mjs
```

Review `.local/wasm-notices/THIRD_PARTY_NOTICES.txt` alongside the generated
`inventory.json`. These cover the recorder's wasm32 dependency graph (178
runtime and 38 additional build inputs), not a license for this project
or the UI. Verify generated bindings and host dependencies before distribution.

Read the original license, copying, copyright and notice files from the
locked Cargo sources. Include nested licenses for time zones, regular
expression tables, spin and the BSD option for Zstandard. The petgraph
illustration under `assets/images` is not a runtime input. Keep Apache and
MIT for `arrow-array`, and both BSD licenses for `zstd-sys`. Legacy Cargo
slash alternatives are treated as OR. The FlatBuffers 25.12.19 crate lacks
a license file; its [upstream LICENSE](https://github.com/google/flatbuffers/blob/7e163021e59cca4f8e1e35a7c828b5c6b7915953/LICENSE)
matches the Apache-2.0 text supplied by `object_store`, ignoring whitespace.
Arrow 60's license also identifies the MIT-licensed `arrow-array/src/delta.rs`.
Keep that attribution with Arrow and retain Object Store's humantime credit.
Supplemental source evidence is documented [separately](supplemental/README.md).

## Updating

`inputs.json` pins the SHA-256 of Cargo inputs and the JSON-encoded `packages`
and `supplemental` inventory arrays separately. A failed check requires review:
compare the changed source licenses, bundled works, dependency graph and Rust
runtime with the target binary. Check for new nested licenses and any missing
upstream notices, not just matching SPDX declarations. Update pins only after
reconciling differences. A previous successful output may still exist after a
failed command; never use it as evidence for a new build.

Before release obtain owner authorization, verify applicable licensing and
attribution, and test that the reviewed text is accessible with the actual
deployed files. A repository license or a private tarball on its own does not
deliver terms to browser users.
