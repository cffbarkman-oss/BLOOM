"""Read-only local hub receipt. Does not create, refresh or overwrite snapshots."""
from pathlib import Path
import hashlib
import json
import subprocess
import zipfile

repo = Path(__file__).resolve().parents[3]
docs = repo / 'docs/bark/phase-a/2026-10-25'
index = json.loads((docs / 'WORKING-HUB.json').read_text())
sha = lambda data: hashlib.sha256(data).hexdigest()
refs = {key: Path(value) for key, value in index['references'].items()}
assert Path(index['active_repository']).resolve() == repo
hub = Path(index['hub'])
assert (hub / 'repository').resolve() == repo
for name, path in refs.items():
    assert path.is_dir() and (hub / name).resolve() == path.resolve(), name
for overlay in index.get('owner_overlays', []):
    assert sha((repo/overlay['path']).read_bytes()) == overlay['sha256']
pointer = json.loads((repo / 'docs/bark/CURRENT-PLAN.json').read_text())
archives = [dict(path=pointer['archive'], sha256=pointer['archive_sha256'], manifest_sha256=pointer['manifest_sha256'], manifest_files=pointer['manifest_entries'], reference='production-plan', manifest='SHA256.json', prefix='bark-production-implementation-strategy-2026-10-25/')] + [dict(**item, reference='decision-history' if item['file'].startswith('decision') else 'paused-scaffold', manifest='MANIFEST.json', prefix='') for item in pointer['history_artifacts']]
verified = []
for entry in archives:
    archive = repo / entry['path']
    assert sha(archive.read_bytes()) == entry['sha256']
    with zipfile.ZipFile(archive) as z:
        raw = z.read(entry['prefix'] + entry['manifest'])
        assert sha(raw) == entry['manifest_sha256']
        assert (refs[entry['reference']] / entry['manifest']).read_bytes() == raw
        manifest = json.loads(raw)
        assert len(manifest) == entry['manifest_files']
        for name, digest in manifest.items():
            path = Path(name)
            assert not path.is_absolute() and '..' not in path.parts
            assert sha((refs[entry['reference']] / path).read_bytes()) == digest, name
    verified.append({'archive':archive.name,'sha256':entry['sha256'],'manifest_sha256':entry['manifest_sha256'],'extracted_files':len(manifest)})
attachment = refs['decision-history'] / 'OWNER-REQUEST.txt'
assert len(attachment.read_bytes().splitlines()) == 1053
assert sha(attachment.read_bytes()) == 'd7ff7979ac95d32d30f741fd8bab177e43549140edb786b041b1e84f2e26ea43'
messages = json.loads((refs['decision-history'] / 'conversation/MESSAGES.json').read_text())['messages']
for message in messages:
    assert sha(message['text'].encode()) == message['sha256']
assert len(messages) == 1623
assert sum(m['role']=='user' for m in messages) == 607
assert sum(m['role']=='user' and m['source_line']<15004 for m in messages) == 591
# Verify durable old decision text, current registers and experiment-pack access.
register = repo / 'docs/recovery/2026-10-19/07_PRODUCT_DECISIONS_FOR_OWNER.md'
assert 'D44' in register.read_text() and 'D01' in register.read_text()
decisions = json.loads((repo / 'docs/bark/production-plan/2026-10-25/DECISION-REGISTER-149.json').read_text())
assert len(decisions)==149 and {row['id'] for row in decisions}=={f'{i:03}' for i in range(1,150)}
clarifications = json.loads((refs['decision-history']/'prior-artifacts/bloom-owner-decisions-2026-10-24/CLARIFICATIONS.json').read_text())
assert {row['id'] for row in clarifications} == {f'C{i:02}' for i in range(1,12)}
current_request = index['continuation_owner_request']
assert sha((repo/current_request['path']).read_bytes()) == current_request['sha256']
closure = json.loads((refs['decision-history']/'prior-artifacts/bloom-product-plan-closure-2026-10-25/CLOSURE-REGISTER.json').read_text())
assert {row['id'] for row in closure} == {f'P{i:02}' for i in range(1,32)}
by_id = {message['id']:message for message in messages}
for key in ['L15204','L15323','L15901']:
    assert by_id[key]['role']=='user' and by_id[key]['text']
experiments = sorted(p.name for p in (refs['decision-history']/'prior-artifacts').iterdir() if any(word in p.name for word in ('model-', 'experiment', 'preflight', 'remaining-checks', 'service-evaluation')))
assert len(experiments) >= 6
original=Path(index['original_workspace']['path'])
head=subprocess.check_output(['git','-C',str(original),'rev-parse','HEAD'],text=True).strip()
assert head==index['original_workspace']['head']
assert not subprocess.check_output(['git','-C',str(original),'status','--porcelain'])
print(json.dumps({'status':'passed','reviewed_base':index['reviewed_base'],'hub':str(hub),'kind':index['kind'],'archives':verified,'owner_request':{'lines':1053,'sha256':sha(attachment.read_bytes()),'semantic_review':'32 sections acknowledged in START-RECEIPT.json; hash checks do not re-review all history'},'messages':1623,'user_messages':607,'pre_149_user_messages':591,'historical_D01_D44':'accessible; original snapshot retained','149_C_P':'149 +11 C +31 P records accessible; exact current capsules remain rule-specific','current_owner_request_sha256':current_request['sha256'],'experiment_groups':experiments,'original_workspace':'unchanged head and clean status','mac_access':'not available; owner-reported snapshot only','limits':'Not a self-contained backup, database backup, production acceptance or blanket historical approval'},indent=2))
