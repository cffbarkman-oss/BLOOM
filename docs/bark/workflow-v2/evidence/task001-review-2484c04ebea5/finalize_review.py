import copy, json, os, platform, stat, subprocess, sys
from datetime import datetime, timezone
from pathlib import Path
from capture_review import OUT,MIG,CTX,PILOT,WORKER,PIN,BASE,PRIOR_HASH,h,br,save

prior_bytes=(OUT/'context/PRIOR-CONTROL-REVIEW.json').read_bytes()
assert h.digest(prior_bytes)==PRIOR_HASH
prior=br.validate(json.loads(prior_bytes))
captured=json.loads((OUT/'CAPTURE-RECONSTRUCTION.json').read_bytes())
actual_runs=json.loads((OUT/'ACTUAL-TEST-RUNS.json').read_bytes())
assert len(actual_runs)==30 and all(x['expected_exit_matches'] for x in actual_runs)
assert 'Ran 14 tests' in (OUT/'logs/focused-14.stderr').read_text()
assert 'Ran 8 tests' in (OUT/'logs/independent-8.stderr').read_text()
current_raw=(CTX/'tasks/CURRENT-TASK-EXPORT.json').read_bytes()
(OUT/'context/CURRENT-TASK-EXPORT-END.json').write_bytes(current_raw)
register=json.loads(current_raw);task=h.check_tasks(register)['001']
original_task=json.loads((OUT/'context/task.json').read_bytes())
assert task==original_task
assert h.check_tasks(register)['002']['status']=='Blocked'
data=h.validate_submission(PILOT/'submitted-2484c04ebea5/snapshot',task,PIN,BASE)
independent=h.verify(OUT/'independent-capture')
assert independent['files']==data['files'] and independent['changes']==data['changes']
assert all(h.file_record(OUT/'reconstructed',r['path'])[0]==r for r in data['files'])
assert all(h.file_record(WORKER,r['path'])[0]==r for r in data['files'])
expected={r['path'] for r in data['files'] if r['type']!='deleted'}
assert {str(p.relative_to(OUT/'reconstructed')) for p in (OUT/'reconstructed').rglob('*') if p.is_file() or p.is_symlink()}==expected
names={x.decode() for x in h.git(WORKER,'ls-files','-z').split(b'\0') if x}
names|={x.decode() for x in h.git(WORKER,'ls-files','--others','--exclude-standard','-z').split(b'\0') if x}
names|={x.decode() for x in h.git(WORKER,'ls-files','--others','--ignored','--exclude-standard','-z').split(b'\0') if x and h.covered(x.decode(),task['scope'])}
assert names=={r['path'] for r in data['files']}
git_env={'PATH':'/usr/bin:/bin','LANG':'C','LC_ALL':'C','GIT_CONFIG_GLOBAL':'/dev/null','GIT_CONFIG_SYSTEM':'/dev/null','GIT_CONFIG_NOSYSTEM':'1','GIT_NO_REPLACE_OBJECTS':'1'}
git_prefix=['/usr/bin/git','--no-replace-objects','--no-optional-locks','-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null','-C',str(WORKER)]
git_runs=[]
for label,args in [('head',['rev-parse','HEAD']),('diff-check',['diff','--no-ext-diff','--no-textconv','--check']),('status',['status','--short','--untracked-files=all'])]:
    cmd=git_prefix+args;p=subprocess.run(cmd,env=git_env,capture_output=True)
    (OUT/('logs/final-git-'+label+'.stdout')).write_bytes(p.stdout)
    (OUT/('logs/final-git-'+label+'.stderr')).write_bytes(p.stderr)
    git_runs.append({'command':cmd,'environment':git_env,'exit_code':p.returncode,'stdout':'logs/final-git-'+label+'.stdout','stderr':'logs/final-git-'+label+'.stderr'})
    assert p.returncode==0
    if label=='head':assert p.stdout.decode().strip()==BASE
