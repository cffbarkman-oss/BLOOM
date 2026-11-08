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
from bark_source_catalog import verify_supplement
expected.update(verify_supplement(DOC, expected, '69e47890b7b0e9eb28674ae7eaef3e4fe49d6ca1e2491a722a4f1f8791edb15d'))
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
# Preserve earlier decisions exactly; append later original owner approvals.
assert len(workflow_ids)==29 and len(set(workflow_ids))==29 and set(workflow_ids)=={f'V2-{i:02}' for i in range(1,30)}, 'Workflow decision coverage failure'
assert hashlib.sha256(json.dumps(workflow['decisions'][:28],sort_keys=True,separators=(',',':')).encode()).hexdigest()=='6bd217a14a2de66152063eb4ba9a5690a2a141038a74e2f6df1c04eb8914829d', 'Earlier28workflow decisions changed'
master_adoption=workflow['decisions'][28]
assert master_adoption['id']=='V2-29' and master_adoption['source']=='sources/OWNER-MASTER-ACCEPTANCE-ADOPTION.json'
adoption_raw=(DOC/master_adoption['source']).read_bytes()
assert hashlib.sha256(adoption_raw).hexdigest()=='b51c89e42b42a7ec074d8f5f385bd681c0a7adbddc17c63e1d02e4416677e459', 'Original master adoption source changed'
adoption=json.loads(adoption_raw)
assert adoption['role']=='user' and adoption['attachment_preserved_path']=='sources/OWNER-MASTER-ACCEPTANCE-CHECKLIST.txt'
master_raw=(DOC/adoption['attachment_preserved_path']).read_bytes()
assert hashlib.sha256(master_raw).hexdigest()==adoption['attachment_sha256']=='85008417811e6d056fe804ade06584332f324271ea9075851876e2669e724af2', 'Original master checklist changed'
matrix=json.loads((DOC/'FINAL-ACCEPTANCE-REGISTER.json').read_text())
from bark_acceptance import validate_master_matrix
matrix_counts=validate_master_matrix(matrix,master_raw)
assert matrix_counts=={'checkboxes':557,'stage_acceptances':10,'unique_requirement_ids':1510}, 'Master/prior requirement coverage failure'
legacy_raw=(DOC/'evidence/master-checklist-reconciliation/BEFORE-FINAL-ACCEPTANCE-REGISTER.json').read_bytes()
assert hashlib.sha256(legacy_raw).hexdigest()=='a1843f6a5e319998198818a7bd75f7c9399452e2e2bb78871dd0a3316f66dfb0', 'Original prior acceptance register changed'
original_clauses={row['requirement_id']:(row['required_outcome'],row['source']) for row in json.loads(legacy_raw)['requirements']}
current_clauses={row['requirement_id']:(row['required_outcome'],row['source']) for row in matrix['requirements'] if not row['requirement_id'].startswith('MASTER-')}
assert len(original_clauses)==943 and current_clauses==original_clauses, 'Earlier nonconflicting source clauses lost or rewritten'
for evidence in matrix['evidence_catalog'].values():
    evidence_path=(DOC/evidence['path']).resolve()
    assert evidence_path.is_relative_to(DOC.resolve()) and evidence_path.is_file(), 'Acceptance evidence outside approved documentation'
    raw=evidence_path.read_bytes()
    assert len(raw)==evidence['bytes'] and hashlib.sha256(raw).hexdigest()==evidence['sha256'], 'Acceptance evidence hash mismatch: '+evidence['path']
assert hashlib.sha256(json.dumps(workflow['decisions'][:14],sort_keys=True,separators=(',',':')).encode()).hexdigest()=='d8e8a874d03217622e2bd918c6735c79a50a3a861979b9fee9a68e0b7a5a8b77', 'Initial workflow decisions changed'
later_sources={
    'V2-15':'GROK-ACCOUNT-REPLACEMENT-OWNER-APPROVAL.json',
    'V2-16':'GROK-DUMMY-PILOT-OWNER-APPROVAL.json',
    'V2-17':'GROK-DUMMY-LAUNCHER-OWNER-APPROVAL.json',
    'V2-18':'GROK-CORE-READ-RESEARCH-WRITE-OWNER-DECISION.json',
}
for d in workflow['decisions'][14:18]:
    source,separator,message=d['source'].partition('#')
    assert separator and source=='sources/'+later_sources[d['id']], 'Wrong later owner source'
    records=json.loads((DOC/source).read_text())['records']
    assert any(r['message_id']==message and r['role']=='user' for r in records), 'Missing exact owner message provenance'
