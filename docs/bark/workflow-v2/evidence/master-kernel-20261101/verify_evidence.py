from pathlib import Path
import hashlib,json,stat,os,re,sys,tarfile,collections,datetime
P=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/control-capture/pilot-001')
O=P/'integration-kernel-and-draft-review-20261101'; R=P/'integration-review-master-20261101'
C=P/'integration-build/candidate-master-20261101'; B=P/'integration-build/approved-base'
SH=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/migration/docs/bark/workflow-v2')
PIN='ab6bc2070ef21351be60e771661669c61a7f50c2c8276823006b5d5856ec920d'
def sha(b):return hashlib.sha256(b).hexdigest()
def read(p):return json.loads(p.read_bytes())
def info(p):
 s=p.lstat();assert stat.S_ISREG(s.st_mode),str(p)
 b=p.read_bytes();return {'sha256':sha(b),'bytes':len(b),'mode':stat.S_IMODE(s.st_mode),'type':'file'}
def save(name,d):
 with (O/name).open('x') as f:json.dump(d,f,indent=2);f.write('\n')
def inventory(root,skip_git=False):
 d={}
 for here,dirs,files in os.walk(root,followlinks=False):
  for n in dirs:assert not (Path(here)/n).is_symlink(),str(Path(here)/n)
  if skip_git:dirs[:]=[x for x in dirs if x!='.git'];files=[x for x in files if x!='.git']
  for n in sorted(files):
   p=Path(here)/n; rel=p.relative_to(root).as_posix();v=info(p);b=p.read_bytes()
   d[rel]={'mode':'100755' if v['mode']&0o111 else '100644','sha':hashlib.sha1(b'blob '+str(len(b)).encode()+b'\0'+b).hexdigest(),'sha256':v['sha256'],'bytes':v['bytes'],'posix_mode':oct(v['mode'])}
 return dict(sorted(d.items()))
def tree_id(rows):
 tree={}
 for path,row in rows.items():
  node=tree;parts=path.split('/')
  for part in parts[:-1]:node=node.setdefault(part,{})
  node[parts[-1]]=(row['mode'],row['sha'])
 def calc(node):
  entries=[]
  for name,val in node.items():
   mode,oid=('40000',calc(val)) if isinstance(val,dict) else val
   entries.append((name+('/' if mode=='40000' else ''),mode.encode()+b' '+name.encode()+b'\0'+bytes.fromhex(oid)))
  raw=b''.join(v for k,v in sorted(entries));return hashlib.sha1(b'tree '+str(len(raw)).encode()+b'\0'+raw).hexdigest()
 return calc(tree)
def check_catalog(root,rows):
 for r in rows:
  assert not Path(r['path']).is_absolute() and '..' not in Path(r['path']).parts
  a=info(root/r['path']);assert a['sha256']==r['sha256'] and a['bytes']==r['bytes'],(root,r['path'])
  mode=r['mode'];mode=int(mode,8) if isinstance(mode,str) else mode
  assert a['mode']==mode,(r['path'],'mode')
 return len(rows)
