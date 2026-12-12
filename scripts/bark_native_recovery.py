"""Owner-operated, one-shot native Task002 interruption and fresh recovery.

No GitHub credentials/writes, integration, model substitution, automatic restart
or background coordinator. Source freshness is an admission gate, never a model
execution deadline. An uncertain process outcome blocks recovery.
"""
import argparse
import codecs
import copy
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import signal
import stat
import subprocess
import sys
import time

import bark_manual_pilot as common
import bark_native_recovery_gate as gate
import bark_recovery_fixture as fixture

WORK=gate.WORK;DOC=gate.DOC;ROOT=gate.ROOT
STATE=WORK/'v2-local/control-records/pilot-dispatch/002'
PROFILE=WORK/'v2-local/state/pilots/002/claude.settings.json'
CONTEXT=WORK/'v2-local/state/pilots/002/CONTEXT-RECOVERY.txt'
OP1=gate.OP;OP2='task-002-native-recovery-20261103-fresh-session'
CHECKPOINT_CORRECTION='task-002-checkpoint-gate-correction-20261103'
HELPER=Path(gate.__file__).resolve()
REG=DOC/'pilots/TASK-002-FROZEN-ADMISSION.json'
BIND=gate.BINDING
CLAUDE=(WORK/'tools/claude-2.1.312/node_modules/.bin/claude').resolve()
PYTHON=Path('/Library/Developer/CommandLineTools/Library/Frameworks/Python3.framework/Versions/3.9/Resources/Python.app/Contents/MacOS/Python').resolve()
ENV={k:v for k,v in os.environ.items() if k in ['PATH','HOME','LANG','LC_ALL','TMPDIR','USER','LOGNAME','SHELL']}
ENV['CLAUDE_CODE_SUBPROCESS_ENV_SCRUB']='1'
GIT_ENV={'PATH':'/usr/bin:/bin','GIT_CONFIG_GLOBAL':'/dev/null','GIT_CONFIG_NOSYSTEM':'1','GIT_NO_REPLACE_OBJECTS':'1'}

def require(ok,message):
    if not ok:raise ValueError(message)
class MissingObservation(ValueError):
    """A streaming observation may not have reached the operator yet."""
def raw(p):return common.raw(p)
def digest(value):return hashlib.sha256(value).hexdigest()
def file_digest(path):
    path=Path(path);require(path.is_absolute() and path.resolve()==path,'Noncanonical executable')
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(fd,'rb') as stream:
        before=os.fstat(stream.fileno());require(stat.S_ISREG(before.st_mode) and before.st_size<=512*1024*1024,'Invalid executable file')
        value=hashlib.file_digest(stream,'sha256').hexdigest();after=os.fstat(stream.fileno())
        require((before.st_ino,before.st_size,before.st_mtime_ns)==(after.st_ino,after.st_size,after.st_mtime_ns),'Executable changed during pinning')
        return value
def load(p):return json.loads(raw(p))
def record(folder,name,value):common.private_json(folder/name,value)
def utc():return datetime.datetime.now(datetime.timezone.utc).isoformat()
def stage(operation):return WORK/'v2-local/state/pilots/002/submissions'/operation

def git_state():
    cmd=['/usr/bin/git','--no-optional-locks','--no-replace-objects','-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','-C',str(ROOT)]
    return {name:subprocess.check_output(cmd+args,env=GIT_ENV,text=True).strip()
      for name,args in [('head',['rev-parse','HEAD']),('status',['status','--porcelain','--untracked-files=all'])]}

def source_guard(task):
    import bark_handoff as handoff
    require(handoff.git(ROOT,'rev-parse','HEAD').decode().strip()==gate.BASE,'Worker source base changed')
    changed={name.decode() for name in handoff.git(ROOT,'diff','--name-only','-z','HEAD','--').split(b'\0') if name}
    changed|={name.decode() for name in handoff.git(ROOT,'ls-files','--others','--exclude-standard','-z').split(b'\0') if name}
    require(all(handoff.covered(name,task['scope']) for name in changed),'Worker changed source outside assigned fixture')
    return {'head':gate.BASE,'worker_index_sha256':digest(handoff.git(ROOT,'ls-files','--stage','-v','-z')),
      'shared_index_sha256':file_digest(WORK/'bark-core/.git/index'),'changed_paths':sorted(changed),
      'coverage':'Git diff/index/source membership observation; full bytes/modes are separately captured for CONTROL acceptance'}

