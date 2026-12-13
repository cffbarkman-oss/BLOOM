"""Run the real source verifier against isolated deliberately damaged copies."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
from datetime import datetime, timezone

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
checks = []
with tempfile.TemporaryDirectory(prefix="bark-provenance-negative-") as temp:
    isolated = Path(temp)
    paths = ["phase-a/tools/verify_sources.py", "phase-a/policies/exact-policy.json",
             "phase-a/policies/decision-evidence.json", "phase-a/src/policies.ts",
             "docs/bark/artifacts/2026-10-25/complete-plan.zip",
             "docs/bark/artifacts/2026-10-25/decision-history-supplement.zip",
             "docs/bark/amendments/2026-10-25-preflight/ACCEPTANCE-MATRIX.json"]
    capsules = json.loads((ROOT / "phase-a/policies/decision-evidence.json").read_text())
    paths += [c["path"] for row in capsules for c in row["current_contracts"]]
    for relative in set(paths):
        target = isolated / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / relative, target)
    def run():
        return subprocess.run(["python3", str(isolated / "phase-a/tools/verify_sources.py")], capture_output=True, text=True)
    baseline = run()
    assert baseline.returncode == 0, baseline.stderr
    checks.append({"case": "unaltered isolated source tree", "result": "passed"})
    cases = [
        ("fixture value drift", "phase-a/policies/exact-policy.json", lambda x: x.replace('"max_entry_pct": 10', '"max_entry_pct": 11', 1)),
        ("approval identity drift", "phase-a/policies/decision-evidence.json", lambda x: x.replace('"L14138"', '"L14139"', 1)),
        ("self-contained supersession attribution drift", "phase-a/policies/decision-evidence.json", lambda x: x.replace('"owner_context_message": "L8916"', '"owner_context_message": "L8909"', 1)),
        ("current contract byte drift", capsules[0]["current_contracts"][0]["path"], lambda x: x + "\nDrift.\n"),
        ("production acceptance falsely passed", "docs/bark/amendments/2026-10-25-preflight/ACCEPTANCE-MATRIX.json", lambda x: x.replace('"status": "not_run"', '"status": "passed"')),
    ]
    for name, relative, mutate in cases:
        target = isolated / relative
        original = target.read_text()
        altered = mutate(original)
        assert altered != original, name
        target.write_text(altered)
        result = run()
        target.write_text(original)
        assert result.returncode != 0, name
        checks.append({"case": name, "result": "rejected", "exit": result.returncode})
    target = isolated / "docs/bark/artifacts/2026-10-25/decision-history-supplement.zip"
    original = target.read_bytes()
    target.write_bytes(original + b"tamper")
    result = run()
    assert result.returncode != 0
    checks.append({"case": "immutable archive byte drift", "result": "rejected", "exit": result.returncode})
report = {"recorded_at": datetime.now(timezone.utc).isoformat(), "status": "passed", "checks": checks,
          "verifier_sha256": hashlib.sha256((ROOT / paths[0]).read_bytes()).hexdigest(),
          "scope": "Negative regression of the actual local source verifier, not semantic approval or production acceptance. Original files never modified."}
(HERE / "PROVENANCE-EVIDENCE.json").write_text(json.dumps(report, indent=2) + "\n")
print(json.dumps(report, indent=2))
