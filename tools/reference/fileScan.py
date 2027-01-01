"""Run local CSV and Arrow IPC scans with the recorder's locked dependencies."""

import os
from pathlib import Path
import shutil
import subprocess
import tempfile


reference = Path(__file__).resolve().parent
recorder = reference.parents[1] / "datafusion-wasm"
cache = reference / ".cache"
cache.mkdir(exist_ok=True)

# Isolate generated files and the example from the browser crate. Reuse only
# build artifacts across runs; --locked disallows dependency resolution drift.
with tempfile.TemporaryDirectory(dir=cache) as directory:
    root = Path(directory)
    for name in ("Cargo.toml", "Cargo.lock", "rust-toolchain.toml"):
        shutil.copyfile(recorder / name, root / name)
    (root / "src").mkdir()
    (root / "src/lib.rs").touch()
    shutil.copyfile(reference / "fileScan.rs", root / "src/main.rs")
    subprocess.run(
        ["cargo", "run", "--locked"],
        cwd=root,
        env={
            **os.environ,
            "CARGO_TARGET_DIR": str(cache / "file-scan-target"),
            "CARGO_PROFILE_DEV_DEBUG": "0",
        },
        check=True,
    )