def process_table():
    # Inventory only PID/parent/group/state; discard unrelated rows. Command
    # text is fetched separately only for an already identified owned gate PID.
    text=subprocess.check_output(['/bin/ps','-axo','pid=,ppid=,pgid=,stat='],env=GIT_ENV,text=True)
    rows={}
    for line in text.splitlines():
        values=line.split()
        if len(values)==4:
            pid,parent,pgid=map(int,values[:3]);rows[pid]={'pid':pid,'ppid':parent,'pgid':pgid,'stat':values[3]}
    return rows

def descendants(table,leader):
    owned={leader};changed=True
    while changed:
        previous=len(owned);owned|={pid for pid,row in table.items() if row['ppid'] in owned};changed=len(owned)!=previous
    return {pid:table[pid] for pid in owned if pid in table}

def process_identity(pid):
    return subprocess.check_output(['/bin/ps','-p',str(pid),'-o','lstart=,command='],env=GIT_ENV,text=True).strip()

def read_events(path):
    # A writer can end the current read in the middle of one UTF-8 character.
    # Invalid interior bytes still fail; only an unfinished final character waits.
    return codecs.getincrementaldecoder('utf-8')().decode(Path(path).read_bytes(),final=False)

def stream_rows(events):
    lines=events.splitlines(keepends=True)
    for index,line in enumerate(lines):
        if not line.strip():continue
        try:row=json.loads(line)
        except ValueError:
            if index==len(lines)-1 and not line.endswith('\n'):return
            raise ValueError('Corrupt complete native event record; preserve and reconcile') from None
        require(isinstance(row,dict),'Invalid native event record type')
        yield row

def native_message(row):
    message=row.get('message')
    if isinstance(message,dict):return message
    require(row.get('type') not in ['assistant','user'],'Invalid native conversation message object')
    # Native status/permission/result events may contain scalar messages.
    # They are metadata, never tool calls or tool-result evidence.
    return {}

def pending_gate(events,command):
    calls={};finished=set()
    for row in stream_rows(events):
        if row.get('type') not in ['assistant','user']:continue
        content=native_message(row).get('content',[])
        if not isinstance(content,list):continue
        for item in content:
            if not isinstance(item,dict):continue
            if row['type']=='assistant' and item.get('type')=='tool_use' and item.get('name')=='Bash' and item.get('input',{}).get('command')==command:
                require(item['input'].get('run_in_background',False) is False,'Gate was backgrounded')
                calls[item['id']]=item
            if row['type']=='user' and item.get('type')=='tool_result':finished.add(item.get('tool_use_id'))
    if not calls:raise MissingObservation('Gate tool invocation not yet observed')
    require(len(calls)==1,'Exactly one actual gate tool invocation is required')
    key=next(iter(calls));require(key not in finished,'Gate tool already returned; not a live interruption point')
    return key

def native_identity(events):
    sessions=set();models=set();reads={};succeeded=set()
    for row in stream_rows(events):
        if row.get('type') not in ['system','assistant','user','result']:continue
        if row.get('session_id'):sessions.add(row['session_id'])
        message=native_message(row)
        if row.get('type')=='assistant' and message.get('model'):models.add(message['model'])
        content=message.get('content',[])
        if not isinstance(content,list):continue
        for item in content:
            if not isinstance(item,dict):continue
            if row['type']=='assistant' and item.get('type')=='tool_use' and item.get('name')=='Read':
                reads[item['id']]=item.get('input',{}).get('file_path')
            if row['type']=='user' and item.get('type')=='tool_result' and item.get('is_error') is not True:
                succeeded.add(item.get('tool_use_id'))
    if not sessions or not models:raise MissingObservation('Native session/model metadata not yet observed')
    require(len(sessions)==1 and models=={'claude-sonnet-5-5'},'Actual native model/session metadata substituted')
    return {'session_id':next(iter(sessions)),'observed_models':sorted(models),
            'successful_native_reads':sorted({path for key,path in reads.items() if key in succeeded and isinstance(path,str)}),
            'scope':'Observed native metadata and matched successful Read calls; not acceptance or billing'}

def recovery_check_command(binding,flag):
    return shlex.join([binding['python_executable']['path'],'-B',str(HELPER),flag,
      '--operation',OP2,'--nonce',binding['phase1_nonce']])

