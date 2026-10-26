"""Independent declared-structure, real Git-object, expiry and nonmutation controls. No admission."""
import copy, hashlib, importlib.util, json, pathlib, subprocess, sys, tempfile
from datetime import datetime, timezone, timedelta
root=pathlib.Path(sys.argv[1]).resolve()
source=root/'phase-a/launchpad/overnight/check_window.py'
spec=importlib.util.spec_from_file_location('window_checker',source)
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
register=root/'docs/bark/phase-a/2026-10-25/overnight/2026-10-26/TASK-REGISTER.json'
original_bytes=register.read_bytes();actual=json.loads(original_bytes)
now=datetime(2026,10,26,5,tzinfo=timezone.utc);observations=[];checks=[]
def exists(ref):
    return subprocess.run(['git','cat-file','-e',ref+'^{commit}'],cwd=root,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0
def run(data,clock=now):
    before=copy.deepcopy(data)
    try:return m.validate(data,exists,clock)
    finally:assert data==before
base={k:copy.deepcopy(v) for k,v in actual.items() if k!='tasks'}
accepted=copy.deepcopy(next(r for r in actual['tasks'] if r['id']=='N01'));accepted.update(id='A',depends_on=[],integration_dependencies=[])
base['tasks']=[accepted,{'id':'B','owner':'worker-a','state':'in_progress','depends_on':['A'],'files':['lease']},
               {'id':'C','owner':'worker-b','state':'ready_after_owner_release','depends_on':['A'],'files':['future']}]
assert run(base)['dependency_ready_only']==['C']
def reject(label,mutate):
    data=copy.deepcopy(base);mutate(data)
    try:run(data)
    except (m.WindowError,ValueError,TypeError,KeyError) as e:observations.append({'case':label,'rejected':True,'error':str(e)});return
    raise AssertionError('Unexpected PASS: '+label)
reject('duplicate task',lambda d:d['tasks'].append(copy.deepcopy(d['tasks'][0])))
reject('unknown build dependency',lambda d:d['tasks'][1].update(depends_on=['missing']))
reject('unknown integration dependency',lambda d:d['tasks'][1].update(integration_dependencies=['missing']))
reject('integration/build cycle',lambda d:d['tasks'][0].update(integration_dependencies=['B']))
reject('malformed dependency',lambda d:d['tasks'][1].update(depends_on=[{}]))
reject('malformed files',lambda d:d['tasks'][1].update(files={}))
reject('absolute lease',lambda d:d['tasks'][1].update(files=['/outside']))
reject('parent traversal lease',lambda d:d['tasks'][1].update(files=['a/../outside']))
reject('normalized nested overlap',lambda d:d['tasks'][2].update(state='in_progress',files=['./lease//child']))
reject('duplicate active owner',lambda d:d['tasks'][2].update(state='in_progress',owner='worker-a'))
reject('missing clean review',lambda d:d['tasks'][0].pop('independent_review'))
reject('open finding',lambda d:d['tasks'][0]['independent_review'].update(material_findings_open=1))
reject('boolean is not review count',lambda d:d['tasks'][0]['independent_review'].update(material_findings_open=False))
reject('absent review Git object',lambda d:d['tasks'][0]['independent_review'].update(review_commit='b'*40,commit='b'*40))
def unknown_candidate(d):
    d['tasks'][0]['candidate']='b'*40;d['tasks'][0]['independent_review']['candidate']='b'*40
reject('absent matched candidate Git object',unknown_candidate)
reject('moving ref',lambda d:d['tasks'][0].update(candidate='HEAD'))
reject('shell-shaped ref',lambda d:d['tasks'][0].update(candidate='$(touch SHOULD_NOT_EXIST)'))
for field,value in [('schema',True),('new_spend_usd_limit',False),('new_spend_usd_limit',1),('Q1_Q6_activated',True),('prior_phase_A_unchanged',False),('deadline_utc','2026-10-27T11:43:19Z')]:
    reject('changed boundary '+field+repr(value),lambda d,k=field,v=value:d.update({k:v}))
def incomplete(d,accepted=False):
    d['tasks'].append({'id':'E','owner':'later','state':'needs_review','depends_on':[],'files':['later']})
    d['tasks'][0 if accepted else 1]['depends_on']=['E']
reject('active incomplete dependency',lambda d:incomplete(d))
reject('accepted incomplete dependency',lambda d:incomplete(d,True))
def too_many(d,contexts=False):
    for ident,owner in [('D','worker-b'),('E','worker-c')]:d['tasks'].append({'id':ident,'owner':owner,'state':'in_progress','depends_on':[],'files':[ident.lower()]})
    if contexts:
        for ident,owner in [('F','coordinator'),('G','phase_a_routed_review')]:d['tasks'].append({'id':ident,'owner':owner,'state':'in_progress','files':[ident.lower()]})
reject('implementer ceiling',too_many)
reject('context ceiling',lambda d:too_many(d,True))
checks.append(str(len(observations))+' independent malformed/unknown/cycle/lease/owner/boundary/review/Git controls reject, all inputs preserved')
review=base['tasks'][0]['independent_review'];candidate=base['tasks'][0]['candidate']
for binding in ['candidate','source_candidate']:
    for value in [None,'',False,0,[],{},'HEAD','b'*40]:
        reject('present binding '+binding+repr(value),lambda d,k=binding,v=value:d['tasks'][0]['independent_review'].update({k:v}))
compat=copy.deepcopy(base);r=compat['tasks'][0]['independent_review'];r.pop('candidate',None);r.pop('source_candidate',None);r['assembly']='f'*40
assert run(compat)['status']=='PASS'
r['source_candidate']=candidate;assert run(compat)['status']=='PASS'
r['candidate']=candidate;assert run(compat)['status']=='PASS'
checks.append('16 independent invalid/unknown binding variants reject; source alias/dual matching bind correctly; explicitly legacy unbound receipts and distinct assembly retain documented compatibility')
start=datetime(2026,10,26,2,43,19,tzinfo=timezone.utc);deadline=start+timedelta(hours=9)
for clock,opened in [(start-timedelta(microseconds=1),False),(start,True),(deadline-timedelta(microseconds=1),True),(deadline,False),(deadline+timedelta(days=1),False)]:
    result=run(base,clock);assert result['window_open']==opened;assert result['manual_admission_required'] is True;assert result['dependency_ready_only']==(['C'] if opened else [])
try:run(base,datetime(2026,10,26,5))
except m.WindowError:pass
else:raise AssertionError('naive clock accepted')
checks.append('exact start/deadline microsecond boundaries and naive time checked; expiry returns no candidates, never cancels/starts or changes records')
actual_result=run(actual);assert actual_result['status']=='PASS';assert actual_result['manual_admission_required'] is True
with tempfile.TemporaryDirectory(prefix='bark-n25-invalid-') as temporary:
    p=pathlib.Path(temporary)/'register.json';bad=copy.deepcopy(base);bad['tasks'][0]['independent_review']['candidate']=None;p.write_text(json.dumps(bad));before=p.read_bytes()
    result=subprocess.run([sys.executable,str(source),'--register',str(p)],cwd=root,text=True,capture_output=True)
    assert result.returncode==1;body=json.loads(result.stdout);assert body['status']=='FAIL' and body['no_action_taken'] is True;assert p.read_bytes()==before
assert register.read_bytes()==original_bytes
assert not (root/'SHOULD_NOT_EXIST').exists()
checks.append('actual frozen register plus real CLI failure protocol checked; register/temporary inputs remain byte-identical; shell-shaped ref never executes')
print(json.dumps({'candidate':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip(),'checks':checks,'negative_cases':observations,'actual_snapshot':actual_result,'source_sha256':hashlib.sha256(source.read_bytes()).hexdigest(),'register_sha256':hashlib.sha256(original_bytes).hexdigest(),'no_dispatch':True,'no_admission':True,'semantic_review_authentication':False},indent=2))
