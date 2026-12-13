"""Data-only local knowledge projection. No workers, credentials, access or Git writes."""
from pathlib import Path
from datetime import datetime, timezone
from collections import Counter
import copy
import hashlib
import json
import os
import re
import stat

ROOT = Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h')
PHASE = ROOT / 'work/v2-local/control-capture/v2-completion-20261107'
DOCS = ROOT / 'work/migration/docs/bark/workflow-v2'
DEST = DOCS / 'evidence/v2-completion-20261107'
NAMES = ['CURRENT-STATE.json', 'MIGRATION-LEDGER.json',
         'FINAL-ACCEPTANCE-REGISTER.json', 'WORKER-ROSTER.json']

def sha(raw):
    return hashlib.sha256(raw).hexdigest()

def load(path):
    return json.loads(path.read_bytes())

def save(path, data):
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n')

def encoded(data):
    return (json.dumps(data, indent=2, ensure_ascii=False) + '\n').encode()

def atomic_status(path, data):
    temporary = path.with_name(path.name + '.next')
    with temporary.open('xb') as f:
        f.write(encoded(data)); f.flush(); os.fsync(f.fileno())
    os.replace(temporary, path)

def frozen_inputs():
    manifest = load(PHASE/'FROZEN-INPUTS.json')
    groups = {'codex-workers','claude-workers','worker-operations','old-writer-retirement','github-readback'}
    rows=manifest['files']
    expected={r['path'] for r in rows}
    actual={str(p.relative_to(PHASE)) for group in groups for p in (PHASE/group).rglob('*')
            if p.is_file() and '__pycache__' not in p.parts}
    assert len(rows)==len(expected) and actual==expected, 'Frozen preparation membership drift'
    for r in rows:
        p=PHASE/r['path']
        assert p.resolve()==p and p.is_file() and p.suffix in {'.json','.py','.txt','.md','.patch'}
        assert p.name not in {'.env','auth.json','credentials.json'}
        data=p.read_bytes()
        assert len(data)==r['bytes'] and sha(data)==r['sha256'], 'Frozen preparation bytes drift'
    return rows

