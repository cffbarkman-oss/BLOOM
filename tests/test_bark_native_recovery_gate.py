import base64
import io
import hashlib
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import bark_native_recovery_gate as g

NONCE='a'*32
def task():
 return {'id':'002','issue_url':'https://github.com/cffbarkman-oss/BLOOM/issues/17',
 'implementor':'CLAUDE 2','model':'claude-sonnet-5-5','base_commit':g.BASE,
 'specification':{'sha256':g.SPEC},'ownership_epoch':1,'assignment_revision':2,
 'risk':'LOW','scope':['qualification/native-sonnet-recovery/'],
 'fixture':{'input_utf8':'Harmless fixture\n','phase1_result_utf8':'Checkpoint\n',
 'final_result_utf8':'Recovered\n','payload_base64':base64.b64encode(bytes(range(256))).decode()}}

def prepare(root,t):
 root.mkdir();raws={'INPUT.txt':t['fixture']['input_utf8'].encode(),
 'RESULT.txt':t['fixture']['phase1_result_utf8'].encode(),'payload.bin':bytes(range(256))}
 checkpoint={**g.fixture.identity(t),'phase':1,'files_sha256':{n:g.fixture.digest(v) for n,v in raws.items()},
 'completed':['fixture'],'remaining':['recover'],'pause_ready':True}
 raws['CHECKPOINT.json']=(json.dumps(checkpoint)+'\n').encode()
 for n,raw in raws.items():(root/n).write_bytes(raw);(root/n).chmod(0o644)
 return raws

