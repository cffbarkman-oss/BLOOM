from run_commands import *
import contextlib,io,runpy,copy
from unittest.mock import patch
DOC=C/'docs/bark/workflow-v2';script=C/'scripts/check_bark_workflow.py'
original_bytes=Path.read_bytes;original_text=Path.read_text
outcomes=[]
def case(name,relative,mutate,expected):
 target=(DOC/relative).resolve();value=original_bytes(target);changed=mutate(value)
 def rb(path,*a,**kw):return changed if path.resolve()==target else original_bytes(path,*a,**kw)
 def rt(path,*a,**kw):return changed.decode() if path.resolve()==target else original_text(path,*a,**kw)
 stdout=io.StringIO();result={'name':name,'in_memory_corruption_only':relative,'expected_rejection':expected}
 try:
  with patch.object(Path,'read_bytes',rb),patch.object(Path,'read_text',rt),contextlib.redirect_stdout(stdout):runpy.run_path(str(script),run_name='__main__')
 except AssertionError as e:result.update(actual_rejection=str(e),pass_=expected in str(e))
 else:result.update(actual_rejection=None,pass_=False)
 outcomes.append(result);assert result['pass_'],result

def json_edit(fn):
 def mutate(raw):
  d=json.loads(raw);fn(d);return (json.dumps(d)+'\n').encode()
 return mutate
case('original28-prefix','DECISION-REGISTER.json',json_edit(lambda d:d['decisions'][27].update(rationale='tampered')),'Earlier28workflow decisions changed')
case('original149-owner-answers','../knowledge/OWNER-DECISIONS-149.json',lambda raw:raw+b'\n','Original owner answers changed')
case('original31packages6checks','../knowledge/READINESS-APPROVALS.json',lambda raw:raw+b'\n','Qualification approval source changed')
case('exact-adoption','sources/OWNER-MASTER-ACCEPTANCE-ADOPTION.json',lambda raw:raw+b'\n','Source hash mismatch')
case('exact-master','sources/OWNER-MASTER-ACCEPTANCE-CHECKLIST.txt',lambda raw:raw+b'\n','Source hash mismatch')
case('missing-master-id','FINAL-ACCEPTANCE-REGISTER.json',json_edit(lambda d:d['requirements'].__setitem__(943,{**d['requirements'][943],'requirement_id':'MASTER-L9999'})),'Master acceptance coverage failure')
case('incomplete-evidence-schema','FINAL-ACCEPTANCE-REGISTER.json',json_edit(lambda d:next(r for r in d['requirements'] if r['requirement_id'].startswith('MASTER-') and r.get('item_kind')!='stage_acceptance').update(what_was_actually_tested='')),'Incomplete per-item assessment')
case('evidence-hash','FINAL-ACCEPTANCE-REGISTER.json',json_edit(lambda d:next(iter(d['evidence_catalog'].values())).update(sha256='0'*64)),'Acceptance evidence hash mismatch')
case('operational-with-incomplete-master','FINAL-ACCEPTANCE-REGISTER.json',json_edit(lambda d:d.update(verdict='FULLY VERIFIED AND OPERATIONAL',v2_active=True)),'Incomplete system cannot claim full operation')
(O/'checker-negative-results.json').write_text(json.dumps({'cases':len(outcomes),'passed':sum(x['pass_'] for x in outcomes),'outcomes':outcomes},indent=2)+'\n');print(json.dumps({'cases':len(outcomes),'passed':sum(x['pass_'] for x in outcomes)}))
