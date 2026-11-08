"""Owner-driver tests with fake files/processes/selectors and real calls trapped."""
from copy import deepcopy
import importlib.util
import json
from pathlib import Path
import signal
import stat
import sys
import tomllib
from types import SimpleNamespace
import unittest
from unittest import mock

HERE = Path(__file__).resolve().parent
def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path); module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module; spec.loader.exec_module(module); return module
m = load('offline_finite_owner_driver', HERE / 'owner_driver.py')
pure_tests = load('offline_existing_pure_fixtures', HERE.parent / 'test_preparation.py')
adapter, events, real_handoff = m.modules()

class FakePath:
    made, removed, existing = [], [], set()
    def __init__(self, value): self.value = str(value)
    def __truediv__(self, name): return FakePath(self.value + '/' + str(name))
    def __str__(self): return self.value
    def __fspath__(self): return self.value
    def mkdir(self, **kwargs): self.made.append(self.value)
    def exists(self): return self.value in self.existing
    def lstat(self): return SimpleNamespace(st_mode=stat.S_IFIFO | 0o600, st_dev=1, st_ino=2)
    def unlink(self): self.removed.append(self.value)

class Stream:
    def __init__(self, raw): self.chunks = [raw]; self.eof = False; self.buffered_bytes = 0
    def read1(self, n):
        value = self.chunks.pop(0) if self.chunks else b''
        if not self.chunks: self.eof = True
        return value
    def fileno(self): raise AssertionError('FAKE_SELECTOR_MUST_NOT_USE_REAL_FD')

class Child:
    def __init__(self, raw): self.pid = 100; self.stdout = Stream(raw); self.stderr = Stream(b''); self.returncode = None
    def poll(self): return self.returncode
    def wait(self):
        if self.returncode is None: self.returncode = 0
        return self.returncode

class Factory:
    def __init__(self, binding, child):
        self.binding, self.child, self.profile_bytes = deepcopy(binding), child, b'SYNTHETIC-PUBLIC-PROFILE'
        self.starts = self.closes = self.fences = 0
    def record(self):
        return {**{k: self.binding[k] for k in ['worker', 'operation_id', 'task_id', 'phase']},
                'profile_id': 'working-2', 'owner_manual_dispatch_confirmed': True,
                'effective_profile_sha256': self.binding['effective_profile_sha256'],
                'accepted_binding_sha256': adapter.validate_binding(self.binding)}
    def start_native(self): self.starts += 1; return self.child
    def close(self):
        self.closes += 1
        self.closure_body = {'schema': 'BARK_AUTH_CLOSURE_V1', 'operation_id': self.binding['operation_id'],
            'accepted_binding_sha256': adapter.validate_binding(self.binding), 'joined': True, 'cleanup_complete': True,
            'native_exit': self.child.returncode, 'key_storage_verified': True,
            'key_storage_observation': {'status': 'PASS_FINITE_ABSENCE', 'files_checked': 0, 'bytes_checked': 0}}
        return {**self.closure_body, 'durable_closure_recorded': True,
                'closure_receipt_sha256': m.digest(m.canonical(self.closure_body) + b'\n')}
    def fence_if_uncertain(self): self.fences += 1

class FakeSelector:
    def __init__(self, gate): self.keys = {}; self.gate = gate; self.gate_sent = False
    def __enter__(self): return self
    def __exit__(self, *args): return False
    def register(self, obj, mask, data): self.keys[obj] = SimpleNamespace(fileobj=obj, data=data)
    def unregister(self, obj): self.keys.pop(obj)
    def select(self):
        values = []
        for key in list(self.keys.values()):
            if key.data != 'gate' or self.gate and not self.gate_sent:
                values.append((key, 1))
                if key.data == 'gate': self.gate_sent = True
        return values

def fixed_binding(phase='phase_one'):
    b = pure_tests.binding(); b['phase'] = phase
    b['effective_profile_sha256'] = m.digest(b'SYNTHETIC-PUBLIC-PROFILE')
    b['driver_plan'] = {'test_command_sha256': events.sha(pure_tests.TEST_COMMAND), 'documentary_mapping_sha256': '9' * 64,
                        'gate_nonce': '1' * 32, 'command_event_encoding': 'raw'}
    return b

def receipt(b):
    r = pure_tests.identity_receipt()
    for key in ['operation_id', 'task_id', 'issue_url', 'worker', 'provider', 'model_intent', 'profile_sha256', 'runtime_sha256']:
        r[key] = b[key]
    r['effective_profile_sha256'] = b['effective_profile_sha256']
    return r

