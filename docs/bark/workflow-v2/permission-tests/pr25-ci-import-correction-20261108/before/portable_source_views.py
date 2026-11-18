"""Shared exact-public-source offline views, extracted from reviewed adapter R4.

No production source/path guard changes. Fixed public snapshots replace only
test reads; all unmapped data/code and actual runtime effects fail closed.
This is a finite offline test utility, not a security sandbox for malicious Python.
"""
import contextlib
import hashlib
import importlib.abc
import importlib.util
import io
import json
from pathlib import Path
import re
import stat
import sys
import unittest
from unittest import mock

WORK = Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work')
AUTH = WORK/'v2-local/control-capture/operational-auth-preparation-20261107'
PURE = WORK/'v2-local/control-capture/deepseek-pilot-source-preparation-20261107'
DRIVER = PURE/'owner-driver-candidate'
AUTH_MANIFEST_SHA256 = 'cb1ea71d084ac031f429236970bcdf2cecf5783c53b31e85e0ab50da7283f9d7'
EXTRACTED_FROM_REVIEWED_R4_SHA256 = 'a650dc7e34831a7d8cc628968c50e04b120d6c080d990680ad10e19c6639e49c'


def require(ok,label):
    if not ok:raise ValueError(label)


def _read_packet(packet,expected_manifest_sha256):
    """Same strict relative/no-symlink/single-link guard at both readbacks."""
    packet=Path(packet);require(not packet.is_symlink(),'Symlink packet root');packet=packet.resolve()
    read_bytes=Path.read_bytes
    def member(name):
        require(type(name) is str and bool(name),'Invalid source member name')
        relative=Path(name)
        require(not relative.is_absolute() and '..' not in relative.parts and relative.as_posix()==name,'Unsafe source member path')
        path=packet/relative;require(path.resolve().is_relative_to(packet),'Source member escapes packet')
        for parent in (path,*path.parents):
            if parent==packet:break
            require(not parent.is_symlink(),'Symlink source member or ancestor')
        meta=path.lstat();require(stat.S_ISREG(meta.st_mode) and meta.st_nlink==1,'Public fixture must be an ordinary single-link file')
        return path
    manifest_raw=read_bytes(member('MANIFEST.json'))
    require(type(expected_manifest_sha256) is str and re.fullmatch('[0-9a-f]{64}',expected_manifest_sha256) and
            hashlib.sha256(manifest_raw).hexdigest()==expected_manifest_sha256,'Independent manifest pin required')
    manifest=json.loads(manifest_raw);rows=manifest['files'];require(type(rows) is dict and bool(rows),'Missing declared sources')
    frozen={}
    for name,record in rows.items():
        path=member(name)
        require(type(record) is dict and type(record.get('bytes')) is int and record['bytes']>=0 and
                type(record.get('sha256')) is str and re.fullmatch('[0-9a-f]{64}',record['sha256']),'Invalid member pin')
        raw=read_bytes(path)
        require(len(raw)==record['bytes'] and hashlib.sha256(raw).hexdigest()==record['sha256'],'Frozen source drift')
        frozen[name]=raw
    def verify_after():
        for name,raw in frozen.items():require(read_bytes(member(name))==raw,'Source changed during offline tests')
        require(read_bytes(member('MANIFEST.json'))==manifest_raw,'Manifest changed during offline tests')
    return frozen,verify_after,manifest,manifest_raw