assert all(not line.endswith((' ','\t')) for name in task['scope'] for line in (OUT/'reconstructed'/name).read_text().splitlines())
save('FINAL-INTEGRITY.json',{'submitted_external_pin_reverified':PIN,'independent_capture_verified':True,
    'worker_entire_records_and_inventory_unchanged':True,'reconstructed_entire_records_and_inventory_unchanged':True,
    'files':len(data['files']),'bytes_types_modes_deletions_verified':True,'task_export_end_exactly_matches_start':True,
    'task002_status':'Blocked; held, no work performed','git_runs':git_runs,
    'all_three_scoped_text_files_no_trailing_whitespace':True,'python_executable':sys.executable,
    'python_version':sys.version,'platform':platform.platform()})

findings=copy.deepcopy(prior['findings'])
f=findings[0];assert f['id']=='TASK001-F001'
f['disposition']='Fix accepted and verified'
f['decision']='Original score 5 warrants assessment; criterion 5 required the bounded correction. Independent exact revision3 source inspection and new tests verify a sorted presentation copy; measure/default JSON and original source data remain unchanged. Component correction accepted; integration, CI and human gates remain.'
f['verification_evidence']='logs/independent-8.stderr; tests/independent_checks.py:test_original_F001_reproduces_only_in_revision2 and test_1296_task_AND_sample_permutations_preserve_measure_and_multiplicity; logs/revision2-ordering-forward.md differs from reverse, logs/corrected-ordering-forward.md equals reverse; logs/strong-ordering-summary.json; logs/revision2-bark_scorecard.py.diff; CAPTURE-RECONSTRUCTION.json.'
f['history'].append({'status':'Fix accepted and verified','recorded_utc':datetime.now(timezone.utc).isoformat(),
    'changed_implementation':'Revision3 display-only sorted copy; manifest '+PIN,
    'new_evidence':f['verification_evidence']})