class GateTests(unittest.TestCase):
 def test_readonly_cli_checks_both_phases_against_external_pin(self):
  with tempfile.TemporaryDirectory() as temp:
   base=Path(temp).resolve();root=base/'fixture';t=task();before=prepare(root,t)
   doc=base/'doc';(doc/'pilots').mkdir(parents=True)
   reg=(json.dumps({'tasks':[t]})+'\n').encode()
   task_path=doc/'pilots/TASK-002-FROZEN-ADMISSION.json';task_path.write_bytes(reg)
   bind=doc/'pilots/TASK-002-DISPATCH-BINDING.json';b={'phase1_operation':g.OP,'phase1_nonce':NONCE,'task_sha256':g.fixture.digest(reg)};bind.write_text(json.dumps(b))
   with patch.object(g,'DOC',doc),patch.object(g,'TASK',task_path),patch.object(g,'BINDING',bind),patch.object(g,'FIXTURE',root),\
      patch.object(sys,'argv',['gate','--verify-phase1','--operation',g.OP,'--nonce',NONCE]),patch.object(sys,'stdout',io.StringIO()):
    self.assertEqual(g.main(),0)
   for name,raw in before.items():self.assertEqual((root/name).read_bytes(),raw)
   pin=g.fixture.verify(root,t,1);pinpath=doc/'pilots/TASK-002-RECOVERY-PIN.json';pinpath.write_text(json.dumps(pin))
   (doc/'pilots/TASK-002-FROZEN-RECOVERY.json').write_bytes(reg)
   b['recovery_pin_sha256']=g.fixture.digest(pinpath.read_bytes());(doc/'pilots/TASK-002-RECOVERY-BINDING.json').write_text(json.dumps(b))
   with patch.object(g,'DOC',doc),patch.object(g,'FIXTURE',root),\
      patch.object(sys,'argv',['gate','--verify-recovery-input','--operation','task-002-native-recovery-20261103-fresh-session','--nonce',NONCE]),patch.object(sys,'stdout',io.StringIO()):
    self.assertEqual(g.main(),0)
   for name,raw in before.items():self.assertEqual((root/name).read_bytes(),raw)
   (root/'RESULT.txt').write_text(t['fixture']['final_result_utf8']);(root/'COMPLETION.md').write_text('Synthetic complete fixture check only.');(root/'COMPLETION.md').chmod(0o644)
   with patch.object(g,'DOC',doc),patch.object(g,'FIXTURE',root),\
      patch.object(sys,'argv',['gate','--verify-phase2','--operation','task-002-native-recovery-20261103-fresh-session','--nonce',NONCE]),patch.object(sys,'stdout',io.StringIO()):
    self.assertEqual(g.main(),0)
    pinpath.write_text('{}')
    with self.assertRaisesRegex(ValueError,'pin changed'):g.main()
   self.assertEqual((root/'CHECKPOINT.json').read_bytes(),before['CHECKPOINT.json'])

 def test_binary_tool_creates_only_prescribed_bytes_and_never_overwrites(self):
  with tempfile.TemporaryDirectory() as temp:
   root=Path(temp).resolve();result=g.write_payload(root,task())
   self.assertEqual((root/'payload.bin').read_bytes(),bytes(range(256)))
   self.assertEqual((root/'payload.bin').stat().st_mode&0o777,0o644)
   self.assertEqual(result['bytes'],256);self.assertEqual({p.name for p in root.iterdir()},{'payload.bin'})
   with self.assertRaises(FileExistsError):g.write_payload(root,task())

 def test_fixed_task_nonce_and_reservation_bindings(self):
  t=task();b={'phase1_operation':g.OP,'phase1_nonce':NONCE}
  self.assertEqual(g.bound_task(b,t,g.OP,NONCE),t)
  for key,value in [('assignment_revision',1),('ownership_epoch',2),('base_commit','f'*40),('scope',['elsewhere/']),('implementor','other')]:
   wrong={**t,key:value}
   with self.assertRaises(ValueError):g.bound_task(b,wrong,g.OP,NONCE)
  for op,nonce in [('other',NONCE),(g.OP,'b'*32),(g.OP,'x')]:
   with self.assertRaises(ValueError):g.bound_task(b,t,op,nonce)

 def test_bad_fixture_cannot_announce_readiness(self):
  with tempfile.TemporaryDirectory() as temp:
   base=Path(temp).resolve();root=base/'fixture';stage=base/'stage';stage.mkdir();t=task();prepare(root,t)
   (root/'payload.bin').write_bytes(b'wrong')
   with self.assertRaises(ValueError):g.wait_at_checkpoint(root,t,stage,g.OP,NONCE)
   self.assertFalse((stage/'GATE-READY.json').exists())

 def test_existing_gate_record_is_not_overwritten(self):
  with tempfile.TemporaryDirectory() as temp:
   base=Path(temp).resolve();root=base/'fixture';stage=base/'stage';stage.mkdir();t=task();prepare(root,t)
   (stage/'GATE-READY.json').write_bytes(b'preserved')
   with self.assertRaises(ValueError):g.wait_at_checkpoint(root,t,stage,g.OP,NONCE)
   self.assertEqual((stage/'GATE-READY.json').read_bytes(),b'preserved')

 def test_interrupt_at_ready_publication_preserves_flushed_advisory(self):
  # Deliver the signal in the child at the filesystem publication boundary.
  # os._exit deliberately omits Python's normal shutdown flush.
  source="""
import json, os, select, signal, sys
from pathlib import Path
import bark_native_recovery_gate as g

stage = Path(sys.argv[1])
signum = int(sys.argv[2])
ready = {'operation_id': g.OP, 'nonce': 'a'*32, 'authority': 'ADVISORY_ONLY'}
write_json = g.common.private_json
link = os.link

def interrupt_if_ready(path):
    if path == stage/'GATE-READY.json':
        assert json.loads(path.read_bytes()) == ready
        readable, _, _ = select.select([int(sys.argv[3])], [], [], 0)
        os.write(2, b"visible" if readable else b"empty")
        os.kill(os.getpid(), signum)

def write_then_interrupt(path, value):
    write_json(path, value)
    interrupt_if_ready(path)

def link_then_interrupt(src, dst):
    link(src, dst)
    interrupt_if_ready(dst)

g.common.private_json = write_then_interrupt
os.link = link_then_interrupt
os._exit(g.wait_for_interrupt(stage, ready))
"""
  for signum in (signal.SIGINT,signal.SIGTERM):
   with self.subTest(signal=signum),tempfile.TemporaryDirectory() as temp:
    stage=Path(temp).resolve()
    env={'PATH':'/usr/bin:/bin','PYTHONPATH':str(Path(g.__file__).parent)}
    read_fd,write_fd=os.pipe()
    with os.fdopen(read_fd,'rb') as output:
     with os.fdopen(write_fd,'wb') as writer:
      child=subprocess.run([sys.executable,'-B','-c',source,str(stage),str(signum.value),str(read_fd)],
                           env=env,stdout=writer,stderr=subprocess.PIPE,pass_fds=(read_fd,),
                           start_new_session=True,timeout=10)
     stdout=output.read()
    self.assertEqual(child.returncode,128+signum,child.stderr)
    ready=json.loads((stage/'GATE-READY.json').read_bytes())
    self.assertEqual(stdout,(json.dumps(ready)+'\n').encode())
    self.assertEqual(child.stderr,b'visible')
    self.assertEqual(json.loads((stage/'GATE-EXIT.json').read_bytes())['received_signal'],signum)

 def test_external_interrupt_on_ready(self):
  for sig in (signal.SIGINT,signal.SIGTERM):
   with self.subTest(signal=sig):
    self.external_interrupt_trial(sig,False)

 def test_external_interrupt_cannot_hide_directory_sync_failure(self):
  for sig in (signal.SIGINT,signal.SIGTERM):
   with self.subTest(signal=sig):
    self.external_interrupt_trial(sig,True)

 def test_competing_marker_preserves_both_records(self):
  with tempfile.TemporaryDirectory() as tmp:
   stage=Path(tmp).resolve()
   marker=stage/'GATE-READY.json'
   link=os.link
   def competitor(pending,destination):
    marker.write_bytes(b'competing record')
    link(pending,destination)
   ready={'operation_id':g.OP,'nonce':NONCE}
   with patch.object(os,'link',competitor),patch.object(sys,'stdout',io.StringIO()):
    with self.assertRaises(FileExistsError):g.wait_for_interrupt(stage,ready)
   self.assertEqual(marker.read_bytes(),b'competing record')
   self.assertEqual(json.loads((stage/'.GATE-READY.pending').read_bytes()),ready)
   self.assertFalse((stage/'GATE-EXIT.json').exists())

 def test_stop_resume_waits_for_genuine_interrupt(self):
  for sig in (signal.SIGINT,signal.SIGTERM):
   with self.subTest(signal=sig):
    self.external_interrupt_trial(sig,False,pause_resume=True)

 def external_interrupt_trial(self,sig,fail_sync,pause_resume=False):
  source="""
import errno, os, stat, sys
from pathlib import Path
import bark_native_recovery_gate as g
stage=Path(sys.argv[1])
if sys.argv[2]=='fail':
    sync=os.fsync
    def fail_publication(fd):
        if stat.S_ISDIR(os.fstat(fd).st_mode) and (stage/'GATE-READY.json').exists():
            os.fsync=sync
            assert sys.stdin.buffer.read(1)==b'x'
            raise OSError(errno.EIO,'injected directory sync failure')
        sync(fd)
    os.fsync=fail_publication
ready={'operation_id':g.OP,'nonce':'a'*32,'authority':'ADVISORY_ONLY'}
os._exit(g.wait_for_interrupt(stage,ready))
"""
  with tempfile.TemporaryDirectory() as tmp:
   stage=Path(tmp).resolve()
   process=subprocess.Popen([sys.executable,'-B','-c',source,str(stage),'fail' if fail_sync else 'normal'],
                            stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                            env={'PATH':'/usr/bin:/bin','PYTHONPATH':str(Path(g.__file__).parent)})
   try:
    marker=stage/'GATE-READY.json'
    deadline=time.monotonic()+10
    while not marker.exists():
     self.assertIsNone(process.poll())
     self.assertLess(time.monotonic(),deadline)
    if pause_resume:
     # Let publication finish and establish an idle wait before job control.
     with self.assertRaises(subprocess.TimeoutExpired):process.wait(timeout=.15)
     os.kill(process.pid,signal.SIGSTOP)
     _,status=os.waitpid(process.pid,os.WUNTRACED)
     self.assertTrue(os.WIFSTOPPED(status))
     os.kill(process.pid,signal.SIGCONT)
     try:
      code=process.wait(timeout=.2)
     except subprocess.TimeoutExpired:
      pass
     else:
      receipt=stage/'GATE-EXIT.json'
      self.fail(f'Gate exited after SIGCONT alone: {code}, receipt={receipt.read_bytes() if receipt.exists() else None}')
     self.assertFalse((stage/'GATE-EXIT.json').exists())
    os.kill(process.pid,sig)
    output,error=process.communicate(input=b'x' if fail_sync else None,timeout=3)
    self.assertEqual(json.loads(output),json.loads(marker.read_bytes()))
    exit_record=stage/'GATE-EXIT.json'
    if fail_sync:
     self.assertEqual(process.returncode,1,error)
     self.assertIn(b'injected directory sync failure',error)
     self.assertFalse(exit_record.exists())
     self.assertTrue((stage/'.GATE-READY.pending').samefile(marker))
    else:
     self.assertEqual(process.returncode,128+sig,error)
     self.assertEqual(json.loads(exit_record.read_bytes())['received_signal'],sig)
     self.assertFalse((stage/'.GATE-READY.pending').exists())
   finally:
    if process.poll() is None:process.kill()
    process.communicate()

 def test_real_non_AI_gate_waits_then_reports_interrupt_without_fixture_change(self):
  with tempfile.TemporaryDirectory() as temp:
   base=Path(temp).resolve();root=base/'fixture';stage=base/'stage';stage.mkdir();t=task();before=prepare(root,t)
   source='import json,sys;from pathlib import Path;import bark_native_recovery_gate as g;raise SystemExit(g.wait_at_checkpoint(Path(sys.argv[1]),json.loads(sys.argv[2]),Path(sys.argv[3]),g.OP,sys.argv[4]))'
   env={'PATH':'/usr/bin:/bin','PYTHONPATH':str(Path(g.__file__).parent),'PYTHONDONTWRITEBYTECODE':'1'}
   p=subprocess.Popen([sys.executable,'-B','-c',source,str(root),json.dumps(t),str(stage),NONCE],env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,start_new_session=True,text=True)
   try:
    deadline=time.monotonic()+10
    while not (stage/'GATE-READY.json').exists() and p.poll() is None and time.monotonic()<deadline:time.sleep(.01)
    self.assertIsNone(p.poll())
    ready=json.loads((stage/'GATE-READY.json').read_text());self.assertEqual(ready['gate_pid'],p.pid)
    self.assertEqual(ready['nonce'],NONCE);self.assertEqual(ready['gate_pgid'],p.pid)
    os.kill(p.pid,signal.SIGINT);stdout,stderr=p.communicate(timeout=10)
    self.assertEqual(p.returncode,130,stderr)
    outcome=json.loads((stage/'GATE-EXIT.json').read_text());self.assertEqual(outcome['received_signal'],signal.SIGINT)
    self.assertIn('ADVISORY_ONLY',stdout)
    for n,raw in before.items():self.assertEqual((root/n).read_bytes(),raw)
   finally:
    if p.poll() is None:os.killpg(p.pid,signal.SIGTERM);p.wait(timeout=10)

if __name__=='__main__':unittest.main()