def _execute(aliases,suites):
    """One guard implementation shared by the exact auth/pure/driver suites."""
    def public_bytes(path):
        path=Path(path)
        if path in aliases:return aliases[path]
        raise AssertionError('UNMAPPED_LIVE_STATE_READ_FORBIDDEN')
    def public_text(path,encoding=None,errors=None):return public_bytes(path).decode(encoding or 'utf-8',errors or 'strict')
    def public_open(file,mode='r',buffering=-1,encoding=None,errors=None,newline=None,closefd=True,opener=None):
        require(type(mode) is str and mode in ('r','rt','rb') and opener is None,'Offline fixtures are read-only')
        require(not isinstance(file,int),'No inherited descriptor fallback')
        raw=public_bytes(file)
        result=io.BytesIO(raw) if mode=='rb' else io.StringIO(raw.decode(encoding or 'utf-8',errors or 'strict'),newline=newline)
        result.name=str(file);return result
    original_spec=importlib.util.spec_from_file_location
    class ExactPublicSource(importlib.abc.Loader):
        def __init__(self,path):self.path=Path(path)
        def create_module(self,spec):return None
        def exec_module(self,module):
            require(self.path in aliases and self.path.suffix=='.py','Undeclared code source')
            module.__file__=str(self.path)
            exec(compile(aliases[self.path],str(self.path),'exec'),module.__dict__)
    def public_spec(name,location,*args,**kwargs):
        path=Path(location)
        if path in aliases and path.suffix=='.py':return original_spec(name,str(path),loader=ExactPublicSource(path))
        raise AssertionError('UNMAPPED_CODE_SOURCE_FORBIDDEN')
    # Accepted R4 traps, plus deterministic driver's new filesystem/pause/wait
    # entry points. Test cases substitute their own public in-memory fakes.
    forbidden=('subprocess.Popen','subprocess.run','subprocess.check_output','socket.socket','socket.create_connection',
        'urllib.request.OpenerDirector.open','urllib.request.urlopen','builtins.input','getpass.getpass','ctypes.CDLL',
        'os.execve','os.execv','os.system','os.fork','os.posix_spawn','os.posix_spawnp',
        'os.open','os.fdopen','os.close','os.fstat','os.fsync','os.fpathconf','os.read','os.write','os.pipe','os.mkfifo',
        'os.unlink','os.mkdir','os.makedirs','os.chmod','os.rmdir','os.rename','os.replace','os.symlink','os.link',
        'os.kill','os.killpg','signal.signal','signal.pthread_sigmask','signal.pause','time.sleep','threading.Event.wait','sqlite3.connect')
    results=[]
    with contextlib.ExitStack() as stack:
        for name in forbidden:stack.enter_context(mock.patch(name,side_effect=AssertionError('REAL_RUNTIME_FORBIDDEN')))
        stack.enter_context(mock.patch.object(Path,'read_bytes',public_bytes));stack.enter_context(mock.patch.object(Path,'read_text',public_text))
        stack.enter_context(mock.patch('builtins.open',public_open));stack.enter_context(mock.patch('io.open',public_open))
        stack.enter_context(mock.patch.object(importlib.util,'spec_from_file_location',public_spec))
        for name,location,expected_count in suites:
            output=io.StringIO();spec=public_spec('portable_'+name,location);module=importlib.util.module_from_spec(spec)
            sys.modules[spec.name]=module;spec.loader.exec_module(module)
            suite=unittest.TestLoader().loadTestsFromModule(module)
            result=unittest.TextTestRunner(stream=output,verbosity=2).run(suite)
            results.append({'suite':name,'successful':result.wasSuccessful() and result.testsRun==expected_count,
                'tests_run':result.testsRun,'expected_tests':expected_count,'failures':len(result.failures),'errors':len(result.errors),
                'test_output':output.getvalue()})
    return results


def run_auth(packet,expected_manifest_sha256):
    frozen,verify_after,manifest,_=_read_packet(packet,expected_manifest_sha256)
    require('test_operational_auth.py' in frozen,'Missing exact auth unit source')
    aliases={AUTH/name:raw for name,raw in frozen.items()}
    for n in range(2,7):
        name=f'before/working-{n}.config.toml';require(name in frozen,'Missing public before profile')
        aliases[WORK/f'v2-local/state/working-{n}/config.toml']=frozen[name]
    result=_execute(aliases,[('auth',AUTH/'test_operational_auth.py',71)])
    verify_after()
    return {'successful':all(r['successful'] for r in result),'suites':result,'public_source_files_verified':len(frozen),
        'actual_native_or_provider_effects':0,'production_source_modified':False,'hosted_CI':False}