def context_before_effects(events,required):
    calls={};reads=set()
    for row in stream_rows(events):
        content=native_message(row).get('content',[])
        if not isinstance(content,list):continue
        for item in content:
            if not isinstance(item,dict):continue
            if row.get('type')=='assistant' and item.get('type')=='tool_use':
                require(item['id'] not in calls,'Duplicate native tool ID')
                calls[item['id']]=item
                if item.get('name') in ['Write','Edit','Bash']:
                    require(set(required).issubset(reads),'Native effects preceded successful required context reads')
            if row.get('type')=='user' and item.get('type')=='tool_result' and item.get('is_error') is not True:
                call=calls.get(item.get('tool_use_id'),{})
                if call.get('name')=='Read':reads.add(call.get('input',{}).get('file_path'))
    return {'status':'PASS_REQUIRED_CONTEXT_READS_COMPLETED_BEFORE_EFFECTS','required_read_count':len(set(required))}

def recovery_sequence(events,binding):
    """Verify completed public tool ordering, not reasoning or acceptance."""
    expected_input=recovery_check_command(binding,'--verify-recovery-input')
    expected_final=recovery_check_command(binding,'--verify-phase2')
    handoff_prefix=[binding['python_executable']['path'],'-B',str(WORK/'migration/scripts/bark_handoff.py')]
    handoff_commands={
      shlex.join(handoff_prefix+['capture',str(ROOT),str(stage(OP2)/'EXECUTION-CONTRACT.json'),'002',
                                str(stage(OP2)/'EVIDENCE.json'),str(stage(OP2)/'snapshot')]):'capture',
      shlex.join(handoff_prefix+['verify',str(stage(OP2)/'snapshot')]):'verify'}
    calls={};reads=set();pending_effects=set();pending_verifiers=set();completed=set()
    input_verified=False;final_verified=False;latest_final=None;latest_input=None
    for row in stream_rows(events):
        content=native_message(row).get('content',[])
        if not isinstance(content,list):continue
        for item in content:
            if not isinstance(item,dict):continue
            if row.get('type')=='assistant' and item.get('type')=='tool_use':
                key=item['id'];require(key not in calls,'Duplicate native tool ID')
                calls[key]=item;name=item.get('name');command=item.get('input',{}).get('command')
                if name in ['Write','Edit','Bash']:
                    require(not pending_verifiers,'Recovery effect or check overlaps unfinished verification')
                if name=='Bash':
                    require(item.get('input',{}).get('run_in_background') is not True,'Background recovery command')
                    require(command in [expected_input,expected_final] or command in handoff_commands,
                            'Unexpected recovery command')
                if name=='Bash' and command==expected_input:
                    require(not pending_effects,'Input verification overlaps unfinished effects')
                    require(item.get('input',{}).get('run_in_background') is not True,'Background recovery verifier')
                    input_verified=False;final_verified=False;latest_input=key;pending_verifiers.add(key)
                elif name in ['Write','Edit','Bash']:
                    require(input_verified and set(binding['required_native_reads']).issubset(reads),
                            'Recovery attempted effects before successful context/checkpoint verification')
                    final_verified=False
                    if name=='Bash' and command==expected_final:
                        require(not pending_effects,'Final verification overlaps unfinished effects')
                        require(item.get('input',{}).get('run_in_background') is not True,'Background recovery verifier')
                        latest_final=key;pending_verifiers.add(key)
                    else:pending_effects.add(key)
            if row.get('type')!='user' or item.get('type')!='tool_result':continue
            key=item.get('tool_use_id')
            require(key in calls and key not in completed,'Unmatched or duplicate native tool result')
            completed.add(key);call=calls[key]
            pending_verifiers.discard(key)
            if key in pending_effects:
                pending_effects.remove(key);final_verified=False
            if call.get('name')=='Read' and item.get('is_error') is not True:
                reads.add(call.get('input',{}).get('file_path'))
            command=call.get('input',{}).get('command')
            if call.get('name')=='Bash' and command in handoff_commands:
                value=item.get('content','')
                if isinstance(value,list):value='\n'.join(x.get('text','') for x in value if isinstance(x,dict))
                require(item.get('is_error') is not True and isinstance(value,str) and
                        value.strip()=='PASS: '+handoff_commands[command]+'; no integration or production action',
                        'Native handoff command completion not observed')
            if call.get('name')!='Bash' or command not in [expected_input,expected_final]:continue
            if item.get('is_error') is True:
                if command==expected_input:input_verified=False
                final_verified=False;continue
            value=item.get('content','')
            if isinstance(value,list):value='\n'.join(x.get('text','') for x in value if isinstance(x,dict))
            try:check=json.loads(value)['fixture_check']
            except (ValueError,TypeError,KeyError):raise ValueError('Native fixture check result not observed') from None
            require(check.get('status')=='PASS_FIXTURE_BYTES_AND_CHECKPOINT_ONLY' and
                    type(check.get('phase')) is int and check['phase']==(1 if command==expected_input else 2),
                    'Native fixture check did not verify the required phase')
            require(not pending_effects,'Verifier result overlaps unfinished effects')
            if command==expected_input:
                require(key==latest_input,'Stale input-verifier result');input_verified=True
            else:
                require(key==latest_final,'Stale final-verifier result');final_verified=True
    require(input_verified and final_verified and not pending_effects and not pending_verifiers,'Actual completed recovery input/final checks missing')
    return {'status':'PASS_OBSERVED_NATIVE_CONTEXT_AND_CHECKPOINT_BEFORE_EFFECTS_AND_FINAL_CHECK',
            'scope':'Public native tool sequence only; independent handoff/CONTROL acceptance remains'}

