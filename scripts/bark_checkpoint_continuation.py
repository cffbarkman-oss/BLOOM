"""Owner-manual Task002 correction: reuse checkpoint, qualify a real live gate.

No replay of original writes or source commits. A later recovery is separately
qualified and manually dispatched. No provider key or GitHub credentials used.
"""
from pathlib import Path
import json,os,shlex,subprocess,sys,time
import bark_native_recovery as r
import bark_checkpoint_gate as helper
OP=helper.OP
FOLDER=r.STATE/OP
QUAL=r.STATE/'QUALIFIED-CHECKPOINT-CORRECTION.json'
BIND=helper.BIND
HELPER=Path(helper.__file__).resolve()
REG=r.DOC/'pilots/TASK-002-CHECKPOINT-CORRECTION-TASKS.json'
ASSIGNMENT=r.DOC/'pilots/TASK-002-CHECKPOINT-CORRECTION-ASSIGNMENT.txt'

def preflight():
    q=r.load(QUAL);b=r.load(BIND)
    r.require(q['verdict']=='ACCEPT_EXACT_CHECKPOINT_GATE_CORRECTION_ONLY','Correction unqualified')
    for key,path in [('dispatcher',Path(__file__)),('parser',Path(r.__file__)),('gate',HELPER)]:
        r.require(r.digest(r.raw(path))==q[key+'_sha256'],'Correction source changed')
    r.require(q['binding_sha256']==r.digest(r.raw(BIND)),'Correction binding changed')
    import datetime
    expiry=datetime.datetime.fromisoformat(b['admission_valid_until'])
    r.require(expiry.tzinfo is not None and datetime.datetime.now(datetime.timezone.utc)<expiry,
      'Correction source needs operator refresh; ownership retained')
    r.require(QUAL.stat().st_uid==os.getuid() and QUAL.stat().st_mode&0o077==0 and
      FOLDER.is_dir() and FOLDER.resolve()==FOLDER and FOLDER.stat().st_uid==os.getuid() and
      FOLDER.stat().st_mode&0o077==0 and not any(FOLDER.iterdir()),'Unsafe or used correction state')
    r.require(not r.stage(OP).exists(),'Correction stage exists; no replay')
    for key,path in [('task',REG),('export',r.DOC/'tasks/CURRENT-TASK-EXPORT.json'),
      ('assignment',ASSIGNMENT),('profile',r.PROFILE),('context',r.CONTEXT),
      ('fixture_helper',Path(r.fixture.__file__)),('wait_helper',r.HELPER),
      ('common',Path(r.common.__file__)),('handoff',r.WORK/'migration/scripts/bark_handoff.py'),
      ('original_outcome',r.STATE/'phase1-existing-session-reconciliation-20261103/WATCHER-COMPLETE.json')]:
        r.require(r.digest(r.raw(path))==b['sha256'][key],'Correction input changed: '+key)
    r.require(b['sha256']['profile']=='3f1ed8e98b7b4e4dfbdb34e43c23d9e861f905ed498edfd419869554fd0f756a',
      'Worker profile expanded')
    for key,path in [('claude_executable',r.CLAUDE),('python_executable',r.PYTHON)]:
        r.require(b[key]['path']==str(path) and r.file_digest(path)==b[key]['sha256'],'Wrong native executable')
    reg=r.load(REG);task=next(t for t in reg['tasks'] if t['id']=='002')
    import bark_handoff
    bark_handoff.check_tasks(reg)
    r.require(next(t for t in reg['tasks'] if t['id']=='001')['status']=='Merged & Verified',
      'Task001 dependency is no longer complete')
    r.require(task['status']=='Reserved' and task['manual_owner_dispatch']=='OWNER_CHECKPOINT_CORRECTION_LAUNCH_PENDING' and
      task['reservation_status']=='ADMITTED_FINITE_MIGRATION_PILOT','No current correction reservation')
    r.require(reg['tasks']==r.load(r.DOC/'tasks/CURRENT-TASK-EXPORT.json')['tasks'],'Canonical task changed')
    original=r.load(r.STATE/'phase1-existing-session-reconciliation-20261103/WATCHER-COMPLETE.json')
    r.require(set(original['observed'])=={'37742','37865'},'Original kernel outcomes missing')
    table=r.process_table()
    r.require(all(pid not in table for pid in b['original_tracked_pids']),'Original owned process still present')
    r.require(r.source_guard(task)==b['source_before'],'Original source/index/checkpoint changed')
    helper.check(OP,b['nonce'])
    return b,reg,task