assert findings[1]==prior['findings'][1]
validation=json.loads((OUT/'logs/validation-summary.json').read_bytes())
criteria=[
 {'number':1,'requirement':'Default JSON behavior semantically unchanged; explicit Markdown categories correct','status':'PASS',
  'evidence':['CAPTURE-RECONSTRUCTION.json: original require/timestamp/seconds/measure source-identical','logs/base-bark_scorecard.py.diff','logs/focused-14.stderr: mixed-state and CLI tests','ACTUAL-TEST-RUNS.json: valid/empty base-revision2-corrected JSON equality'],
  'limitation':'F002 missing-cost JSON failure independently reproduced in pinned base, revision2 and revision3. Preserved by explicit specification, not a new regression or acceptance exception.'},
 {'number':2,'requirement':'Missing data explicit; no invented decisions or live-process implication','status':'PASS',
  'evidence':['reconstructed/scripts/bark_scorecard.py:inert and markdown_report','logs/focused-14.stderr: missing data/mixed states/empty fixtures','logs/independent-8.stderr: missing versus sourced zero','logs/cli-missing-cost-reconstructed-markdown.stdout'],
  'assessment':'Missing titles/reasons/decisions say not supplied; absent usage/actual costs unavailable. Supplied states/evidence are qualified claims; no fetch, process observation or throughput assertion.'},
 {'number':3,'requirement':'Merged & Verified retains merge-SHA/post-merge-evidence validation','status':'PASS',
  'evidence':['CAPTURE-RECONSTRUCTION.json: measure unchanged','logs/focused-14.stderr:test_missing_post_merge_proof_rejected and Markdown validation test','logs/validation-summary.json','tests/independent_checks.py:test_base_validation_equivalence_representative_invalid_exports'],
  'assessment':'Missing merge SHA or evidence rejected identically in pinned base, revision2, corrected measure and Markdown.'},
 {'number':4,'requirement':'Sourced account-charge arithmetic unchanged; list-price estimates never actual charges','status':'PASS',
  'evidence':['logs/strong-ordering-summary.json','logs/independent-8.stderr: timing/arithmetic and missing/zero cases','logs/validation-summary.json','ACTUAL-TEST-RUNS.json: invalid-list-price exits 1 in all sources/modes'],
  'assessment':'0.1+0.2=0.3; three charged tasks total0.6 with nine samples/six duplicate-source entries. No mutation/deduplication of measure cost sources. Sourced zero and absent cost remain distinct. Invalid/negative/nonfinite/unsourced/non-USD/list estimates retain rejection.'},
 {'number':5,'requirement':'Inert text including markup, HTML and newlines; deterministic ordering','status':'PASS',
  'evidence':['logs/focused-14.stderr','logs/independent-8.stderr','logs/adversarial-inert.md','logs/strong-ordering-summary.json','logs/corrected-ordering-forward.md','logs/corrected-ordering-reverse.md'],
  'assessment':'F001 independently reproduced in revision2 and resolved in revision3. 1,296 task AND sample permutations and 24 structured-source permutations give identical full Markdown. Duplicate sources retained. All supplied punctuation/non-ASCII encoded as numeric references; controls/newlines visibly escaped before encoding. One decode recovers literal text; entities are not recursively interpreted as markup. Fixed headings/sections cannot be forged by payloads.'},
 {'number':6,'requirement':'No input, task or repository mutation; no credential/network/model calls','status':'PASS',
  'evidence':['tests/independent_checks.py:mutation, measure preservation, no-I/O and import checks','logs/focused-14.stderr: CLI input preservation','FINAL-INTEGRITY.json','logs/base-bark_scorecard.py.diff'],
  'assessment':'Full source read shows local supplied-file read/stdout only in CLI; report and measure have no filesystem/network/model effects. Tests check input and precomputed measure deep equality, patched file-open denials, unchanged CLI fixtures, final entire source inventory/bytes/modes.'},
 {'number':7,'requirement':'Document invocation, provenance/coverage limits and fixture versus operational throughput','status':'PASS',
  'evidence':['reconstructed/docs/bark/workflow-v2/SCORECARD-REPORT.md','logs/revision2-SCORECARD-REPORT.md.diff'],
  'assessment':'All three CLI forms, input preparation, task categories/optional supplied fields, sample coverage, missing/zero costs, known JSON limitation, literal formatting, charge sorting/duplicates, no process or throughput proof, and remaining lifecycle gates accurately documented.'}
]
observations=[
 {'event':'Initial full task equality assertion failed before capture','evidence':'logs/capture-attempt1.json; logs/initial-task-comparison.json; logs/capture_review-attempt1.py','resolution':'Status and integration_status are permitted mutable lifecycle fields. Exact immutable Issue/export comparison passed, current validate_submission passed. Independent capture used unchanged canonical Issue assignment at Ready for CONTROL because utility capture does not admit CONTROL Review. No source correction.'},
 {'event':'Restricted profile denied listing v2-local parent','result':'No broader traversal attempted; only exact assigned paths used.'},
 {'event':'System shasum/Perl failed due denied libperl load','result':'Hash values independently computed using Python hashlib; exact expected pins verified.'},
 {'event':'Apple Python launcher xcrun cache warnings','evidence':'logs/capture-attempt2.stderr; logs/check-runner-attempt1.stderr','result':'Preserved sandbox denials; actual capture/tests completed exit0. No permissions expanded.'},
 {'event':'Capture summary current_state_limit wording too narrow','result':'The summary says export/Issue agree on Ready for CONTROL. Exact lifecycle_differences in that same summary establish export CONTROL Review versus readback Ready for CONTROL; immutable assignment agrees. This report uses those exact fields, preserving the original record.'}
]
save('OPERATOR-OBSERVATIONS.json',observations)
record={
 'version':1,'verdict':'ACCEPT','component_accepted':True,'captured_and_reconstructed_accepted':True,
 'recorded_utc':datetime.now(timezone.utc).isoformat(),'task_id':'001','issue_url':task['issue_url'],
 'implementor':task['implementor'],'base_commit':BASE,'current_base_meaning':'Independently verified assigned source HEAD only; no claim about current GitHub main or PR18 integration compatibility.',
 'specification':task['specification'],'ownership_epoch':1,'assignment_revision':3,
 'handoff_sha256':PIN,'external_manifest_sha256':PIN,
 'external_pin_authority':{'source':'context/tasks/issue-readbacks/ISSUE16-CORRECTED-READY-CONTROL-20261101.json','owner_request_pin':PIN,'readback_sha256':h.digest((OUT/'context/tasks/issue-readbacks/ISSUE16-CORRECTED-READY-CONTROL-20261101.json').read_bytes()),'self_asserted_pin_only':False},
 'operation_id':'task-001-owner-scorecard-correction-20261101','reservation_status':task['reservation_status'],
 'manual_owner_dispatch':{'status':task['manual_owner_dispatch'],'observed_session_owner_operator_record':'01a198bb-3cac-7dc2-b75e-d977b58c0a85','reported_exit_code':0,'authority':'Owner manual dispatch statement and canonical corrected Issue16 readback; no launch performed by reviewer'},
 'source_scope':task['scope'],'risk':'LOW','risk_rationale':'Approved local supplied-export presentation only. Existing validation/account-charge calculations remain source-identical; no financial execution, task authority or additional external capability.',
 'control_reviewer':'BARK CONTROL, native gpt-6.1-sol High; independent finite restricted intake/review',
 'specialists':[],'specialist_selection':'LOW risk requires native CONTROL independent review, focused deterministic checks and later CI. No specialist delegation requested or required; no worker/chat dispatch performed.',
 'deterministic_evidence':['CAPTURE-RECONSTRUCTION.json','FINAL-INTEGRITY.json','ACTUAL-TEST-RUNS.json','logs/focused-14.stderr','logs/independent-8.stderr','logs/validation-summary.json','logs/strong-ordering-summary.json'],
 'assignment_binding':{'validate_submission':True,'current_export_revision':3,'epoch':1,'immutable_Issue_export_binding_equal':True,'lifecycle_differences':captured['lifecycle_differences'],'end_export_matches_start':True,'prior_review_sha256':PRIOR_HASH,'source_HEAD_and_tracked_spec_verified':True,'scope_exact':True,'task002_held':True},
 'capture_reconstruction':captured,
 'final_integrity':json.loads((OUT/'FINAL-INTEGRITY.json').read_bytes()),
 'capture_method':'Trusted pinned bark_handoff Python functions verify/validate_submission/capture/restore; full records and changed-file set compared. Read-only hardened Git at actual worker checkout; no reconstructed .git pointer needed or created.',
 'worker_evidence':{'preserved':'worker-evidence/ and context/WORKER-EVIDENCE.json','manifest_evidence_equals_supplied_EVIDENCE':True,'self_review_complete':True,'worker_tests_are_independent_acceptance':False,'reported_focused_tests':14,'limitations_preserved':data['evidence']['final_self_review']['limitations'],'complete_uncommitted_handoff':True},
 'actual_tests':{'runs':actual_runs,'focused_tests':14,'independent_tests':8,'independent_task_sample_permutations':1296,'structured_source_permutations':24,'CLI_process_cases':28,'validation_equivalence':validation,'all_expected_outcomes_verified':True,'expected_failure_count':sum(r['exit_code']!=0 for r in actual_runs),'execution_profile':'Exact existing restricted native profile, no escalation/dependencies/unrestricted host; temporary files only under NEW output/tmp.','git_checks':git_runs},
 'criteria':criteria,'findings':findings,
 'adjudication_rule':{'exact_frequency_severity_rule':br.BUG_SCORING,'no_speculation':br.NO_SPECULATION,'mandatory_override':'Mandatory security, authorization, accounting, settlement, asset integrity, financial loss, data loss and acceptance invariants cannot be waived by score. No new such violation found. F001 criterion5 failure now verified corrected; F002 ordinary pre-existing availability issue stays separately scope-deferred.','scores_preserved':True},
 'acceptance_exceptions':[],
 'prior_review':{'source':'context/PRIOR-CONTROL-REVIEW.json','sha256':PRIOR_HASH,'prior_verdict':'NEEDS_CORRECTION','original_bytes_preserved':True,'prior_finding_evidence_relative_paths':'Refer to preserved prior full review directory '+str(CTX/'evidence/task001-review-c86b277a3287'),'stable_finding_IDs_fingerprints_and_history_prefix_preserved':True},
 'observations':observations,
 'limits':['Component acceptance only; not final migration/master-checklist or operational acceptance.','No new GitHub/network readback; canonical Issue readback is the owner-supplied authoritative external record.','Historical CURRENT-STATE dispatch/source-freshness fields are not current launch evidence; current task export and corrected Issue bind revision3.','No independent runtime model/profile introspection; native role/profile from imposed environment and owner/operator records. Worker claims remain evidence only.','No rendered-browser Markdown test; inertness established by complete source review, entity/control/newline structure and adversarial text checks.','F002 remains independently reproduced pre-existing default JSON serialization limitation under explicit preservation scope.','Prior original/revision2 source, all old records, submitted package and worker source preserved.','No source edits, Git mutations, protected index/App access, installations, worker launches, messages, publication or V2 activation.'],
 'remaining_gates':['Explicit requalification of integration onto approved PR18 cbcd89ae81b7a005be14597c9176480e18cfa838 through separately reviewed typed publication route.','Exact integration commit and required CI.','Genuinely independent human approval on exact integration head.','Separately authorized merge and post-merge source/test/task verification.','Full master checklist and effective cutover remain separate; Task002 held.'],
 'stop_after_report':True,'global_V2_active':False
}
br.validate(record)
ready=br.integration_ready(record,task,PIN,prior_bytes)
assert ready and all(c['status']=='PASS' for c in criteria)
record['review_validity']={'bark_review_validate':True,'integration_ready_with_current_revision3_new_handoff_exact_prior_bytes':ready,
    'meaning':'Resolved finding and exact task/handoff/history checker only; does not authorize integration or prove CI/human/merge gates.',
    'prior_exact_sha256':PRIOR_HASH,'bark_review_sha256':h.digest((MIG/'scripts/bark_review.py').read_bytes())}