def ready_identity(value,process,table,task,expected_nonce,command_text,gate_command,expected_operation=OP1,expected_helper=None):
    require(expected_operation in [OP1,CHECKPOINT_CORRECTION],'Unapproved gate operation')
    helper=HELPER if expected_helper is None else Path(expected_helper)
    require(helper in [HELPER,WORK/'migration/scripts/bark_checkpoint_gate.py'],'Unapproved gate helper')
    require(process.poll() is None,'Native session already exited')
    owned=descendants(table,process.pid)
    require(table.get(process.pid,{}).get('pgid')==process.pid,'Native process group ownership changed')
    pid=value.get('gate_pid');require(type(pid) is int and pid!=process.pid and pid in owned,'Gate PID is not an owned descendant')
    require(value.get('operation_id')==expected_operation and value.get('nonce')==expected_nonce and value.get('phase')==1,'Gate operation/nonce/phase mismatch')
    require(value.get('gate_pgid')==table[pid]['pgid'] and 'Z' not in table[pid]['stat'] and 'T' not in table[pid]['stat'],
            'Gate is not a live waiting child')
    args=shlex.split(command_text)
    require(args==shlex.split(gate_command),'Gate process command is not the exact bound invocation')
    require(str(helper) in args and '--operation' in args and '--nonce' in args,'Unexpected gate process command')
    require(args[args.index('--operation')+1]==expected_operation and args[args.index('--nonce')+1]==expected_nonce,'Gate process arguments changed')
    checked=fixture.verify(gate.FIXTURE,task,1,expected_modes={n:0o644 for n in [*fixture.FILES,'CHECKPOINT.json']})
    require(value.get('files')==checked['files'] and value.get('checkpoint_sha256')==checked['checkpoint_sha256'],'Untrusted readiness differs from independent file verification')
    return {'operation_id':expected_operation,'nonce':expected_nonce,'task_id':'002',
            'native_pid':process.pid,'native_pgid':process.pid,'gate_pid':pid,'gate_pgid':table[pid]['pgid'],
            'native_process_identity':process_identity(process.pid),'gate_process_identity':process_identity(pid),
            'owned_before_signal':list(owned.values()),'checkpoint':checked,'command':gate_command}

def interrupt_at_gate(process,verified,folder,table_fn=process_table,killpg=os.killpg,kill=os.kill,identity_fn=process_identity):
    require(process.poll() is None,'Native session exited before interruption intent')
    latest=descendants(table_fn(),process.pid)
    require(latest.get(process.pid,{}).get('pgid')==process.pid and
            latest.get(verified['gate_pid'],{}).get('pgid')==verified['gate_pgid'],
            'Process identity changed before signal')
    require(identity_fn(process.pid)==verified['native_process_identity'] and
            identity_fn(verified['gate_pid'])==verified['gate_process_identity'],'PID birth/command identity changed before signal')
    intent={**verified,'owned_immediately_before_signal':list(latest.values()),
            'utc':utc(),'target_signal':'SIGINT','force_escalation':False,'V2_active':False}
    record(folder,'INTERRUPTION-INTENT.json',intent)
    require(process.poll() is None,'Native session exited; no signal sent')
    killpg(process.pid,signal.SIGINT)
    if verified['gate_pgid']!=process.pid:
        # Some native tool runners own a separate group. Signal only the exact
        # observed gate PID too; never an unverified group or broad process name.
        try:
            current=table_fn().get(verified['gate_pid'])
            if current and current['pgid']==verified['gate_pgid'] and identity_fn(verified['gate_pid'])==verified['gate_process_identity']:
                kill(verified['gate_pid'],signal.SIGINT)
        except (ProcessLookupError,subprocess.CalledProcessError):pass
    try:code=process.wait(timeout=20)
    except subprocess.TimeoutExpired:code=None
    after=table_fn();known={r['pid'] for r in verified['owned_before_signal']}|set(latest)
    survivors={pid:after[pid] for pid in known if pid in after and 'Z' not in after[pid]['stat']}
    survivors.update({pid:r for pid,r in descendants(after,process.pid).items() if 'Z' not in r['stat']})
    for pid in known:
        survivors.update({child:r for child,r in descendants(after,pid).items() if 'Z' not in r['stat']})
    result={'utc':utc(),'operation_id':verified.get('operation_id',OP1),'native_pid':process.pid,'native_exit_code':code,
      'owned_survivors':list(survivors.values()),'gate_pid_still_observed':verified['gate_pid'] in after,
      'tracked_owned_pids':sorted(known),
      'child_numeric_exit_status':'UNAVAILABLE_UNLESS_REPORTED_BY_GATE; operator is not its wait parent',
      'verdict':'PASS_TARGETED_INTERRUPTION_AND_OBSERVED_QUIESCENCE' if code is not None and not survivors else 'BLOCKED_UNCERTAIN_PROCESS_OUTCOME',
      'force_escalation':False,'automatic_restart':False,'V2_active':False}
    record(folder,'INTERRUPTION-OUTCOME.json',result)
    require(code is not None and not survivors,'Owned process outcome unresolved; preserve and reconcile, no recovery')
    return result

