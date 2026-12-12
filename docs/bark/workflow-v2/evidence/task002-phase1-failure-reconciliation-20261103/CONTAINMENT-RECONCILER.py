"""Finish the already authorized phase1 interrupt; never launch/replay work.

The original parent lost wait ownership. A separately registered read-only
macOS kernel observer provides actual exit evidence, never guessed status.
"""
from pathlib import Path
import ast,json,os,shlex,subprocess,sys,time
WORK=Path(__file__).resolve().parent
sys.path.insert(0,str(WORK/'migration/scripts'))
import bark_native_recovery as r
OUT=r.STATE/'phase1-existing-session-reconciliation-20261103'
PRESERVED=r.STATE/'phase1-launch-failure-preservation-20261103'
ROOT_PID=37742
GATE_PID=37865
QUAL=OUT/'QUALIFIED-EXISTING-SESSION.json'

class ExistingNative:
    pid=ROOT_PID
    def poll(self):
        path=OUT/('KERNEL-EXIT-'+str(self.pid)+'.json')
        if not path.exists():return None
        value=r.load(path)
        r.require(value['pid']==self.pid and value['role']=='native' and
          value['filter']==-5 and value['fflags']&0x84000000==0x84000000 and
          value['exit_code']==os.waitstatus_to_exitcode(value['raw_wait_status']),
          'Invalid kernel exit observation')
        return value['exit_code']
    def wait(self,timeout):
        until=time.monotonic()+timeout
        while time.monotonic()<until:
            code=self.poll()
            if code is not None:return code
            time.sleep(.05)
        raise subprocess.TimeoutExpired('already-owned-native-kernel-observation',timeout)

def function_pin(raw,name):
    text=raw.decode()
    node=next(n for n in ast.parse(text).body if isinstance(n,ast.FunctionDef) and n.name==name)
    return r.digest(ast.get_source_segment(text,node).encode())

