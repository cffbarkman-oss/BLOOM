import sys, json, hashlib, shutil, tarfile, difflib, ast
from pathlib import Path
from datetime import datetime, timezone

OUT = Path(__file__).resolve().parent
MIG = Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/migration')
CTX = MIG/'docs/bark/workflow-v2'
PILOT = OUT.parent
WORKER = Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/task-worktrees/001')
PIN = '2484c04ebea55c0b8f8c5a7d5ee42b2bbf49ba966d84e3c4f8b39aacaa6576be'
BASE = '0c600fe8275746ec8fa4a39e33b9b3e128e74bcd'
PRIOR_HASH = '38ca71b387f486e941b6f9f1a259bb3f0bc2a3f5b080428132d69e0de400c403'
sys.path.insert(0,str(MIG/'scripts'))
import bark_handoff as h
import bark_review as br
assert h.digest((MIG/'scripts/bark_handoff.py').read_bytes()) == 'cee937adce56d8acf3acee75042ff9abc1eaac4b583d9dd9baf51a5beb3d9f0c'

def save(name, data):
    p=OUT/name;p.parent.mkdir(parents=True,exist_ok=True)
    p.write_text(json.dumps(data,indent=2,sort_keys=True)+'\n')

if __name__ == '__main__':
    context_files=['CURRENT-STATE.json','AUTHORITY.md','TASK-PROTOCOL.md','REVIEW-PROTOCOL.md',
        'tasks/CURRENT-TASK-EXPORT.json','tasks/issue-readbacks/ISSUE16-CORRECTED-READY-CONTROL-20261101.json',
        'pilots/SCORECARD-OWNER-REPORT-SPEC.md','sources/OWNER-MASTER-ACCEPTANCE-CHECKLIST.txt']
    for name in context_files:
        dest=OUT/'context'/name;dest.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(CTX/name,dest)
    prior_path=CTX/'evidence/task001-review-c86b277a3287/CONTROL-REVIEW.json'
    prior=prior_path.read_bytes();assert h.digest(prior)==PRIOR_HASH
    (OUT/'context/PRIOR-CONTROL-REVIEW.json').write_bytes(prior)
    br.validate(json.loads(prior))
    register=json.loads((CTX/'tasks/CURRENT-TASK-EXPORT.json').read_bytes())
    task=h.check_tasks(register)['001'];save('context/task.json',task)
    issue=json.loads((CTX/context_files[5]).read_bytes())
    issue_task=json.loads(issue['body'].split('```json\n')[1].split('\n```')[0])
    lifecycle={'status','integration_status'}
    assert {k:v for k,v in task.items() if k not in lifecycle}=={k:v for k,v in issue_task.items() if k not in lifecycle}
    assert task['status'] in {'Ready for CONTROL','CONTROL Review'}
    assert PIN in issue['body'] and task['handoff_reference']['manifest_sha256']==PIN
    assert (task['ownership_epoch'],task['assignment_revision'])==(1,3)
    assert task['scope']==['scripts/bark_scorecard.py','tests/test_bark_scorecard.py','docs/bark/workflow-v2/SCORECARD-REPORT.md']
    assert task['last_review_sha256']==PRIOR_HASH
    head=h.git(WORKER,'rev-parse','HEAD').decode().strip();assert head==BASE==task['base_commit']
    spec_raw=h.git(WORKER,'show',BASE+':'+task['specification']['path'])
    assert h.digest(spec_raw)==task['specification']['sha256']==h.digest((WORKER/task['specification']['path']).read_bytes())
    snapshot=PILOT/'submitted-2484c04ebea5/snapshot'
    data=h.validate_submission(snapshot,task,PIN,head)
    evidence=json.loads((snapshot.parent/'EVIDENCE.json').read_bytes())
    assert data['evidence']==evidence
    save('context/WORKER-EVIDENCE.json',evidence)
    evidence_records=[]
    # Read and preserve the exact files named by the worker; never invoke old helpers.
    evidence_base=Path(task['handoff_route']['staging'])
    assert str(evidence_base).startswith('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/state/pilots/001/submissions/')
    for p in sorted(evidence_base.iterdir()):
        if p.is_file() and not p.is_symlink():
            h.validate_file_name(p.name)
            raw=p.read_bytes();h.validate_file_bytes(p.name,raw)
            dest=OUT/'worker-evidence'/p.name;dest.parent.mkdir(exist_ok=True);dest.write_bytes(raw)
            evidence_records.append({'name':p.name,'sha256':h.digest(raw),'bytes':len(raw)})
    # capture() accepts submit-ready lifecycle states, not CONTROL Review.
    # The corrected canonical Issue is the same immutable assignment at Ready for CONTROL.
    capture=h.capture(WORKER,issue_task,OUT/'independent-capture',evidence)
    assert capture['files']==data['files'] and capture['changes']==data['changes']
    assert set(data['changes'])==set(task['scope'])
    h.restore(snapshot,OUT/'reconstructed')
    actual={str(p.relative_to(OUT/'reconstructed')) for p in (OUT/'reconstructed').rglob('*') if p.is_file() or p.is_symlink()}
    expected={r['path'] for r in data['files'] if r['type']!='deleted'}
    assert actual==expected
    assert all(h.file_record(OUT/'reconstructed',r['path'])[0]==r for r in data['files'])
    diff=h.git(WORKER,'-c','diff.external=','diff','--no-ext-diff','--no-textconv','--check')
    (OUT/'logs/git-diff-check.stdout').write_bytes(diff)
    old_snapshot=PILOT/'submitted-c86b277a3287/snapshot'
    old=h.verify(old_snapshot)
    assert h.digest((old_snapshot/'MANIFEST.json').read_bytes())=='c86b277a328766a9604e232f013ee5b7c86335e9e5eb8cf2796c2fd583765181'
    old_changes=[]
    for r in data['files']:
        oldr=next(x for x in old['files'] if x['path']==r['path'])
        if r!=oldr:old_changes.append(r['path'])
    assert set(old_changes)==set(task['scope'])
    with tarfile.open(old_snapshot/'files.tar.gz','r:gz') as arc:
        for name in task['scope']:
            raw=arc.extractfile(name).read();p=OUT/'revision2'/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(raw)
    for name in task['scope']:
        now=(OUT/'reconstructed'/name).read_text()
        if name not in {r['path'] for r in data['files'] if r['type']=='deleted'}:
            try:raw=h.git(WORKER,'show',BASE+':'+name)
            except ValueError:
                assert name=='docs/bark/workflow-v2/SCORECARD-REPORT.md';raw=b''
            p=OUT/'base'/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(raw)
        for label in ['base','revision2']:
            before=(OUT/label/name).read_text()
            dest=OUT/'logs'/(label+'-'+Path(name).name+'.diff')
            dest.write_text(''.join(difflib.unified_diff(before.splitlines(True),now.splitlines(True),fromfile=label+'/'+name,tofile='reconstructed/'+name)))
    source=(OUT/'reconstructed/scripts/bark_scorecard.py').read_text()
    source2=(OUT/'revision2/scripts/bark_scorecard.py').read_text()
    replacement="sorted(worker['cost_sources'],key=lambda source:json.dumps(source,sort_keys=True,ensure_ascii=True))"
    assert source2.replace("inert(worker['cost_sources'],missing=",'inert('+replacement+',missing=')==source
    base=(OUT/'base/scripts/bark_scorecard.py').read_text()
    def functions(text):
        return {n.name:ast.get_source_segment(text,n) for n in ast.parse(text).body if isinstance(n,ast.FunctionDef)}
    a,b=functions(base),functions(source)
    identical=[name for name in a if a[name]==b[name]]
    assert set(identical)=={'require','timestamp','seconds','measure'}
    result={'recorded_utc':datetime.now(timezone.utc).isoformat(),'manifest_sha256':PIN,
      'archive_sha256':data['archive_sha256'],'files':len(data['files']),'changes':data['changes'],
      'task_export_immutable_assignment_equals_corrected_issue':True,'lifecycle_differences':{k:{'export':task[k],'issue':issue_task[k]} for k in lifecycle if task[k]!=issue_task[k]},'validate_submission':True,'assigned_source_HEAD':head,
      'spec_base_and_live_verified':True,'prior_review_sha256':PRIOR_HASH,'prior_review_validate':True,
      'independent_capture_entire_records_equal':True,'independent_capture_changed_set_equal':True,
      'independent_manifest_sha256':h.digest((OUT/'independent-capture/MANIFEST.json').read_bytes()),
      'reconstruction_entire_bytes_types_modes_deletions_equal':True,'reconstruction_inventory_equal':True,
      'deleted_count':sum(r['type']=='deleted' for r in data['files']),
      'symlink_count':sum(r['type']=='symlink' for r in data['files']),
      'worker_evidence_records':evidence_records,'git_diff_check_exit':0,
      'revision2_changed_file_records':old_changes,'identical_base_functions':identical,
      'correction_implementation_delta':'Only cost_sources display uses sorted copy with canonical JSON key',
      'current_state_limit':'CURRENT-STATE includes historical revision2/undispatched fields; current exact export and corrected Issue agree on revision3 Ready for CONTROL.'}
    save('CAPTURE-RECONSTRUCTION.json',result)
    print(json.dumps(result,indent=2))