assert 'five coding slots' in next(d for d in workflow['decisions'] if d['id']=='V2-09')['decision']
final_sources={
    'OWNER-FINAL-COMPLETION-MANDATE.txt':'ded693ded26f1528c6eeb6b40c7617c454623747e63135eda4fd99fb7db16138',
    'OWNER-FINAL-CONTROL-AMENDMENT.txt':'3ddf52c269947bcb7501ca219a9c30d26f55a26736a615b52f6b24657b93f3db',
    'OWNER-FINAL-AMENDMENTS-MESSAGE.json':'5164efbea5b0fd4f33d8f9ebe343c794e376c2d539f8d5d44c252b89bc62c5ac',
    'OWNER-FINAL-ARCHITECTURAL-AMENDMENT.txt':'8632f07286800e08a73b98c67889d671edfd22b07e6537f29da86738a83aad76',
}
for name,sha in final_sources.items():
    assert hashlib.sha256((DOC/'sources'/name).read_bytes()).hexdigest()==sha, 'Final owner source changed'
message=json.loads((DOC/'sources/OWNER-FINAL-AMENDMENTS-MESSAGE.json').read_text())
assert message['role']=='user' and message['message_id']=='msg_01a18848-59a8-7ba2-bec5-cda239b3cb9d'
assert '# BARK WORKFLOW V2 — FINAL ARCHITECTURAL AMENDMENT' in message['text']
for d in workflow['decisions'][18:24]:
    assert (DOC/d['source']).is_file() and d['owner_message']['owner_message_id']==message['message_id'], 'Final amendment provenance missing'