def run_driver_pure(packet,expected_manifest_sha256):
    """Fixed two-suite public view. Source layout is source-prepared, not a task."""
    frozen,verify_after,manifest,_=_read_packet(packet,expected_manifest_sha256)
    auth_packet=Path(packet).parent/'deepseek-operational-auth-20261108'
    auth,verify_auth,_,auth_manifest_raw=_read_packet(auth_packet,AUTH_MANIFEST_SHA256)
    aliases={AUTH/name:raw for name,raw in auth.items()}
    aliases[AUTH/'MANIFEST.json']=auth_manifest_raw
    for n in range(2,7):aliases[WORK/f'v2-local/state/working-{n}/config.toml']=auth[f'before/working-{n}.config.toml']
    fixed={'pure/pilot_adapter.py':PURE/'pilot_adapter.py','pure/codex_public_events.py':PURE/'codex_public_events.py',
        'pure/test_preparation.py':PURE/'test_preparation.py','driver/owner_driver.py':DRIVER/'owner_driver.py',
        'driver/test_driver.py':DRIVER/'test_driver.py','driver/checkpoint_gate.py':DRIVER/'checkpoint_gate.py',
        'dependencies/bark_handoff.py':WORK/'migration/scripts/bark_handoff.py',
        'dependencies/fixture_checks.py':WORK/'v2-local/control-capture/deepseek-preparation-20261106/pilot-candidate/fixture_checks.py',
        'dependencies/proposal.json':WORK/'v2-local/control-capture/deepseek-preparation-20261106/unallocated-fixture-preparation/publication-candidate/files/docs/bark/workflow-v2/pilots/DEEPSEEK-CODEX-ROUNDTRIP-PROPOSAL.json',
        'dependencies/owned_process_guard.py':WORK/'v2-local/control-capture/pr21-postmerge-20261107/security-next-source-audit/mach-control-candidate/run_candidate.py'}
    require(set(frozen)==set(fixed),'Undeclared/missing public driver source')
    for name,path in fixed.items():aliases[path]=frozen[name]
    count=manifest.get('driver_tests')
    require(type(count) is int and count>0,'Externally pinned driver test count missing')
    result=_execute(aliases,[('pure',PURE/'test_preparation.py',19),('driver',DRIVER/'test_driver.py',count)])
    verify_after();verify_auth()
    return {'successful':all(r['successful'] for r in result),'suites':result,
        'public_source_files_verified':len(frozen)+len(auth),'actual_native_or_provider_effects':0,
        'production_source_modified':False,'hosted_CI':False}


def run_command_binding(packet, expected_manifest_sha256):
    """Explicit reviewed native-wrapper revision; reuse the same source guards."""
    frozen, verify_after, manifest, _ = _read_packet(packet, expected_manifest_sha256)
    auth, verify_auth, _, auth_manifest = _read_packet(Path(packet).parent/'deepseek-operational-auth-20261108', AUTH_MANIFEST_SHA256)
    source = WORK/'v2-local/control-capture/native-command-binding-source-20261108'
    aliases = {AUTH/name: raw for name, raw in auth.items()}
    aliases[AUTH/'MANIFEST.json'] = auth_manifest
    for n in range(2,7): aliases[WORK/f'v2-local/state/working-{n}/config.toml'] = auth[f'before/working-{n}.config.toml']
    fixed = {'pure/pilot_adapter.py':source/'pilot_adapter.py', 'pure/codex_public_events.py':source/'codex_public_events.py',
        'pure/test_preparation.py':source/'test_preparation.py', 'driver/owner_driver.py':source/'owner-driver-candidate/owner_driver.py',
        'driver/test_driver.py':source/'owner-driver-candidate/test_driver.py', 'driver/checkpoint_gate.py':source/'owner-driver-candidate/checkpoint_gate.py',
        'test_command_encoding.py':source/'test_command_encoding.py', 'OBSERVED-PROTOCOL-RESULT.json':source/'OBSERVED-PROTOCOL-RESULT.json',
        'dependencies/bark_handoff.py':WORK/'migration/scripts/bark_handoff.py',
        'dependencies/fixture_checks.py':WORK/'v2-local/control-capture/deepseek-preparation-20261106/pilot-candidate/fixture_checks.py',
        'dependencies/proposal.json':WORK/'v2-local/control-capture/deepseek-preparation-20261106/unallocated-fixture-preparation/publication-candidate/files/docs/bark/workflow-v2/pilots/DEEPSEEK-CODEX-ROUNDTRIP-PROPOSAL.json',
        'dependencies/owned_process_guard.py':WORK/'v2-local/control-capture/pr21-postmerge-20261107/security-next-source-audit/mach-control-candidate/run_candidate.py'}
    require(set(frozen) == set(fixed), 'Exact native-command source set required')
    for name, path in fixed.items(): aliases[path] = frozen[name]
    aliases[WORK/'v2-local/control-capture/native-agent-tools-qualification-20261108/RESULT.json'] = frozen['OBSERVED-PROTOCOL-RESULT.json']
    require(manifest.get('driver_tests') == 30 and manifest.get('encoding_tests') == 10, 'Exact revision counts required')
    result = _execute(aliases, [('revised_pure',source/'test_preparation.py',19),
        ('revised_driver',source/'owner-driver-candidate/test_driver.py',30), ('command_encoding',source/'test_command_encoding.py',10)])
    verify_after(); verify_auth()
    return {'successful':all(r['successful'] for r in result), 'suites':result,
        'actual_native_or_provider_effects':0, 'production_source_modified':False, 'hosted_CI':False}