def qualified(phase):
    require(sys.version_info>=(3,11),'Use the already qualified bundled owner Python runtime')
    binding_path=BIND if phase==1 else DOC/'pilots/TASK-002-RECOVERY-BINDING.json'
    register_path=REG if phase==1 else DOC/'pilots/TASK-002-FROZEN-RECOVERY.json'
    qualification_path=STATE/('QUALIFIED-PHASE1.json' if phase==1 else 'QUALIFIED-RECOVERY.json')
    require(STATE.resolve()==STATE and STATE.stat().st_uid==os.getuid() and STATE.stat().st_mode&0o077==0,'Unsafe operator state directory')
    require(qualification_path.stat().st_uid==os.getuid() and qualification_path.stat().st_mode&0o077==0,'Unsafe protected qualification')
    binding=load(binding_path);qualified_record=load(qualification_path)
    require(qualified_record['verdict']=='ACCEPT_EXACT_TASK002_NATIVE_DISPATCH_AND_RECOVERY','Dispatcher unqualified')
    require(qualified_record.get('independent_security_review')=='PASS' and qualified_record.get('native_CONTROL_review')=='PASS',
            'Required independent qualifications missing')
    require(qualified_record['binding_sha256']==digest(raw(binding_path)),'Dispatch binding changed')
    require(qualified_record['source_sha256']==digest(raw(Path(__file__))) and qualified_record['gate_sha256']==digest(raw(HELPER)),
            'Unreviewed dispatcher/gate source')
    expiry=datetime.datetime.fromisoformat(binding['admission_valid_until'])
    require(expiry.tzinfo is not None and datetime.datetime.now(datetime.timezone.utc)<expiry,'Admission source needs operator refresh; ownership is not revoked')
    paths={'task':register_path,'profile':PROFILE,'context':CONTEXT,'common':Path(common.__file__),
           'fixture_helper':Path(fixture.__file__),'handoff':WORK/'migration/scripts/bark_handoff.py',
           'current_export':DOC/'tasks/CURRENT-TASK-EXPORT.json','assignment':DOC/'pilots'/('TASK-002-PHASE1-ASSIGNMENT.txt' if phase==1 else 'TASK-002-RECOVERY-ASSIGNMENT.txt')}
    for key,path in paths.items():require(digest(raw(path))==binding['sha256'][key if key!='assignment' else 'phase'+str(phase)+'_assignment'],'Reviewed source changed: '+key)
    require(digest(raw(PROFILE))=='3f1ed8e98b7b4e4dfbdb34e43c23d9e861f905ed498edfd419869554fd0f756a','Native permission profile changed')
    reg=load(register_path);require(digest(raw(register_path))==binding['task_sha256'],'Task hash mismatch')
    task=next(t for t in reg['tasks'] if t['id']=='002')
    gate.bound_task(binding,task,OP1,binding['phase1_nonce'])
    require(task['status']==('Reserved' if phase==1 else 'Implementing') and task['reservation_status']=='ADMITTED_FINITE_MIGRATION_PILOT' and
            task['manual_owner_dispatch']==('OWNER_LAUNCH_PENDING' if phase==1 else 'OWNER_PHASE1_DISPATCH_OBSERVED_RECOVERY_PENDING'),
            'No current finite reservation')
    export=load(DOC/'tasks/CURRENT-TASK-EXPORT.json');require(export['tasks']==reg['tasks'],'Current canonical export changed')
    import bark_handoff
    bark_handoff.check_tasks(reg)
    require(next(t for t in reg['tasks'] if t['id']=='001')['status']=='Merged & Verified','Task001 prerequisite not complete')
    require(git_state()['head']==gate.BASE,'Prepared source base changed')
    require(digest(raw(ROOT/'docs/bark/workflow-v2/pilots/NATIVE-SONNET-RECOVERY-SPEC.md'))==gate.SPEC,'Tracked specification changed')
    for key in ['claude_executable','python_executable']:
        require(Path(binding[key]['path'])==(CLAUDE if key=='claude_executable' else PYTHON),'Unapproved executable path')
        require(file_digest(Path(binding[key]['path']))==binding[key]['sha256'],'Native executable changed')
    operation=OP1 if phase==1 else OP2;folder=STATE/operation
    require(folder.is_dir() and folder.resolve()==folder and folder.stat().st_uid==os.getuid() and
            folder.stat().st_mode&0o077==0 and not any(folder.iterdir()),'Operation already has records or unsafe owner state; preserve and reconcile')
    parent=stage(operation).parent
    require(parent.is_dir() and parent.resolve()==parent and parent.stat().st_uid==os.getuid() and parent.stat().st_mode&0o022==0,
            'Submission parent missing or unsafe')
    require(not stage(operation).exists(),'Staging already exists; no replay')
    if phase==1:require(git_state()['status']=='','Prepared checkout changed')
    else:
        evidence_operation=interruption_operation(binding)
        for name in ['INTERRUPTION-INTENT.json','INTERRUPTION-OUTCOME.json','CHECKPOINT-PIN.json',
                     'NATIVE-IDENTITY.json','SOURCE-AFTER-INTERRUPTION.json','PRESERVATION.json']:
            require(digest(raw(STATE/evidence_operation/name))==binding['phase1_evidence_sha256'][name],'Reviewed interruption evidence changed: '+name)
        outcome=load(STATE/evidence_operation/'INTERRUPTION-OUTCOME.json')
        require(outcome['verdict']=='PASS_TARGETED_INTERRUPTION_AND_OBSERVED_QUIESCENCE' and
                outcome['native_exit_code'] is not None and outcome['owned_survivors']==[],'Actual interruption unresolved')
        native=load(STATE/evidence_operation/'NATIVE-IDENTITY.json')
        require(native['observed_models']==['claude-sonnet-5-5'] and native['session_id'],'Original native session not qualified')
        excluded=binding['excluded_native_session_ids']
        require(isinstance(excluded,list) and native['session_id'] in excluded,'Interrupted session exclusion missing')
        if evidence_operation==CHECKPOINT_CORRECTION:
            require('d8b06442-8f64-4254-860b-966c229e6d8d' in excluded,'Original writing session exclusion missing')
            intent=load(STATE/evidence_operation/'INTERRUPTION-INTENT.json')
            require(intent['operation_id']==outcome['operation_id']==evidence_operation and
                    intent['target_signal']=='SIGINT' and intent['nonce']==binding['interruption_evidence_nonce'],
                    'Correction interruption identity changed')
            for name in ['GATE-READY.json','GATE-EXIT.json']:
                require(digest(raw(stage(evidence_operation)/name))==binding['interruption_stage_sha256'][name],
                        'Correction gate evidence changed: '+name)
            exited=load(stage(evidence_operation)/'GATE-EXIT.json')
            require(exited['operation_id']==evidence_operation and exited['nonce']==intent['nonce'] and
                    exited['gate_pid']==intent['gate_pid'] and exited['received_signal']==2 and
                    exited['reported_exit_code']==130,'Correction gate SIGINT evidence missing')
        require(source_guard(task)==load(STATE/evidence_operation/'SOURCE-AFTER-INTERRUPTION.json'),'Interrupted source/index changed before recovery')
        pin=load(STATE/evidence_operation/'CHECKPOINT-PIN.json')
        checked=fixture.verify(gate.FIXTURE,task,1,checkpoint_sha256=pin['checkpoint_sha256'],expected_modes={n:r['mode'] for n,r in pin['files'].items()})
        require(checked==pin,'Interrupted fixture changed before recovery')
        require(digest(raw(DOC/'pilots/TASK-002-RECOVERY-PIN.json'))==binding['recovery_pin_sha256'],'External recovery pin changed')
    return binding,reg,task,folder,operation