figma=workflow['decisions'][24]
assert figma['id']=='V2-25' and figma['source']=='sources/OWNER-FIGMA-MCP-ACCESS-APPROVAL.json'
assert hashlib.sha256((DOC/figma['source']).read_bytes()).hexdigest()=='830500ab9d546db0c50d1250b771230ef42bf6ec0bc9cfef845461f7a442b940', 'Original Figma consent source changed'
figma_source=json.loads((DOC/figma['source']).read_text())
figma_owner=next(r for r in figma_source['records'] if r['message_id']=='msg_01a188d9-7e3c-7942-98f0-86c708684ae1')
assert figma_owner['role']=='user' and figma['owner_message']['owner_message_id']==figma_owner['message_id']
assert 'call_3f912c46b0634a7fadd556903ccda127' in figma_owner['text'] and 'done, i did it in safari, can you verify' in figma_owner['text']
assert hashlib.sha256(json.dumps(workflow['decisions'][:25],sort_keys=True,separators=(',',':')).encode()).hexdigest()=='2748bc0dce604b0fe5dd048b9060ebcaf48ba14f33d972f25815835f5942000b', 'Earlier25workflow decisions changed'
app_decision=workflow['decisions'][25]
assert app_decision['id']=='V2-26' and app_decision['source']=='sources/OWNER-CONTROL-APP-AND-PROMPTS-APPROVAL.json'
assert hashlib.sha256((DOC/app_decision['source']).read_bytes()).hexdigest()=='53c187560c189bd6bbac31fb6252cff5b14963c30480bdbfd21e6e5cf22aa4b1', 'Original CONTROL App approval source changed'
app_source=json.loads((DOC/app_decision['source']).read_text())
assert app_source['message']['type']=='userMessage' and app_source['message']['id']==app_decision['owner_message']['owner_message_id']
app_text=app_source['message']['content'][0]['text']
assert app_text.startswith('<send_user_message_question_reply>\n') and app_text.rstrip().endswith('</send_user_message_question_reply>')
app_answers=json.loads(app_text.split('\n',1)[1].rsplit('</send_user_message_question_reply>',1)[0])
assert any('call_ca16f4d891704a898e575fa2d730e444' in row['questionItemId'] and row['answer']=='Approve the scoped CONTROL App setup' for row in app_answers)
assert any('call_ee69283ba16e4579a508a862a0db1ed8' in row['questionItemId'] and row['answer']=='Authorize this planning-only message' for row in app_answers)
assert hashlib.sha256(json.dumps(workflow['decisions'][:26],sort_keys=True,separators=(',',':')).encode()).hexdigest()=='f52bcfaa50a9b050a8ee7243f0b8517f1e881d15e9b074eb8459e245dcf144e4', 'Earlier26workflow decisions changed'
owner_source='sources/OWNER-LOW-RISK-AND-BOUNDED-DESIGN-APPROVAL.json'
assert hashlib.sha256((DOC/owner_source).read_bytes()).hexdigest()=='db659a06037ed5bcd76eec88d5eef88af6e2883b73fa89358b0704a714340344', 'Original LOWrisk/design approval changed'
owner=json.loads((DOC/owner_source).read_text())
assert owner['turn']['id']=='01a18cb0-9b02-7e21-85d0-5a7fce689458' and len(owner['messages'])==1
owner_message=owner['messages'][0]
assert owner_message['type']=='userMessage' and owner_message['id']=='01a18cb0-a12d-72d2-b1b7-0cbcb55e222d'
owner_text=owner_message['content'][0]['text']
owner_answers=json.loads(owner_text.split('\n',1)[1].rsplit('</send_user_message_question_reply>',1)[0])
for decision,question,answer in [('V2-27','call_2b1f105b93024e169168c4ebb5e0aa6f','Keep the main pilot LOW risk'),('V2-28','call_09ed37e145e54cc28eaa60b90c9396e0','Approve the bounded design scope')]:
    row=next(d for d in workflow['decisions'] if d['id']==decision)
    assert row['source']==owner_source and row['owner_message']['owner_message_id']==owner_message['id']
    assert any(question in a['questionItemId'] and a['answer']==answer for a in owner_answers), 'Missing exact owner decision'
baseline=json.loads((DOC/'design-pilot/APPROVED-BASELINE-v1.json').read_text())
assert baseline['status']=='OWNER_APPROVED_DESIGN_ONLY' and baseline['owner_decision']=='V2-28' and baseline['approved_deltas']==['D1','D2','D3','D4','D5']
assert baseline['implementation_assigned'] is False and baseline['merged'] is False and baseline['V2_active'] is False
for row in baseline['files']:
    raw=(DOC/row['path']).read_bytes()
    assert len(raw)==row['bytes'] and hashlib.sha256(raw).hexdigest()==row['sha256'], 'Approved design source changed: '+row['path']
assert hashlib.sha256((DOC/'requests/DESIGN-PILOT-APPROVAL-SCOPE.txt').read_bytes()).hexdigest()=='ed1df4ea661a6e6c0fab048d0ce74d9abbd929519cd95f0c509022431e031135'
assert hashlib.sha256((DOC/'design-pilot/CREATOR-ROADMAP-PROPOSAL-SPEC.md').read_bytes()).hexdigest()=='08507d1206fc24ef033b7ee74445ec11ad25923ca7bf4cd811cd7ab913bad20c'
roster=json.loads((DOC/'WORKER-ROSTER.json').read_text())
assert roster['target_implementors']==13 and len(roster['workers'])==13
assert len({w['id'] for w in roster['workers']})==13
assert [w['model'] for w in roster['workers']].count('DeepSeek-V4.1-Flash-1017')==5
assert [w['model'] for w in roster['workers']].count('claude-sonnet-5-5')==6
review=(DOC/'REVIEW-PROTOCOL.md').read_text()
assert 'Rate each bug from 1 to 10 on how often it would happen and how bad it would be. If the two scores multiplied are below 5, just file it as an issue and leave the code alone.' in review
assert 'Do not design for rare or future cases nobody asked about.' in review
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
