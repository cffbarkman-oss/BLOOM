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
