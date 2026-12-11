"""Materialized copy of the executed inline actual-file corruption control."""
from pathlib import Path
import json, subprocess, hashlib, datetime, sys
root = Path(sys.argv[1])
out = Path(sys.argv[2])
receipt = json.loads((root / 'docs/bark/workstreams/2026-10-26-ps10/pending-creator-support/SOURCE-INTEGRATION.json').read_text())
paths = ['phase-a/launchpad/overnight/interface/app.js', 'phase-a/launchpad/overnight/interface/support-ui.js', 'phase-a/launchpad/overnight/interface/support-draft.mjs', receipt['preserved'][0]['path'], 'docs/bark/workstreams/2026-10-26-ps10/pending-creator-support/SOURCE-INTEGRATION.json']
results = []
for p in paths:
    f = root / p
    original = f.read_bytes()
    try:
        f.write_bytes(original + b'\n ')
        r = subprocess.run(['node', 'phase-a/launchpad/overnight/interface/pending-support-source-check.mjs'], cwd=root, text=True, capture_output=True)
        assert r.returncode != 0, p
        results.append({'path': p, 'rejected': True, 'exitCode': r.returncode, 'diagnosticSha256': hashlib.sha256(r.stderr.encode()).hexdigest()})
    finally:
        f.write_bytes(original)
r = subprocess.run(['node', 'phase-a/launchpad/overnight/interface/pending-support-source-check.mjs'], cwd=root, text=True, capture_output=True)
assert r.returncode == 0, r.stderr
(out / 'SOURCE-RESULTS.json').write_text(r.stdout)
(out / 'SOURCE-NEGATIVES.json').write_text(json.dumps({'status': 'PASS', 'actualCurrentFileCorruptions': results, 'restoredCheckerPass': True, 'finishedUtc': datetime.datetime.now(datetime.timezone.utc).isoformat()}, indent=2) + '\n')
print(json.dumps({'actualFileCorruptionsRejected': len(results), 'restoredPass': True}))