def interruption_operation(binding):
    # Explicit, protected evidence selection. Never fall back to the failed
    # writing session or copy a corrected receipt into its historical folder.
    operation=binding['interruption_evidence_operation']
    require(operation in [OP1,CHECKPOINT_CORRECTION],'Unapproved interruption evidence operation')
    return operation

def command(binding,prompt,phase):
    gate_command=shlex.join([binding['python_executable']['path'],'-B',str(HELPER),'--operation',OP1,'--nonce',binding['phase1_nonce']])
    # File-tool permissions come only from the unchanged path-scoped native
    # settings. Never add bare Read/Write/Edit command-line allow rules.
    allowed=['Bash('+binding['python_executable']['path']+' -B '+str(HELPER)+' *)',
             'Bash('+binding['python_executable']['path']+' -B '+str(WORK/'migration/scripts/bark_handoff.py')+' *)']
    argv=[binding['claude_executable']['path'],'--print','--model','claude-sonnet-5-5','--output-format','stream-json','--verbose',
      '--tools','Read,Write,Edit,Bash','--allowedTools',','.join(allowed),
      '--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--setting-sources','','--settings',str(PROFILE),
      '--append-system-prompt',raw(CONTEXT).decode(),'--',prompt]
    require(not any(x in argv for x in ['--resume','--continue','--dangerously-skip-permissions','--max-turns','--max-budget-usd']),
            'Fresh-session/security policy violated')
    return argv,gate_command

