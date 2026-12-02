"""Task002's fixed, non-AI checkpoint wait point. No admission or integration.

Readiness lives in the already permitted worker submission area and is advisory.
Only the owner dispatcher may verify it and pin it in protected operator state.
The waiting gate never edits fixture files, launches a worker or signals another
process. Its separate bounded payload tool creates only the prescribed binary.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import time

import bark_manual_pilot as common
import bark_recovery_fixture as fixture

WORK=Path(__file__).resolve().parents[2]
DOC=WORK/'migration/docs/bark/workflow-v2'
ROOT=WORK/'v2-local/task-worktrees/002'
FIXTURE=ROOT/'qualification/native-sonnet-recovery'
OP='task-002-native-recovery-20261103-phase1'
COMPAT_OP='task002-native-gate-runtime-compat-20261103'
STAGE=WORK/'v2-local/state/pilots/002/submissions'/OP
BINDING=DOC/'pilots/TASK-002-DISPATCH-BINDING.json'
TASK=DOC/'pilots/TASK-002-FROZEN-ADMISSION.json'
BASE='0c600fe8275746ec8fa4a39e33b9b3e128e74bcd'
SPEC='b8ee02f501aaa8d3e8fb1f11741214d17260480d32cac2fbfccf15d56b69ea51'

def require(ok,message):
    if not ok:raise ValueError(message)

class GateInterrupted(Exception):
    def __init__(self,signum):self.signum=signum

def bound_task(binding,task,operation,nonce):
    require(operation==OP and binding['phase1_operation']==OP,'Wrong gate operation')
    require(isinstance(nonce,str) and re.fullmatch('[0-9a-f]{32}',nonce) and
            nonce==binding['phase1_nonce'],'Wrong gate nonce')
    require(task['id']=='002' and task['issue_url']=='https://github.com/cffbarkman-oss/BLOOM/issues/17' and
            task['implementor']=='CLAUDE 2' and task['model']=='claude-sonnet-5-5','Wrong task/worker')
    require(task['base_commit']==BASE and task['specification']['sha256']==SPEC and
            task['ownership_epoch']==1 and task['assignment_revision']==2,'Wrong reservation/base/spec')
    require(task['scope']==['qualification/native-sonnet-recovery/'] and task['risk']=='LOW','Wrong fixture scope')
    return task

def write_payload(root,task):
    root=Path(root)
    require(root.is_absolute() and root.resolve()==root and root.is_dir(),'Invalid fixture root')
    value=fixture.expected(task,1)['payload.bin']
    require(value==bytes(range(256)),'Unexpected binary fixture')
    fd=os.open(root/'payload.bin',os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o644)
    try:
        os.fchmod(fd,0o644)
        with os.fdopen(fd,'wb') as stream:
            stream.write(value);stream.flush();os.fsync(stream.fileno())
    except BaseException:
        # A partial original is evidence, not permission to overwrite/replay.
        raise
    return {'status':'CREATED_EXACT_TASK002_BINARY','bytes':len(value),'sha256':fixture.digest(value),
            'only_modified_file':'payload.bin','CONTROL_acceptance':False,'V2_active':False}

def wait_at_checkpoint(root,task,stage,operation,nonce):
    """Block a real tool call, with no model or reasoning deadline.

    Root/task/stage are supplied only by the fixed CLI binding in operational
    use. Tests may supply isolated temporary fixtures without running a model.
    """
    require(operation==OP and re.fullmatch('[0-9a-f]{32}',nonce),'Invalid gate identity')
    stage=Path(stage)
    require(stage.is_absolute() and stage.resolve()==stage and stage.is_dir(),'Invalid submission area')
    require(not (stage/'GATE-READY.json').exists() and not (stage/'GATE-EXIT.json').exists(),
            'Gate already has evidence; preserve and reconcile')
    modes={name:0o644 for name in ['INPUT.txt','RESULT.txt','payload.bin','CHECKPOINT.json']}
    checked=fixture.verify(Path(root),task,1,expected_modes=modes)
    for name in checked['files']:
        fd=os.open(Path(root)/name,os.O_RDONLY|os.O_NOFOLLOW)
        try:os.fsync(fd)
        finally:os.close(fd)
    ready={'operation_id':operation,'nonce':nonce,'gate_pid':os.getpid(),'gate_pgid':os.getpgid(0),
           'phase':1,'checkpoint_sha256':checked['checkpoint_sha256'],'files':checked['files'],
           'status':'GATE_WAITING_FOR_TARGETED_OPERATOR_INTERRUPT',
           'authority':'ADVISORY_ONLY_NOT_OPERATOR_PIN_OR_ACCEPTANCE','V2_active':False}
    return wait_for_interrupt(stage,ready)

def wait_for_interrupt(stage,ready):
    """Shared waiting path for the real fixture and explicit support test."""
    previous={}
    received=None
    writing_advisory=False
    def interrupted(signum,frame):
        nonlocal received
        if received is None:received=signum
        # A full stdout pipe must remain interruptible. Filesystem operations
        # instead finish or propagate their own error before reporting a signal.
        if writing_advisory:raise GateInterrupted(signum)
    for signum in (signal.SIGINT,signal.SIGTERM):
        previous[signum]=signal.signal(signum,interrupted)
    try:
        pending=stage/'.GATE-READY.pending'
        marker=stage/'GATE-READY.json'
        common.private_json(pending,ready)
        require(not os.path.lexists(marker),'Gate readiness already published')
        writing_advisory=True
        try:
            if received is not None:raise GateInterrupted(received)
            print(json.dumps(ready),flush=True)
        finally:
            writing_advisory=False
        # Keep both signals pending from before marker visibility through the
        # synchronous wait. Failure leaves existing publication evidence intact.
        mask=signal.pthread_sigmask(signal.SIG_BLOCK,previous)
        try:
            os.link(pending,marker)
            directory=os.open(stage,os.O_RDONLY)
            try:os.fsync(directory)
            finally:os.close(directory)
            pending.unlink()
            signum=received
            while signum is None:
                # Darwin can report SIGINT if a blocking sigwait is resumed by
                # SIGCONT. Consume only a signal already pending for this gate.
                pending_signals=signal.sigpending().intersection(previous)
                if pending_signals:
                    signum=signal.sigwait({min(pending_signals)})
                else:
                    time.sleep(0.05)
        finally:
            signal.pthread_sigmask(signal.SIG_SETMASK,mask)
        raise GateInterrupted(signum)
    except GateInterrupted as event:
        code=128+event.signum
        common.private_json(stage/'GATE-EXIT.json',{'operation_id':ready['operation_id'],'nonce':ready['nonce'],
          'gate_pid':os.getpid(),'received_signal':event.signum,'reported_exit_code':code,
          'classification':'GATE_SELF_REPORT_REQUIRES_OPERATOR_PROCESS_OUTCOME_READBACK',
          'fixture_modified_by_gate':False,'V2_active':False})
        return code
    finally:
        for signum,handler in previous.items():signal.signal(signum,handler)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--operation');parser.add_argument('--nonce')
    parser.add_argument('--profile-probe',action='store_true')
    parser.add_argument('--write-payload',action='store_true')
    parser.add_argument('--compatibility-wait',action='store_true')
    parser.add_argument('--verify-phase1',action='store_true')
    parser.add_argument('--verify-phase2',action='store_true')
    parser.add_argument('--verify-recovery-input',action='store_true')
    args=parser.parse_args()
    require(sum(bool(x) for x in [args.profile_probe,args.write_payload,args.compatibility_wait,
                                  args.verify_phase1,args.verify_phase2,args.verify_recovery_input])<=1,'Mixed helper modes')
    if args.profile_probe:
        require(args.operation is None and args.nonce is None and not args.write_payload and not args.compatibility_wait,'Mixed gate/probe modes')
        # No Task002 writes, readiness marker, waiting process or admission.
        print(json.dumps({'status':'PASS_GATE_COMMAND_STARTUP_ONLY','pid':os.getpid(),
          'model_execution_proven_by_this_helper':False,'checkpoint_created':False,
          'interruption_or_recovery':False,'task_admitted':False,'V2_active':False}))
        return 0
    if args.compatibility_wait:
        require(not args.write_payload and args.operation==COMPAT_OP,'Wrong compatibility mode')
        binding=json.loads(common.raw(DOC/'pilots/TASK-002-ENV-PROBE-BINDING.json'))
        require(args.nonce==binding['nonce'] and re.fullmatch('[0-9a-f]{32}',args.nonce),'Compatibility nonce changed')
        stage=WORK/'v2-local/state/pilots/002/submissions'/COMPAT_OP
        require(stage.is_dir() and stage.resolve()==stage,'Compatibility staging missing')
        require(not (stage/'GATE-READY.json').exists() and not (stage/'GATE-EXIT.json').exists(),'Compatibility attempt already exists')
        ready={'operation_id':COMPAT_OP,'nonce':args.nonce,'gate_pid':os.getpid(),'gate_pgid':os.getpgid(0),
               'status':'GATE_WAITING_FOR_TARGETED_OPERATOR_INTERRUPT','authority':'ADVISORY_ONLY_SUPPORT_COMPATIBILITY',
               'actual_task002_implementation':False,'fixture_created':False,'task_admitted':False,'V2_active':False}
        return wait_for_interrupt(stage,ready)
    if args.verify_phase2 or args.verify_recovery_input:
        binding=json.loads(common.raw(DOC/'pilots/TASK-002-RECOVERY-BINDING.json'))
        task_raw=common.raw(DOC/'pilots/TASK-002-FROZEN-RECOVERY.json')
        require(hashlib.sha256(task_raw).hexdigest()==binding['task_sha256'],'Frozen recovery task changed')
        task=bound_task(binding,next(t for t in json.loads(task_raw)['tasks'] if t['id']=='002'),OP,binding['phase1_nonce'])
        require(args.operation=='task-002-native-recovery-20261103-fresh-session' and args.nonce==binding['phase1_nonce'],
                'Wrong read-only recovery check identity')
        pin_raw=common.raw(DOC/'pilots/TASK-002-RECOVERY-PIN.json')
        require(hashlib.sha256(pin_raw).hexdigest()==binding['recovery_pin_sha256'],'External recovery pin changed')
        pin=json.loads(pin_raw)
        phase=1 if args.verify_recovery_input else 2
        modes={name:row['mode'] for name,row in pin['files'].items()}
        if phase==2:modes['COMPLETION.md']=0o644
        checked=fixture.verify(FIXTURE,task,phase,checkpoint_sha256=pin['checkpoint_sha256'],expected_modes=modes)
        print(json.dumps({'fixture_check':checked,'authority':'READ_ONLY_CHECK_NOT_ADMISSION_OR_INDEPENDENT_ACCEPTANCE'}))
        return 0
    binding=json.loads(common.raw(BINDING));task_raw=common.raw(TASK)
    require(hashlib.sha256(task_raw).hexdigest()==binding['task_sha256'],'Frozen task changed')
    register=json.loads(task_raw)
    task=bound_task(binding,next(t for t in register['tasks'] if t['id']=='002'),args.operation,args.nonce)
    if args.verify_phase1:
        checked=fixture.verify(FIXTURE,task,1,expected_modes={name:0o644 for name in [*fixture.FILES,'CHECKPOINT.json']})
        print(json.dumps({'fixture_check':checked,'authority':'READ_ONLY_CHECK_NOT_ADMISSION_OR_INDEPENDENT_ACCEPTANCE'}))
        return 0
    if args.write_payload:
        print(json.dumps(write_payload(FIXTURE,task)))
        return 0
    return wait_at_checkpoint(FIXTURE,task,STAGE,args.operation,args.nonce)

if __name__=='__main__':raise SystemExit(main())
