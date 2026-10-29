"""Validate migration source integrity, explicit approval coverage and secret patterns."""
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT=Path(__file__).resolve().parents[1]
DOC=ROOT/'docs/bark/workflow-v2'
manifest=json.loads((DOC/'SOURCE-MANIFEST.json').read_text())
expected=set()
for row in manifest['sources']:
    path=DOC/'sources'/row['path']
    assert row['path'] not in expected, 'Duplicate source manifest entry'
    expected.add(row['path']);raw=path.read_bytes()
    assert len(raw)==row['bytes'] and hashlib.sha256(raw).hexdigest()==row['sha256'], 'Source hash mismatch: '+row['path']
assert expected=={p.name for p in (DOC/'sources').iterdir() if p.is_file()}, 'Unindexed historical source'

decisions=json.loads((ROOT/'docs/bark/knowledge/OWNER-DECISIONS-149.json').read_text())
items=[item for group in decisions['groups'] for item in group['decisions']]
ids=[item['id'] for item in items]
assert len(ids)==149 and len(set(ids))==149 and set(ids)=={f'{i:03}' for i in range(1,150)}, '149 decision coverage failure'
assert hashlib.sha256((ROOT/'docs/bark/knowledge/OWNER-DECISIONS-149.json').read_bytes()).hexdigest()=='9494626e1519b531aca3f155e5fd264ca9fdc65bda134e40eb3eb23f9b3e3e46', 'Original owner answers changed'
approvals=json.loads((ROOT/'docs/bark/knowledge/READINESS-APPROVALS.json').read_text())
assert len(approvals['approved_packages'])==31 and len(approvals['approved_cross_checks'])==6, 'Qualification approval coverage failure'
assert hashlib.sha256((ROOT/'docs/bark/knowledge/READINESS-APPROVALS.json').read_bytes()).hexdigest()=='adfbe3a38b98771dd3ff3d88014e93b7ce339e326f285e9c1a87fae89147ed19', 'Qualification approval source changed'
workflow=json.loads((DOC/'DECISION-REGISTER.json').read_text())
workflow_ids=[d['id'] for d in workflow['decisions']]
# Preserve the initial register exactly; append the four later owner approvals.
assert len(workflow_ids)==18 and len(set(workflow_ids))==18 and set(workflow_ids)=={f'V2-{i:02}' for i in range(1,19)}, 'Workflow decision coverage failure'
assert hashlib.sha256(json.dumps(workflow['decisions'][:14],sort_keys=True,separators=(',',':')).encode()).hexdigest()=='d8e8a874d03217622e2bd918c6735c79a50a3a861979b9fee9a68e0b7a5a8b77', 'Initial workflow decisions changed'
later_sources={
    'V2-15':'GROK-ACCOUNT-REPLACEMENT-OWNER-APPROVAL.json',
    'V2-16':'GROK-DUMMY-PILOT-OWNER-APPROVAL.json',
    'V2-17':'GROK-DUMMY-LAUNCHER-OWNER-APPROVAL.json',
    'V2-18':'GROK-CORE-READ-RESEARCH-WRITE-OWNER-DECISION.json',
}
for d in workflow['decisions'][14:]:
    source,separator,message=d['source'].partition('#')
    assert separator and source=='sources/'+later_sources[d['id']], 'Wrong later owner source'
    records=json.loads((DOC/source).read_text())['records']
    assert any(r['message_id']==message and r['role']=='user' for r in records), 'Missing exact owner message provenance'
assert 'five coding slots' in next(d for d in workflow['decisions'] if d['id']=='V2-09')['decision']
assert all(d['source'] and d['owner_authority'] and d['rationale'] and d['status'] for d in workflow['decisions'])

patterns=[rb'gh[pousr]_[A-Za-z0-9]{30,}',rb'github_pat_[A-Za-z0-9_]{30,}',rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----',rb'\bsk-[A-Za-z0-9_-]{32,}']
# Test fixtures construct example secrets in fragments; no real secret value is logged.
for parent in [DOC,ROOT/'docs/bark/knowledge']:
    for path in parent.rglob('*'):
        if path.is_file():
            raw=path.read_bytes()
            assert not any(re.search(p,raw) for p in patterns), 'Credential pattern in '+str(path.relative_to(ROOT))
print('PASS: source hashes, 149 exact owner answers, 31 packages, 6 cross-checks, workflow provenance and bounded credential scan')
print('Does not establish completeness of inaccessible chats, effective agent permissions, hosted branch enforcement, product acceptance or activation.')
