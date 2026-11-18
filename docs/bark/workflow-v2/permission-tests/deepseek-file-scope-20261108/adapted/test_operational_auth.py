"""Offline public values only. Runtime/network/secret entry interfaces trapped."""
import copy
import importlib.util
import io
import json
import os
from pathlib import Path
import socket
import stat
import subprocess
import sys
import types
import unittest
import warnings
from unittest.mock import Mock, patch
import urllib.request
import urllib.error

HERE = Path(__file__).parent
def source(name):
    path = HERE / 'source' / (name + '.py')
    spec = importlib.util.spec_from_file_location('offline_' + name, path)
    value = importlib.util.module_from_spec(spec); sys.modules[spec.name] = value
    spec.loader.exec_module(value); return value
c, p, r, n, e, provider, scan_module = [source(name) for name in
    ('common', 'profiles', 'resolver', 'native_factory', 'entry', 'provider_identity', 'storage_observation')]
DUMMY = b'PUBLIC_TEST_ONLY_ALPHA_000'


class MemoryFS:
    """Only in-memory public test artifacts; no actual path/syscall operation."""
    O_RDONLY=os.O_RDONLY;O_DIRECTORY=os.O_DIRECTORY;O_NOFOLLOW=os.O_NOFOLLOW
    O_CLOEXEC=os.O_CLOEXEC;O_NONBLOCK=os.O_NONBLOCK
    def __init__(self,files):
        self.nodes={'root':{'mode':stat.S_IFDIR|0o700,'data':b'','ino':1,'children':[],'nlink':2}}
        self.fds={};self.next_fd=100;self.reads=[];self.opens=[];self.closes=[]
        self.fault=None;self.stat_calls=0
        for number,(name,kind,data) in enumerate(files,2):
            self.nodes[name]={'mode':kind,'data':data,'ino':number,'nlink':2 if stat.S_ISDIR(kind) else 1}
            if stat.S_ISDIR(kind):self.nodes[name]['children']=[]
            parent,leaf=name.rsplit('/',1) if '/' in name else ('root',name)
            self.nodes[parent]['children'].append(leaf)
    def getuid(self):return 501
    def meta(self,name):
        row=self.nodes[name]
        return types.SimpleNamespace(st_dev=7,st_ino=row['ino'],st_mode=row['mode'],st_uid=501,
            st_nlink=row['nlink'],st_size=len(row['data']),st_mtime_ns=row.get('mtime',0),st_ctime_ns=0)
    def open(self,path,flags,dir_fd=None):
        self.opens.append((str(path),flags,dir_fd));assert flags&self.O_NOFOLLOW
        parent=self.fds[dir_fd][0] if dir_fd is not None else None
        name='root' if parent is None else (str(path) if parent=='root' else parent+'/'+str(path))
        if self.fault=='open':raise OSError('public open failure')
        fd=self.next_fd;self.next_fd+=1;self.fds[fd]=[name,0];return fd
    def fstat(self,fd):
        if self.fault=='fstat':raise OSError('public fstat failure')
        return self.meta(self.fds[fd][0])
    def stat(self,name,*,dir_fd,follow_symlinks):
        assert follow_symlinks is False;self.stat_calls+=1
        parent=self.fds[dir_fd][0];name=name if parent=='root' else parent+'/'+name
        if self.fault=='named-race' and self.stat_calls>1:
            value=self.meta(name);value.st_ino+=999;return value
        return self.meta(name)
    def scandir(self,fd):
        names=list(self.nodes[self.fds[fd][0]]['children'])
        class Listing:
            def __enter__(self):return iter(types.SimpleNamespace(name=name) for name in names)
            def __exit__(self,*args):return False
        return Listing()
    def read(self,fd,count):
        self.reads.append((fd,count));name,offset=self.fds[fd]
        if self.fault=='read':raise OSError('public read failure')
        data=self.nodes[name]['data'][offset:offset+count];self.fds[fd][1]+=len(data)
        return data
    def close(self,fd):
        self.closes.append(fd);del self.fds[fd]
        if self.fault=='close':raise OSError('public closed-then-raised')