def run():
    b,reg,task=preflight()
    r.require(sys.stdin.isatty(),'Owner manual Terminal dispatch required')
    print('Task002 correction / native Sonnet5.5 / existing checkpoint reused. No fixture recreation or automatic recovery.')
    r.require(input('Type DISPATCH TASK002 CORRECTION: ')=='DISPATCH TASK002 CORRECTION','Owner did not dispatch')
    b,reg,task=preflight()
    r.record(FOLDER,'STARTED.json',{'utc':r.utc(),'operation_id':OP,'manual_owner_dispatch':True,
      'existing_checkpoint_reused':True,'original_operation_replayed':False,'V2_active':False})
    r.stage(OP).mkdir(mode=0o700,exist_ok=False)
    gate_command=shlex.join([str(r.PYTHON),'-B',str(HELPER),'--operation',OP,'--nonce',b['nonce']])
    prompt=r.raw(ASSIGNMENT).decode()
    argv=[str(r.CLAUDE),'--print','--model','claude-sonnet-5-5','--output-format','stream-json','--verbose',
      '--tools','Read,Bash','--allowedTools','Bash('+str(r.PYTHON)+' -B '+str(HELPER)+' *)',
      '--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--setting-sources','','--settings',str(r.PROFILE),
      '--append-system-prompt',r.raw(r.CONTEXT).decode(),'--',prompt]
    process=None
    try:
        with (FOLDER/'EVENTS.local.jsonl').open('x') as stdout,(FOLDER/'STDERR.local.txt').open('x') as stderr:
            process=subprocess.Popen(argv,cwd=r.ROOT,env=r.ENV,stdin=subprocess.DEVNULL,
              stdout=stdout,stderr=stderr,start_new_session=True)
            r.record(FOLDER,'PROCESS.json',{'utc':r.utc(),'pid':process.pid,'operation_id':OP})
            while process.poll() is None:
                ready=r.stage(OP)/'GATE-READY.json'
                if ready.exists():
                    stream=r.read_events(FOLDER/'EVENTS.local.jsonl')
                    try:
                        tool=r.pending_gate(stream,gate_command);native=r.native_identity(stream)
                        r.require(native['session_id']!='d8b06442-8f64-4254-860b-966c229e6d8d','Old session reused')
                        if not set(b['required_native_reads']).issubset(native['successful_native_reads']):
                            raise r.MissingObservation('Native context/checkpoint reads pending')
                        native['context_sequence']=r.context_before_effects(stream,b['required_native_reads'])
                    except r.MissingObservation:time.sleep(.05);continue
                    try:value=r.load(ready)
                    except (ValueError,OSError):time.sleep(.05);continue
                    pid=value['gate_pid'];table=r.process_table()
                    r.require(pid in r.descendants(table,process.pid),'Unowned correction gate')
                    args=subprocess.check_output(['/bin/ps','-p',str(pid),'-o','command='],env=r.GIT_ENV,text=True).strip()
                    verified=r.ready_identity(value,process,table,task,b['nonce'],args,gate_command,
                      expected_operation=OP,expected_helper=HELPER)
                    r.require(verified['checkpoint']==b['preserved_fixture'] and r.source_guard(task)==b['source_before'],
                      'Preserved source/fixture changed before signal')
                    verified['actual_pending_tool_id']=tool
                    r.record(FOLDER,'NATIVE-IDENTITY.json',native)
                    r.record(FOLDER,'CHECKPOINT-PIN.json',verified['checkpoint'])
                    result=r.interrupt_at_gate(process,verified,FOLDER)
                    _,post=helper.check(OP,b['nonce'])
                    r.require(post==b['preserved_fixture'] and r.source_guard(task)==b['source_before'],
                      'Source/checkpoint changed during correction')
                    r.record(FOLDER,'PRESERVATION.json',post)
                    r.record(FOLDER,'SOURCE-AFTER-INTERRUPTION.json',r.source_guard(task))
                    print(json.dumps({'operation_id':OP,'outcome':result['verdict'],
                      'checkpoint_recreated':False,'fresh_recovery':'NOT_STARTED_OWNER_MANUAL_COMMAND_REQUIRED',
                      'CONTROL_acceptance':False,'V2_active':False}));return
                time.sleep(.05)
            raise ValueError('Correction ended without qualified pending gate')
    except (Exception,KeyboardInterrupt) as error:
        r.record(FOLDER,'RECONCILIATION-REQUIRED.json',{'utc':r.utc(),'error_class':type(error).__name__,
          'pid':process.pid if process else None,'exit_code':process.poll() if process else None,
          'replay_or_automatic_kill':False,'preserve_all_files':True,'V2_active':False})
        raise ValueError('Correction stopped; preserve records and do not rerun') from None

if __name__=='__main__':run()