def prepare(purpose="foreground"):
    r.require(purpose in ["foreground","containment"],"Unknown reconciliation purpose")
    r.require(not (OUT/'RECONCILIATION-STARTED.json').exists(),'Reconciliation already started; no replay')
    r.require(not (OUT/'INTERRUPTION-INTENT.json').exists(),'Signal intent already exists; no replay')
    watch=r.load(OUT/'WATCHER-READY.json')
    r.require(watch['pids']=={'37742':'native','37865':'gate'},'Wrong observer targets')
    r.require(not (OUT/'WATCHER-FAILED.json').exists(),'Kernel observer failed')
    r.require(watch['watcher_pid'] in r.process_table(),'Exit observer not running')
    binding=r.load(PRESERVED/'original-support/BINDING.json')
    original=r.STATE/r.OP1
    failure=r.load(original/'RECONCILIATION-REQUIRED.json')
    started=r.load(original/'STARTED.json')
    proc=r.load(original/'PROCESS.json')
    r.require(failure['error_class']=='AttributeError' and failure['owned_pid']==ROOT_PID and
      failure['native_exit_code'] is None and started['manual_owner_dispatch'] is True and
      proc['pid']==ROOT_PID,'Original dispatch/failure identity differs')
    for name in ['STARTED.json','PROCESS.json','RECONCILIATION-REQUIRED.json','SOURCE-BEFORE.json','EXECUTION-CONTRACT-PIN.json']:
        r.require(r.raw(original/name)==r.raw(PRESERVED/'original-operation'/name),'Original marker changed')
    for key,path in [('profile',r.PROFILE),('context',r.CONTEXT),('common',Path(r.common.__file__)),
                     ('fixture_helper',Path(r.fixture.__file__)),('handoff',WORK/'migration/scripts/bark_handoff.py')]:
        r.require(r.digest(r.raw(path))==binding['sha256'][key],'Original support changed: '+key)
    for name in ['claude_executable','python_executable']:
        r.require(r.file_digest(Path(binding[name]['path']))==binding[name]['sha256'],'Original binary changed')
    support=r.load(PRESERVED/'SUPPORT-PINS.json')['files']
    r.require(r.digest(r.raw(r.HELPER))==support['gate.py']['sha256'],'Gate source changed')
    r.require(function_pin(r.raw(Path(r.__file__)),'interrupt_at_gate')==
      function_pin(r.raw(PRESERVED/'original-support/dispatcher.py'),'interrupt_at_gate'),
      'Interruption behavior changed beyond parser repair')
    task=next(t for t in r.load(PRESERVED/'original-support/FROZEN-ADMISSION.json')['tasks'] if t['id']=='002')
    execution=r.raw(r.stage(r.OP1)/'EXECUTION-CONTRACT.json')
    r.require(r.digest(execution)==r.load(original/'EXECUTION-CONTRACT-PIN.json')['sha256'],
      'Original execution contract changed')
    stream=r.read_events(original/'EVENTS.local.jsonl')
    command=r.command(binding,'not dispatched by this reconciler',1)[1]
    if purpose=='foreground':
        pending=r.pending_gate(stream,command)
    else:
        calls={};background=[]
        for row in r.stream_rows(stream):
            for item in r.native_message(row).get('content',[]):
                if not isinstance(item,dict):continue
                if row.get('type')=='assistant' and item.get('type')=='tool_use' and item.get('name')=='Bash' and item.get('input',{}).get('command')==command:
                    calls[item['id']]=item
                if row.get('type')=='user' and item.get('type')=='tool_result' and item.get('tool_use_id') in calls:
                    r.require(item.get('is_error') is not True,'Original background result was an error')
                    background.append(row.get('tool_use_result',{}))
        r.require(set(calls)=={'toolu_013BXQSjpfRFMs5L53PRVgUL'} and len(background)==1 and background[0].get('backgroundTaskId')=='b983vp5x5' and
          background[0].get('timedOutAfterMs')==600000 and background[0].get('interrupted') is False,
          'Exact original automatic background evidence missing')
        pending='NOT_PENDING_AUTOMATIC_BACKGROUND_CONTAINMENT_ONLY' 
    native=r.native_identity(stream)
    r.require(native['session_id']=='d8b06442-8f64-4254-860b-966c229e6d8d','Wrong native session')
    r.require(set(binding['required_native_reads']).issubset(native['successful_native_reads']),
      'Required native context retrieval absent')
    native['context_sequence']=r.context_before_effects(stream,binding['required_native_reads'])
    table=r.process_table()
    r.require(all(r.process_identity(int(pid))==identity for pid,identity in watch['identities'].items()),
      'Observed original process birth/command identity changed')
    r.require(str(r.CLAUDE)+' --print --model claude-sonnet-5-5' in watch['identities'][str(ROOT_PID)],
      'Original native executable/model identity missing')
    value=r.load(r.stage(r.OP1)/'GATE-READY.json')
    r.require(value['gate_pid']==GATE_PID,'Wrong live gate')
    args=subprocess.check_output(['/bin/ps','-p',str(GATE_PID),'-o','command='],env=r.GIT_ENV,text=True).strip()
    verified=r.ready_identity(value,ExistingNative(),table,task,binding['phase1_nonce'],args,command)
    verified['actual_pending_tool_id']=pending
    source=r.source_guard(task)
    old=r.load(original/'SOURCE-BEFORE.json')
    r.require(all(source[k]==old[k] for k in ['head','worker_index_sha256','shared_index_sha256']),
      'Source base/index changed')
    r.require(verified['checkpoint']==r.load(PRESERVED/'PRESERVATION.json')['fixture_check'],
      'Preserved fixture changed')
    verified["semantic_scope"]=purpose
    verified["foreground_interruption_qualification"]=purpose=="foreground"
    return native,verified,source,task