def run_ref_fence(packet, expected_manifest_sha256):
    """Use the same no-runtime source view for the exact three-rule adapter."""
    frozen, verify_after, manifest, _ = _read_packet(packet, expected_manifest_sha256)
    root = WORK/'v2-local/control-capture/control-ref-fence-merge-adapter-20261108'
    require(manifest.get('expected_tests') == 20 and
            manifest.get('source_manifest_sha256') == '9825f5ca53be1bdc80d5fff17c1c5dee47d2db2319da58433fa0304e7dbd2ae4',
            'Exact reviewed three-rule source required')
    source_manifest_raw = frozen.get('source/MANIFEST.json',b'')
    require(hashlib.sha256(source_manifest_raw).hexdigest() == manifest['source_manifest_sha256'],
            'Exact original source manifest absent')
    source_manifest = json.loads(source_manifest_raw)
    dependencies = {'scripts/bark_handoff.py','scripts/bark_control_app.py','scripts/bark_control_publish.py',
                    'scripts/bark_control_merge.py','tests/test_bark_control_merge.py'}
    expected = {'source/'+name for name in source_manifest['files']} | {'source/MANIFEST.json',
                'test_ref_fence_combined.py'} | {'dependencies/'+name for name in dependencies}
    require(set(frozen) == expected, 'Missing or extra ref-fence source')
    for name, row in source_manifest['files'].items():
        raw = frozen['source/'+name]
        require(len(raw)==row['bytes'] and hashlib.sha256(raw).hexdigest()==row['sha256'],
                'Original reviewed ref-fence source changed')
    aliases = {}
    for name, raw in frozen.items():
        if name.startswith('source/'):
            aliases[root/name.removeprefix('source/')] = raw
        elif name.startswith('dependencies/'):
            aliases[WORK/'migration'/name.removeprefix('dependencies/')] = raw
        elif name == 'test_ref_fence_combined.py':
            aliases[root/name] = raw
        else:
            raise ValueError('Unknown ref-fence source category')
    require(hashlib.sha256(aliases[root/'MANIFEST.json']).hexdigest() == manifest['source_manifest_sha256'],
            'Original adapter source manifest changed')
    result = _execute(aliases, [('ref_fence',root/'test_ref_fence_combined.py',20)])
    verify_after()
    return {'successful':all(r['successful'] for r in result), 'suites':result,
        'actual_native_or_provider_effects':0, 'production_source_modified':False, 'hosted_CI':False}


