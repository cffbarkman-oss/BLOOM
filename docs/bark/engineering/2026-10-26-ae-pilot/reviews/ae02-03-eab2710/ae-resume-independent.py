"""Local journal-only resumed-turn and closure boundaries; no dispatcher."""
import pathlib,tempfile,sys,json
sys.path.insert(0,str(pathlib.Path(sys.argv[1]).resolve()/'engineering/ae-pilot'))
from store import Store,PilotError
checks=[]
def rejected(name,fn):
 try:fn()
 except PilotError:checks.append(name);return
 raise AssertionError(name+' did not reject')
with tempfile.TemporaryDirectory(prefix='ae-resume-independent-') as temp:
 root=pathlib.Path(temp);work=root/'work';work.mkdir();s=Store(root/'state','first')
 s.reserve(attempt='a',task='admitted-fixture',authority='docs/bark/fixture.json',capsule='a'*64,base='b'*40,root=work,paths=['out'])
 s.dispatch_intent('a',0,s.generation,{'capsule':'a'*64});s.sending('a',1,s.generation)
 original={'event':'first-start','sequence':0,'kind':'started','session':'same-session','turn':'interrupted-turn'}
 s.observe('a',2,s.generation,**original);oldFence=s.generation;s.close();s=Store(root/'state','replacement')
 try:
  row=s.inspect('a');assert row['state']=='reconciling';assert s.generation>oldFence
  rejected('old-fence-resume',lambda:s.resume_intent('a',row['revision'],oldFence,{'session':'same-session'}))
  rejected('wrong-session-payload',lambda:s.resume_intent('a',row['revision'],s.generation,{'session':'other-session'}))
  assert s.inspect('a')==row and s.effect('a:resume') is None
  s.resume_intent('a',row['revision'],s.generation,{'session':'same-session','checkpoint':None});row=s.inspect('a')
  assert row['turn'] is None and json.loads(row['observed'])['previousTurn']=='interrupted-turn'
  rejected('wrong-resume-receipt',lambda:s.resume_receipt('a',row['revision'],s.generation,'other-session'))
  s.resume_receipt('a',row['revision'],s.generation,'same-session')
  def event(name,seq,kind,**extra):return s.observe('a',s.inspect('a')['revision'],s.generation,event=name,sequence=seq,kind=kind,**extra)
  rejected('completion-before-new-turn-start',lambda:event('no-new-start',1,'completed',session='same-session',turn='resumed-turn'))
  event('resumed-start',1,'started',session='same-session',turn='resumed-turn');before=s.inspect('a')
  rejected('foreign-running-turn',lambda:event('wrong-running',2,'running',session='same-session',turn='other-turn'))
  assert s.inspect('a')==before
  event('resumed-completion',2,'completed',session='same-session',turn='resumed-turn');row=s.inspect('a');assert row['state']=='completion_pending'
  rejected('freeze-before-stream-close',lambda:s.freeze('a',row['revision'],s.generation,'c'*40,'d'*64))
  rejected('close-with-old-turn',lambda:s.close_stream('a',row['revision'],s.generation,'same-session','interrupted-turn'))
  s.close_stream('a',row['revision'],s.generation,'same-session','resumed-turn');row=s.inspect('a')
  assert row['state']=='checks' and json.loads(row['observed'])['streamClosed'] is True
  s.freeze('a',row['revision'],s.generation,'c'*40,'d'*64)
  assert s.observe('a',0,s.generation,**original)['duplicate'] is True
  final=s.inspect('a');assert final['session']=='same-session' and final['turn']=='resumed-turn' and final['state']=='review_ready'
  print(json.dumps({'status':'PASS','controls':checks,'validResumedTurnReachedReviewReady':True,'oldExactEventReplayInert':True,'outboxSession':s.effect('a:resume')['identity'],'newFence':s.generation,'scope':'OFFLINE_NO_DISPATCH'}))
 finally:s.close()