class DriverTests(unittest.TestCase):
    def setUp(self):
        self.guards = [mock.patch(name, side_effect=AssertionError('ACTUAL_RUNTIME_FORBIDDEN')) for name in
            ['subprocess.Popen', 'subprocess.run', 'subprocess.check_output', 'socket.socket', 'socket.create_connection',
             'urllib.request.OpenerDirector.open', 'ctypes.CDLL', 'os.open', 'os.mkfifo', 'os.unlink', 'os.read', 'os.write',
             'os.pipe', 'os.kill', 'os.killpg', 'os.system', 'os.fork', 'sqlite3.connect', 'builtins.input', 'getpass.getpass']]
        for guard in self.guards: guard.start(); self.addCleanup(guard.stop)
        FakePath.made = []; FakePath.removed = []; FakePath.existing = set()

    def test_unallocated_prepare_is_not_ready_before_key_and_never_allocates(self):
        value = m.prepare({'schema': 'BARK_DEEPSEEK_PILOT_BINDING_V1', 'task_id': None}, b'SYNTHETIC')
        self.assertFalse(value['ready']); self.assertTrue(value['no_key_read']); self.assertTrue(value['no_task_or_runtime_effect'])

    def test_dot_operation_cannot_traverse_control_state(self):
        with self.assertRaises(ValueError): m.operation_root({'task_id': '987', 'operation_id': '..'})

    def test_owner_git_metadata_disables_repository_code_and_replace_objects(self):
        with mock.patch.object(m.subprocess, 'check_output', return_value=b'SYNTHETIC') as call:
            self.assertEqual(m.git(Path('/SYNTHETIC'), 'ls-files', '-z'), b'SYNTHETIC')
        argv = call.call_args.args[0]
        self.assertIn('--no-replace-objects', argv); self.assertIn('--no-optional-locks', argv)
        self.assertIn('core.fsmonitor=false', argv); self.assertIn('core.hooksPath=/dev/null', argv)
        self.assertEqual(call.call_args.kwargs['env']['GIT_NO_REPLACE_OBJECTS'], '1')

    def test_checkpoint_refuses_other_pending_public_tool_effects(self):
        parser = SimpleNamespace(pending_checkpoint='gate', items={
            'gate': {'type': 'command_execution', 'state': 'started'},
            'old-test': {'type': 'command_execution', 'state': 'completed'}})
        m.require_exclusive_checkpoint(parser)
        for kind in ('command_execution', 'file_change'):
            parser.items['other'] = {'type': kind, 'state': 'started'}
            with self.assertRaises(ValueError): m.require_exclusive_checkpoint(parser)
        parser.items.pop('other'); m.require_exclusive_checkpoint(parser)

    def test_live_descriptor_reader_preserves_regular_bytes_mode_and_closes_all_fds(self):
        data = b'SYNTHETIC-PUBLIC-DATA'
        directory = SimpleNamespace(st_dev=1, st_ino=11, st_mode=stat.S_IFDIR | 0o700)
        file = SimpleNamespace(st_dev=1, st_ino=12, st_mode=stat.S_IFREG | 0o755,
            st_nlink=1, st_size=len(data), st_mtime_ns=1, st_ctime_ns=2)
        with mock.patch.object(m.os, 'open', side_effect=[10, 11, 12]) as opened, \
                mock.patch.object(m.os, 'stat', side_effect=[file, file, directory]), \
                mock.patch.object(m.os, 'fstat', side_effect=[directory, file, file]), \
                mock.patch.object(m.os, 'read', side_effect=[data, b'']), \
                mock.patch.object(m.os, 'close') as close:
            row, raw = m.descriptor_member(Path('/SYNTHETIC'), 'folder/tool.sh', real_handoff)
        self.assertEqual(raw, data); self.assertEqual(row['mode'], 0o755); self.assertEqual(row['sha256'], m.digest(data))
        self.assertTrue(all(call.args[1] & m.os.O_NOFOLLOW for call in opened.call_args_list))
        self.assertTrue(opened.call_args_list[-1].args[1] & m.os.O_NONBLOCK)
        self.assertEqual(close.call_args_list, [mock.call(12), mock.call(11), mock.call(10)])

    def test_live_descriptor_reader_rejects_replacement_fifo_or_hardlink_before_bytes(self):
        directory = SimpleNamespace(st_dev=1, st_ino=11, st_mode=stat.S_IFDIR | 0o700)
        initial = SimpleNamespace(st_dev=1, st_ino=12, st_mode=stat.S_IFREG | 0o644,
            st_nlink=1, st_size=4, st_mtime_ns=1, st_ctime_ns=2)
        for change in ('replacement', 'fifo', 'hardlink'):
            with self.subTest(change=change):
                after = deepcopy(initial)
                if change == 'replacement': after.st_ino = 999
                elif change == 'fifo': after.st_mode = stat.S_IFIFO | 0o600
                else: after.st_nlink = 2
                with mock.patch.object(m.os, 'open', side_effect=[10, 11, 12]), \
                        mock.patch.object(m.os, 'stat', return_value=initial), \
                        mock.patch.object(m.os, 'fstat', side_effect=[directory, after]), \
                        mock.patch.object(m.os, 'read') as read, mock.patch.object(m.os, 'close') as close:
                    with self.assertRaises(ValueError): m.descriptor_member(Path('/SYNTHETIC'), 'folder/file.txt', real_handoff)
                    read.assert_not_called(); self.assertEqual(close.call_count, 3)

    def test_live_descriptor_reader_rejects_inflight_content_or_parent_replacement(self):
        directory = SimpleNamespace(st_dev=1, st_ino=11, st_mode=stat.S_IFDIR | 0o700)
        file = SimpleNamespace(st_dev=1, st_ino=12, st_mode=stat.S_IFREG | 0o644,
            st_nlink=1, st_size=4, st_mtime_ns=1, st_ctime_ns=2)
        for kind in ('content', 'parent'):
            after, parent_after = deepcopy(file), deepcopy(directory)
            if kind == 'content': after.st_ctime_ns += 1
            else: parent_after.st_ino += 1
            with mock.patch.object(m.os, 'open', side_effect=[10, 11, 12]), \
                    mock.patch.object(m.os, 'stat', side_effect=[file, file, parent_after]), \
                    mock.patch.object(m.os, 'fstat', side_effect=[directory, file, after]), \
                    mock.patch.object(m.os, 'read', side_effect=[b'DATA', b'']), mock.patch.object(m.os, 'close') as close:
                with self.assertRaises(ValueError): m.descriptor_member(Path('/SYNTHETIC'), 'folder/file.txt', real_handoff)
                self.assertEqual(close.call_count, 3)

    def test_live_fixture_and_protected_source_use_same_safe_data_reader(self):
        b = fixed_binding(); records = []
        def member(root, name, handoff, **kwargs):
            records.append(name)
            return {'path': name, 'type': 'file', 'mode': 0o644, 'bytes': 4, 'sha256': m.digest(b'DATA')}, b'DATA'
        with mock.patch.object(m, 'modules', return_value=(adapter, events, real_handoff)), \
                mock.patch.object(m, 'descriptor_member', side_effect=member), \
                mock.patch.object(m, 'git', side_effect=[b['base_commit'].encode(), b'other.py\0'+adapter.SCOPE[0].encode()+b'\0', b'', b'', b'INDEX']):
            fixtures = m.fixture_observations(b, adapter); protected = m.protected_source(b, adapter, real_handoff)
        self.assertEqual(records, list(adapter.SCOPE) + ['other.py'])
        self.assertEqual(set(fixtures), set(adapter.NAMES)); self.assertEqual(protected['files'][0]['path'], 'other.py')

    def test_actual_profile_mismatch_fails_before_any_process_or_task_lookup(self):
        result = m.prepare(fixed_binding(), b'SYNTHETIC-WRONG-PROFILE')
        self.assertFalse(result['ready']); self.assertTrue(result['no_key_read'])

    def test_actual_auth_renderer_keeps_all_public_gate_paths_in_existing_grants(self):
        source = m.WORK / 'v2-local/control-capture/operational-auth-preparation-20261107/source'
        profiles = load('offline_actual_auth_profiles', source / 'profiles.py')
        common = load('offline_actual_auth_common', source / 'common.py')
        base_raw = (m.WORK / 'v2-local/state/working-2/config.toml').read_bytes()
        b = fixed_binding(); b['worktree_root'] = str(common.WORK / 'v2-local/worktrees/synthetic-not-created'); original = tomllib.loads(base_raw.decode())
        rendered = profiles.toml(profiles.render(original, 'working-2', common, task_root=b['worktree_root'], task_scope=common.SCOPE))
        self.assertTrue(m.gate_paths_have_existing_grants(rendered, b))
        paths = m.gate_paths(b)
        self.assertTrue(paths['config'].is_relative_to(m.PUBLIC_TMP)); self.assertTrue(paths['fifo'].is_relative_to(m.PUBLIC_TMP))
        self.assertTrue(paths['source'].is_relative_to(m.WORK / 'migration'))
        self.assertFalse(paths['folder'].is_relative_to(m.WORK / 'v2-local/state/pilots'))
        self.assertNotEqual(m.digest(rendered), m.digest(base_raw))
        # The source's actual prepare dictionary is false for unallocated data;
        # the auth entry contract must not treat a returned dict as truthy Ready.
        result = m.prepare({'schema': 'BARK_DEEPSEEK_PILOT_BINDING_V1', 'task_id': None}, rendered)
        self.assertEqual((result['ready'], result['ready_for_key_entry']), (False, False))

    def test_actual_frozen_auth_factory_closure_composes_with_driver_metadata_verification(self):
        source = m.WORK / 'v2-local/control-capture/operational-auth-preparation-20261107/source'
        auth = load('offline_actual_auth_factory', source / 'native_factory.py')
        manifest = json.loads((source.parent / 'MANIFEST.json').read_bytes())
        b = fixed_binding(); b['operation_id'] = 'synthetic-composed-closure'
        stored, notes = {}, {}
        def write(path, value):
            stored[str(path)] = (json.dumps(value, sort_keys=True, separators=(',', ':')).encode() + b'\n')
        with mock.patch.object(auth.observation, 'scan_owned_home', return_value={
                'status': 'PASS_FINITE_ABSENCE', 'files_checked': 0, 'bytes_checked': 0, 'scope': 'SYNTHETIC_NO_REAL_SCAN'}), \
                mock.patch.object(auth.storage, 'private_json', side_effect=write), \
                mock.patch.object(m, 'private_metadata_read', side_effect=lambda path: stored[str(path)]), \
                mock.patch.object(m, 'record', side_effect=lambda path, name, value: notes.update({name: value})):
            factory = auth.Factory('working-2', b, b'SYNTHETIC-PUBLIC-PROFILE', manifest, b'DUMMY_PUBLIC_NOT_A_REAL_KEY',
                '1' * 64, accepted_binding_sha256=auth.common.digest(auth.common.canonical(b)), owner_manual_dispatch_confirmed=True)
            result = m.close_factory(factory, FakePath('/SYNTHETIC'))
        self.assertTrue(result['joined']); self.assertTrue(result['key_storage_verified'])
        self.assertIn('CLOSURE.json', notes); self.assertFalse(result['memory_erasure_guaranteed'])
        self.assertNotIn('DUMMY_PUBLIC_NOT_A_REAL_KEY', json.dumps(notes))

    def test_owned_interruption_records_intent_before_only_exact_targets(self):
        child = Child(b''); trace = []
        rows = {100: {'pid': 100, 'ppid': 1, 'pgid': 100, 'state': 'S'},
                101: {'pid': 101, 'ppid': 100, 'pgid': 101, 'state': 'S'}}
        ids = {100: {'birth_identity': 'a' * 64, 'command_sha256': 'b' * 64},
               101: {'birth_identity': 'c' * 64, 'command_sha256': 'd' * 64}}
        observed = {**pure_tests.process(), **ids[100], 'checkpoint_child_birth_identity': ids[101]['birth_identity'],
                    'checkpoint_child_command_sha256': ids[101]['command_sha256'], 'known_owned_processes': list(rows.values()),
                    'known_process_identities': {str(k): v for k, v in ids.items()}}
        with mock.patch.object(m, 'table', side_effect=[rows, rows, {}]), \
                mock.patch.object(m, 'identity', side_effect=lambda pid: (ids[pid], 'SYNTHETIC')), \
                mock.patch.object(m, 'record', side_effect=lambda *args: trace.append(('intent', args[1]))), \
                mock.patch.object(m, 'read', return_value=b'SYNTHETIC-INTENT'), \
                mock.patch.object(m.os, 'killpg', side_effect=lambda *args: trace.append(('group', args))), \
                mock.patch.object(m.os, 'kill', side_effect=lambda *args: trace.append(('pid', args))):
            value = m.exact_interrupt(child, observed, FakePath('/SYNTHETIC'))
        self.assertEqual([x[0] for x in trace], ['intent', 'group', 'pid'])
        self.assertEqual(trace[1][1], (100, signal.SIGINT)); self.assertEqual(trace[2][1], (101, signal.SIGINT))
        self.assertEqual(value['classification'], 'OWNED_INTERRUPTION_RECONCILED')

    def test_natural_exit_or_changed_birth_never_signals(self):
        child = Child(b''); child.returncode = 0
        with mock.patch.object(m.os, 'killpg') as kill:
            with self.assertRaises(ValueError): m.exact_interrupt(child, pure_tests.process(), FakePath('/SYNTHETIC'))
            kill.assert_not_called()
        child.returncode = None
        rows = {100: {'pid': 100, 'ppid': 1, 'pgid': 100, 'state': 'S'},
                101: {'pid': 101, 'ppid': 100, 'pgid': 100, 'state': 'S'}}
        with mock.patch.object(m, 'table', return_value=rows), \
                mock.patch.object(m, 'identity', return_value=({'birth_identity': 'changed', 'command_sha256': 'changed'}, '')), \
                mock.patch.object(m.os, 'killpg') as kill, mock.patch.object(m, 'record') as record:
            with self.assertRaises(ValueError): m.exact_interrupt(child, pure_tests.process(), FakePath('/SYNTHETIC'))
            kill.assert_not_called(); record.assert_not_called()

    def test_inspection_requires_exact_pending_owned_gate_ancestry_and_command(self):
        b = fixed_binding(); child = Child(b''); rows = {100: {'pid': 100, 'ppid': 1, 'pgid': 100, 'state': 'S'},
            101: {'pid': 101, 'ppid': 100, 'pgid': 101, 'state': 'S'}}
        parser = SimpleNamespace(summary=lambda: {'session_id': 'SYNTHETIC-SESSION', 'pending_checkpoint_item_id': 'gate1'})
        frame = {'gate_pid': 101, 'gate_pgid': 101, 'operation_id': b['operation_id'], 'task_id': b['task_id'], 'nonce': '1' * 32}
        with mock.patch.object(m, 'table', return_value=rows), \
                mock.patch.object(m, 'identity', return_value=({'birth_identity': 'a' * 64, 'command_sha256': 'b' * 64}, 'python FIXED_GATE')):
            value = m.inspect_gate(child, frame, parser, b, ['python', 'FIXED_GATE'])
            self.assertEqual(value['positive_descendant_chain'], [101, 100])
            frame['gate_pid'] = 999
            with self.assertRaises(ValueError): m.inspect_gate(child, frame, parser, b, ['python', 'FIXED_GATE'])

    def engine(self, phase='phase_one', gate=True, mismatch=None, command_encoding='raw'):
        b = fixed_binding(phase); b['driver_plan']['command_event_encoding'] = command_encoding
        folder = FakePath('/SYNTHETIC-CONTROL/' + b['operation_id'])
        expected_gate = [m.PYTHON, '-I', '-B', str(m.PUBLIC_GATE_SOURCE), str(m.gate_paths(b)['config'])]
        native_events = [pure_tests.encode({'type': 'thread.started', 'thread_id': 'SYNTHETIC-FRESH-SESSION'}),
                         pure_tests.encode({'type': 'turn.started'}),
                         pure_tests.encode(pure_tests.command_event('item.started', 'test1', pure_tests.TEST_COMMAND)),
                         pure_tests.encode(pure_tests.command_event('item.completed', 'test1', pure_tests.TEST_COMMAND, 'completed', 0))]
        if phase == 'phase_one' and gate:
            native_events.append(pure_tests.encode(pure_tests.command_event('item.started', 'gate1', m.shlex.join(expected_gate))))
        else: native_events.append(pure_tests.encode({'type': 'turn.completed', 'usage': {'input_tokens': 7, 'output_tokens': 4}}))
        if command_encoding == 'zsh-c':
            wrapped = []
            for raw in native_events:
                event = json.loads(raw)
                if 'command' in event.get('item', {}):
                    event['item']['command'] = m.shlex.join(['/bin/zsh', '-c', event['item']['command']])
                wrapped.append(pure_tests.encode(event))
            native_events = wrapped
        child = Child(b''.join(native_events)); factory = Factory(b, child); notes = {}; created = []; handoff_calls = []
        protected = {'head': b['base_commit'], 'protected_files_sha256': 'a' * 64, 'files': [], 'index_sha256': 'b' * 64}
        task = {'id': b['task_id'], 'base_commit': b['base_commit'], 'issue_url': b['issue_url'], 'implementor': b['worker'],
                'ownership_epoch': b['ownership_epoch'], 'specification': {'sha256': b['specification_sha256']}, 'scope': list(adapter.SCOPE)}
        prepared = {'ready': True, 'binding_sha256': adapter.validate_binding(b), 'task': task, 'protected_source': protected}
        data = {}; original = None
        if phase == 'phase_two':
            original = pure_tests.envelope(); prior_root = '/SYNTHETIC-CONTROL/PHASE-ONE'
            outcome = {'classification': 'OWNED_INTERRUPTION_RECONCILED', 'natural_exit': False,
                       'surviving_owned_processes': [], 'uncertain_effects': False, 'durable_signal_intent_sha256': '8' * 64}
            cp = m.canonical(original) + b'\n'; op = m.canonical(outcome) + b'\n'
            b['driver_plan']['phase_one'] = {'operation_root': prior_root, 'checkpoint_sha256': m.digest(cp), 'outcome_sha256': m.digest(op)}
            b['operation_id'] = 'SYNTHETIC-RECOVERY'; b['assignment_sha256'] = 'f' * 64
            folder = FakePath('/SYNTHETIC-CONTROL/' + b['operation_id'])
            data[str(Path(prior_root) / 'CHECKPOINT.json')] = cp; data[str(Path(prior_root) / 'OUTCOME.json')] = op
            for name, (raw, mode) in pure_tests.observations('phase_one').items(): data[str(Path(prior_root) / 'checkpoint-files' / name)] = raw
            prepared['binding_sha256'] = adapter.validate_binding(b); prepared['prior_checkpoint_canonical_sha256'] = adapter.digest(adapter.canonical(original))
            factory = Factory(b, child)
        r = receipt(b)
        if mismatch == 'identity': r['returned_model'] = 'OTHER'
        if mismatch == 'effective': r['effective_profile_sha256'] = '0' * 64
        accepted = adapter.digest(adapter.canonical(r))
        if mismatch == 'manual': factory.record = lambda: {'owner_manual_dispatch_confirmed': False}
        if mismatch == 'admission': factory.record = lambda: {**Factory.record(factory), 'accepted_binding_sha256': '0' * 64}
        if mismatch == 'closure':
            def bad_close():
                Factory.close(factory); factory.closure_body.update(cleanup_complete=False, key_storage_verified=False,
                    key_storage_observation={'status': 'UNKNOWN'})
                return {**factory.closure_body, 'durable_closure_recorded': True,
                    'closure_receipt_sha256': m.digest(m.canonical(factory.closure_body) + b'\n')}
            factory.close = bad_close
        final_fixture = pure_tests.manifest('phase_two'); stored_manifest = {}
        def capture(root, captured_task, dest, evidence):
            rows = [{**row, 'path': adapter.PREFIX + row['path']} for row in final_fixture['files']]
            rows.append({'path': adapter.PREFIX + 'obsolete.txt', 'type': 'deleted'})
            stored_manifest.update(version=2, authority='submitted; not accepted', task=captured_task, evidence=evidence,
                                   files=rows, changes=list(adapter.SCOPE))
            handoff_calls.append(('capture', str(dest)))
        fake_handoff = SimpleNamespace(validate_file_bytes=real_handoff.validate_file_bytes, capture=capture,
            verify=lambda p: stored_manifest, restore=lambda p, dest: handoff_calls.append(('restore', str(dest))),
            file_record=lambda root, path: (next(row for row in stored_manifest['files'] if row['path'] == path), None))
        if mismatch == 'restore':
            fake_handoff.file_record = lambda root, path: ({'path': path, 'type': 'file', 'sha256': '0' * 64}, None)
        def reads(path):
            text = str(path)
            if path == m.PROPOSAL: return pure_tests.PROPOSAL_RAW
            if path == m.FIXTURE_SOURCE: return pure_tests.EXISTING_SOURCE
            if text.endswith('/handoff/MANIFEST.json'): return m.canonical(stored_manifest)
            return data[text]
        gate_frame = m.canonical({'gate_pid': 101, 'gate_pgid': 101, 'operation_id': b['operation_id'],
                                 'task_id': b['task_id'], 'nonce': '1' * 32}) + b'\n'
        observed = pure_tests.process(); observed.update(session_id='SYNTHETIC-FRESH-SESSION', checkpoint_item_id='gate1')
        outcome = {'classification': 'OWNED_INTERRUPTION_RECONCILED', 'natural_exit': False, 'native_exit': 130,
                   'surviving_owned_processes': [], 'uncertain_effects': False, 'durable_signal_intent_sha256': '8' * 64}
        patches = [mock.patch.object(m, 'modules', return_value=(adapter, events, fake_handoff)),
            mock.patch.object(m, 'prepare', return_value=prepared), mock.patch.object(m, 'operation_root', return_value=folder),
            mock.patch.object(m, 'record', side_effect=lambda root, name, value: notes.update({name: value})),
            mock.patch.object(m, 'private_create', side_effect=lambda path, raw: created.append((str(path), raw))),
            mock.patch.object(m, 'private_metadata_read', side_effect=lambda path: m.canonical(factory.closure_body) + b'\n'),
            mock.patch.object(m, 'read', side_effect=reads), mock.patch.object(m, 'fixture_observations',
                return_value=pure_tests.observations('phase_one' if phase == 'phase_one' else 'phase_two')),
            mock.patch.object(m, 'protected_source', return_value=protected),
            mock.patch.object(m, 'inspect_gate', return_value=observed),
            mock.patch.object(m, 'exact_interrupt', side_effect=lambda *args: setattr(child, 'returncode', 130) or outcome),
            mock.patch.object(m, 'create_public_gate', return_value={'paths': m.gate_paths(b), 'fifo_fd': 33, 'dir_fds': [44],
                'leaf_fd': 44, 'fifo_identity': (1, 2), 'config_identity': (1, 3), 'config_sha256': 'a' * 64}),
            mock.patch.object(m, 'verify_public_gate'),
            mock.patch.object(m, 'close_public_gate', side_effect=lambda context, safe: {
                'owned_FIFO_fd_closed': True, 'owned_directory_fds_closed': True, 'exact_FIFO_removed': safe}),
            mock.patch.object(m.selectors, 'DefaultSelector', side_effect=lambda: FakeSelector(gate and phase == 'phase_one')),
            mock.patch.object(m.os, 'mkfifo'), mock.patch.object(m.os, 'open', return_value=33),
            mock.patch.object(m.os, 'fstat', return_value=SimpleNamespace(st_dev=1, st_ino=2)),
            mock.patch.object(m.os, 'read', return_value=gate_frame), mock.patch.object(m.os, 'close'), mock.patch.object(m.os, 'chmod')]
        for patch in patches: patch.start()
        try:
            if mismatch:
                with self.assertRaises(ValueError): m.run(b, factory, r, accepted)
                return factory, notes, handoff_calls
            result = m.run(b, factory, r, accepted)
            return factory, notes, handoff_calls, result
        finally:
            for patch in reversed(patches): patch.stop()

    def test_full_phase_one_fake_requires_checkpoint_then_interrupt_and_separate_recovery(self):
        factory, notes, calls, result = self.engine()
        self.assertEqual(factory.starts, 1); self.assertEqual(factory.closes, 1); self.assertEqual(factory.fences, 0)
        self.assertIn('CHECKPOINT.json', notes); self.assertIn('OUTCOME.json', notes); self.assertIn('GATE-CLEANUP.json', notes)
        self.assertEqual(result['fresh_recovery'], 'SEPARATE_OWNER_MANUAL_DISPATCH_REQUIRED')
        self.assertFalse(result['CONTROL_acceptance']); self.assertEqual(calls, [])

    def test_actual_zsh_encoding_full_phase_one_matches_test_and_checkpoint(self):
        factory, notes, calls, result = self.engine(command_encoding='zsh-c')
        self.assertEqual(factory.starts, 1)
        self.assertIn('CHECKPOINT.json', notes)
        self.assertEqual(result['fresh_recovery'], 'SEPARATE_OWNER_MANUAL_DISPATCH_REQUIRED')
        self.assertEqual(calls, [])

    def test_actual_zsh_encoding_full_fresh_phase_two_preserves_handoff(self):
        factory, notes, calls, result = self.engine(phase='phase_two', gate=False, command_encoding='zsh-c')
        self.assertEqual(factory.starts, 1)
        self.assertEqual([c[0] for c in calls], ['capture', 'restore'])
        self.assertIn('HANDOFF-READY.json', notes)
        self.assertFalse(result['CONTROL_acceptance'])

    def test_natural_phase_one_never_claims_interruption_or_checkpoint(self):
        factory, notes, calls, result = self.engine(gate=False)
        self.assertEqual(result['outcome'], 'NATURAL_EXIT_NOT_INTERRUPTION_NO_AUTOMATIC_RECOVERY')
        self.assertNotIn('CHECKPOINT.json', notes); self.assertEqual(factory.starts, 1)

    def test_full_fresh_phase_two_fake_restores_existing_handoff_as_data(self):
        factory, notes, calls, result = self.engine(phase='phase_two', gate=False)
        self.assertEqual(factory.starts, 1); self.assertEqual([x[0] for x in calls], ['capture', 'restore'])
        self.assertTrue(result['owner_CONTROL_status_fallback_required']); self.assertFalse(result['CONTROL_acceptance'])
        self.assertEqual(notes['NATIVE-METRICS.json']['native_reported_usage'], {'input_tokens': 7, 'output_tokens': 4})
        self.assertGreaterEqual(notes['NATIVE-METRICS.json']['elapsed_nanoseconds'], 0)

    def test_model_manual_and_phase_admission_mismatch_stop_before_native(self):
        for failure in ['identity', 'effective', 'manual', 'admission']:
            with self.subTest(failure=failure):
                factory, notes, calls = self.engine(mismatch=failure)
                self.assertEqual(factory.starts, 0); self.assertEqual(calls, [])

    def test_failed_closure_retains_checkpoint_gate_or_handoff_and_never_ready(self):
        for phase in ['phase_one', 'phase_two']:
            factory, notes, calls = self.engine(phase=phase, gate=phase == 'phase_one', mismatch='closure')
            self.assertEqual(factory.starts, 1); self.assertEqual(factory.fences, 1)
            self.assertIn('CLOSURE.json', notes); self.assertIn('RECONCILIATION-REQUIRED.json', notes)
            self.assertNotIn('HANDOFF-READY.json', notes); self.assertNotIn('GATE-CLEANUP.json', notes)
            if phase == 'phase_one': self.assertIn('CHECKPOINT.json', notes)
            else: self.assertEqual([x[0] for x in calls], ['capture', 'restore'])

    def test_failed_data_restore_after_known_exit_closes_auth_once_but_never_accepts(self):
        factory, notes, calls = self.engine(phase='phase_two', gate=False, mismatch='restore')
        self.assertEqual(factory.closes, 1); self.assertEqual(factory.fences, 0)
        self.assertIn('RECONCILIATION-REQUIRED.json', notes); self.assertIn('CLOSURE.json', notes)
        self.assertNotIn('HANDOFF-READY.json', notes)

    def test_closure_boolean_does_not_replace_storage_status_and_no_private_text_copied(self):
        notes = {}
        for bad_key in ['joined', 'cleanup_complete', 'key_storage_verified', 'status']:
            proof = {'joined': True, 'cleanup_complete': True, 'key_storage_verified': True,
                     'key_storage_observation': {'status': 'PASS_FINITE_ABSENCE', 'files_checked': 1, 'bytes_checked': 2}}
            if bad_key == 'status': proof['key_storage_observation']['status'] = 'SYNTHETIC_PRIVATE_DO_NOT_COPY'
            else: proof[bad_key] = False
            proof.update(schema='BARK_AUTH_CLOSURE_V1', operation_id='SYNTHETIC-OP', accepted_binding_sha256='a' * 64, native_exit=0)
            raw = m.canonical(proof) + b'\n'; returned = {**proof, 'durable_closure_recorded': True, 'closure_receipt_sha256': m.digest(raw)}
            factory = SimpleNamespace(close=lambda: returned, record=lambda: {'profile_id': 'working-2',
                'operation_id': 'SYNTHETIC-OP', 'accepted_binding_sha256': 'a' * 64})
            with mock.patch.object(m, 'record', side_effect=lambda root, name, value: notes.update({name: value})), \
                    mock.patch.object(m, 'private_metadata_read', return_value=raw):
                with self.assertRaises(ValueError): m.close_factory(factory, FakePath('/SYNTHETIC'))
            self.assertNotIn('SYNTHETIC_PRIVATE_DO_NOT_COPY', json.dumps(notes))

    def test_existing_inbox_submission_waits_for_authoritative_ready_and_dedups_ack(self):
        b = fixed_binding('phase_two'); folder = FakePath('/SYNTHETIC-CONTROL/RECOVERY')
        task = {'id': b['task_id'], 'issue_url': b['issue_url'], 'status': 'Ready for CONTROL',
                'base_commit': b['base_commit'], 'ownership_epoch': b['ownership_epoch']}
        register = {'version': 3, 'tasks': [task]}; raw = m.canonical(register)
        manifest_raw = b'SYNTHETIC-EXISTING-HANDOFF-MANIFEST'; handoff_pin = m.digest(manifest_raw)
        closure = {'joined': True, 'cleanup_complete': True, 'key_storage_verified': True,
                   'key_storage_observation': {'status': 'PASS_FINITE_ABSENCE'}}
        data = {str(m.TASK_EXPORT): raw, str(folder / 'CLOSURE.json'): m.canonical(closure),
                str(folder / 'HANDOFF-READY.json'): m.canonical({'manifest_sha256': handoff_pin}),
                str(folder / 'handoff/MANIFEST.json'): manifest_raw}
        calls, acknowledgements = [], []
        result = {'task_id': b['task_id'], 'issue_url': b['issue_url'], 'manifest_sha256': handoff_pin,
                  'snapshot': str(folder / 'handoff'), 'github_status_update': 'MANUAL_OWNER_OR_CONTROL_REQUIRED'}
        def submit(*args):
            calls.append(args)
            if args[-1] != b['base_commit']: raise ValueError('SOURCE_ADVANCED_REQUALIFY')
            return result
        def record(root, name, value):
            p = str(root / name); data[p] = m.canonical(value); FakePath.existing.add(p); acknowledgements.append(name)
        index = SimpleNamespace(is_file=lambda: True, is_symlink=lambda: False,
                                stat=lambda: SimpleNamespace(st_uid=123, st_mode=stat.S_IFREG | 0o600))
        handoff = SimpleNamespace(check_tasks=lambda value: {r['id']: r for r in value['tasks']})
        with mock.patch.object(m, 'modules', return_value=(adapter, events, handoff)), \
                mock.patch.object(m, 'operation_root', return_value=folder), \
                mock.patch.object(m, 'read', side_effect=lambda path: data[str(path)]), \
                mock.patch.object(m, 'load_source', return_value=SimpleNamespace(submit=submit)), \
                mock.patch.object(m, 'record', side_effect=record), mock.patch.object(m, 'INDEX', index), \
                mock.patch.object(m.os, 'getuid', return_value=123):
            for _ in range(2):
                self.assertEqual(m.submit_ready_handoff(b, raw, m.digest(raw), handoff_pin, b['base_commit']), result)
            self.assertEqual(len(calls), 2); self.assertEqual(acknowledgements, ['INDEX-SUBMISSION.json'])
            with self.assertRaises(ValueError): m.submit_ready_handoff(b, raw, '0' * 64, handoff_pin, b['base_commit'])
            task['status'] = 'Implementing'; bad = m.canonical(register); data[str(m.TASK_EXPORT)] = bad
            with self.assertRaises(ValueError): m.submit_ready_handoff(b, bad, m.digest(bad), handoff_pin, b['base_commit'])
            self.assertEqual(len(calls), 2)  # No database helper opened on missing current Ready state.
            task['status'] = 'Ready for CONTROL'; data[str(m.TASK_EXPORT)] = raw
            with self.assertRaises(ValueError): m.submit_ready_handoff(b, raw, m.digest(raw), handoff_pin, '0' * 40)
            self.assertEqual(acknowledgements, ['INDEX-SUBMISSION.json'])

    def test_fixed_public_gate_runs_only_fake_fifo_write_then_waits_for_interrupt(self):
        gate = load('offline_checkpoint_gate_logic', HERE / 'checkpoint_gate.py')
        path = gate.PUBLIC_TMP / 'bark-qualification-gate/987/SYNTHETIC-GATE/GATE.json'
        cfg = {'task_id': '987', 'operation_id': 'SYNTHETIC-GATE', 'phase': 'phase_one',
               'nonce': '1' * 32, 'fifo_identity': [1, 2]}
        frames = []
        with mock.patch.object(gate.sys, 'argv', ['checkpoint_gate.py', str(path)]), \
                mock.patch.object(gate.Path, 'is_symlink', return_value=False), \
                mock.patch.object(gate.os, 'open', side_effect=[33, 34]), \
                mock.patch.object(gate.os, 'read', return_value=m.canonical(cfg)), \
                mock.patch.object(gate.os, 'fstat', side_effect=lambda fd: SimpleNamespace(
                    st_mode=(stat.S_IFREG if fd == 33 else stat.S_IFIFO) | 0o600, st_dev=1,
                    st_ino=3 if fd == 33 else 2, st_size=len(m.canonical(cfg)))), \
                mock.patch.object(gate.os, 'write', side_effect=lambda fd, raw: frames.append(raw) or len(raw)), \
                mock.patch.object(gate.os, 'close') as close, mock.patch.object(gate.os, 'getpid', return_value=101), \
                mock.patch.object(gate.os, 'getpgrp', return_value=101), mock.patch.object(gate.os, 'getppid', return_value=100), \
                mock.patch.object(gate.signal, 'pause', side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt): gate.main()
            self.assertEqual(close.call_args_list, [mock.call(33), mock.call(34)])
        self.assertEqual(len(frames), 1); value = json.loads(frames[0]); self.assertEqual(value['gate_pid'], 101)
        self.assertEqual(set(value), {'operation_id', 'task_id', 'nonce', 'gate_pid', 'gate_pgid', 'gate_ppid'})

    def test_parent_public_config_replacement_is_rejected_before_reading_unknown_bytes(self):
        ctx = {'leaf_fd': 13, 'config_identity': (1, 3), 'config_sha256': 'a' * 64}
        with mock.patch.object(m.os, 'open', return_value=15), \
                mock.patch.object(m.os, 'fstat', return_value=SimpleNamespace(st_mode=stat.S_IFREG | 0o600,
                    st_dev=1, st_ino=999, st_nlink=1, st_size=10)), \
                mock.patch.object(m.os, 'read') as reader, mock.patch.object(m.os, 'close') as closer:
            with self.assertRaises(ValueError): m.verify_public_gate(ctx)
            reader.assert_not_called(); closer.assert_called_once_with(15)

    def test_public_descriptor_metadata_faults_close_every_returned_fd_and_preserve_objects(self):
        for failure in [14, 15]:
            opened, closed = [], []
            def opener(*args, **kwargs):
                fd = 10 + len(opened); opened.append(fd); return fd
            def meta(fd):
                if fd == failure: raise OSError('SYNTHETIC_METADATA_FAULT')
                return SimpleNamespace(st_mode=(stat.S_IFIFO if fd == 14 else stat.S_IFREG) | 0o600, st_dev=1, st_ino=fd)
            with mock.patch.object(m.os, 'open', side_effect=opener), mock.patch.object(m.os, 'mkdir'), \
                    mock.patch.object(m.os, 'mkfifo'), mock.patch.object(m.os, 'fstat', side_effect=meta), \
                    mock.patch.object(m.os, 'close', side_effect=closed.append), mock.patch.object(m.os, 'unlink') as unlink:
                with self.assertRaises(OSError): m.create_public_gate(fixed_binding())
                self.assertEqual(set(opened), set(closed)); self.assertEqual(len(opened), len(closed)); unlink.assert_not_called()

    def test_public_tmp_symlink_like_open_failure_never_follows_or_creates_fifo(self):
        with mock.patch.object(m.os, 'open', side_effect=[10, OSError('SYNTHETIC_NOFOLLOW_REFUSAL')]) as opener, \
                mock.patch.object(m.os, 'mkdir', side_effect=FileExistsError), mock.patch.object(m.os, 'mkfifo') as fifo, \
                mock.patch.object(m.os, 'close') as close:
            with self.assertRaises(OSError): m.create_public_gate(fixed_binding())
            self.assertTrue(all(call.args[1] & m.os.O_NOFOLLOW for call in opener.call_args_list))
            fifo.assert_not_called(); close.assert_called_once_with(10)

    def test_private_closure_hardlink_or_metadata_mismatch_is_not_read(self):
        path = m.AUTH_STATE / 'operations/working-2/SYNTHETIC/CLOSURE.json'
        with mock.patch.object(m.Path, 'is_symlink', return_value=False), \
                mock.patch.object(m.os, 'open', return_value=22), mock.patch.object(m.os, 'getuid', return_value=123), \
                mock.patch.object(m.os, 'fstat', return_value=SimpleNamespace(st_mode=stat.S_IFREG | 0o600,
                    st_uid=123, st_nlink=2, st_size=10)), mock.patch.object(m.os, 'read') as reader, \
                mock.patch.object(m.os, 'close') as close:
            with self.assertRaises(ValueError): m.private_metadata_read(path)
            reader.assert_not_called(); close.assert_called_once_with(22)

    def test_recovery_preflight_requires_both_auth_closure_and_public_gate_cleanup(self):
        root = FakePath('/SYNTHETIC/PHASE-ONE')
        good_closure = {'joined': True, 'cleanup_complete': True, 'key_storage_verified': True,
                        'key_storage_observation': {'status': 'PASS_FINITE_ABSENCE'}}
        good_gate = {'owned_FIFO_fd_closed': True, 'owned_directory_fds_closed': True, 'exact_FIFO_removed': True}
        for mutation in ['none', 'closure', 'gate', 'pin', 'reconciliation']:
            closure, gate = deepcopy(good_closure), deepcopy(good_gate)
            if mutation == 'closure': closure['key_storage_verified'] = False
            if mutation == 'gate': gate['exact_FIFO_removed'] = False
            c, g = m.canonical(closure), m.canonical(gate)
            prior = {'closure_sha256': m.digest(c), 'gate_cleanup_sha256': m.digest(g)}
            if mutation == 'pin': prior['closure_sha256'] = '0' * 64
            if mutation == 'reconciliation': FakePath.existing.add(str(root / 'RECONCILIATION-REQUIRED.json'))
            with mock.patch.object(m, 'read', side_effect=lambda path: c if str(path).endswith('/CLOSURE.json') else g):
                if mutation == 'none': m.require_completed_phase_one(root, prior)
                else:
                    with self.assertRaises(ValueError): m.require_completed_phase_one(root, prior)
            FakePath.existing.clear()

if __name__ == '__main__': unittest.main(verbosity=2)