class Offline(unittest.TestCase):
    def setUp(self):
        # No tests may accidentally invoke a real process/listener/provider/key prompt.
        self.traps = [patch.object(subprocess, 'Popen', side_effect=AssertionError('process trapped')),
            patch.object(socket, 'socket', side_effect=AssertionError('socket trapped')),
            patch.object(urllib.request.OpenerDirector, 'open', side_effect=AssertionError('HTTP trapped')),
            patch.object(e.getpass, 'getpass', side_effect=AssertionError('hidden input trapped')),
            patch.object(n.storage,'private_json',return_value=(1,2)),
            patch.object(n.observation,'scan_owned_home',return_value={'status':'PASS_FINITE_ABSENCE','files_checked':1,'bytes_checked':10})]
        for trap in self.traps: trap.start(); self.addCleanup(trap.stop)

    def template(self):
        return {'schema': 'BARK_DEEPSEEK_PILOT_BINDING_V1', 'worker': 'WORKING 2',
            'provider': 'deepseek', 'model_alias': c.MODEL, 'model_intent': c.INTENT, 'reasoning': 'high',
            'phase': 'phase_one', 'auth': {'endpoint': c.ENDPOINT, 'proposal_id': c.PROPOSAL,
            'identity_calls': 1, 'native_sessions': 1, 'identity_before_fixture_effects': True}}

    def test_null_allocation_is_preparation_not_admission(self):
        value = self.template()
        self.assertIn('task_id', c.validate_binding(value, 'working-2'))
        with self.assertRaises(c.BoundaryError): c.validate_binding(value, 'working-2', True)

    def test_bools_not_finite_call_counts(self):
        value = self.template(); value['auth']['identity_calls'] = True
        with self.assertRaises(c.BoundaryError): c.validate_binding(value, 'working-2')

    def test_no_unapproved_role_endpoint_or_model(self):
        for role in ('working-1', 'control', '../../keys'):
            with self.assertRaises(c.BoundaryError): c.role(role)
        for key, val in (('endpoint', 'https://example.invalid'), ('native_sessions', 2)):
            value = self.template(); value['auth'][key] = val
            with self.assertRaises(c.BoundaryError): c.validate_binding(value, 'working-2')

    def test_opaque_value_control_chars_and_size(self):
        self.assertEqual(c.token_bytes(DUMMY), DUMMY)
        for value in (b'line\nkey', b'key\x00', b'', b'a' * 2049, 'nonascii\u00e5'):
            with self.assertRaises(c.BoundaryError): c.token_bytes(value)

    def test_clean_exec_preserves_tty_and_precedes_key(self):
        api = Mock(); api.execve.side_effect = RuntimeError('public exec stop')
        with patch.object(e.sys, 'stdin', types.SimpleNamespace(isatty=lambda: True)) as tty:
            with self.assertRaises(RuntimeError): e.clean_exec('working-2', api)
            self.assertTrue(tty.isatty())
        binary, argv, env = api.execve.call_args.args
        self.assertEqual(binary, c.PYTHON); self.assertEqual(argv[1:3], ['-I', '-B'])
        self.assertEqual(argv[-2:], ['_clean_admitted_launch', 'working-2'])
        self.assertFalse(any('TOKEN' in k or 'KEY' in k or 'API' in k for k in env))
        self.assertEqual(set(env), set(c.clean_environment('working-2')))
        # No stdin replacement, pipe, heredoc or Popen exists in this exec API.
        self.assertEqual(len(api.method_calls), 1)

    def test_internal_stage_rejects_wrong_values_and_extra_names(self):
        exact=e.common.clean_environment('working-2')
        flags=types.SimpleNamespace(isolated=1,dont_write_bytecode=1)
        with patch.object(e.sys,'flags',flags), patch.object(e.os,'environ',exact):
            e.check_clean_environment('working-2')
        for changed in (dict(exact,PATH='/public/unreviewed'),dict(exact,UNREVIEWED='public')):
            with patch.object(e.sys,'flags',flags),patch.object(e.os,'environ',changed):
                with self.assertRaises(e.common.BoundaryError): e.check_clean_environment('working-2')

    def test_local_loader_uses_exact_source_not_stale_bytecode(self):
        with patch.object(e.Path,'read_bytes',return_value=b'PUBLIC_MARKER = "source-only"\n'), \
             patch.object(importlib.machinery.SourceFileLoader,'get_code',side_effect=AssertionError('pyc trapped')):
            loaded=e.load('public_fake_module')
        self.assertEqual(loaded.PUBLIC_MARKER,'source-only')

    def test_installed_changed_module_refused_before_compile(self):
        public=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/migration/scripts/bark_deepseek_auth_v1')
        payload=b'raise AssertionError("changed code executed")\n'
        pins={'installed_sha256':{str(Path(e.__file__)):e.hashlib.sha256(payload).hexdigest(),str(e.HERE/'changed.py'):'0'*64}}
        handle=Mock(); handle.read.return_value=json.dumps(pins).encode(); handle.fileno.return_value=17
        handle.__enter__=Mock(return_value=handle);handle.__exit__=Mock(return_value=False)
        meta=types.SimpleNamespace(st_mode=stat.S_IFREG|0o600,st_uid=os.getuid(),st_size=200)
        with patch.object(e.Path,'resolve',return_value=public),patch.object(e.Path,'read_bytes',return_value=payload), \
             patch.object(e.os,'open',return_value=17),patch.object(e.os,'fdopen',return_value=handle), \
             patch.object(e.os,'fstat',return_value=meta):
            with self.assertRaisesRegex(ValueError,'Installed local source changed'):e.load('changed')

    def test_returned_exec_is_failure_never_prompt(self):
        api = Mock()
        with self.assertRaises(e.common.BoundaryError): e.clean_exec('working-2', api)

    def test_candidate_cannot_prompt_or_launch(self):
        hidden, prompt = Mock(), Mock()
        with self.assertRaises(e.common.BoundaryError): e.execute('working-2', hidden=hidden, prompt=prompt)
        hidden.assert_not_called(); prompt.assert_not_called()

    def test_hidden_prompt_refuses_echoing_getpass_fallback(self):
        def fallback(*args):warnings.warn('public fallback',e.getpass.GetPassWarning);raise AssertionError('echo path reached')
        with patch.object(e.getpass,'getpass',side_effect=fallback):
            with self.assertRaises(e.getpass.GetPassWarning):e.hidden_entry()

    def test_prepare_cli_has_no_io_or_key(self):
        with patch.object(e.storage, 'read_json', side_effect=AssertionError('store trapped')), patch.object(e, 'print', create=True) as output:
            self.assertEqual(e.main(['entry.py', 'validate-prepared', 'working-4']), 0)
        result = json.loads(output.call_args.args[0])
        self.assertFalse(result['key_prompted']); self.assertFalse(result['native_started'])

    def test_redactor_all_byte_boundaries(self):
        raw = b'prefix:' + DUMMY + b':suffix\n'
        for size in range(1, len(DUMMY) + 2):
            stream = n.Redactor(io.BytesIO(raw), DUMMY); out = bytearray()
            while True:
                chunk = stream.read(size)
                if not chunk: break
                out.extend(chunk)
            self.assertEqual(bytes(out), b'prefix:[REDACTED]:suffix\n')
            self.assertNotIn(DUMMY, out)

    def test_redactor_line_api(self):
        stream = n.Redactor(io.BytesIO(DUMMY + b'\nnext\n'), DUMMY)
        self.assertEqual(stream.readline(), b'[REDACTED]\n')
        self.assertEqual(stream.readline(), b'next\n'); self.assertEqual(stream.readline(), b'')

    def test_one_fixed_identity_request_no_raw_output(self):
        response = Mock(); response.status = 200
        response.read.return_value = b'{"id":"resp_public","model":"deepseek-flash","output":[]}'
        response.__enter__ = Mock(return_value=response); response.__exit__ = Mock(return_value=False)
        transport = Mock(return_value=response)
        status, value = provider.request(c, DUMMY, transport)
        req = transport.call_args.args[0]
        self.assertEqual(req.full_url, c.ENDPOINT); self.assertEqual(req.get_method(), 'POST')
        self.assertEqual(json.loads(req.data)['tools'], []); self.assertNotIn(DUMMY, req.data)
        self.assertEqual(status, 200); self.assertEqual(value['model'], c.MODEL)
        transport.assert_called_once()

    def test_identity_network_failure_never_retries(self):
        transport = Mock(side_effect=OSError('public transport failure'))
        with self.assertRaises(OSError): provider.request(c, DUMMY, transport)
        transport.assert_called_once()

    def test_identity_redirect_is_refused(self):
        with self.assertRaises(ValueError): provider.RejectRedirect().redirect_request(None, None, 302, 'x', {}, 'https://else.invalid')

    def test_identity_refuses_echo_and_malformed(self):
        for raw in (DUMMY, b'not-json', b'x' * 1048577):
            response = Mock(); response.status = 200; response.read.return_value = raw
            response.__enter__ = Mock(return_value=response); response.__exit__ = Mock(return_value=False)
            with self.assertRaises(ValueError): provider.request(c, DUMMY, Mock(return_value=response))

    def test_receipt_no_prose_or_tool_claims(self):
        binding = {'operation_id': 'public-test-000', 'task_id': '987', 'issue_url': 'https://github.com/cffbarkman-oss/BLOOM/issues/99', 'worker': 'WORKING 2','effective_profile_sha256':'d'*64}
        response = {'model': c.MODEL, 'id': 'resp_public', 'output': [{'type': 'message', 'text': 'ignored prose'}]}
        result = c.identity_receipt(binding, response, 200, 'a'*64, 'b'*64, 'c'*64, DUMMY,effective_profile_pin='d'*64)
        self.assertNotIn('ignored prose', json.dumps(result)); self.assertEqual(result['returned_model'], c.MODEL)
        for bad in ({'model': c.MODEL}, {'model': c.MODEL, 'id': 'r', 'output': [{'type': 'function_call'}]}):
            with self.assertRaises(c.BoundaryError): c.identity_receipt(binding, bad, 200, 'a'*64, 'b'*64, 'c'*64, DUMMY,effective_profile_pin='d'*64)
        with self.assertRaises(c.BoundaryError):c.identity_receipt(binding,response,200,'a'*64,'b'*64,'c'*64,DUMMY,effective_profile_pin='b'*64)

    def test_five_profiles_reuse_permissions_and_remove_env_auth(self):
        import tomllib
        for worker in c.ROLES:
            original = tomllib.loads((c.WORK / 'v2-local/state' / worker / 'config.toml').read_text())
            value = p.render(original, worker, c)
            self.assertEqual(original['model_providers']['deepseek']['env_key'], 'DEEPSEEK_API_KEY')
            self.assertNotIn('env_key', value['model_providers']['deepseek'])
            self.assertEqual(value['model_providers']['deepseek']['auth']['args'][-1], worker)
            self.assertEqual(value['permissions'], original['permissions'])
            self.assertEqual(tomllib.loads(p.toml(value).decode()), value)

    def test_profile_refuses_an_ancestor_grant_of_auth_state(self):
        import tomllib
        original=tomllib.loads((c.WORK/'v2-local/state/working-2/config.toml').read_text())
        original['permissions']['worker']['filesystem'][str(c.WORK)]='read'
        with self.assertRaises(c.BoundaryError):p.render(original,'working-2',c)

    def test_effective_task_root_replaces_never_adds_old_writer(self):
        import tomllib
        original = tomllib.loads((c.WORK / 'v2-local/state/working-2/config.toml').read_text())
        value = p.render(original, 'working-2', c, c.WORK / 'v2-local/worktrees/approved-task', c.SCOPE)
        fs = value['permissions']['worker']['filesystem']
        self.assertNotIn(str(c.WORK / 'v2-local/worktrees/codex-working-2'), fs)
        self.assertEqual(fs[str(c.WORK / 'v2-local/worktrees/approved-task')], 'read')
        self.assertEqual({path for path, grant in fs.items() if path.startswith(str(c.WORK / 'v2-local/worktrees/approved-task') + '/') and grant == 'write'},
                         {str(c.WORK / 'v2-local/worktrees/approved-task' / relative) for relative in c.SCOPE})

    def test_source_pin_refuses_before_compile(self):
        with patch.object(n.Path, 'read_bytes', return_value=b'raise AssertionError("must not execute")'):
            with self.assertRaises(n.common.BoundaryError): n.source_module('/public/fake.py', '0'*64, 'bad_pinned_source')

    def test_any_installed_or_external_pin_drift_stops_preflight(self):
        names=('entry.py','common.py','storage.py','resolver.py','profiles.py','provider_identity.py','native_factory.py','storage_observation.py','owner_driver.py')
        pins={str(e.common.PUBLIC/name):'a'*64 for name in names}
        installation={'schema':'BARK_AUTH_INSTALLATION_V1','review_status':'CONTROL_REVIEWED_SOURCE_ONLY',
            'installed_sha256':pins,'external_sha256':{e.common.NATIVE:'a'*64}}
        with patch.object(e.storage,'sha',return_value='a'*64):e.verify_pins(installation)
        for changed in (str(e.common.PUBLIC/'resolver.py'),e.common.NATIVE):
            with patch.object(e.storage,'sha',side_effect=lambda path:'b'*64 if path==changed else 'a'*64):
                with self.assertRaises(e.common.BoundaryError):e.verify_pins(installation)

    def test_false_malformed_or_unbound_driver_readiness_never_authorizes_key(self):
        good={'ready':True,'ready_for_key_entry':True,'binding_sha256':'a'*64}
        e.require_driver_ready(good,'a'*64)
        for value in (None,False,{},dict(good,ready=False),dict(good,ready_for_key_entry=False),dict(good,binding_sha256='b'*64),dict(good,ready=1)):
            with self.assertRaises(e.common.BoundaryError):e.require_driver_ready(value,'a'*64)

    def test_private_root_symlink_or_wrong_mode_refused_without_creation(self):
        for mode in (stat.S_IFLNK|0o700,stat.S_IFDIR|0o755):
            meta=types.SimpleNamespace(st_mode=mode,st_uid=os.getuid())
            with patch.object(e.storage.Path,'lstat',return_value=meta):
                with self.assertRaises(ValueError):e.storage.private_directory('/public/fake')

    def factory(self):
        factory = object.__new__(n.Factory)
        factory.worker='working-2'; factory.binding={'operation_id':'public-test-000','worker':'WORKING 2','task_id':'987','phase':'phase_one','effective_profile_sha256':n.common.digest(b'public profile')}
        factory._Factory__accepted_binding_sha256=n.common.digest(n.common.canonical(factory.binding))
        factory.secret=bytearray(DUMMY); factory.profile=b'public profile'; factory.receipt_pin='a'*64
        factory.started=False; factory.closed=False; factory.closing=False; factory.owned=None
        factory.owner_manual_dispatch_confirmed=True
        factory.root=Path('/public/fake/private'); factory.fd=None
        factory.fifo_identity=None; factory.active_identity=None; factory.fifo_created=False
        factory.fifo_create_attempted=False;factory.active_create_attempted=False
        factory.home_identity=(1,2);factory._Factory__closure_receipt=None
        return factory

    def test_factory_one_shot_consumed_before_any_io(self):
        factory = self.factory(); factory.started=True
        with patch.object(n.os, 'open', side_effect=AssertionError('IO trapped')):
            with self.assertRaises(n.common.BoundaryError): factory.start_native()

    def test_factory_requires_prior_owner_dispatch(self):
        factory=self.factory();factory.owner_manual_dispatch_confirmed=False
        with patch.object(n.os,'open',side_effect=AssertionError('IO trapped')):
            with self.assertRaises(n.common.BoundaryError):factory.start_native()

    def test_redactor_does_not_hold_public_json_line_for_future_output(self):
        class OneLine:
            def __init__(self):self.done=False
            def read(self,count):
                if self.done:raise AssertionError('Must not wait for next event')
                self.done=True;return b'{"type":"thread.started"}\n'
        self.assertEqual(n.Redactor(OneLine(),DUMMY).readline(),b'{"type":"thread.started"}\n')

    def test_read1_preserves_partial_key_and_explicit_eof(self):
        stream=Mock();stream.read1.side_effect=[DUMMY[:7],DUMMY[7:]+b' public\n',b'']
        wrapped=n.Redactor(stream,DUMMY)
        self.assertEqual(wrapped.read1(),b'');self.assertFalse(wrapped.eof)
        self.assertEqual(wrapped.read1(),b'[REDACTED] public\n');self.assertFalse(wrapped.eof)
        self.assertEqual(wrapped.read1(),b'');self.assertTrue(wrapped.eof)
        self.assertEqual(stream.read1.call_count,3)

    def test_read1_drains_redaction_output_before_another_underlying_read(self):
        stream=Mock();stream.read1.return_value=DUMMY
        wrapped=n.Redactor(stream,DUMMY)
        self.assertEqual(wrapped.read1(1),b'[');self.assertGreater(wrapped.buffered_bytes,0)
        self.assertEqual(wrapped.read1(99),b'REDACTED]');stream.read1.assert_called_once()

    def test_post_open_fstat_fault_keeps_owned_fd_and_preserves_unbound_path(self):
        factory=self.factory()
        out=Mock();out.__enter__=Mock(return_value=out);out.__exit__=Mock(return_value=False)
        with patch.object(n.storage,'mkdir_private'),patch.object(n.storage,'private_json'), \
             patch.object(n.os,'open',side_effect=[11,12]),patch.object(n.os,'fdopen',return_value=out), \
             patch.object(n.os,'fsync'),patch.object(n.os,'mkfifo'),patch.object(n.os,'fstat',side_effect=OSError('public metadata fault')):
            with self.assertRaises(OSError):factory.start_native()
        self.assertEqual(factory.fd,12);self.assertTrue(factory.started)
        with patch.object(n.os,'close') as close,patch.object(n.storage,'unlink_exact') as unlink:
            self.assertFalse(factory.close()['cleanup_complete'])
        close.assert_called_once_with(12);unlink.assert_not_called()

    def test_post_open_parent_stat_fault_retains_fifo_identity_for_cleanup(self):
        factory=self.factory()
        out=Mock();out.__enter__=Mock(return_value=out);out.__exit__=Mock(return_value=False)
        meta=types.SimpleNamespace(st_mode=stat.S_IFIFO|0o600,st_dev=1,st_ino=2)
        with patch.object(n.storage,'mkdir_private'),patch.object(n.storage,'private_json'), \
             patch.object(n.os,'open',side_effect=[11,12]),patch.object(n.os,'fdopen',return_value=out), \
             patch.object(n.os,'fsync'),patch.object(n.os,'mkfifo'),patch.object(n.os,'fstat',return_value=meta), \
             patch.object(n.Path,'stat',side_effect=OSError('public parent metadata fault')):
            with self.assertRaises(OSError):factory.start_native()
        self.assertEqual(factory.fd,12);self.assertEqual(factory.fifo_identity,(1,2))
        with patch.object(n.os,'close') as close,patch.object(n.storage,'unlink_exact') as unlink:
            self.assertTrue(factory.close()['cleanup_complete'])
        close.assert_called_once_with(12);unlink.assert_called_once_with(factory.root/'key.pipe',(1,2),fifo=True)

    def test_unbound_channel_preserved_not_false_cleanup(self):
        factory=self.factory(); factory.fd=17; factory.fifo_created=True;factory.fifo_create_attempted=True
        with patch.object(n.os, 'close') as close, patch.object(n.storage, 'unlink_exact') as unlink:
            value=factory.close()
        close.assert_called_once_with(17); unlink.assert_not_called()
        self.assertFalse(value['cleanup_complete']); self.assertFalse(factory.closed)

    def test_uncertain_child_never_cleans_or_zeroizes(self):
        factory=self.factory(); factory.owned=Mock(joined=False)
        factory.owned.may_close_holder.return_value=False
        with patch.object(n.os, 'close', side_effect=AssertionError('close trapped')):
            result=factory.close();self.assertFalse(result['joined']);self.assertFalse(result['cleanup_complete'])
        factory.owned.join.assert_called_once(); self.assertEqual(bytes(factory.secret),DUMMY)

    def test_complete_cleanup_is_exact_once_and_zeroizes(self):
        factory=self.factory(); factory.fd=17; factory.fifo_created=True; factory.fifo_identity=(1,2)
        factory.fifo_create_attempted=True;factory.active_create_attempted=True
        factory.active_identity=(3,4)
        with patch.object(n.os, 'close') as close, patch.object(n.storage, 'unlink_exact') as unlink:
            self.assertTrue(factory.close()['cleanup_complete']); self.assertTrue(factory.close()['already_closed'])
        close.assert_called_once_with(17); self.assertEqual(unlink.call_count,2)
        self.assertEqual(bytes(factory.secret),b'\0'*len(DUMMY))

    def test_reentrant_cleanup_never_closes_or_unlinks_twice(self):
        factory=self.factory();factory.fd=17;factory.fifo_created=True;factory.fifo_identity=(1,2)
        factory.fifo_create_attempted=True
        observations=[]
        def closing(fd):observations.append(factory.close())
        with patch.object(n.os,'close',side_effect=closing) as close,patch.object(n.storage,'unlink_exact') as unlink:
            result=factory.close()
        self.assertTrue(result['cleanup_complete']);close.assert_called_once_with(17);unlink.assert_called_once()
        self.assertFalse(observations[0]['cleanup_complete'])

    def test_factory_mutated_task_prompt_or_plan_rejected_before_any_effect(self):
        for field,value in (('task_id','988'),('assignment_sha256','0'*64),('driver_plan',{'changed':'public'})):
            factory=self.factory();factory.binding[field]=value
            with patch.object(n.storage,'mkdir_private',side_effect=AssertionError('effects trapped')):
                with self.assertRaises(n.common.BoundaryError):factory.start_native()

    def test_actual_rendered_profile_drift_cannot_use_the_accepted_binding_pin(self):
        factory=self.factory();factory.profile=b'changed effective permissions'
        with patch.object(n.storage,'mkdir_private',side_effect=AssertionError('effects trapped')):
            with self.assertRaises(n.common.BoundaryError):factory.start_native()
        binding=self.factory().binding;pin=n.common.digest(n.common.canonical(binding))
        with patch.object(n,'source_module',side_effect=AssertionError('imports trapped')):
            with self.assertRaises(n.common.BoundaryError):
                n.Factory('working-2',binding,b'wrong effective profile',{},DUMMY,'a'*64,accepted_binding_sha256=pin)

    def test_factory_constructor_requires_external_prekey_binding_pin(self):
        binding=self.factory().binding
        with patch.object(n,'source_module',side_effect=AssertionError('imports trapped')):
            with self.assertRaises(n.common.BoundaryError):
                n.Factory('working-2',binding,b'public',{},DUMMY,'a'*64,accepted_binding_sha256='0'*64)

    def test_external_accepted_pin_is_public_readonly_property(self):
        factory=self.factory();expected=factory.accepted_binding_sha256
        self.assertEqual(factory.record()['accepted_binding_sha256'],expected)
        with self.assertRaises(AttributeError):factory.accepted_binding_sha256='changed'

    def test_fifo_created_then_raised_is_preserved_as_incomplete(self):
        factory=self.factory();out=Mock();out.__enter__=Mock(return_value=out);out.__exit__=Mock(return_value=False)
        with patch.object(n.storage,'mkdir_private'),patch.object(n.storage,'private_json'), \
             patch.object(n.os,'open',return_value=11),patch.object(n.os,'fdopen',return_value=out), \
             patch.object(n.os,'fsync'),patch.object(n.os,'mkfifo',side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):factory.start_native()
        self.assertTrue(factory.fifo_create_attempted);self.assertFalse(factory.fifo_created)
        with patch.object(n.storage,'unlink_exact') as unlink:
            self.assertFalse(factory.close()['cleanup_complete'])
        unlink.assert_not_called()

    def test_active_json_created_then_raised_is_preserved_as_incomplete(self):
        factory=self.factory();prompt=b'public approved fixture assignment'
        factory.binding.update(assignment_sha256=n.common.digest(prompt),worktree_root='/PUBLIC-NOT-CREATED/task')
        factory._Factory__accepted_binding_sha256=n.common.digest(n.common.canonical(factory.binding))
        owned=Mock(joined=True);owned.record.return_value={'owned_worker_pid':123}
        owned.child.returncode=0
        owned.may_close_holder.return_value=True;factory.guards=Mock();factory.guards.WorkerOwnership.return_value=owned
        out=Mock();out.__enter__=Mock(return_value=out);out.__exit__=Mock(return_value=False)
        fifo=types.SimpleNamespace(st_mode=stat.S_IFIFO|0o600,st_dev=1,st_ino=2)
        parent=types.SimpleNamespace(st_dev=1,st_ino=3)
        with patch.object(n.storage,'mkdir_private'),patch.object(n.storage,'private_json',side_effect=[(1,1),OSError('public post-create fault')]), \
             patch.object(n.os,'open',side_effect=[11,12]),patch.object(n.os,'fdopen',return_value=out), \
             patch.object(n.os,'fsync'),patch.object(n.os,'mkfifo'),patch.object(n.os,'fstat',return_value=fifo), \
             patch.object(n.Path,'stat',return_value=parent),patch.object(n.os,'fpathconf',return_value=4096), \
             patch.object(n.os,'write',return_value=len(DUMMY)),patch.object(n.Path,'read_bytes',return_value=prompt):
            with self.assertRaises(OSError):factory.start_native()
        self.assertTrue(factory.active_create_attempted);self.assertIsNone(factory.active_identity)
        with patch.object(n.os,'close') as close,patch.object(n.storage,'unlink_exact') as unlink:
            self.assertFalse(factory.close()['cleanup_complete'])
        close.assert_called_once_with(12);unlink.assert_not_called();owned.spawn.assert_called_once()

    def test_provider_usage_preserves_actual_zero_numeric_and_unknown(self):
        self.assertEqual(c.usage_metadata({}),{'status':'NOT_REPORTED','counters':None})
        counters={'input_tokens':0,'output_tokens':7,'total_tokens':7,'input_tokens_details':{'cached_tokens':0}}
        self.assertEqual(c.usage_metadata({'usage':counters}),{'status':'REPORTED','counters':counters})
        for bad in (True,[],{'input_tokens':True},{'input_tokens':-1},{'input_tokens':'7'},{'cost':float('inf')},{'prose':'public'}):
            with self.assertRaises(c.BoundaryError):c.usage_metadata({'usage':bad})

    def test_protected_admission_drift_during_owner_input_fails_before_effects(self):
        binding={'task_id':'987','assignment_sha256':'a'*64,'driver_plan':{'phase':'one'}}
        pin=e.common.digest(e.common.canonical(binding));installation={'public':'old'}
        for field,new in (('task_id','988'),('assignment_sha256','b'*64),('driver_plan',{'phase':'unexpected'})):
            now=copy.deepcopy(binding);now[field]=new;nowpin=e.common.digest(e.common.canonical(now))
            with patch.object(e,'verify_pins'),patch.object(e,'preflight',return_value=(now,b'profile',installation,None,None,nowpin)), \
                 patch.object(e.provider,'request',side_effect=AssertionError('provider trapped')), \
                 patch.object(e.native,'Factory',side_effect=AssertionError('native trapped')):
                with self.assertRaises(e.common.BoundaryError):
                    e.revalidate_preflight('working-2',binding,pin,b'profile',installation)

    def test_revalidation_repeats_driver_preflight_for_base_and_lease_changes(self):
        binding={'task_id':'987'};pin=e.common.digest(e.common.canonical(binding))
        for reason in ('base drift','lease drift'):
            with patch.object(e,'verify_pins'),patch.object(e,'preflight',side_effect=ValueError(reason)) as preflight:
                with self.assertRaises(ValueError):e.revalidate_preflight('working-2',binding,pin,b'p',{})
            preflight.assert_called_once_with('working-2')

    def test_hidden_input_admission_change_stops_execute_before_provider_or_native(self):
        binding={'task_id':'987','worker':'WORKING 2','phase':'phase_one','operation_id':'public-test-000','assignment_sha256':'a'*64,'driver_plan':{'lease':'one'}}
        initial=copy.deepcopy(binding);pin=e.common.digest(e.common.canonical(initial));installation={}
        now=copy.deepcopy(initial)
        def hidden():now['driver_plan']['lease']='changed-during-hidden-input';return DUMMY.decode()
        def preflight(worker):
            value=initial if not preflight.called else now;preflight.called=True
            return value,b'p',installation,None,None,e.common.digest(e.common.canonical(value))
        preflight.called=False
        tty=types.SimpleNamespace(isatty=lambda:True)
        with patch.object(e.Path,'resolve',return_value=e.common.PUBLIC),patch.object(e,'check_clean_environment'), \
             patch.object(e.sys,'stdin',tty),patch.object(e.sys,'stderr',tty),patch.object(e,'preflight',side_effect=preflight), \
             patch.object(e,'verify_pins'),patch.object(e.storage,'mkdir_private'),patch.object(e.storage,'private_json',return_value=(1,2)) as records, \
             patch.object(e.storage,'unlink_exact'),patch.object(e.signal,'signal',return_value=0), \
             patch.object(e.signal,'pthread_sigmask',return_value=set()), \
             patch.object(e.provider,'request') as provider_call,patch.object(e.native,'Factory') as native_factory:
            with self.assertRaises(e.common.BoundaryError):
                e.execute('working-2',prompt=lambda text:'DISPATCH 987 phase_one',hidden=hidden)
        provider_call.assert_not_called();native_factory.assert_not_called()
        self.assertEqual(records.call_count,3)  # One-shot marker, role lock, safe failure; no billed-attempt marker.
        self.assertFalse(any(Path(call.args[0]).name=='IDENTITY-ATTEMPT.json' for call in records.call_args_list))

    def test_http_failure_receipt_preserves_actual_402_403_without_sensitive_fields(self):
        binding={'operation_id':'public-test-000','task_id':'987','worker':'WORKING 2'}
        for code in (402,403):
            body=Mock();body.read.side_effect=AssertionError('body must not be read')
            error=urllib.error.HTTPError('https://example.invalid/'+DUMMY.decode(),code,DUMMY.decode(),{'Authorization':DUMMY.decode()},body)
            with patch.object(e.storage,'private_json',return_value=(1,2)) as write:
                failure=e.operation_failure(error,Path('/public/not-created'),binding,'a'*64,'IDENTITY_REQUEST',1)
            value=failure.safe_receipt
            self.assertEqual(value['http_status'],code);self.assertEqual(value['error_class'],'HTTPError')
            self.assertEqual(value['identity_request_attempts'],1);self.assertFalse(value['automatic_retry_allowed'])
            self.assertNotIn(DUMMY.decode(),json.dumps(value));body.read.assert_not_called();write.assert_called_once()

    def test_transport_status_unknown_and_record_failure_never_guess_or_retry(self):
        binding={'operation_id':'public-test-000','task_id':'987','worker':'WORKING 2'}
        error=urllib.error.URLError(DUMMY.decode())
        with patch.object(e.storage,'private_json',side_effect=OSError(DUMMY.decode())) as write:
            failure=e.operation_failure(error,Path('/public/not-created'),binding,'a'*64,'IDENTITY_REQUEST',1)
        self.assertEqual(failure.safe_receipt['http_status'],'UNKNOWN');self.assertFalse(failure.safe_receipt['failure_receipt_recorded'])
        self.assertEqual(failure.safe_receipt['failure_record_error_class'],'OSError')
        self.assertNotIn(DUMMY.decode(),json.dumps(failure.safe_receipt));write.assert_called_once()

    def test_main_reports_the_safe_numeric_failure_receipt(self):
        safe={'status':'RECONCILIATION_REQUIRED_NO_REPLAY','error_class':'HTTPError','http_status':403,
            'last_phase':'IDENTITY_REQUEST','identity_request_attempts':1,'automatic_retry_allowed':False}
        with patch.object(e,'execute',side_effect=e.OperationFailure(safe)),patch.object(e,'print',create=True) as output:
            self.assertEqual(e.main(['entry.py','_clean_admitted_launch','working-2']),78)
        self.assertEqual(json.loads(output.call_args.args[0]),safe)

    def test_actual_execute_http_failure_keeps_primary_status_even_if_cleanup_also_fails(self):
        profile=b'public effective profile'
        binding={'task_id':'987','worker':'WORKING 2','phase':'phase_one','operation_id':'public-test-000',
            'auth':{'documentary_mapping_sha256':'a'*64},'profile_sha256':'b'*64,'runtime_sha256':'c'*64,
            'effective_profile_sha256':e.common.digest(profile)}
        pin=e.common.digest(e.common.canonical(binding));tty=types.SimpleNamespace(isatty=lambda:True)
        for cleanup_fails in (False,True):
            body=Mock();body.read.side_effect=AssertionError('body must not be read')
            error=urllib.error.HTTPError('https://example.invalid/'+DUMMY.decode(),402,DUMMY.decode(),{},body)
            with patch.object(e.Path,'resolve',return_value=e.common.PUBLIC),patch.object(e,'check_clean_environment'), \
                 patch.object(e.sys,'stdin',tty),patch.object(e.sys,'stderr',tty), \
                 patch.object(e,'preflight',return_value=(copy.deepcopy(binding),profile,{},object(),object(),pin)), \
                 patch.object(e,'verify_pins'),patch.object(e.storage,'mkdir_private'), \
                 patch.object(e.storage,'private_json',return_value=(1,2)) as records,patch.object(e.storage,'unlink_exact'), \
                 patch.object(e.signal,'signal',return_value=0),patch.object(e.signal,'pthread_sigmask',return_value=set()), \
                 patch.object(e.provider,'request',side_effect=error) as request,patch.object(e.native,'Factory') as native_factory:
                if cleanup_fails:
                    with patch.object(e,'finish_credential_parent',side_effect=ValueError('public cleanup failure')):
                        with self.assertRaises(e.OperationFailure) as caught:e.execute('working-2',prompt=lambda t:'DISPATCH 987 phase_one',hidden=lambda:DUMMY.decode())
                else:
                    with self.assertRaises(e.OperationFailure) as caught:e.execute('working-2',prompt=lambda t:'DISPATCH 987 phase_one',hidden=lambda:DUMMY.decode())
            value=caught.exception.safe_receipt
            self.assertEqual(value['http_status'],402);self.assertEqual(value['last_phase'],'IDENTITY_REQUEST')
            self.assertEqual(value['identity_request_attempts'],1);self.assertTrue(value['failure_receipt_recorded'])
            if cleanup_fails:self.assertEqual(value['cleanup_error_class'],'ValueError')
            request.assert_called_once();native_factory.assert_not_called();body.read.assert_not_called()
            self.assertNotIn(DUMMY.decode(),json.dumps(value))
            names=[Path(call.args[0]).name for call in records.call_args_list]
            self.assertEqual(names.count('FAILURE.json'),1)
            self.assertEqual(names.count('CLEANUP-FAILURE.json'),int(cleanup_fails))

    def test_cleanup_callable_exception_cannot_skip_uncertain_child_fence(self):
        for fault in (KeyboardInterrupt(),OSError('public close gap')):
            events=[];factory=Mock();factory.close.side_effect=lambda:(_ for _ in ()).throw(fault)
            factory.fence_if_uncertain.side_effect=lambda:events.append('fenced')
            api=Mock(SIG_BLOCK=1,SIG_SETMASK=2,SIGINT=2,SIGTERM=15);api.pthread_sigmask.return_value=set()
            secret=bytearray(DUMMY)
            with patch.object(e.storage,'unlink_exact') as unlink:
                with self.assertRaises(type(fault)):e.finish_credential_parent(factory,secret,Path('/public/lock'),(1,2),{},api)
            self.assertEqual(events,['fenced']);unlink.assert_not_called()
            self.assertEqual(api.pthread_sigmask.call_args_list,[unittest.mock.call(1,{2,15}),unittest.mock.call(2,set())])

    def test_cleanup_supported_signals_deferred_until_join_fence_zeroize_and_unlock(self):
        order=[];secret=bytearray(DUMMY);factory=Mock()
        factory.close.side_effect=lambda:(order.append('close_join') or {'joined':True,'cleanup_complete':True,'key_storage_verified':True,'durable_closure_recorded':True})
        factory.fence_if_uncertain.side_effect=lambda:order.append('fence')
        class API:
            SIG_BLOCK=1;SIG_SETMASK=2;SIGINT=2;SIGTERM=15
            @staticmethod
            def pthread_sigmask(how,mask):
                if how==1:order.append('defer_signals');return set()
                order.append('deliver_deferred');raise KeyboardInterrupt()
            @staticmethod
            def signal(number,old):order.append('restore_handler')
        def unlink(*args):
            self.assertEqual(secret,bytearray(len(DUMMY)));order.append('unlock')
        with patch.object(e.storage,'unlink_exact',side_effect=unlink):
            with self.assertRaises(KeyboardInterrupt):e.finish_credential_parent(factory,secret,Path('/public/lock'),(1,2),{2:object()},API)
        self.assertEqual(order,['defer_signals','close_join','fence','unlock','restore_handler','deliver_deferred'])

    def test_uncertain_closure_does_not_release_role_lock(self):
        factory=Mock();factory.close.return_value={'joined':False,'cleanup_complete':False}
        api=Mock(SIG_BLOCK=1,SIG_SETMASK=2,SIGINT=2,SIGTERM=15);api.pthread_sigmask.return_value=set()
        with patch.object(e.storage,'unlink_exact') as unlink:
            with self.assertRaises(e.common.BoundaryError):e.finish_credential_parent(factory,bytearray(DUMMY),Path('/public/lock'),(1,2),{},api)
        factory.fence_if_uncertain.assert_called_once();unlink.assert_not_called()

    def test_storage_proof_and_durable_closure_required_before_unlock(self):
        for missing in ('key_storage_verified','durable_closure_recorded'):
            value={'joined':True,'cleanup_complete':True,'key_storage_verified':True,'durable_closure_recorded':True};value[missing]=False
            factory=Mock();factory.close.return_value=value
            api=Mock(SIG_BLOCK=1,SIG_SETMASK=2,SIGINT=2,SIGTERM=15);api.pthread_sigmask.return_value=set()
            with patch.object(e.storage,'unlink_exact') as unlink:
                with self.assertRaises(e.common.BoundaryError):e.finish_credential_parent(factory,bytearray(DUMMY),Path('/public/lock'),(1,2),{},api)
            unlink.assert_not_called()

    def test_close_scan_happens_after_join_before_clear_and_receipt_is_cached(self):
        factory=self.factory();owned=Mock(joined=False);owned.child.returncode=0;owned.may_close_holder.return_value=True
        def joined():owned.joined=True
        owned.join.side_effect=joined;factory.owned=owned
        def observe(*args):
            self.assertTrue(owned.joined);self.assertEqual(bytes(factory.secret),DUMMY)
            return {'status':'PASS_FINITE_ABSENCE','files_checked':1,'bytes_checked':10}
        with patch.object(n.observation,'scan_owned_home',side_effect=observe) as observation:
            first=factory.close();again=factory.close()
        observation.assert_called_once();self.assertTrue(first['durable_closure_recorded']);self.assertTrue(first['key_storage_verified'])
        self.assertEqual(first['closure_receipt_sha256'],again['closure_receipt_sha256']);self.assertTrue(again['already_closed'])
        self.assertNotIn(DUMMY.decode(),json.dumps(first));self.assertEqual(bytes(factory.secret),b'\0'*len(DUMMY))

    def test_storage_found_or_unknown_is_not_successful_close(self):
        for status in ('FAIL_LITERAL_KEY_FOUND','UNKNOWN'):
            factory=self.factory()
            with patch.object(n.observation,'scan_owned_home',return_value={'status':status,'files_checked':1,'bytes_checked':10}):
                value=factory.close()
            self.assertFalse(value['key_storage_verified']);self.assertFalse(factory.closed)
            self.assertEqual(value['key_storage_observation']['status'],status)

    def test_closure_write_exception_is_not_a_durable_proof(self):
        factory=self.factory()
        with patch.object(n.storage,'private_json',side_effect=OSError('public postcreate fault')):
            with self.assertRaises(OSError):factory.close()
        self.assertIsNone(factory._Factory__closure_receipt);self.assertFalse(factory.closed)

    def scan(self,fs,**limits):
        return scan_module.scan_owned_home('/PUBLIC-OWNED-NOT-CREATED/home',(7,1),DUMMY,api=fs,**limits)

    def test_owned_home_scan_absence_reports_finite_counts_without_content(self):
        fs=MemoryFS([('config.toml',stat.S_IFREG|0o600,b'public config'),('log',stat.S_IFREG|0o600,b'public log')])
        result=self.scan(fs,chunk=3)
        self.assertEqual(result['status'],'PASS_FINITE_ABSENCE');self.assertTrue(result['scan_complete'])
        self.assertEqual(result['files_checked'],2);self.assertEqual(result['bytes_checked'],23)
        self.assertEqual(fs.fds,{});self.assertNotIn('public config',json.dumps(result))

    def test_owned_home_scan_exact_key_across_every_chunk_boundary(self):
        for chunk in range(1,len(DUMMY)+2):
            fs=MemoryFS([('log',stat.S_IFREG|0o600,b'prefix'+DUMMY+b'suffix')])
            result=self.scan(fs,chunk=chunk)
            self.assertEqual(result['status'],'FAIL_LITERAL_KEY_FOUND');self.assertEqual(result['matched_files'],1)
            self.assertEqual(fs.fds,{});self.assertNotIn(DUMMY.decode(),json.dumps(result))

    def test_owned_home_scan_recurses_only_through_held_owned_directories(self):
        fs=MemoryFS([('config',stat.S_IFREG|0o600,b'public'),('logs',stat.S_IFDIR|0o700,b''),('logs/events',stat.S_IFREG|0o600,b'public events')])
        value=self.scan(fs,chunk=3)
        self.assertEqual(value['status'],'PASS_FINITE_ABSENCE');self.assertEqual(value['files_checked'],2)
        self.assertEqual(fs.fds,{});self.assertTrue(any(row[0]=='events' and row[2] is not None for row in fs.opens))

    def test_owned_home_scan_never_opens_symlink_fifo_socket_device_or_hardlink(self):
        for mode in (stat.S_IFLNK|0o777,stat.S_IFIFO|0o600,stat.S_IFSOCK|0o600,stat.S_IFCHR|0o600,stat.S_IFREG|0o600):
            fs=MemoryFS([('foreign',mode,b'public')])
            if stat.S_ISREG(mode):fs.nodes['foreign']['nlink']=2
            result=self.scan(fs)
            self.assertEqual(result['status'],'UNKNOWN');self.assertFalse(fs.reads)
            self.assertEqual(len(fs.opens),1);self.assertEqual(fs.fds,{})

    def test_owned_home_scan_identity_races_errors_and_limits_are_unknown(self):
        for fault in ('open','fstat','read','named-race','close'):
            fs=MemoryFS([('log',stat.S_IFREG|0o600,b'public')]);fs.fault=fault
            result=self.scan(fs)
            self.assertEqual(result['status'],'UNKNOWN');self.assertEqual(fs.fds,{})
            self.assertEqual(len(fs.closes),len(set(fs.closes)))  # No retry of uncertain closed FD.
        for limits in ({'max_bytes':2},{'max_files':1}):
            fs=MemoryFS([('one',stat.S_IFREG|0o600,b'public'),('two',stat.S_IFREG|0o600,b'public')])
            self.assertEqual(self.scan(fs,**limits)['status'],'UNKNOWN');self.assertEqual(fs.fds,{})

    def test_owned_home_scan_wrong_root_identity_never_reads_a_file(self):
        fs=MemoryFS([('log',stat.S_IFREG|0o600,b'public')]);fs.nodes['root']['ino']=999
        result=self.scan(fs);self.assertEqual(result['status'],'UNKNOWN');self.assertFalse(fs.reads);self.assertEqual(fs.fds,{})

    def test_owned_home_scan_known_match_dominates_later_unknown_entry(self):
        fs=MemoryFS([('log',stat.S_IFREG|0o600,DUMMY),('link',stat.S_IFLNK|0o777,b'public')])
        result=self.scan(fs)
        self.assertEqual(result['status'],'FAIL_LITERAL_KEY_FOUND');self.assertGreater(result['unknown_entries'],0)
        self.assertFalse(result['scan_complete']);self.assertEqual(fs.fds,{})

    def test_owned_home_scan_does_not_ignore_literal_key_in_entry_name(self):
        fs=MemoryFS([(DUMMY.decode(),stat.S_IFREG|0o600,b'public')])
        result=self.scan(fs)
        self.assertEqual(result['status'],'FAIL_LITERAL_KEY_FOUND');self.assertEqual(result['matched_name_entries'],1)
        self.assertNotIn(DUMMY.decode(),json.dumps(result));self.assertEqual(fs.fds,{})

    def test_approved_phase_specific_prompt_and_plan_revalidate_against_own_pin(self):
        original={'task_id':'987','phase':'phase_one','assignment_sha256':'a'*64,'driver_plan':{'phase':'one'}}
        recovery={**original,'phase':'phase_two','assignment_sha256':'b'*64,'driver_plan':{'phase':'two'}}
        for binding in (original,recovery):
            pin=e.common.digest(e.common.canonical(binding));adapter,driver=object(),object()
            with patch.object(e,'verify_pins'),patch.object(e,'preflight',return_value=(copy.deepcopy(binding),b'p',{},adapter,driver,pin)):
                self.assertEqual(e.revalidate_preflight('working-2',binding,pin,b'p',{}),(adapter,driver))

    def test_closed_lifecycle_cannot_resume_delivery(self):
        factory=self.factory();factory.started=True;factory.closing=True
        with self.assertRaises(n.common.BoundaryError):factory._active()

    def test_resolver_rejects_parent_expiry_before_fifo_io(self):
        meta={'schema':'BARK_NATIVE_AUTH_ACTIVE_V1','worker':'working-2','operation_id':'public-test-000',
            'native_pid':7,'expires_at':20,'parent_dev':1,'parent_ino':2,'fifo_dev':1,'fifo_ino':3}
        for pid,expiry in ((8,20),(7,9),(7,float('inf')),(7,float('nan'))):
            api=Mock(); api.getppid.return_value=pid; meta['expires_at']=expiry
            with patch.object(r.storage,'read_json',return_value=meta):
                with self.assertRaises(r.common.BoundaryError): r.take('working-2',api=api,clock=lambda:10)
            api.open.assert_not_called()

    def test_resolver_marker_refuses_reentry_before_read(self):
        api=Mock(); api.getppid.return_value=7; api.getuid.return_value=1
        for flag in ('O_WRONLY','O_CREAT','O_EXCL','O_NOFOLLOW','O_CLOEXEC'): setattr(api,flag,getattr(os,flag))
        api.open.side_effect=FileExistsError('public marker exists')
        meta={'schema':'BARK_NATIVE_AUTH_ACTIVE_V1','worker':'working-2','operation_id':'public-test-000',
            'native_pid':7,'expires_at':20,'parent_dev':1,'parent_ino':2,'fifo_dev':1,'fifo_ino':3}
        directory=types.SimpleNamespace(st_mode=stat.S_IFDIR|0o700,st_uid=1,st_dev=1,st_ino=2)
        with patch.object(r.storage,'read_json',return_value=meta),patch.object(r.Path,'lstat',return_value=directory):
            with self.assertRaises(FileExistsError): r.take('working-2',api=api,clock=lambda:10)
        api.read.assert_not_called(); api.write.assert_not_called()

    def test_resolver_one_read_then_exclusive_marker_blocks_reentry(self):
        api=Mock();api.getppid.return_value=7;api.getuid.return_value=1
        for flag in ('O_WRONLY','O_CREAT','O_EXCL','O_NOFOLLOW','O_CLOEXEC','O_RDONLY','O_NONBLOCK'):
            setattr(api,flag,getattr(os,flag))
        api.open.side_effect=[11,12,FileExistsError('public existing marker')];api.read.return_value=DUMMY
        meta={'schema':'BARK_NATIVE_AUTH_ACTIVE_V1','worker':'working-2','operation_id':'public-test-000',
            'native_pid':7,'expires_at':20,'parent_dev':1,'parent_ino':2,'fifo_dev':1,'fifo_ino':3}
        directory=types.SimpleNamespace(st_mode=stat.S_IFDIR|0o700,st_uid=1,st_dev=1,st_ino=2)
        fifo=types.SimpleNamespace(st_mode=stat.S_IFIFO|0o600,st_uid=1,st_dev=1,st_ino=3)
        selector=Mock();selector.__enter__=Mock(return_value=selector);selector.__exit__=Mock(return_value=False)
        selector.select.return_value=[('public-ready',1)];api.fstat.return_value=fifo
        with patch.object(r.storage,'read_json',return_value=meta), \
             patch.object(r.Path,'lstat',side_effect=[directory,fifo,directory]):
            self.assertEqual(r.take('working-2',api=api,clock=lambda:10,selector_factory=lambda:selector),DUMMY)
            with self.assertRaises(FileExistsError):r.take('working-2',api=api,clock=lambda:10,selector_factory=lambda:selector)
        api.read.assert_called_once_with(12,c.MAX_TOKEN+1)
        self.assertEqual(api.close.call_args_list,[unittest.mock.call(11),unittest.mock.call(12)])


if __name__ == '__main__': unittest.main(verbosity=2)
