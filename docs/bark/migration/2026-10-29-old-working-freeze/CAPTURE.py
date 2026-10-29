#!/usr/bin/env python3
"""Bark freeze evidence only. No queue mutation or application imports."""
import pathlib,subprocess,json,hashlib,sqlite3,os,datetime,base64
R=pathlib.Path('/workspace/BARK-phase-a-2026-10-25');O=pathlib.Path(__file__).parent
def git(*args,cwd=R):return subprocess.check_output(['git','--no-optional-locks',*args],cwd=cwd)
def sha(b):return hashlib.sha256(b).hexdigest()
def record(path):
    p=R/path;b=p.read_bytes();return {'path':path,'bytes':len(b),'sha256':sha(b)}
def save(name,d):
    b=(json.dumps(d,indent=2,sort_keys=True)+'\n').encode();(O/name).write_bytes(b)
regs=[]
for path in ['docs/bark/phase-a/2026-10-25/TASK-REGISTER.json','docs/bark/phase-a/2026-10-25/overnight/2026-10-26/TASK-REGISTER.json','docs/bark/workstreams/2026-10-26-ps04/TASK-REGISTER.json','docs/bark/workstreams/2026-10-26-ps10/TASK-REGISTER.json']:
    p=R/path;d=json.loads(p.read_text());g=d.get('queue_guard',{});side=[]
    for f in sorted(p.parent.glob(p.name+'.guard*')):
        if f.is_file():
            x=record(str(f.relative_to(R)))
            if f.name.endswith('checkpoint.json'):
                env=json.loads(f.read_text());raw=base64.b64decode(env['bytes_base64'],validate=True);x['payload_sha256']=sha(raw);x['payload_matches_envelope']=sha(raw)==env['sha256'];x['payload_matches_register']=raw==p.read_bytes()
            side.append(x)
    regs.append({**record(path),'status':d.get('status',d.get('checkpoint_status')),'guard_revision':g.get('revision'),'operations':g.get('operations',{}),'runs':g.get('runs',{}),'sidecars':side,'pending_sidecar_exists':pathlib.Path(str(p)+'.guard-pending.json').exists()})
save('REGISTER-EPOCHS.json',regs)
work=[]
for block in git('worktree','list','--porcelain').decode().strip().split('\n\n'):
    row=dict(x.split(' ',1) if ' ' in x else (x,'') for x in block.splitlines());p=pathlib.Path(row['worktree']);gd=pathlib.Path(git('rev-parse','--absolute-git-dir',cwd=p).decode().strip());row['status_hex']=git('status','--porcelain=v1','-z','--untracked-files=all',cwd=p).hex();row['status_display']=git('status','--porcelain=v1',cwd=p).decode().splitlines();row['operation_markers']=[x for x in ['MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','rebase-apply','rebase-merge','sequencer','index.lock'] if (gd/x).exists()];work.append(row)
refs=git('for-each-ref','--format=%(refname) %(objectname) %(objecttype)').decode().splitlines()
proc=[]
for p in pathlib.Path('/proc').iterdir():
    if not p.name.isdigit():continue
    try:
        cwd=os.readlink(p/'cwd');name=(p/'comm').read_text().strip();exe=os.readlink(p/'exe');f=(p/'stat').read_text().rsplit(')',1)[1].split()
        if cwd.startswith('/workspace/BARK') or name in ['node','nodejs','claude','codex','chrome','chromium','bwrap']:
            proc.append({'pid':int(p.name),'name':name,'exe':exe,'cwd':cwd,'state':f[0],'start_ticks':f[19],'this_inspection_process':int(p.name) in [os.getpid(),os.getppid()]})
    except OSError:pass
save('HOST-OBSERVATIONS.json',{'observed_utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'processes':proc,'process_scope':'Bark workspace cwd plus potential worker executables; no command arguments/environment/auth inspected','source_HEAD':git('rev-parse','HEAD').decode().strip(),'source_branch':git('branch','--show-current').decode().strip(),'refs':refs,'stashes':git('stash','list','--format=%H %gd').decode().splitlines(),'worktrees':work,'runtime_diff_from_I11':git('diff','--name-only','a0bb766c','HEAD','--','phase-a/launchpad/overnight').decode().splitlines(),'listeners':subprocess.check_output(['ss','-ltnp'],text=True).splitlines()})
db=pathlib.Path('/workspace/BARK-ae-pilot/engineering/ae-pilot/control/runtime/attempt-state/attempts.sqlite');before=sha(db.read_bytes());c=sqlite3.connect(db.as_uri()+'?mode=ro&immutable=1',uri=True);sql={'source_path':str(db),'sha256':before,'bytes':db.stat().st_size,'generation':c.execute('select generation from meta').fetchone()[0],'attempts':c.execute('select id,state,revision,fence,last_seq from attempts').fetchall(),'outbox':c.execute('select effect,attempt,kind,status,identity from outbox').fetchall(),'reservations':c.execute('select attempt,path from reservations').fetchall(),'inspection':'immutable read-only sqlite3; no Store/application initialization'};c.close();assert before==sha(db.read_bytes());save('SOURCE-JOURNAL-OBSERVATION.json',sql)
d=json.loads((R/'docs/bark/workstreams/2026-10-26-ps10/TASK-REGISTER.json').read_text());ids=['CP-C02','CP-C02-H01','PS10-P17','PS10-I11','CP-C03','CP-R01','CP-C04','AE01','AE02','AE03','AE04','AE05','AE-T01','AE-T02'];tasks=[x for x in d['tasks'] if x.get('id') in ids]
save('ORIGINAL-TASK-ROWS.json',{'source_register_sha256':sha((R/'docs/bark/workstreams/2026-10-26-ps10/TASK-REGISTER.json').read_bytes()),'rows':tasks,'rows_not_modified':True,'raw_stale_fields_preserved_for_provenance_not_execution':True})
paths=git('diff','--name-only','d9d282f','d01a4aa').decode().splitlines();patch=git('diff','--binary','--full-index','--no-ext-diff','d9d282f','d01a4aa');assert all(p.startswith('docs/') for p in paths)
save('D01-METADATA-DELTA-REVIEW.json',{'base':'d9d282f871a105c2c7944383d1fc9d46ab89f05c','delta':'d01a4aa30b9b86c81792f63dd0a27c76b241597c','review_type':'Current coordinator read-only structural review for freeze; not new independent runtime acceptance','paths':[record(p) for p in paths],'patch_sha256':sha(patch),'patch_bytes':len(patch),'all_changes_documentation':True,'runtime_unchanged_from_accepted_I11':not git('diff','--name-only','a0bb766c','d01a4aa','--','phase-a/launchpad/overnight').strip(),'delta_preserved_in':'6718032159bb00547d43d1223a2b5a1bc5f9e800 state archive payload/UNPUBLISHED-METADATA.patch','not_promoted_to_runtime_candidate':True})
save('INSTRUCTION-HASHES.json',[record(p) for p in ['AGENTS.md','CLAUDE.md','docs/bark/phase-a/2026-10-25/QUEUE-RECOVERY.md','phase-a/evaluation/orchestration/queue_guard.py','engineering/ae-pilot/store.py']])
print(json.dumps({'worktrees':len(work),'refs':len(refs),'pending_git_operations':sum(bool(w['operation_markers']) for w in work),'registers':len(regs),'guard_revision':regs[0]['guard_revision'],'source_generation':sql['generation'],'metadata_delta_files':len(paths),'old_state_mutated':False}))
