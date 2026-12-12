"""Public metadata-only encoding checks. No shell, model, network or subprocess."""
import hashlib
import importlib.util
import json
from pathlib import Path
import shlex
import sys
import unittest
from unittest import mock

ROOT=Path(__file__).resolve().parent
def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path); module=importlib.util.module_from_spec(spec)
    sys.modules[name]=module;spec.loader.exec_module(module);return module
events=load('new_command_events',ROOT/'codex_public_events.py')
driver=load('new_command_driver',ROOT/'owner-driver-candidate/owner_driver.py')
PROOF=(ROOT/'OBSERVED-PROTOCOL-RESULT.json').read_bytes()
TEST='python3 qualification/fixture/test_fixture.py'
GATE='/fixed/python /fixed/gate.py /fixed/public/GATE.json'

def frame(value):return (json.dumps(value)+'\n').encode()
def parser(test=TEST):
    p=events.PublicEventAdapter(expected_test_command_sha256=events.sha(test),
        expected_checkpoint_command_sha256=events.sha(GATE),writes_admitted=True,command_encoding='zsh-c')
    p.feed(frame({'type':'thread.started','thread_id':'SYNTHETIC-NEVER-RUN'}))
    p.feed(frame({'type':'turn.started'}));return p
def command(p,kind,iid,text,status='in_progress',code=None):
    item={'type':'command_execution','id':iid,'command':text,'status':status}
    if code is not None:item['exit_code']=code
    p.feed(frame({'type':kind,'item':item}))
def wrap(text):return shlex.join(['/bin/zsh','-c',text])


