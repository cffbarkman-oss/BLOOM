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
plan = zipfile.ZipFile(ARTIFACTS / "complete-plan.zip")
plan_root = "bark-production-implementation-strategy-2026-10-25/"
repository_plan = "docs/bark/production-plan/2026-10-25/"
acceptance_path = "docs/bark/amendments/2026-10-25-preflight/ACCEPTANCE-MATRIX.json"
acceptance = {row['id']: row for row in json.loads((ROOT / acceptance_path).read_text())}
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
contracts = {
    'mandates': (['baseline/DOMAIN-CONTRACTS.md', 'baseline/DATA-AI-AND-PAPER.md'], ['AC-S15', 'AC-S16', 'AC-Q06']),
    'execution': (['baseline/DOMAIN-CONTRACTS.md', '05-ARCHITECTURE.md'], ['AC-S08', 'AC-S09', 'AC-S10', 'AC-Q03']),
    'achievements': (['baseline/SOCIAL-LAUNCHPAD-AND-LIFECYCLE.md', '02-PRODUCT-SPECIFICATION.md'], ['AC-S22', 'AC-S29', 'AC-Q11']),
    'privacy': (['baseline/SOCIAL-LAUNCHPAD-AND-LIFECYCLE.md', '07-ANALYTICS.md'], ['AC-S23', 'AC-S25', 'AC-S37', 'AC-Q09']),
    'community': (['baseline/SOCIAL-LAUNCHPAD-AND-LIFECYCLE.md', 'baseline/CROSS-PRODUCT-EDGE-CASES.md'], ['AC-S22', 'AC-S24', 'AC-S26', 'AC-Q09']),
}
for capsule in capsules:
    paths, cases = contracts[capsule['policy']]
    capsule['fixture_version'] = 'bark-phase-a-exact-policy-v1'
    capsule['specification_base'] = '531557554966a3930994a5762107bfeeeb82c83b'
    capsule['current_contracts'] = []
    for relative in paths:
        raw = plan.read(plan_root + relative)
        assert (ROOT / repository_plan / relative).read_bytes() == raw
        capsule['current_contracts'].append({'path': repository_plan + relative, 'version': '2026-10-25 immutable strategy snapshot', 'sha256': hashlib.sha256(raw).hexdigest()})
    capsule['current_acceptance'] = {'path': acceptance_path, 'case_ids': cases, 'status': 'not_run'}
    for case in cases:
        assert acceptance[case]['status'] == 'not_run'
    capsule['local_fixture_checks'] = ['phase-a/tools/verify_sources.py', 'phase-a/test/policies.test.mjs']
    capsule['acceptance_boundary'] = 'Local source/value fixtures only; corresponding production acceptance cases remain not_run'

community_capsule = next(x for x in capsules if x['policy'] == 'community')
community_capsule['supersession_records'] = []
for description, source_path, user_id in [
    ('Independent qualifying routes; no requirement to excel at all routes', 'prior-artifacts/bloom-product-direction-2026-10-21/RANKS-BLOOMS-X.md', 'L6759'),
    ('Permanent League 1 Diamond; retain distinct cash-PnL leagues', 'prior-artifacts/bloom-product-direction-2026-10-21/MONTHLY-PNL-LEAGUES-DIRECTION.md', 'L8943'),
    ('Highest independent route; no pooling partial route totals', 'prior-artifacts/bloom-trading-achievements-2026-10-23/PROPOSAL.md', 'L14363'),
    ('Retained valid milestones and separate live/paper mapping; original numerical table', 'prior-artifacts/bloom-achievement-thresholds-2026-10-23/PROPOSAL.md', 'L14428'),
]:
    record = {
        'effect': description, 'source_path': source_path, 'source_sha256': hashlib.sha256(history.read(source_path)).hexdigest(),
        'approval': user_id, 'approval_sha256': messages[user_id]['sha256'],
        'rule': 'Explicit reviewed provenance mapping; never infer the approved proposal from adjacency',
    }
    if user_id == 'L8943':
        assert '"answer":"Net cash profit"' in messages['L8943']['text']
        assert '"answer":"Permanent Diamond qualification"' in messages['L8943']['text']
        assert messages['L8916']['role'] == 'user' and 'league' in messages['L8916']['text'].lower()
        record.update({
            'decision_type': 'self_contained_question_answer',
            'question_answer_message': 'L8943', 'question_answer_sha256': messages['L8943']['sha256'],
            'owner_context_message': 'L8916', 'owner_context_sha256': messages['L8916']['sha256'],
            'context_rule': 'L8943 contains both exact questions and selected answers; L8916 supplies the owner-origin league direction. L8909 is unrelated tournament scope, not this proposal.',
        })
    else:
        proposal = {'L6759': 'L6752', 'L14363': 'L14356', 'L14428': 'L14421'}[user_id]
        record.update({'decision_type': 'explicit_proposal_approval', 'proposal': proposal, 'proposal_sha256': messages[proposal]['sha256']})
    community_capsule['supersession_records'].append(record)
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
