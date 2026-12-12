"""Offline-only identity regression. Pass means same-session binding is enforced."""
import sys,tempfile,pathlib,json
sys.path.insert(0,str(pathlib.Path(sys.argv[1]).resolve()/'engineering/ae-pilot'))
from store import Store,PilotError
failures=[]
with tempfile.TemporaryDirectory(prefix='ae-store-independent-') as d:
 root=pathlib.Path(d);work=root/'work';work.mkdir();s=Store(root/'state','independent')
 try:
  s.reserve(attempt='a',task='fixture',authority='docs/bark/fixture.json',capsule='a'*64,base='b'*40,root=work,paths=['out'])
  s.dispatch_intent('a',0,s.generation,{'capsule':'a'*64});s.sending('a',1,s.generation)
  def event(name,seq,kind,**kw):return s.observe('a',s.inspect('a')['revision'],s.generation,event=name,sequence=seq,kind=kind,**kw)
  event('known-start',0,'started',session='original-session',turn='original-turn')
  before=s.inspect('a');rejected=False
  try:event('foreign-running',1,'running',session='foreign-session',turn='foreign-turn')
  except PilotError:rejected=True
  after=s.inspect('a');print(json.dumps({'case':'new-event-foreign-identity','rejected':rejected,'before':{k:before[k] for k in ['state','session','turn','revision']},'after':{k:after[k] for k in ['state','session','turn','revision']}}))
  if not rejected or after['session']!=before['session']:failures.append('new running event can replace known session/turn')
 finally:s.close()
 s=Store(root/'state','replacement')
 try:
  row=s.inspect('a');rejected=False
  try:s.resume_intent('a',row['revision'],s.generation,{'session':'unrelated-payload-session','checkpoint':None})
  except PilotError:rejected=True
  print(json.dumps({'case':'resume-payload-mismatch','rejected':rejected,'recordedSession':row['session'],'payloadSession':'unrelated-payload-session','effect':s.effect('a:resume')}))
  if not rejected:failures.append('resume outbox accepts payload identifying another session')
 finally:s.close()
print(json.dumps({'scope':'OFFLINE_ONLY_NO_DISPATCH','failures':failures}))
assert not failures,failures
