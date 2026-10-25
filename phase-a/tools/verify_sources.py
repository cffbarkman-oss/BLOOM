"""Verify exact source-to-fixture capsules; --generate is deliberate fixture compilation.

Reads only repository-owned immutable ZIPs. Executes no archived samples, hooks or tools.
"""
import hashlib
import json
from pathlib import Path
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[2]
PHASE = ROOT / "phase-a"
ARTIFACTS = ROOT / "docs/bark/artifacts/2026-10-25"
EXPECTED = {
    "complete-plan.zip": "09b2a64af3dae5505373035fc3e37cafc7c05630f9ad06705285d27117a58fdb",
    "decision-history-supplement.zip": "4c843fc38423b7e7184315597481753af40aa62ae476285d505032009bbc162a",
}
for name, digest in EXPECTED.items():
    assert hashlib.sha256((ARTIFACTS / name).read_bytes()).hexdigest() == digest, name
history = zipfile.ZipFile(ARTIFACTS / "decision-history-supplement.zip")
records = json.loads(history.read("conversation/MESSAGES.json"))["messages"]
messages = {row["id"]: row for row in records}
for row in records:
    assert hashlib.sha256(row["text"].encode()).hexdigest() == row["sha256"]

inputs = {
    "mandates": ("bloom-numerical-mandate-defaults-2026-10-23/DEFAULTS.json", "L14131", "L14138"),
    "execution": ("bloom-execution-advanced-limits-2026-10-23/PROPOSED-LIMITS.json", "L14169", "L14176"),
    "achievements": ("bloom-achievement-thresholds-2026-10-23/THRESHOLDS.json", "L14421", "L14428"),
    "privacy": ("bloom-privacy-lifecycle-2026-10-23/RETENTION-TARGETS.json", "L14619", "L14629"),
}
policy = {}
capsules = []
for key, (relative, proposal, approval) in inputs.items():
    path = "prior-artifacts/" + relative
    raw = history.read(path)
    policy[key] = json.loads(raw)
    assert messages[proposal]["role"] == "assistant" and messages[approval]["role"] == "user"
    assert messages[proposal]["source_line"] < messages[approval]["source_line"]
    capsules.append({
        "policy": key, "artifact": "decision-history-supplement.zip", "source_path": path,
        "sha256": hashlib.sha256(raw).hexdigest(),
        "proposal": {"message": proposal, "sha256": messages[proposal]["sha256"]},
        "approval": {"message": approval, "sha256": messages[approval]["sha256"]},
        "effective_status": "owner_approved_provisional_settings; not production validation or execution authority",
        "source_status": "Original pending/selected fields remain historical; later specific approval governs",
        "qualification": "not_run",
    })

# Compile the actual approved community table, never a replacement ladder or commercial schedule.
path = "prior-artifacts/bloom-consolidated-readiness-2026-10-23/RECOVERED-DECISIONS.md"
text = history.read(path).decode()
community = []
for line in text.splitlines():
    cells = [value.strip() for value in line.strip().strip("|").split("|")]
    if len(cells) == 7 and cells[0] in ["Rookie", "Bronze", "Silver", "Gold", "Platinum", "Diamond"]:
        community.append(dict(zip(
            ["working_name", "total", "reviewed", "posts", "replies", "chat", "groups"],
            [cells[0]] + [int(x.replace(",", "")) for x in cells[1:]],
        )))
assert len(community) == 6
policy["community"] = community
capsules.append({
    "policy": "community", "artifact": "decision-history-supplement.zip", "source_path": path,
    "sha256": hashlib.sha256(history.read(path)).hexdigest(),
    "proposal_approval_pairs": [{"proposal": p, "approval": u,
        "proposal_sha256": messages[p]["sha256"], "approval_sha256": messages[u]["sha256"]}
        for p, u in [("L584", "L591"), ("L639", "L646")]],
    "effective_status": "approved provisional community route; names remain working names",
    "later_supersessions": [
        "Independent community/live/paper qualification; reviewed minima apply to community only",
        "No pooling partial route totals; valid milestone retention and League 1 permanent Diamond",
        "Subscription, performance evidence, moderation/review appointment and holder eligibility remain distinct",
    ],
    "qualification": "not_run",
})
policy["status"] = "Approved provisional fixture inputs; never a live mandate or production entitlement"
outputs = {
    PHASE / "policies/exact-policy.json": json.dumps(policy, indent=2) + "\n",
    PHASE / "policies/decision-evidence.json": json.dumps(capsules, indent=2) + "\n",
    PHASE / "src/policies.ts": "// Generated from immutable source artifacts by tools/verify_sources.py --generate.\nexport const policy = " + json.dumps(policy, indent=2) + " as const;\n",
}
for target, content in outputs.items():
    if "--generate" in sys.argv:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content)
    else:
        assert target.read_text() == content, f"Fixture/source mismatch: {target.relative_to(ROOT)}"
print(f"Verified {len(records)} message hashes, {len(capsules)} exact-policy capsules, and 3 deterministic fixture outputs")