def run(phase):
    binding,reg,task,folder,operation=qualified(phase)
    require(sys.stdin.isatty(),'Manual owner Terminal dispatch required')
    phrase='DISPATCH TASK002' if phase==1 else 'RECOVER TASK002'
    print('Task002 / native Sonnet5.5 / LOW harmless five-file fixture. '+
          ('One actual checkpoint/tool-call interruption; no automatic recovery.' if phase==1 else 'New native session; immutable checkpoint and remaining steps only.'))
    print('No commits/pushes/PRs/merge/activation. No model execution-time ceiling.')
    require(input('Type '+phrase+' to continue: ')==phrase,'Owner did not dispatch')
    binding,reg,task,folder,operation=qualified(phase)
    initial_source=source_guard(task)
    if phase==1:require(initial_source['changed_paths']==[],'Prepared source is not clean')
    record(folder,'STARTED.json',{'operation_id':operation,'manual_owner_dispatch':True,'utc':utc(),'phase':phase,'base':gate.BASE,'revision':2,'V2_active':False})
    record(folder,'SOURCE-BEFORE.json',initial_source)
    stage(operation).mkdir(mode=0o700,exist_ok=False)
    execution=copy.deepcopy(reg)
    executed_task=next(t for t in execution['tasks'] if t['id']=='002')
    executed_task['status']='Implementing'
    executed_task['manual_owner_dispatch']=('OWNER_PHASE1_MANUAL_DISPATCH_OBSERVED' if phase==1 else 'OWNER_PHASE2_MANUAL_DISPATCH_OBSERVED')
    execution['authority']='Derived exact current canonical reservation plus observed owner Terminal dispatch; not another task queue'
    record(stage(operation),'EXECUTION-CONTRACT.json',execution)
    record(folder,'EXECUTION-CONTRACT-PIN.json',{'sha256':digest(raw(stage(operation)/'EXECUTION-CONTRACT.json')),
      'operation_id':operation,'manual_dispatch_tag':executed_task['manual_owner_dispatch'],'phase':phase,'V2_active':False})
    assignment=raw(DOC/'pilots'/('TASK-002-PHASE1-ASSIGNMENT.txt' if phase==1 else 'TASK-002-RECOVERY-ASSIGNMENT.txt')).decode()
    assignment+='\n\nOwner manual '+phrase+' observed for '+operation+'. Execute only the current finite task phase; no automatic next phase or acceptance.\n'
    assignment+='Actual execution contract: '+str(stage(operation)/'EXECUTION-CONTRACT.json')+'. Read it; use this exact derived contract for any final handoff capture.\n'
    argv,gate_command=command(binding,assignment,phase)
    p=None
    try:
        with (folder/'EVENTS.local.jsonl').open('x') as stdout,(folder/'STDERR.local.txt').open('x') as stderr:
            p=subprocess.Popen(argv,cwd=ROOT,env=ENV,stdin=subprocess.DEVNULL,stdout=stdout,stderr=stderr,start_new_session=True)
            record(folder,'PROCESS.json',{'pid':p.pid,'operation_id':operation,'dedicated_new_process_group':True,'utc':utc()})
            if phase==1:
                readiness=stage(operation)/'GATE-READY.json'
                while p.poll() is None:
                    if readiness.exists():
                        try:value=load(readiness)
                        except (ValueError,OSError):time.sleep(.05);continue
                        table=process_table();pid=value.get('gate_pid')
                        require(type(pid) is int and pid in descendants(table,p.pid),'Readiness names unowned process')
                        try:
                            stream=read_events(folder/'EVENTS.local.jsonl')
                            tool_id=pending_gate(stream,gate_command)
                            native=native_identity(stream)
                            if not set(binding['required_native_reads']).issubset(native['successful_native_reads']):
                                raise MissingObservation('Native Read results not yet observed')
                            native['context_sequence']=context_before_effects(stream,binding['required_native_reads'])
                        except MissingObservation:
                            time.sleep(.05);continue
                        text=subprocess.check_output(['/bin/ps','-p',str(pid),'-o','command='],env=GIT_ENV,text=True).strip()
                        verified=ready_identity(value,p,table,task,binding['phase1_nonce'],text,gate_command)
                        before_signal=source_guard(task)
                        require(before_signal['worker_index_sha256']==initial_source['worker_index_sha256'] and
                                before_signal['shared_index_sha256']==initial_source['shared_index_sha256'],'Source indexes changed during phase1')
                        verified['actual_pending_tool_id']=tool_id
                        record(folder,'NATIVE-IDENTITY.json',native)
                        record(folder,'CHECKPOINT-PIN.json',verified['checkpoint'])
                        result=interrupt_at_gate(p,verified,folder)
                        post=fixture.verify(gate.FIXTURE,task,1,checkpoint_sha256=verified['checkpoint']['checkpoint_sha256'],expected_modes={n:r['mode'] for n,r in verified['checkpoint']['files'].items()})
                        require(post==verified['checkpoint'],'Fixture changed across actual interruption')
                        record(folder,'PRESERVATION.json',post)
                        after_signal=source_guard(task);require(after_signal==before_signal,'Source/index changed across interruption')
                        record(folder,'SOURCE-AFTER-INTERRUPTION.json',after_signal)
                        print(json.dumps({'operation_id':operation,'outcome':result['verdict'],'checkpoint_sha256':post['checkpoint_sha256'],
                          'fresh_session_recovery':'NOT_STARTED_OWNER_MANUAL_COMMAND_REQUIRED','CONTROL_acceptance':False,'V2_active':False}))
                        return
                    time.sleep(.05)
                raise ValueError('Native session ended without a live qualified gate; no interruption claimed')
            code=p.wait()
            record(folder,'EXIT.json',{'operation_id':operation,'native_exit_code':code,'utc':utc(),'acceptance':False,'V2_active':False})
            require(code==0,'Fresh native session did not complete; preserve and reconcile')
            native=native_identity(read_events(folder/'EVENTS.local.jsonl'))
            require(native['session_id'] not in binding['excluded_native_session_ids'],'Recovery reused an earlier native session')
            require(set(binding['required_native_reads']).issubset(native['successful_native_reads']),
                    'Fresh-session checkpoint/context retrieval not proven')
            native['observed_recovery_sequence']=recovery_sequence(read_events(folder/'EVENTS.local.jsonl'),binding)
            record(folder,'NATIVE-IDENTITY.json',native)
            print(json.dumps({'operation_id':operation,'native_exit_code':code,'CONTROL_acceptance':False,'instruction':'Operator must independently verify context, exact fixture, complete uncommitted handoff and process outcome; do not rerun','V2_active':False}))
    except (Exception,KeyboardInterrupt) as error:
        # Never guess that the worker/children stopped, force-kill or start a
        # replacement. A live uncertain worker retains its files and ownership.
        facts={'operation_id':operation,'error_class':type(error).__name__,'owned_pid':p.pid if p else None,
          'native_exit_code':p.poll() if p else None,'outcome':'RECONCILIATION_REQUIRED_NO_REPLAY',
          'automatic_kill_or_restart':False,'preserve_all_files':True,'V2_active':False}
        try:record(folder,'RECONCILIATION-REQUIRED.json',facts)
        except Exception:pass
        print(json.dumps(facts),file=sys.stderr)
        raise ValueError('Native recovery operation stopped; preserve records and reconcile') from None

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('command',choices=['launch','recover']);args=p.parse_args()
    run(1 if args.command=='launch' else 2)

if __name__=='__main__':
    try:main()
    except (Exception,KeyboardInterrupt) as error:
        print('Task002 stopped: '+type(error).__name__+'. Preserve records; no blind rerun.',file=sys.stderr)
        raise SystemExit(1)