def source(stage):
 mpath=P/'integration-build/CANDIDATE-MASTER-20261101-MANIFEST.json'; assert sha(mpath.read_bytes())==PIN;m=read(mpath)
 bm=read(P/'integration-build/BASE-MANIFEST.json');base=inventory(B);cand=inventory(C)
 assert sha((P/'integration-build/BASE-MANIFEST.json').read_bytes())=='070bb1a732ea2393dddf404b8634bf0f8a6d7665ec56ee89bac31d64929d4a2e'
 assert len(base)==5495 and tree_id(base)=='4c361df8b637fe04b6f81df127cdf6e34028fc9b'
 assert set(base)=={r['path'] for r in bm['files']}
 for r in bm['files']:
  assert all(base[r['path']][k]==r[v] for k,v in [('sha','git_blob'),('sha256','sha256'),('bytes','bytes'),('mode','mode')]),r['path']
 expected=dict(base)
 for r in m['changes']:
  assert r['before_sha']==base.get(r['path'],{}).get('sha'),('preimage',r['path'])
  expected[r['path']]={k:r[k] for k in ['mode','sha','sha256','bytes']}
 assert len(m['changes'])==308 and len(expected)==5781
 assert set(expected)<=set(cand),('missing',set(expected)-set(cand))
 for path,row in expected.items():assert all(cand[path][k]==row[k] for k in row),path
 prior=read(R/'source-inventory-after.json');planned={k:cand[k] for k in expected};assert planned==prior,'full planned POSIX modes/bytes differ from previous run'
 extras={k:v for k,v in cand.items() if k not in expected}
 oldgen=read(R/'generated-artifacts.json')['files'];allowed={r['path'] for r in oldgen}
 for r in oldgen:
  a=cand[r['path']];assert a['sha256']==r['sha256'] and a['bytes']==r['bytes'] and a['posix_mode']==r['mode']
 runtime={'phase-a/public/runtime/'+x for x in ['kernel.js','kernel.d.ts','policies.js','policies.d.ts']}
 assert not (set(expected)&runtime),'existing source must never be excluded as generated'
 if stage in {'before','pre-kernel'}:assert set(extras)==allowed,('unexpected artifacts before build',set(extras)-allowed)
 else:assert set(extras)<=allowed|runtime,('unexpected artifacts after build',set(extras)-allowed-runtime)
 assert tree_id(planned)=='03fecfb2fe9e8abed18dbfcfcc2ec1077c39a574'
 assert m['parent_sha']=='cbcd89ae81b7a005be14597c9176480e18cfa838'
 assert m['component_source_manifest']=='2484c04ebea55c0b8f8c5a7d5ee42b2bbf49ba966d84e3c4f8b39aacaa6576be'
 assert m['component_review']=='8c48103e497467fe77b29d198f99c57888c3ead47d7122bc1b9a8a2ff44a9577'
 save('source-inventory-'+stage+'.json',planned);save('generated-inventory-'+stage+'.json',extras)
 gitroot=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/bark-core/.git')
 git={str(f):info(f) for f in [gitroot/'index',gitroot/'HEAD',gitroot/'worktrees/control/index',gitroot/'worktrees/control/HEAD',gitroot/'worktrees/001/index',gitroot/'worktrees/001/HEAD']}
 assert (gitroot/'worktrees/001/HEAD').read_text().strip()=='0c600fe8275746ec8fa4a39e33b9b3e128e74bcd'
 snapshots={}
 for key,pin in [('2484c04ebea5',m['component_source_manifest']),('c86b277a3287','c86b277a328766a9604e232f013ee5b7c86335e9e5eb8cf2796c2fd583765181')]:
  sp=P/('submitted-'+key)/'snapshot';sm=read(sp/'MANIFEST.json');assert sha((sp/'MANIFEST.json').read_bytes())==pin
  archives=[sp/'files.tar.gz'];assert (sp/'MANIFEST.sha256').read_text().strip()==pin
  archive=archives[0];assert sha(archive.read_bytes())==sm['archive_sha256']
  expected_worker={r['path']:r for r in sm['files']};reconstructed=inventory(P/('review-'+key)/'reconstructed')
  assert set(reconstructed)==set(expected_worker)
  for path,r in expected_worker.items():
   a=reconstructed[path];assert r['type']=='file' and a['sha256']==r['sha256'] and a['bytes']==r['bytes'] and a['posix_mode']==oct(r['mode']),path
  snapshots[key]={'manifest':info(sp/'MANIFEST.json'),'archive':info(archive),'reconstructed_files':len(reconstructed),'reconstruction_inventory_sha256':sha(json.dumps(reconstructed,sort_keys=True).encode())}
  if key=='2484c04ebea5':
   live=inventory(Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/task-worktrees/001'),True)
   assert live==reconstructed,'live worker source changed'
   for path in sm['changes']:
    assert planned[path]==reconstructed[path],('component bytes/mode',path)
   for path in ['scripts/bark_scorecard.py','tests/test_bark_scorecard.py']:
    assert (B/path).read_bytes()==(P/'review-2484c04ebea5/base'/path).read_bytes()
 for doc in ['AGENTS.md','CLAUDE.md']:
  assert (C/doc).read_bytes().endswith((B/doc).read_bytes())
  assert len((C/doc).read_bytes())-len((B/doc).read_bytes())==2600
 shared={}
 for name,row in read(R/'shared-current-context.json').items():
  shared[name]=info(SH/name)
  if name=='CURRENT-STATE.json' and shared[name]['sha256']!=row['shared_sha256']:
   old_state=read(C/'docs/bark/workflow-v2'/name);new_state=read(SH/name)
   closure_pin=new_state['current_facts'].pop('integration_prior_run_readable_closure');assert new_state==old_state
   assert closure_pin['sha256']=='0c82587d1a6b63b8decaadecf730fdba2a903a913b408e0c2e79d1fa17d1e01a'
   assert sha(Path(closure_pin['path']).read_bytes())==closure_pin['sha256']
  else:
   assert shared[name]['sha256']==row['shared_sha256']
   assert (SH/name).read_bytes()==(C/'docs/bark/workflow-v2'/name).read_bytes()
 task=read(SH/'tasks/TASK-001.json');export=read(SH/'tasks/CURRENT-TASK-EXPORT.json');assert task==next(x for x in export['tasks'] if x['id']=='001')
 sm=read(P/'submitted-2484c04ebea5/snapshot/MANIFEST.json')
 for k in ['id','issue_url','implementor','base_commit','specification','scope','ownership_epoch','assignment_revision']:assert task[k]==sm['task'][k]
 assert sha((C/task['specification']['path']).read_bytes())==task['specification']['sha256']=='267a2d7e0f443b70a5d258489e54ac9882a443ea72e3fd77c81810d09cdc2b59'
 assert task['last_review_sha256']==m['component_review'] and task['manual_owner_dispatch']=='OWNER_MANUAL_LAUNCH_OBSERVED'
 assert not read(SH/'CURRENT-STATE.json')['active']
 result={'status':'PASS_SOURCE_INTEGRITY_ONLY','stage':stage,'planned_files':len(planned),'base_files':len(base),'changes':308,'source_tree':tree_id(planned),'base_tree':tree_id(base),'external_manifest_sha256':PIN,'all_preimages_verified':True,'all_planned_bytes_types_full_posix_modes_verified':True,'generated':extras,'git_metadata':git,'worker_snapshots':snapshots,'live_worker_full_source_matches_corrected_submission':True,'shared':shared,'task_pins':{k:task[k] for k in ['id','issue_url','implementor','base_commit','specification','scope','ownership_epoch','assignment_revision','last_review_sha256']}}
 if stage=='after':
  before=read(O/'integrity-pre-kernel.json')
  for k in ['git_metadata','worker_snapshots','shared','task_pins']:assert result[k]==before[k],('changed',k)
  assert planned==read(O/'source-inventory-before.json')
 save('integrity-'+stage+'.json',result);print(json.dumps({k:v for k,v in result.items() if k not in ['shared','task_pins','generated','worker_snapshots','git_metadata']},indent=2))
def prior():
 report=read(R/'INTEGRATION-TEST-REVIEW.json');catalog=read(R/'ARTIFACT-CATALOG.json')
 assert info(R/'INTEGRATION-TEST-REVIEW.json')['sha256']=='b65606023afdc7f7fd01a66bd45bb487ee496580db9cc9f602db7c20043acd75'
 count=check_catalog(R,catalog['files']);assert report['verdict']=='BLOCKED'
 commands=[]
 for r in report['every_logged_command']:
  for k in ['stdout','stderr']:
   a=info(R/r[k]);assert a['sha256']==r[k+'_sha256'] and a['bytes']==r[k+'_bytes']
  commands.append(r)
 py=(R/'logs/python-complete-suite-fixture-env.stderr').read_text();assert len(re.findall(r'^test_.* \.\.\.',py,re.M))==136 and len(re.findall(r'(?m)^(?:test_.* \.\.\. )?ok$',py))==136 and 'Ran 136 tests' in py and py.rstrip().endswith('OK')
 original_py=(R/'logs/python-complete-suite.stderr').read_text();assert 'Ran 136 tests' in original_py and 'FAILED (failures=1)' in original_py
 negatives=read(R/'checker-negative-results.json');assert negatives['cases']==negatives['passed']==9 and all(x['pass_'] for x in negatives['outcomes'])
 logs={}
 for name in ['workflow-check','static-check','workspace-contract-empty-openssl-config','approved-base-loopback-comparison','independent-scorecard-8-checks']:
  r=next(x for x in commands if x['name']==name);logs[name]=r
  if name in ['workflow-check','static-check','independent-scorecard-8-checks']:assert r['exit_code']==0
 ws=(R/logs['workspace-contract-empty-openssl-config']['stdout']).read_text();baseline=(R/logs['approved-base-loopback-comparison']['stdout']).read_text()
 for s in [ws,baseline]:assert 'EPERM' in s and '127.0.0.1' in s
 assert 'ℹ tests 10' in ws and 'ℹ pass 9' in ws and 'ℹ fail 1' in ws
 assert 'ℹ pass 0' in baseline and 'ℹ fail 1' in baseline
 reports={};old=None
 for key,pin in [('c86b277a3287','38ca71b387f486e941b6f9f1a259bb3f0bc2a3f5b080428132d69e0de400c403'),('2484c04ebea5','8c48103e497467fe77b29d198f99c57888c3ead47d7122bc1b9a8a2ff44a9577')]:
  root=P/('review-'+key);rp=root/'CONTROL-REVIEW.json';assert sha(rp.read_bytes())==pin;r=read(rp)
  n=check_catalog(root,r['artifact_catalog'])
  reports[key]={'path':str(rp),'sha256':pin,'verdict':r['verdict'],'catalog_entries_verified':n,'findings':r['findings'],'limits':r.get('limits')}
  if old:
   for a,b in zip(old['findings'],r['findings']):assert a['id']==b['id'] and a['fingerprint']==b['fingerprint'] and b['history'][:len(a['history'])]==a['history']
   assert r['component_accepted'] is True
  old=r
 result={'verification_scope':'Read existing bytes/logs/counts; no completed checks rerun','report':info(R/'INTEGRATION-TEST-REVIEW.json'),'catalog':info(R/'ARTIFACT-CATALOG.json'),'catalog_entries_verified':count,'all_command_log_hashes_and_sizes_verified':True,'python':{'tests':136,'passed':136,'exit':0,'original_failed_positive_control_preserved':True,'module_pass_counts':report['actual_tests']['python_complete_suite']['module_pass_counts']},'source_static_checker':{k:logs[k] for k in ['workflow-check','static-check']},'negative_controls':negatives,'additional_scorecard_checks':report['actual_tests']['scorecard_additional'],'workspace':{'tests':10,'passed':9,'failed':1,'classification':'BLOCKED_ENVIRONMENT_LOOPBACK_EPERM_NOT_LOCAL_PASS','candidate':logs['workspace-contract-empty-openssl-config'],'baseline':logs['approved-base-loopback-comparison'],'baseline_same_EPERM':True},'component_reviews':reports,'original_failures_and_corrections':report['failures_and_corrections_preserved'],'prior_source_review':report['source_entrypoint_history_review'],'next_gates':report['next_gates']}
 save('prior-evidence-review.json',result);print('PRIOR_EVIDENCE_VERIFIED',count,'catalog files, 136 Python, 9 negative controls, workspace 9/10 plus baseline EPERM; both component histories retained')
def deps():
 root=P/'integration-build/test-dependencies';mp=root/'TYPESCRIPT-EXISTING-DEPENDENCY-MANIFEST.json';assert sha(mp.read_bytes())=='640ad7fe8225db6c2bca0d26fa10b2ed87fcbdfe33bef6daf61998704b772760'
 d=read(mp);assert d['version']=='5.9.3' and d['new_install_or_download'] is False
 assert len(d['files'])==132
 assert {x.relative_to(root/'typescript').as_posix() for x in (root/'typescript').rglob('*') if x.is_file()}=={r['path'] for r in d['files']}
 for r in d['files']:
  a=info(root/'typescript'/r['path']);assert a['sha256']==r['sha256'] and a['bytes']==r['bytes']
 assert read(root/'typescript/package.json')['version']=='5.9.3'
 save('dependency-verification.json',{'manifest':info(mp),'files_verified':132,'version':'5.9.3','all_bytes_sizes_equal':True,'installation_or_download':False})
if __name__=='__main__':
 if sys.argv[1]=='before':prior();deps();source('before')
 elif sys.argv[1]=='after':source('after')
 elif sys.argv[1]=='source-before':source('before')
 elif sys.argv[1]=='pre-kernel':source('pre-kernel')