def main():
    # All original observations are preserved before changing the current projection.
    assert not DEST.exists(), 'Existing projection: reconcile, never overwrite blindly'
    current_bytes = {n: (DOCS/n).read_bytes() for n in NAMES}
    documents = {n: json.loads(v) for n,v in current_bytes.items()}
    register = documents['FINAL-ACCEPTANCE-REGISTER.json']
    roster = documents['WORKER-ROSTER.json']
    assert len(register['requirements']) == 1510
    assert roster['target_implementors'] == 13 and len(roster['workers']) == 13
    assert not any(d.get('active', d.get('v2_active', False)) for d in documents.values())
    combined = load(PHASE/'worker-operations/FINAL-ALL13-STATIC-CHECK.json')
    assert combined['static_passes'] == 13 and combined['configured_slots'] == 13
    assert combined['dispatch_allowed'] is False and combined['provider_calls'] == 0
    assert all(r['current_hash_matches'] for r in combined['runtimes'])
    for runtime in combined['runtimes']:
        p=Path(runtime['path'])
        assert p.resolve()==p and sha(p.read_bytes())==runtime['sha256'], 'Current executable bytes drift'
    frozen=frozen_inputs()
    post = load(PHASE/'codex-workers/independent-review/POST-APPLY-REPORT.json')
    assert post['verdict'] == 'PASS_EXACT_FOUR_REVIEWED_CATALOG_ROLE_CORRECTIONS_APPLIED'
    slots = {r['slot']: r for r in combined['slots']}
    assert set(slots) == {r['id'] for r in roster['workers']}
    now = datetime.now(timezone.utc).isoformat()
    summary = {
        'observed_utc': now,
        'kind': 'VERIFIED_STATIC_SETUP_AND_REVIEWED_PREPARATION_ONLY',
        'owner_source': 'sources/OWNER-PRESERVED-EXPORT-CONTINUATION-20261107.txt',
        'configured_slots': 13, 'static_profiles_checked': 13,
        'complete_current_environment_qualifications': 0,
        'new_worker_sessions_dispatched': 0, 'proven_concurrent_model_workers': 0,
        'blocked_DeepSeek_slots': [f'working-{n}' for n in range(2,7)],
        'access_changed': False, 'credential_values_accessed': False,
        'real_model_provider_calls': 0, 'V2_active': False,
        'live_profile_changes': 'Exactly four reviewed catalogs: two role-name strings each; no access/auth/provider/model/security/mode changes.',
        'preservation': 'Continue from verified WORKING67180321 and actual SDK destination629959bf exports. Original chat UI is not mandatory. Current old-host shutdown/post-snapshot work remains unknown.',
        'retirement': 'Reviewed preparation only. Identify installation166980896 and clients before proposing exact access changes. Cursor176323579 is not proven old Codex route. No revocation/ruleset/host shutdown performed.',
        'permission_gate': 'Owner must approve ANY access change, including restrictions, revocations or credential-route adoption.',
        'worker_process_limit': 'Zero newly admitted workers is a dispatch-record fact, not proof that every local/cloud process is quiescent.',
        'publication_state': 'Local current knowledge/evidence update prepared; these new bytes have not been published to GitHub.',
        'historical_finite_credit': 'Task001 Sol and Task002 Sonnet accepted/merged finite lifecycles, original failures/Task002-only exception, earlier model/context probes and consumed operations retained; no replay or blanket qualification.',
        'runtime_limit': '13 static passes and matching executable hashes do not establish current authenticated model execution, runtime permissions, secure DeepSeek delivery, handoff/recovery qualification or parallel capacity.',
        'next_actions': [
            'Owner completes pending GitHub email identity check for read-only installation inspection; do not change access.',
            'Complete exact route/consumer/permission/rollback packet; ask owner before any access change.',
            'Complete dummy-only credential transport/OS qualification without replaying consumed operations; adopt real route only with owner approval.',
            'PROMPTS prepares current task/base/spec/dependency/sole reservation; owner manually dispatches actual progressive worker/parallel/recovery qualification.',
            'Review and preserve/publish current knowledge through the authorized CONTROL process; PR23 merge, postmerge checks, transfer and activation remain separately gated.'
        ],
        'per_slot': []
    }
    for worker in roster['workers']:
        r = slots[worker['id']]
        files = r['source_files']
        for info in files.values():
            p = Path(info['path'])
            assert not p.is_symlink() and sha(p.read_bytes()) == info['sha256']
        deepseek = worker['id'] in summary['blocked_DeepSeek_slots']
        observation = {
            'observed_utc': combined['utc'],
            'static_configuration': r['static_configuration'],
            'source_files': files, 'git_metadata': r['git_metadata'],
            'current_runtime_authentication_model_permissions': 'NOT_QUALIFIED_BY_STATIC_CHECK',
            'complete_current_environment_verified': False,
            'admission': 'BLOCKED_REAL_KEY_PENDING_SECRET_ROUTE_REPAIR' if deepseek else 'PREPARED_NOT_CURRENTLY_ADMITTED',
            'current_handoff_recovery_parallel_qualification': 'NOT_ESTABLISHED_BY_THIS_CHECK',
            'static_evidence': 'evidence/v2-completion-20261107/preparation/worker-operations/FINAL-ALL13-STATIC-CHECK.json',
            'historical_axes_rule': 'Existing readiness_axes and finite receipts retain their original observed scope; this separate current static observation does not refresh their runtime evidence.'
        }
        assert observation['static_configuration'] == 'VERIFIED_STATIC_ONLY'
        worker['current_static_setup_20261107'] = observation
        if deepseek:
            blocker = 'All five environment-based DeepSeek slots await qualified secret-delivery repair; the copied WORKING2 dummy parent-environment failure blocks real-key admission for this shared mechanism. This is not an individual production-key compromise finding.'
            if blocker not in worker['blockers']:
                worker['blockers'].append(blocker)
        summary['per_slot'].append({'id':worker['id'], 'name':worker['name'],
                                    'approved_model':worker['model'], **observation})
    assert all(not w['environment_verified'] and not w['active'] for w in roster['workers'])
    roster['latest_static_setup'] = {k:v for k,v in summary.items() if k != 'per_slot'}
    roster['updated_utc'] = now
    roster['current_reporting_rule'] += ' Current 7November static observations are separate per-slot records; all13 pass static checks, fiveDeepSeek slots remain blocked for real-key admission,0completecurrent environments/0newdispatches/0provenparallel; active count does not certify global process shutdown.'

    # Mirror only this phase's explicitly non-secret reviewed preparation artifacts.
    DEST.mkdir(parents=True)
    before = DEST/'before-local-projection'
    before.mkdir()
    for n, data in current_bytes.items():
        (before/n).write_bytes(data)
    copy_rows = []
    for r in frozen:
        rel=Path(r['path']); p=PHASE/rel
        target=DEST/'preparation'/rel
        target.parent.mkdir(parents=True, exist_ok=True)
        data=p.read_bytes()
        assert len(data)==r['bytes'] and sha(data)==r['sha256']
        target.write_bytes(data)
        assert target.read_bytes()==data
        copy_rows.append({'path':str(Path('preparation')/rel),'bytes':len(data),'sha256':sha(data)})
    resource = (PHASE/'HOST-RESOURCE-OBSERVATION.json').read_bytes()
    (DEST/'HOST-RESOURCE-OBSERVATION.json').write_bytes(resource)
    save(DEST/'SUMMARY.json', summary)
    save(DEST/'PREPARATION-FILES-MANIFEST.json', {'files':copy_rows,'file_count':len(copy_rows),'scope':'Exact local preparation bytes; no claim of runtime qualification or GitHub publication.'})
    ev = 'EV-THIRTEEN-STATIC-SETUP-AND-RETIREMENT-PREPARATION-20261107'
    data = (DEST/'SUMMARY.json').read_bytes()
    register['evidence_catalog'][ev] = {'path':'evidence/v2-completion-20261107/SUMMARY.json',
                                      'sha256':sha(data),'bytes':len(data),
                                      'verification':'13 individually pinned static profiles, four independently reviewed role fixes and reviewed retirement preparation. Runtime/access/model/activation claims explicitly excluded; detailed source/results in exact manifest.'}
    row_updates = {
        'MASTER-L0089': ('Partially Verified',
          'Verified old written freeze and restored exports retained. Read-only route inventory and independently reviewed retirement preparation now distinguish unknown installation166980896 from unrelated Cursor176323579. No technical access fence installed and no old-host quiescence inferred.',
          'Finish exact legacy route/client mapping, then independently review and obtain owner approval for any access difference and bounded qualification; reconcile uncertain/post-snapshot effects.'),
        'MASTER-L0488': ('Failed',
          'Original dummy parent-environment segregation failure retained. Supported native command-auth/FIFO compatibility and additive dummy-only source work remain finite preparation, not an adopted real-key route. No real credential accessed or provider call made.',
          'Complete independently qualified credential delivery and exact worker boundary before real-key admission. Ask owner before any authentication-route/access change.'),
        'MASTER-L0498': ('Blocked',
          'All five current DeepSeek profile/catalog/context pairs now pass read-only static checks. WORKING3–6 catalog role names corrected with exact independent byte/mode review. Completed matched benchmark/provider mapping evidence remains historical; no paid rerun or new provider call.',
          'Shared environment-secret mechanism still blocks real-key admission. Qualify secure route/current exact task/runtime, then individual context/handoff/recovery and provider/concurrency behavior through owner manual dispatch; do not equate static replication with complete environments.'),
        'MASTER-L0658': ('Blocked',
          'Owner approved continued construction from verified exports. Concrete retirement/R2 containment proposal reviewed as preparation only. No rule, credential, host, access or old entrypoint was changed. Missing chat UI is not mandatory; current old-host state remains unknown.',
          'Identify actual routes, preserve before-state/shared-client effects, get exact owner access approval, qualify technical exclusion and reconcile ownership/uncertain effects before any separately approved transfer.'),
        'MASTER-L0725': ('Blocked',
          '13 configured static slots are visible, with per-slot evidence and5DeepSeekblocked. Finite accepted Task001/Task002 integrations retained; no new worker dispatched. Host observation:8GiBRAM/8CPUcores. Proven simultaneous model-worker capacity remains0; actual current global process quiescence and provider costs are not inferred.',
          'Measure actual safe overlap, resource pressure, model/provider allowances and CONTROL queue throughput under genuine independent owner-dispatched tasks; keep costs/unknowns and zero-sample denominators explicit.'),
        'MASTER-L0817': ('Verified',
          'Narrow final-package reporting criterion: one canonical13-row roster now records independently checked source pins/static result and current readiness for every slot.13configured/static-checked;0fullyqualifiedcurrent environments;0newlyadmittedworkers;0provenconcurrent;5DeepSeekblocked. Historical finiteSol/Sonnet receipts are retained separately. This verifies the auditable roster/report, not worker operation or final package publication.',
          'Preserve/publish exact reviewed local report through authorized GitHub knowledge process. Complete runtime/permissions/credential/handoff/recovery/concurrency and remaining mandatory criteria separately; V2 remains inactive.')
    }
    changed=[]
    for row in register['requirements']:
        key=row['requirement_id']
        if key not in row_updates:
            continue
        old=copy.deepcopy(row)
        status,tested,remaining=row_updates[key]
        row.setdefault('prior_assessments',[]).append({k:v for k,v in old.items() if k!='prior_assessments'})
        row['status']=status
        row['what_was_actually_tested']=tested
        row['remaining_work']=remaining
        row['next_safe_action']=remaining
        row['assessment_utc']=now
        row['evidence_refs']=list(dict.fromkeys(row.get('evidence_refs',[])+[ev]))
        row['owner_authorization_required']=key in {'MASTER-L0089','MASTER-L0488','MASTER-L0498','MASTER-L0658'}
        changed.append({'id':key,'before_status':old['status'],'after_status':status})
    assert len(changed)==6
    original_register=json.loads(current_bytes['FINAL-ACCEPTANCE-REGISTER.json'])
    assert [(r['requirement_id'],r['required_outcome'],r['source']) for r in register['requirements']]==[(r['requirement_id'],r['required_outcome'],r['source']) for r in original_register['requirements']]
    master_raw=(DOCS/register['master_source']['path']).read_bytes()
    assert sha(master_raw)==register['master_source']['sha256']
    checkbox_ids={f'MASTER-L{line:04d}' for line,text in enumerate(master_raw.decode().splitlines(),1)
                  if re.match(r'^\s*- \[[ xX]\]',text)}
    master_rows={r['requirement_id']:r for r in register['requirements'] if r['requirement_id'].startswith('MASTER-')}
    stage_clause_ids=set(master_rows)-checkbox_ids
    assert len(checkbox_ids)==register['master_source']['checkbox_count']==557
    assert len(stage_clause_ids)==register['stage_acceptance_rows']==10
    assert checkbox_ids<=set(master_rows)
    counts=Counter(master_rows[key]['status'] for key in checkbox_ids)
    stage_counts=Counter(master_rows[key]['status'] for key in stage_clause_ids)
    assert sum(counts.values())==557
    assert counts==Counter({'Verified':309,'Partially Verified':184,'Blocked':57,'Failed':3,'Not Started':4})
    register['master_summary']=dict(counts)
    register['count_semantics_20261107']={'master_summary':'557 source checkbox clauses only; source-matched by exact line ID, not every MASTER prefix.',
                                       'additional_stage_acceptance_clauses':10,
                                       'additional_stage_clause_ids':sorted(stage_clause_ids),
                                       'additional_stage_clause_summary':dict(stage_counts),
                                       'total_master_source_rows':567,'all_requirements':1510}
    register['latest_preserved_export_continuation_and_worker_setup']=summary
    register['updated_utc']=now
    assert register['stage_status']==original_register['stage_status']
    assert register['verdict']=='NOT READY — MATERIAL FAILURES REMAIN' and register['v2_active'] is False
    update_text=('Continued construction from verified exports is owner-authorized; original chat UI recovery is not mandatory. All13existing static setups now pass read-only checks and fourrole-only catalog fixes are independently verified. No fullcurrent environment/parallel qualification, provider call, credential/access change, technical oldwriter fence, new task, PR23merge, CONTROLtransfer or V2activation occurred. New retirement/auth source work is preparation only; owner must approve ANY access change. PR23 remains open/Ready/unmerged at66c74986; basec244949c/maina1eb2d0 unchanged by fresh readback. Only narrow13-row roster-report criterionMASTER-L0817 is nowVerified; other1510row identities, stages, task statuses and threecredentialfailures retained. New local knowledge bytes are not yet published to GitHub.')
    for n,d in documents.items():
        if n=='WORKER-ROSTER.json':
            continue
        d['latest_preserved_export_continuation_and_worker_setup']=summary
        d['current_status_precedence']=update_text
        d['updated_utc']=now
    documents['CURRENT-STATE.json']['current_facts']['worker_static_setup']='13/13 existing static profiles checked;4role-onlycatalog fixes independently verified.0completecurrent environments/0newdispatches/0provenconcurrent.5DeepSeekblocked for real-key admission.'
    documents['MIGRATION-LEDGER.json']['completed'].append('7November owner-authorized continued construction from restored exports;13existing static profiles checked,4catalog role-only fixes independently applied/verified, owner operations runbook/read-only checker and reviewed unapplied old-writer retirement packet prepared. No access/provider/worker/merge/activation change.')
    frozen_inputs()  # No source membership/byte drift during projection preparation.
    for n in NAMES:
        assert (DOCS/n).read_bytes()==current_bytes[n], 'Concurrent metadata drift; do not overwrite'
    # Stage and parse every complete candidate before replacing any current file.
    candidates={n:encoded(documents[n]) for n in NAMES}
    candidate_dir=DEST/'staged-canonical-candidates'
    candidate_dir.mkdir()
    for n,data in candidates.items():
        json.loads(data)
        with (candidate_dir/n).open('xb') as f:
            f.write(data); f.flush(); os.fsync(f.fileno())
    transaction={'utc':now,'state':'IN_PROGRESS','automatic_retry_allowed':False,
                 'limits':'Four file replacements are individually atomic, not one cross-file transaction. On interruption preserve before/candidates, compare exact hashes and reconcile manually. No dispatch/activation permitted.',
                 'files':[{'path':n,'before_sha256':sha(current_bytes[n]),'after_sha256':sha(candidates[n])} for n in NAMES],
                 'replaced':[],'V2_active':False}
    save(DEST/'CANDIDATE-HASH-MANIFEST.json',transaction)
    status_path=DEST/'PROJECTION-STATUS.json'
    atomic_status(status_path,transaction)
    try:
        # CURRENT-STATE is last: no current pointer announces a finished update early.
        for n in NAMES[1:]+NAMES[:1]:
            assert (DOCS/n).read_bytes()==current_bytes[n], 'Concurrent metadata drift before replacement'
            temporary=DOCS/('.'+n+'.worker-setup-20261107.next')
            with temporary.open('xb') as f:
                f.write(candidates[n]); f.flush(); os.fsync(f.fileno())
            assert stat.S_IMODE(temporary.stat().st_mode)==stat.S_IMODE((DOCS/n).stat().st_mode), 'Mode would change; stop without replacing'
            assert temporary.read_bytes()==candidates[n]
            os.replace(temporary,DOCS/n)
            assert (DOCS/n).read_bytes()==candidates[n]
            transaction['replaced'].append(n)
            atomic_status(status_path,transaction)
        transaction['state']='COMPLETE_EXACT_READBACK'
        atomic_status(status_path,transaction)
    except BaseException:
        transaction['state']='RECONCILIATION_REQUIRED_NO_AUTOMATIC_REPLAY'
        atomic_status(status_path,transaction)
        raise
    receipt={'utc':now,'data_only_local_projection':True,'rows':changed,'requirements':1510,'master_summary':dict(counts),'old_evidence_catalog_entries_retained':len(original_register['evidence_catalog']),'new_evidence_entries':1,'prepared_artifacts_mirrored':len(copy_rows),'files':[{'path':n,'before_sha256':sha(current_bytes[n]),'after_sha256':sha((DOCS/n).read_bytes())} for n in NAMES],'access_changed':False,'worker_or_provider_calls':0,'GitHub_writes':0,'V2_active':False,'original_roster_model_authority_and_readiness_axes_preserved':True,'independent_current_projection_review':'REQUIRED'}
    save(PHASE/'LOCAL-CANONICAL-UPDATE.json',receipt)
    print(json.dumps(receipt,indent=2))

if __name__=='__main__':
    main()