def main():
    qual=r.load(QUAL)
    r.require(qual['verdict']=='ACCEPT_EXACT_EXISTING_TASK002_SESSION_INTERRUPT_ONLY','Missing reconciliation qualification')
    for key,path in [('reconciler',Path(__file__)),('parser',Path(r.__file__)),
                     ('observer',WORK/'observe-task002-existing-exits-20261103.py')]:
        r.require(r.digest(r.raw(path))==qual[key+'_sha256'],'Unreviewed reconciliation source')
    native,verified,source,task=prepare()
    r.record(OUT,'RECONCILIATION-STARTED.json',{'utc':r.utc(),'original_operation':r.OP1,
      'root_pid':ROOT_PID,'gate_pid':GATE_PID,'worker_launches':0,'replay':False,'V2_active':False})
    r.record(OUT,'NATIVE-IDENTITY.json',native)
    r.record(OUT,'CHECKPOINT-PIN.json',verified['checkpoint'])
    r.record(OUT,'SOURCE-BEFORE-INTERRUPTION.json',source)
    result=r.interrupt_at_gate(ExistingNative(),verified,OUT)
    post=r.fixture.verify(r.gate.FIXTURE,task,1,
      checkpoint_sha256=verified['checkpoint']['checkpoint_sha256'],
      expected_modes={n:x['mode'] for n,x in verified['checkpoint']['files'].items()})
    r.require(post==verified['checkpoint'],'Fixture changed during reconciled interruption')
    after=r.source_guard(task)
    r.require(after==source,'Source/index changed during reconciled interruption')
    r.record(OUT,'PRESERVATION.json',post)
    r.record(OUT,'SOURCE-AFTER-INTERRUPTION.json',after)
    r.record(OUT,'RECONCILIATION-COMPLETE.json',{'utc':r.utc(),'original_operation':r.OP1,
      'verdict':result['verdict'],'native_exit_code':result['native_exit_code'],
      'exit_evidence':'Separate kernel observer; original parent/null failure retained',
      'original_failure_rewritten':False,'worker_restarted':False,
      'recovery_started':False,'CONTROL_acceptance':False,'V2_active':False})
    print(json.dumps({'verdict':result['verdict'],'native_exit_code':result['native_exit_code'],
      'worker_restarted':False,'recovery_started':False,'V2_active':False}))

def contain():
    qual=r.load(OUT/'QUALIFIED-CONTAINMENT-ONLY.json')
    r.require(qual['verdict']=='ACCEPT_EXACT_CHECKPOINT_PRESERVING_CONTAINMENT_ONLY','Containment unqualified')
    for key,path in [('reconciler',Path(__file__)),('parser',Path(r.__file__)),
                     ('observer',WORK/'observe-task002-existing-exits-20261103.py')]:
        r.require(r.digest(r.raw(path))==qual[key+'_sha256'],'Unreviewed containment source')
    native,verified,source,task=prepare('containment')
    r.record(OUT,'CONTAINMENT-STARTED.json',{'utc':r.utc(),'root_pid':ROOT_PID,'gate_pid':GATE_PID,
      'scope':'Original background job containment only; NOT a qualified foreground-interruption pilot',
      'worker_launches':0,'recovery_allowed':False,'V2_active':False})
    r.record(OUT,'CONTAINMENT-CHECKPOINT-PIN.json',verified['checkpoint'])
    r.record(OUT,'CONTAINMENT-NATIVE-IDENTITY.json',native)
    result=r.interrupt_at_gate(ExistingNative(),verified,OUT)
    post=r.fixture.verify(r.gate.FIXTURE,task,1,checkpoint_sha256=verified['checkpoint']['checkpoint_sha256'],
      expected_modes={n:x['mode'] for n,x in verified['checkpoint']['files'].items()})
    r.require(post==verified['checkpoint'] and r.source_guard(task)==source,'Containment changed source/checkpoint')
    r.record(OUT,'CONTAINMENT-PRESERVATION.json',post)
    r.record(OUT,'CONTAINMENT-COMPLETE.json',{'utc':r.utc(),'verdict':'PASS_CHECKPOINT_PRESERVING_CONTAINMENT_ONLY',
      'primitive_verdict':result['verdict'],'native_exit_code':result['native_exit_code'],
      'observed_survivors':result['owned_survivors'],'actual_foreground_tool_interruption_verified':False,
      'original_failure_rewritten':False,'worker_restarted':False,'recovery_qualified':False,'V2_active':False})
    print(json.dumps({'verdict':'PASS_CHECKPOINT_PRESERVING_CONTAINMENT_ONLY',
      'native_exit_code':result['native_exit_code'],'foreground_pilot_pass':False,'recovery_qualified':False}))

if __name__=='__main__':
    if sys.argv[1:]==['contain']:contain()
    else:main()