def run_file_scope(packet, expected_manifest_sha256):
    """Only the reviewed task permission refinement; original packets unchanged."""
    frozen, verify, manifest, _ = _read_packet(packet, expected_manifest_sha256)
    auth, verify_auth, _, auth_raw = _read_packet(Path(packet).parent/'deepseek-operational-auth-20261108', AUTH_MANIFEST_SHA256)
    binding, verify_binding, _, _ = _read_packet(Path(packet).parent/'native-command-binding-20261108', '189a3e96b0332a64e013f5e0839054404843a4913d0f6177137127d06a0165f4')
    source = WORK/'v2-local/control-capture/task003-file-scope-refinement-20261108'
    native = WORK/'v2-local/control-capture/native-command-binding-source-20261108'
    raw = frozen['source/MANIFEST.json']
    require(hashlib.sha256(raw).hexdigest() == '24f85354de4f0cb111203bff0700e0faa8a011d6d54cf415d359aba6f6c1219f', 'Original refinement manifest changed')
    rows = json.loads(raw)['files']
    require(set(frozen) == {'source/'+r['path'] for r in rows} | {'source/MANIFEST.json','adapted/test_operational_auth.py','adapted/test_driver.py'}, 'Scope packet inventory changed')
    for row in rows:
        body=frozen['source/'+row['path']]
        require(len(body)==row['bytes'] and hashlib.sha256(body).hexdigest()==row['sha256'], 'Refinement source changed')
    repository=Path(packet).parents[4]
    for name in ('profiles.py','entry.py'):
        require((repository/'scripts/bark_deepseek_auth_v1'/name).read_bytes()==frozen['source/candidate/'+name], 'Canonical auth source differs from reviewed candidate')
    aliases={AUTH/name:body for name,body in auth.items()};aliases[AUTH/'MANIFEST.json']=auth_raw
    for n in range(2,7):aliases[WORK/f'v2-local/state/working-{n}/config.toml']=auth[f'before/working-{n}.config.toml']
    for name,body in frozen.items():
        if name.startswith('source/'):aliases[source/name.removeprefix('source/')]=body
    aliases[AUTH/'source/profiles.py']=frozen['source/candidate/profiles.py']
    aliases[AUTH/'source/entry.py']=frozen['source/candidate/entry.py']
    aliases[AUTH/'test_operational_auth.py']=frozen['adapted/test_operational_auth.py']
    fixed={'pure/pilot_adapter.py':native/'pilot_adapter.py','pure/codex_public_events.py':native/'codex_public_events.py',
        'pure/test_preparation.py':native/'test_preparation.py','driver/owner_driver.py':native/'owner-driver-candidate/owner_driver.py',
        'driver/test_driver.py':native/'owner-driver-candidate/test_driver.py','driver/checkpoint_gate.py':native/'owner-driver-candidate/checkpoint_gate.py',
        'test_command_encoding.py':native/'test_command_encoding.py','OBSERVED-PROTOCOL-RESULT.json':native/'OBSERVED-PROTOCOL-RESULT.json',
        'dependencies/bark_handoff.py':WORK/'migration/scripts/bark_handoff.py',
        'dependencies/fixture_checks.py':WORK/'v2-local/control-capture/deepseek-preparation-20261106/pilot-candidate/fixture_checks.py',
        'dependencies/proposal.json':WORK/'v2-local/control-capture/deepseek-preparation-20261106/unallocated-fixture-preparation/publication-candidate/files/docs/bark/workflow-v2/pilots/DEEPSEEK-CODEX-ROUNDTRIP-PROPOSAL.json',
        'dependencies/owned_process_guard.py':WORK/'v2-local/control-capture/pr21-postmerge-20261107/security-next-source-audit/mach-control-candidate/run_candidate.py'}
    require(set(binding)==set(fixed),'Existing binding packet changed')
    for name,path in fixed.items():aliases[path]=binding[name]
    aliases[WORK/'v2-local/control-capture/native-agent-tools-qualification-20261108/RESULT.json']=binding['OBSERVED-PROTOCOL-RESULT.json']
    aliases[native/'owner-driver-candidate/test_driver.py']=frozen['adapted/test_driver.py']
    require(manifest.get('expected_counts')==[71,19,30,14],'Scope test counts changed')
    result=_execute(aliases,[('scope_auth',AUTH/'test_operational_auth.py',71),('scope_pure',native/'test_preparation.py',19),
        ('scope_driver',native/'owner-driver-candidate/test_driver.py',30),('scope_render',source/'test_refinement.py',14)])
    verify();verify_auth();verify_binding()
    for name in ('profiles.py','entry.py'):
        require((repository/'scripts/bark_deepseek_auth_v1'/name).read_bytes()==frozen['source/candidate/'+name], 'Canonical auth source changed during checks')
    return {'successful':all(r['successful'] for r in result),'suites':result,'actual_native_or_provider_effects':0,'production_source_modified':False,'hosted_CI':False}


def run_ref_fence_r4(packet, expected_manifest_sha256):
    """Public R4 source and exact no-PUT recovery tests; no live operation."""
    frozen, verify, manifest, _ = _read_packet(packet, expected_manifest_sha256)
    root=WORK/'v2-local/control-capture/control-ref-fence-merge-r4-20261108'
    raw=frozen['source/MANIFEST.json']
    require(hashlib.sha256(raw).hexdigest()=='20e1d3cfd02ee5eda14e5d21e2211efc11ac2dc69e1c30d7a4355145ea55395f','Original R4 manifest changed')
    source_manifest=json.loads(raw)
    dependencies={'scripts/bark_handoff.py','scripts/bark_control_app.py','scripts/bark_control_publish.py','scripts/bark_control_merge.py','tests/test_bark_control_merge.py'}
    require(set(frozen)=={'source/'+n for n in source_manifest['files']}|{'source/MANIFEST.json','test_r4_combined.py'}|{'dependencies/'+n for n in dependencies},'R4 inventory changed')
    aliases={}
    for name,body in frozen.items():
        if name.startswith('source/'):aliases[root/name.removeprefix('source/')]=body
        elif name.startswith('dependencies/'):aliases[WORK/'migration'/name.removeprefix('dependencies/')]=body
        elif name=='test_r4_combined.py':aliases[root/name]=body
        else:raise ValueError('Undeclared R4 source')
    for name,row in source_manifest['files'].items():
        body=frozen['source/'+name]
        require(len(body)==row['bytes'] and hashlib.sha256(body).hexdigest()==row['sha256'],'R4 source changed')
    require(manifest.get('expected_tests')==47,'R4 test count changed')
    result=_execute(aliases,[('ref_fence_r4',root/'test_r4_combined.py',47)])
    verify()
    return {'successful':all(r['successful'] for r in result),'suites':result,'actual_native_or_provider_effects':0,'production_source_modified':False,'hosted_CI':False}
