"""Validate the one acceptance matrix; no state writes or operational authority."""
import re

STATES={'Verified','Partially Verified','Blocked','Failed','Not Started'}
VERDICTS={'FULLY VERIFIED AND OPERATIONAL','PARTIALLY OPERATIONAL — SPECIFIC BLOCKERS REMAIN','NOT READY — MATERIAL FAILURES REMAIN'}
# Original capacity wording explicitly superseded by the owner-approved13worker amendment.
SUPERSEDED_CAPACITY={'COMP-S14-L0291','COMP-S17-L0362','COMP-S23-L0475'}

def validate_master_matrix(matrix,source):
    expected={}
    for n,line in enumerate(source.decode().splitlines(),1):
        stage=re.fullmatch(r'\*\*Stage (\d) acceptance:\*\* (.+)',line)
        if line.startswith('- [ ] '):expected[f'MASTER-L{n:04}']=(line[6:],'checkbox',None)
        elif stage:expected[f'MASTER-L{n:04}']=(stage[2],'stage_acceptance',int(stage[1]))
    requirements=matrix['requirements']
    ids=[row['requirement_id'] for row in requirements]
    assert all(isinstance(key,str) and key for key in ids) and len(ids)==len(set(ids)), 'Duplicate or invalid acceptance requirement ID'
    rows={row['requirement_id']:row for row in requirements if row['requirement_id'].startswith('MASTER-')}
    assert set(rows)==set(expected), 'Master acceptance coverage mismatch'
    for key,(text,kind,stage) in expected.items():
        row=rows[key]
        assert row['required_outcome']==text, 'Master requirement text mismatch'
        assert row['status'] in STATES, 'Invalid acceptance status'
        assert row.get('item_kind','checkbox')==kind, 'Master item kind mismatch'
        if stage is not None:assert row['stage']==stage, 'Stage acceptance source mismatch'
        assert isinstance(row['evidence_refs'],list) and row['evidence_refs'], 'Missing acceptance evidence'
        assert all(ref in matrix['evidence_catalog'] for ref in row['evidence_refs']), 'Unknown acceptance evidence reference'
        assert all(isinstance(row.get(field),str) and row[field].strip() for field in ['what_was_actually_tested','remaining_work','next_safe_action']), 'Incomplete per-item assessment'
        assert type(row['owner_authorization_required']) is bool, 'Owner gate must be explicit'
    assert matrix['verdict'] in VERDICTS and type(matrix['v2_active']) is bool, 'Invalid readiness verdict'
    if matrix['verdict']=='FULLY VERIFIED AND OPERATIONAL':
        assert matrix['v2_active'] is True, 'Full operation requires an actual activation state'
        assert all(row['status']=='Verified' for row in requirements if row['requirement_id'] not in SUPERSEDED_CAPACITY), 'Incomplete mandatory requirement cannot claim full operation'
    return {'checkboxes':sum(kind=='checkbox' for _,kind,_ in expected.values()),'stage_acceptances':sum(kind=='stage_acceptance' for _,kind,_ in expected.values()),'unique_requirement_ids':len(ids)}
