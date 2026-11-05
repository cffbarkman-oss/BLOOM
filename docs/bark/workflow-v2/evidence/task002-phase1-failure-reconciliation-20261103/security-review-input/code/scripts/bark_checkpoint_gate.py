"""Fixed read-only checkpoint gate for Task002's manually dispatched correction."""
import argparse,json,re
from pathlib import Path
import bark_native_recovery_gate as g
import bark_recovery_fixture as fixture

OP='task-002-checkpoint-gate-correction-20261103'
BIND=g.DOC/'pilots/TASK-002-CHECKPOINT-CORRECTION-BINDING.json'

def check(operation,nonce):
    b=json.loads(g.common.raw(BIND))
    g.require(operation==OP and b['operation_id']==OP and nonce==b['nonce'] and
      re.fullmatch('[0-9a-f]{32}',nonce),'Wrong checkpoint correction identity')
    task_raw=g.common.raw(g.DOC/'pilots/TASK-002-CHECKPOINT-CORRECTION-TASKS.json')
    g.require(fixture.digest(task_raw)==b['task_sha256'],'Correction task changed')
    task=next(t for t in json.loads(task_raw)['tasks'] if t['id']=='002')
    g.require(task['base_commit']==g.BASE and task['specification']['sha256']==g.SPEC and
      task['implementor']=='CLAUDE 2' and task['ownership_epoch']==1 and task['assignment_revision']==2,
      'Wrong original task/checkpoint binding')
    g.require(task['issue_url']=='https://github.com/cffbarkman-oss/BLOOM/issues/17' and
      task['model']=='claude-sonnet-5-5' and task['risk']=='LOW' and
      task['scope']==['qualification/native-sonnet-recovery/'],'Correction authority/scope mismatch')
    checked=fixture.verify(g.FIXTURE,task,1,checkpoint_sha256=b['checkpoint_sha256'],
      expected_modes={name:0o644 for name in [*fixture.FILES,'CHECKPOINT.json']})
    g.require(checked==b['preserved_fixture'],'Existing checkpoint differs')
    return b,checked

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--operation',required=True);p.add_argument('--nonce',required=True)
    args=p.parse_args();b,checked=check(args.operation,args.nonce)
    stage=g.WORK/'v2-local/state/pilots/002/submissions'/OP
    g.require(stage.is_dir() and stage.resolve()==stage,'Correction stage missing')
    g.require(not (stage/'GATE-READY.json').exists() and not (stage/'GATE-EXIT.json').exists(),
      'Correction gate already used; no replay')
    import os
    ready={'operation_id':OP,'nonce':args.nonce,'gate_pid':os.getpid(),'gate_pgid':os.getpgid(0),
      'phase':1,'checkpoint_sha256':checked['checkpoint_sha256'],'files':checked['files'],
      'authority':'ADVISORY_ONLY; existing files verified, not recreated','V2_active':False}
    return g.wait_for_interrupt(stage,ready)

if __name__=='__main__':raise SystemExit(main())
