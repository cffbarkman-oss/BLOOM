from run_commands import *
import collections,stat,importlib.util,difflib,re
sys.path.insert(0,str(C/'scripts'))
import bark_review as review
D=C/'docs/bark/workflow-v2';B=P/'integration-build/approved-base/docs/bark/workflow-v2'
def read(p):return json.loads(p.read_bytes())
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
rp=P/'review-2484c04ebea5/CONTROL-REVIEW.json';raw=rp.read_bytes();assert digest(rp)=='8c48103e497467fe77b29d198f99c57888c3ead47d7122bc1b9a8a2ff44a9577';r=read(rp)
oldp=P/'review-c86b277a3287/CONTROL-REVIEW.json';oldraw=oldp.read_bytes();assert digest(oldp)=='38ca71b387f486e941b6f9f1a259bb3f0bc2a3f5b080428132d69e0de400c403';old=review.validate(read(oldp));review.validate(r)
register=read(D/'tasks/CURRENT-TASK-EXPORT.json');task=next(t for t in register['tasks'] if t['id']=='001');assert task==read(D/'tasks/TASK-001.json')
assert task['last_review_sha256']==digest(rp)
assert review.integration_ready(r,task,r['handoff_sha256'],raw)
# Explicitly verify revision2 history prefix, separately from current last_review advance.
for before,after in zip(old['findings'],r['findings']):
 assert before['id']==after['id'] and before['fingerprint']==after['fingerprint'];assert after['history'][:len(before['history'])]==before['history']
assert r['findings'][0]['disposition']=='Fix accepted and verified';assert r['findings'][1]['disposition']=='Deferred to backlog'
sm=read(P/'submitted-2484c04ebea5/snapshot/MANIFEST.json');source_task=sm['task']
for key in ['id','issue_url','implementor','base_commit','specification','scope','ownership_epoch','assignment_revision']:
 assert source_task[key]==task[key],key
assert task['base_commit']=='0c600fe8275746ec8fa4a39e33b9b3e128e74bcd';assert task['ownership_epoch']==1 and task['assignment_revision']==3
assert digest(C/task['specification']['path'])==task['specification']['sha256']=='267a2d7e0f443b70a5d258489e54ac9882a443ea72e3fd77c81810d09cdc2b59'
# Integration preimages for the two existing worker code files must equal the assigned base.
for path in ['scripts/bark_scorecard.py','tests/test_bark_scorecard.py']:
 assert (C.parent/'approved-base'/path).read_bytes()==(P/'review-2484c04ebea5/base'/path).read_bytes(),path
for path in task['scope']:
 assert (C/path).read_bytes()==(P/'review-2484c04ebea5/reconstructed'/path).read_bytes()
 assert stat.S_IMODE((C/path).stat().st_mode)==stat.S_IMODE((P/'review-2484c04ebea5/reconstructed'/path).stat().st_mode)
oldmatrix=read(B/'FINAL-ACCEPTANCE-REGISTER.json');matrix=read(D/'FINAL-ACCEPTANCE-REGISTER.json');rows=matrix['requirements'];assert len({x['requirement_id'] for x in rows})==len(rows)==1510
index={x['requirement_id']:x for x in rows}
for original in oldmatrix['requirements']:
 now=index[original['requirement_id']]
 for k in ['requirement_id','required_outcome','source','source_section','stage']:
  assert now[k]==original[k],(original['requirement_id'],k)
 assert now['legacy_status']==original['status']
assert len(oldmatrix['requirements'])==943
source=(D/'sources/OWNER-MASTER-ACCEPTANCE-CHECKLIST.txt').read_text();checks={f'MASTER-L{n:04}':line[6:] for n,line in enumerate(source.splitlines(),1) if line.startswith('- [ ] ')}
master=[x for x in rows if x['requirement_id'].startswith('MASTER-') and x.get('item_kind')!='stage_acceptance'];assert len(master)==len(checks)==557;assert {x['requirement_id']:x['required_outcome'] for x in master}==checks
stages=[x for x in rows if x.get('item_kind')=='stage_acceptance'];assert len(stages)==10 and {x['stage'] for x in stages}==set(range(10));assert all(x['status']!='Verified' for x in stages)
for x in rows:
 for k in ['evidence_refs','what_was_actually_tested','remaining_work','next_safe_action']:assert x[k],(x['requirement_id'],k)
 assert type(x['owner_authorization_required'])==bool
 for ref in x['evidence_refs']:assert ref in matrix['evidence_catalog']