class CommandEncodingTests(unittest.TestCase):
    def setUp(self):
        self.traps=[mock.patch(name,side_effect=AssertionError('NO_RUNTIME')) for name in
            ['subprocess.Popen','subprocess.run','subprocess.check_output','socket.socket','socket.create_connection',
             'os.open','os.mkfifo','os.read','os.write','os.kill','os.killpg','builtins.input','getpass.getpass']]
        for trap in self.traps:trap.start();self.addCleanup(trap.stop)

    def test_exact_observed_wrapper_produces_payload_and_native_pins(self):
        proof=json.loads(PROOF); observed=next(x['command'] for x in proof['events'] if x.get('type')=='item.started')
        payload='/usr/bin/printf BARK_PROTOCOL_OK';p=parser(payload)
        command(p,'item.started','test',observed)
        command(p,'item.completed','test',observed,'completed',0)
        self.assertEqual(p.successful_tests,['test'])
        row=p.metadata[-1]
        self.assertEqual(row['command_sha256'],events.sha(payload))
        self.assertEqual(row['native_command_sha256'],events.sha(observed))
        self.assertEqual(row['command_encoding'],'zsh-c')
        self.assertNotIn('command',row)

    def test_real_shape_own_test_then_checkpoint_is_recognized(self):
        p=parser();command(p,'item.started','test',wrap(TEST));command(p,'item.completed','test',wrap(TEST),'completed',0)
        command(p,'item.started','checkpoint',wrap(GATE))
        self.assertEqual(p.pending_checkpoint,'checkpoint');self.assertEqual(p.successful_tests,['test'])

    def test_payload_prefix_suffix_do_not_receive_test_credit(self):
        for value in ['echo '+TEST,TEST+'; /usr/bin/false',TEST+' extra']:
            p=parser();command(p,'item.started','test',wrap(value));command(p,'item.completed','test',wrap(value),'completed',0)
            self.assertEqual(p.successful_tests,[])
            with self.assertRaises(ValueError):command(p,'item.started','checkpoint',wrap(GATE))

    def test_prefix_suffix_wrong_shell_and_extra_argv_rejected(self):
        for text in ['env '+wrap(TEST),wrap(TEST)+' extra','/bin/bash -c '+shlex.quote(TEST),
                     '/bin/zsh -lc '+shlex.quote(TEST),TEST,'/bin/zsh -c']:
            p=parser()
            with self.assertRaises(ValueError):command(p,'item.started','test',text)
            self.assertTrue(p.failed)

    def test_changed_wrapper_bytes_rejected_even_with_same_payload(self):
        p=parser();command(p,'item.started','test',wrap(TEST))
        with self.assertRaises(ValueError):command(p,'item.completed','test','/bin/zsh -c "'+TEST+'"','completed',0)

    def test_raw_default_retains_literal_hash_behavior(self):
        p=events.PublicEventAdapter(expected_test_command_sha256=events.sha(TEST),expected_checkpoint_command_sha256=events.sha(GATE))
        p.feed(frame({'type':'thread.started','thread_id':'SYNTHETIC'}));p.feed(frame({'type':'turn.started'}))
        command(p,'item.started','test',TEST);command(p,'item.completed','test',TEST,'completed',0)
        self.assertEqual(p.successful_tests,['test']);self.assertNotIn('native_command_sha256',p.metadata[-1])

    def test_unknown_encoding_is_not_guessed(self):
        with self.assertRaises(ValueError):events.PublicEventAdapter(expected_test_command_sha256=events.sha(TEST),
            expected_checkpoint_command_sha256=events.sha(GATE),command_encoding='auto')

    def test_driver_protocol_admits_exact_proof_and_runtime_only(self):
        binding={'runtime_sha256':driver.PROTOCOL_RUNTIME_SHA256,'driver_plan':{'command_event_encoding':'zsh-c',
            'command_protocol_evidence_sha256':driver.PROTOCOL_RESULT_SHA256,
            'command_protocol_runtime_sha256':driver.PROTOCOL_RUNTIME_SHA256}}
        self.assertEqual(hashlib.sha256(PROOF).hexdigest(),driver.PROTOCOL_RESULT_SHA256)
        with mock.patch.object(driver,'read',return_value=PROOF):self.assertEqual(driver.command_protocol_encoding(binding),'zsh-c')
        for key in ['command_event_encoding','command_protocol_evidence_sha256','command_protocol_runtime_sha256']:
            old=binding['driver_plan'][key];binding['driver_plan'][key]='wrong'
            with mock.patch.object(driver,'read') as read:
                with self.assertRaises(ValueError):driver.command_protocol_encoding(binding)
                read.assert_not_called()
            binding['driver_plan'][key]=old

    def test_driver_refuses_proof_content_change(self):
        binding={'runtime_sha256':driver.PROTOCOL_RUNTIME_SHA256,'driver_plan':{'command_event_encoding':'zsh-c',
            'command_protocol_evidence_sha256':driver.PROTOCOL_RESULT_SHA256,
            'command_protocol_runtime_sha256':driver.PROTOCOL_RUNTIME_SHA256}}
        with mock.patch.object(driver,'read',return_value=PROOF+b'\n'):
            with self.assertRaises(ValueError):driver.command_protocol_encoding(binding)

    def test_current_regular_interpreter_passes_and_known_alias_stays_rejected(self):
        regular='/Users/charlesbarkman/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3.12'
        alias=regular.removesuffix('.12')
        self.assertEqual(driver.PYTHON,regular)
        public=b'SYNTHETIC PUBLIC INTERPRETER BYTES'
        with mock.patch.object(driver,'PYTHON_SHA',driver.digest(public)), mock.patch.object(driver.sys,'platform','darwin'), \
             mock.patch.object(Path,'is_symlink',lambda path:str(path)==alias), \
             mock.patch.object(Path,'read_bytes',return_value=public) as read:
            driver.verify_interpreter()
            self.assertEqual(read.call_count,1)
            with mock.patch.object(driver,'PYTHON',alias):
                with self.assertRaises(ValueError):driver.verify_interpreter()
            self.assertEqual(read.call_count,1,'Alias must be rejected before bytes are read')


if __name__=='__main__':unittest.main()