catalog=[]
for top in ['context','logs','tests','worker-evidence']:
    for p in sorted((OUT/top).rglob('*')):
        if p.is_file():catalog.append({'path':str(p.relative_to(OUT)),'sha256':h.digest(p.read_bytes()),'bytes':p.stat().st_size,'mode':stat.S_IMODE(p.stat().st_mode)})
for name in ['capture_review.py','run_checks.py','finalize_review.py','CAPTURE-RECONSTRUCTION.json','FINAL-INTEGRITY.json','ACTUAL-TEST-RUNS.json','OPERATOR-OBSERVATIONS.json']:
    p=OUT/name;catalog.append({'path':name,'sha256':h.digest(p.read_bytes()),'bytes':p.stat().st_size,'mode':stat.S_IMODE(p.stat().st_mode)})
record['artifact_catalog']=catalog
target=OUT/'CONTROL-REVIEW.json'
assert not target.exists()
save('CONTROL-REVIEW.json',record)
raw=target.read_bytes();saved=json.loads(raw)
br.validate(saved);assert br.integration_ready(saved,task,PIN,prior_bytes)
save('REVIEW-VALIDATION.json',{'record_valid':True,'resolved_findings_exact_current_binding':True,'component_accepted':True,'verdict':'ACCEPT','review_sha256':h.digest(raw),'prior_review_sha256':PRIOR_HASH,'global_V2_active':False})
print(json.dumps({'verdict':'ACCEPT','component_only':True,'report':str(target),'sha256':h.digest(raw),'focused_tests':14,'independent_tests':8,'task_sample_permutations':1296,'CLI_cases':28,'review_valid':True,'findings':{'TASK001-F001':'Fix accepted and verified','TASK001-F002':'Deferred to backlog'},'global_V2_active':False},indent=2))
