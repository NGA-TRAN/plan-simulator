"""Run the small native reference in a temporary archive of the exact git pin.

Usage: python3 tools/reference/run.py /path/to/datafusion [repartition|aggregate|operators|sort] > /tmp/reference.json
Requires Cargo and a DataFusion git checkout containing PIN. Never edits that
checkout. Cargo may populate its normal registry cache; build artifacts use /tmp.
Review generated output before replacing a tracked fixture.
"""
import os
from pathlib import Path
import subprocess
import sys
import tempfile

PIN = "500744d5c25499055e3b2ca46b022bc425989203"
source = Path(sys.argv[1]).resolve()
kind = sys.argv[2] if len(sys.argv) > 2 else "repartition"
if kind not in ("repartition", "aggregate", "operators", "sort"):
    raise ValueError("Reference must be repartition, aggregate, operators or sort")
reference = Path(__file__).with_name(f"{kind}.rs")
with tempfile.TemporaryDirectory(prefix="plan-sim-datafusion-") as directory:
    checkout = Path(directory)
    archive = subprocess.Popen(["git", "-C", str(source), "archive", PIN], stdout=subprocess.PIPE)
    subprocess.run(["tar", "-x", "-C", directory], stdin=archive.stdout, check=True)
    archive.stdout.close()
    if archive.wait() != 0:
        raise RuntimeError("Cannot archive pinned DataFusion source")
    example = checkout / "datafusion/physical-plan/examples/plan_sim_reference.rs"
    example.parent.mkdir(parents=True, exist_ok=True)
    example.write_bytes(reference.read_bytes())
    env = {**os.environ, "CARGO_TARGET_DIR": str(Path(tempfile.gettempdir()) / "plan-sim-native-target"), "CARGO_PROFILE_DEV_DEBUG": "0"}
    subprocess.run(["cargo", "run", "--manifest-path", str(checkout / "Cargo.toml"), "-p", "datafusion-physical-plan", "--example", "plan_sim_reference", "--locked"], env=env, check=True)