for ref,e in matrix['evidence_catalog'].items():
 f=(D/e['path']).resolve();assert f.is_relative_to(D.resolve());assert digest(f)==e['sha256'] and f.stat().st_size==e['bytes']
workflow=read(D/'DECISION-REGISTER.json');assert workflow['decisions'][:28]==read(B/'DECISION-REGISTER.json')['decisions'];assert workflow['decisions'][28]['id']=='V2-29'
roster=read(D/'WORKER-ROSTER.json');environments=read(D/'ENVIRONMENTS.json');assert not roster['active'] and not environments['active'];assert len(roster['workers'])==13
for w in roster['workers']:
 assert not w['active'] and not w['environment_verified'];assert w['readiness_axes']==environments['environments'][w['name']]['readiness_axes'];assert not w['readiness_axes']['integration_accepted'] and not w['readiness_axes']['currently_active']
links=[]
for name in ['AGENTS.md','CLAUDE.md']:
 oldbody=(C.parent/'approved-base'/name).read_bytes();body=(C/name).read_bytes();prefix=body[:-len(oldbody)].decode();assert body.endswith(oldbody) and len(body)-len(oldbody)==2600
 for url in re.findall(r'\]\(([^)]+)\)',prefix):assert (C/url).is_file(),url;links.append(url)
 assert 'V2 remains inactive' in prefix and 'manual owner dispatch' in prefix and 'least-privilege' in prefix
# Save real diffs only for active code/data supplements; imported evidence is cataloged by pinned manifest.
m=read(P/'integration-build/CANDIDATE-MASTER-20261101-MANIFEST.json');codepaths=['scripts/bark_control_publish.py','scripts/check_bark_workflow.py','scripts/bark_manual_pilot.py','tests/test_bark_control_publish.py','tests/test_bark_environments.py']
with (O/'supplemental-source.diff').open('x') as f:
 for path in codepaths:
  basefile=C.parent/'approved-base'/path;before=basefile.read_text().splitlines(True) if basefile.exists() else []
  f.writelines(difflib.unified_diff(before,(C/path).read_text().splitlines(True),fromfile='approved-base/'+path,tofile='candidate/'+path))
result={'status':'PASS_FINITE_BINDING_AND_STRUCTURE_ONLY','accepted_review_sha256':digest(rp),'prior_review_sha256':digest(oldp),'current_last_review_sha256':task['last_review_sha256'],'review_integration_ready_with_current_prior_bytes':True,'original_findings':[{'id':x['id'],'fingerprint':x['fingerprint'],'disposition':x['disposition'],'history_events':len(x['history'])} for x in r['findings']],'worker_preimages_equal_assigned_base':True,'component_files_exact_reconstruction':True,'task_pins':{k:task[k] for k in ['id','issue_url','implementor','base_commit','specification','ownership_epoch','assignment_revision','scope']},'legacy_clauses_preserved':943,'master_items':557,'stage_conjunctions':10,'matrix_summary_recorded_not_independently_certified':dict(collections.Counter(x['status'] for x in master)),'evidence_catalog_hashes_checked':len(matrix['evidence_catalog']),'readiness_axes_workers':13,'entrypoint_links_exist':sorted(set(links)),'original28decisions_exact':True,'remaining_limits':['Matrix per-item Verified claims are historical scoped assertions, not 557 independent passes by this session.','Older revision2 language persists alongside explicit current_task001_acceptance; use exact current revision3 task/review.','No credential stores or App acceptance/qualification stores opened; future publication must separately qualify exact code and bundle.']}
(O/'binding-and-structure-review.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result,indent=2))
