"""In-memory upgrade/fault tests. No installed path, runtime or key mutation."""
from copy import deepcopy
import contextlib
import datetime
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import stat
import types
import unittest
from unittest import mock

HERE=Path(__file__).resolve().parent
raw=(HERE/'upgrade_reviewed_source.py').read_bytes()
m=types.ModuleType('tested_three_file_upgrade');m.__file__=str(HERE/'upgrade_reviewed_source.py')
exec(compile(raw,m.__file__,'exec'),m.__dict__)
PLAN,PAYLOADS,RETAINED,EXTERNAL=m.load_inputs()
BEFORE={m.TARGETS[0]:(m.HERE.parent/'before/profiles.py').read_bytes(),m.TARGETS[1]:(m.HERE.parent/'before/entry.py').read_bytes(),m.TARGETS[2]:(m.HERE/'installation-before.json').read_bytes()}
RETAINED_BYTES={p:Path(p).read_bytes() for p in RETAINED}
REAL_DATETIME=datetime.datetime


def admission():
    now=REAL_DATETIME.now(datetime.timezone.utc)
    return {'schema':'BARK_THREE_FILE_SCOPE_UPGRADE_ADMISSION_V1','operation_id':m.OP,'status':'ACCEPTED_FOR_LOCAL_SOURCE_ADOPTION',
        'plan_sha256':m.PLAN_SHA,'updater_sha256':'a'*64,'storage_primitives_sha256':m.OLD_SHA,
        'CONTROL_review':'PASS','security_review':'PASS','updater_review_sha256':'b'*64,
        'updater_published_source_sha256':'a'*64,'updater_publication_receipt_sha256':'c'*64,
        'source_review_sha256':m.REVIEW_SHA,'public_canary_sha256':m.CANARY_SHA,'public_canary_review_sha256':m.CANARY_REVIEW_SHA,
        'preserved_origin_head':m.SOURCE_HEAD,'preserved_origin_request_sha256':m.SOURCE_REQUEST_SHA,
        'source_payload_sha256':m.SOURCE_PAYLOAD_SHA,'source_tree_readback_receipt_sha256':'9'*64,
        'source_publication_request_sha256':m.SOURCE_REQUEST_SHA,'published_source_head':m.SOURCE_HEAD,
        'source_CI_head':m.SOURCE_HEAD,'source_CI_status':'PASS','source_CI_receipt_sha256':'d'*64,
        'human_review_head':m.SOURCE_HEAD,'human_review_status':'APPROVED','human_review_id':123,
        'merged_commit':'e'*40,'merged_source_head':m.SOURCE_HEAD,'merged_CI_head':'e'*40,
        'merged_CI_status':'PASS','merged_proof_sha256':'f'*64,'merged_CI_receipt_sha256':'1'*64,
        'maintenance_status':'HELD','maintenance_scope':'EXCLUSIVE_THREE_FILE_SOURCE_ADOPTION_NO_WORKERS_OR_PROFILE_WRITERS',
        'maintenance_receipt_sha256':'2'*64,'maintenance_observed_at':now.isoformat(),
        'maintenance_valid_until':(now+datetime.timedelta(minutes=20)).isoformat()}


class MemoryFS:
    def __init__(self,record=None):
        self.files={};self.dirs={str(m.JOURNAL),str(m.PUBLIC),str(m.AUTH)}
        self.next_inode=1;self.effects=[];self.attempts=0;self.fail_at=None;self.fail_when='before'
        self.bad_private=set();self.cross_device=False;self.external=dict(EXTERNAL);self.race=None;self.on_effect=None
        for name in ['admissions','assignments','locks','active','operations']:
            self.dirs.add(str(m.AUTH/name))
        for role in m.ROLES[1:6]:self.dirs.add(str(m.AUTH/'operations'/role))
        for path,body in {**RETAINED_BYTES,**BEFORE}.items():
            self.dirs.add(str(Path(path).parent));self.put(path,body,RETAINED.get(path,{}).get('mode',0o600))
        self.put(m.JOURNAL/'ADMISSION.json',m.encoded(record or admission()))
    def put(self,path,raw,mode=0o600):
        path=str(path)
        if path in self.files:self.files[path]['links']-=1
        self.files[path]={'kind':'file','raw':raw,'sha256':m.digest(raw),'mode':mode,'links':1,'device':1,'inode':self.next_inode}
        self.next_inode+=1
    def effect(self,kind,path,callback):
        self.attempts+=1
        if self.fail_at==self.attempts and self.fail_when=='before':raise InterruptedError('PUBLIC_BEFORE_BOUNDARY')
        callback();self.effects.append((kind,str(path)))
        if self.on_effect:self.on_effect(kind,str(path))
        if self.fail_at==self.attempts and self.fail_when=='after':raise InterruptedError('PUBLIC_AFTER_BOUNDARY')
    def snapshot(self,path):return deepcopy(self.files.get(str(path)))
    def pin_hash(self,path):return self.external[str(path)]
    def exists(self,path):return str(path) in self.files or str(path) in self.dirs
    def private_dir(self,path):
        if str(path) not in self.dirs or str(path) in self.bad_private:raise ValueError('PUBLIC_UNPROTECTED_DIRECTORY')
    def device(self,path):return 2 if self.cross_device and str(path)==m.TARGETS[0] else 1
    def exact_directory(self,path,names):
        self.private_dir(path)
        actual={Path(p).name for p in set(self.files)|self.dirs if Path(p).parent==Path(path)}
        return actual==set(names)
    def create(self,path,raw):
        def do():
            if self.exists(path):raise FileExistsError('PUBLIC_EXISTS')
            if str(Path(path).parent) not in self.dirs:raise FileNotFoundError('PUBLIC_PARENT')
            self.put(path,raw)
        self.effect('create',path,do)
    def mkdir(self,path):
        def do():
            if self.exists(path):raise FileExistsError('PUBLIC_EXISTS')
            self.dirs.add(str(path))
        self.effect('mkdir',path,do)
    def move(self,source,dest):
        source,dest=str(source),str(dest)
        def do():
            if self.race in ('unknown-before-move','same-bytes-new-inode'):
                kind=self.race;self.race=None
                self.put(source,self.files[source]['raw'] if kind=='same-bytes-new-inode' else b'UNKNOWN_PUBLIC_CONCURRENT_SOURCE')
            if self.exists(dest):raise FileExistsError('PUBLIC_BACKUP_EXISTS')
            self.files[dest]=self.files.pop(source)
        self.effect('move',source,do)
    def link(self,source,dest):
        source,dest=str(source),str(dest)
        def do():
            if self.race=='competing-target':
                self.race=None;self.put(dest,b'UNKNOWN_PUBLIC_CONCURRENT_TARGET')
            if self.race=='stage-content-change':
                self.race=None;self.put(source,b'UNKNOWN_PUBLIC_STAGE')
            if self.exists(dest):raise FileExistsError('PUBLIC_TARGET_EXISTS')
            self.files[source]['links']+=1;self.files[dest]=self.files[source]
        self.effect('link',dest,do)
    def unlink_stage(self,path,expected):
        path=str(path)
        def do():
            if self.race=='stage-inode-change-before-unlink':
                self.race=None;self.put(path,self.files[path]['raw'])
            actual=self.files[path]
            if (actual['device'],actual['inode'])!=expected:raise ValueError('PUBLIC_STAGE_IDENTITY')
            actual['links']-=1;del self.files[path]
        self.effect('unlink',path,do)


class UpgradeTests(unittest.TestCase):
    def setUp(self):
        self.traps=contextlib.ExitStack();self.addCleanup(self.traps.close)
        for name in ['subprocess.Popen','subprocess.run','subprocess.check_output','socket.socket','socket.create_connection',
            'urllib.request.OpenerDirector.open','urllib.request.urlopen','getpass.getpass','builtins.input','ctypes.CDLL',
            'os.open','os.rename','os.link','os.unlink','os.mkdir','os.kill','os.killpg','os.fork','os.posix_spawn']:
            self.traps.enter_context(mock.patch(name,side_effect=AssertionError('ACTUAL_EFFECT_FORBIDDEN')))
    def engine(self,fs=None,plan=None,payloads=None):
        fs=fs or MemoryFS()
        return m.Upgrade(plan or deepcopy(PLAN),payloads or dict(PAYLOADS),deepcopy(RETAINED),dict(EXTERNAL),fs)
    def apply(self,fs,record=None,refresh=None):
        raw=m.encoded(record) if record else fs.files[str(m.JOURNAL/'ADMISSION.json')]['raw']
        return self.engine(fs).apply(raw,'a'*64,refresh or (lambda:fs.files[str(m.JOURNAL/'ADMISSION.json')]['raw']))
    def preserved(self,fs):
        for i,path in enumerate(m.TARGETS):
            slots=[path,str(m.JOURNAL/'before'/('original-'+str(i))),str(m.JOURNAL/'before'/('snapshot-'+str(i)))]
            self.assertTrue(any(fs.files.get(p,{}).get('raw')==BEFORE[path] for p in slots),path)
    def test_exact_three_targets_and_payloads_only(self):
        self.assertEqual(tuple(r['path'] for r in PLAN['targets']),m.TARGETS)
        for change in ['path','mode','before','after']:
            plan=deepcopy(PLAN)
            if change=='path':plan['targets'][0]['path']='/UNAPPROVED'
            if change=='mode':plan['targets'][0]['after_mode']=0o644
            if change=='before':plan['targets'][0]['before_sha256']='f'*64
            if change=='after':plan['targets'][0]['after_sha256']='f'*64
            with self.subTest(change=change),self.assertRaises(ValueError):self.engine(plan=plan)
        bad=dict(PAYLOADS);bad[m.TARGETS[0]]=b'UNKNOWN_PUBLIC'
        with self.assertRaises(ValueError):self.engine(payloads=bad)
    def test_only_two_metadata_pins_change(self):
        before=json.loads(BEFORE[m.TARGETS[2]]);after=json.loads(PAYLOADS[m.TARGETS[2]])
        changed={k for k in before['installed_sha256'] if before['installed_sha256'][k]!=after['installed_sha256'][k]}
        self.assertEqual(changed,set(m.TARGETS[:2]));normalized=dict(after);normalized['installed_sha256']=before['installed_sha256']
        self.assertEqual(normalized,before);self.assertEqual(len(EXTERNAL),18)
    def test_all_publication_review_merge_and_updater_gates_required(self):
        for key in ['updater_review_sha256','updater_published_source_sha256','updater_publication_receipt_sha256',
                    'public_canary_sha256','source_publication_request_sha256','source_CI_status','human_review_id',
                    'merged_commit','merged_source_head','merged_CI_status','merged_proof_sha256']:
            record=admission();record[key]=None;fs=MemoryFS(record)
            with self.subTest(key=key),self.assertRaises((ValueError,TypeError)):self.apply(fs)
            self.assertEqual(fs.effects,[])
    def test_future_same_head_and_exact_merged_head_not_flags(self):
        for key in ['published_source_head','source_CI_head','human_review_head','merged_CI_head']:
            record=admission();record[key]='f'*40;fs=MemoryFS(record)
            with self.subTest(key=key),self.assertRaises(ValueError):self.apply(fs)
        record=admission();record['merged_commit']=record['merged_CI_head']=m.SOURCE_HEAD
        with self.assertRaises(ValueError):self.apply(MemoryFS(record))

    def test_reviewed_later_head_requires_same_exact_payload_and_provenance(self):
        record=admission()
        for key in ['published_source_head','source_CI_head','human_review_head','merged_source_head']:record[key]='d'*40
        record['source_publication_request_sha256']='8'*64
        m.validate_admission(record,'a'*64)
        for key in ['source_payload_sha256','source_tree_readback_receipt_sha256','preserved_origin_request_sha256']:
            bad=dict(record);bad[key]='f'*64
            if key=='source_tree_readback_receipt_sha256':bad[key]=None
            with self.subTest(key=key),self.assertRaises(ValueError):m.validate_admission(bad,'a'*64)
        record=admission();record['human_review_id']=True
        with self.assertRaises(ValueError):self.apply(MemoryFS(record))
    def test_missing_expired_future_released_or_naive_hold_blocks(self):
        now=REAL_DATETIME.now(datetime.timezone.utc)
        cases=[{'maintenance_status':'CLOSED'},{'maintenance_receipt_sha256':None},
               {'maintenance_observed_at':(now+datetime.timedelta(minutes=2)).isoformat()},
               {'maintenance_valid_until':(now-datetime.timedelta(seconds=1)).isoformat()},
               {'maintenance_observed_at':now.replace(tzinfo=None).isoformat()},
               {'maintenance_valid_until':(now+datetime.timedelta(hours=2)).isoformat()}]
        for change in cases:
            record=admission();record.update(change);fs=MemoryFS(record)
            with self.subTest(change=change),self.assertRaises((ValueError,TypeError)):self.apply(fs)
            self.assertEqual(fs.effects,[])
    def test_unknown_target_mode_links_or_bytes_blocks_before_start(self):
        for field,value in [('mode',0o644),('links',2),('sha256','f'*64),('kind','symlink')]:
            fs=MemoryFS();fs.files[m.TARGETS[0]][field]=value
            with self.subTest(field=field),self.assertRaises(ValueError):self.apply(fs)
            self.assertEqual(fs.effects,[])
    def test_unknown_operation_marker_existing_started_or_extra_stage_blocks(self):
        for path in [m.JOURNAL/'STARTED.json',m.JOURNAL/'UNKNOWN.json',m.JOURNAL/'staged/0']:
            fs=MemoryFS();fs.put(path,b'PUBLIC_UNKNOWN')
            fs.dirs.add(str(path.parent))
            with self.subTest(path=path),self.assertRaises(ValueError):self.apply(fs)
            self.assertEqual(fs.effects,[])
    def test_unprotected_directory_or_different_device_blocks(self):
        for which in ['directory','device']:
            fs=MemoryFS()
            if which=='directory':fs.bad_private.add(str(m.PUBLIC))
            else:fs.cross_device=True
            with self.subTest(which=which),self.assertRaises(ValueError):self.apply(fs)
            self.assertEqual(fs.effects,[])
    def test_any_existing_worker_admission_lock_assignment_or_operation_blocks(self):
        for path in [m.AUTH/'admissions/DUMMY.json',m.AUTH/'assignments/DUMMY.json',
                     m.AUTH/'locks/DUMMY',m.AUTH/'active/DUMMY',m.AUTH/'operations/working-2/STARTED.json']:
            fs=MemoryFS();fs.put(path,b'PUBLIC_DUMMY')
            with self.subTest(path=path),self.assertRaises(ValueError):self.apply(fs)
            self.assertEqual(fs.effects,[])
    def test_any_retained_source_profile_or_external_pin_drift_blocks(self):
        for which in ['source','profile','external']:
            fs=MemoryFS()
            if which=='external':fs.external[next(iter(EXTERNAL))]='f'*64
            else:
                p=next(p for p,r in RETAINED.items() if r['mode']==(0o600 if which=='source' else 0o644))
                fs.files[p]['sha256']='f'*64
            with self.subTest(which=which),self.assertRaises(ValueError):self.apply(fs)
            self.assertEqual(fs.effects,[])
    def test_success_metadata_last_exact_before_originals_and_stages_empty(self):
        fs=MemoryFS();initial={p:m.identity(fs.snapshot(p)) for p in m.TARGETS}
        result=self.apply(fs);self.assertEqual(result['status'],'PASS_EXACT_THREE_FILE_SOURCE_ADOPTION')
        installed=[json.loads(f['raw']) for name,f in sorted(fs.files.items()) if Path(name).parent==m.JOURNAL and Path(name).name[:4].isdigit()]
        self.assertEqual([e['index'] for e in installed if e['event']=='installed'],[0,1,2])
        for i,row in enumerate(PLAN['targets']):
            self.assertTrue(self.engine(fs).matching(row,fs.snapshot(row['path']),after=True))
            self.assertEqual(fs.files[str(m.JOURNAL/'before'/('original-'+str(i)))]['raw'],BEFORE[row['path']])
            self.assertEqual(fs.files[str(m.JOURNAL/'before'/('snapshot-'+str(i)))]['raw'],BEFORE[row['path']])
            self.assertEqual(m.identity(fs.snapshot(m.JOURNAL/'before'/('original-'+str(i)))),initial[row['path']])
        self.assertTrue(fs.exact_directory(m.JOURNAL/'staged',set()))
        self.assertFalse(result['worker_started']);self.assertFalse(result['real_key_or_provider_used'])
    def test_every_write_boundary_before_and_after_fault_preserves_and_never_replays(self):
        baseline=MemoryFS();self.apply(baseline);boundaries=baseline.attempts
        self.assertGreater(boundaries,30)
        for when in ['before','after']:
            for boundary in range(1,boundaries+1):
                with self.subTest(when=when,boundary=boundary):
                    fs=MemoryFS();fs.fail_at=boundary;fs.fail_when=when
                    result=self.apply(fs)
                    self.assertEqual(result['status'],'RECONCILIATION_REQUIRED_NO_REPLAY')
                    self.preserved(fs)
                    count=len(fs.effects)
                    with self.assertRaises(ValueError):self.apply(fs)
                    self.assertEqual(len(fs.effects),count)
                    observed=self.engine(fs).reconcile();self.assertEqual(observed['status'],'READ_ONLY_RECONCILIATION')
                    self.assertEqual(len(fs.effects),count)
    def test_changed_admission_after_move_intent_prevents_move(self):
        fs=MemoryFS();raw=fs.files[str(m.JOURNAL/'ADMISSION.json')]['raw']
        changed=m.encoded({**admission(),'maintenance_status':'RELEASED'})
        def refresh():
            moved=any(v['raw'].find(b'move-before-intent')>=0 for k,v in fs.files.items() if Path(k).parent==m.JOURNAL and Path(k).name[:4].isdigit())
            return changed if moved else raw
        result=self.apply(fs,refresh=refresh)
        self.assertEqual(result['status'],'RECONCILIATION_REQUIRED_NO_REPLAY')
        self.assertFalse(any(kind=='move' for kind,path in fs.effects));self.preserved(fs)
    def test_identical_admission_bytes_expiring_after_staging_stop(self):
        record=admission();fs=MemoryFS(record);clock=[REAL_DATETIME.fromisoformat(record['maintenance_observed_at'])]
        class Clock(REAL_DATETIME):
            @classmethod
            def now(cls,tz=None):return clock[0]
        def advance(kind,path):
            if path==str(m.JOURNAL/'before/snapshot-2'):clock[0]+=datetime.timedelta(minutes=21)
        fs.on_effect=advance
        with mock.patch.object(m.datetime,'datetime',Clock):
            result=self.apply(fs)
        self.assertEqual(result['status'],'RECONCILIATION_REQUIRED_NO_REPLAY')
        self.assertFalse(any(kind=='move' for kind,path in fs.effects));self.preserved(fs)
    def test_unknown_or_same_bytes_replaced_inode_during_move_is_preserved(self):
        for race in ['unknown-before-move','same-bytes-new-inode']:
            fs=MemoryFS();fs.race=race;result=self.apply(fs)
            self.assertEqual(result['status'],'RECONCILIATION_REQUIRED_NO_REPLAY')
            self.assertFalse(any(kind=='link' for kind,path in fs.effects));self.preserved(fs)
            self.assertIn(str(m.JOURNAL/'before/original-0'),fs.files)
    def test_competing_target_not_overwritten(self):
        fs=MemoryFS();fs.race='competing-target';result=self.apply(fs)
        self.assertEqual(result['status'],'RECONCILIATION_REQUIRED_NO_REPLAY')
        self.assertEqual(fs.files[m.TARGETS[0]]['raw'],b'UNKNOWN_PUBLIC_CONCURRENT_TARGET');self.preserved(fs)
    def test_stage_bytes_change_cannot_return_pass_or_delete_unknown(self):
        fs=MemoryFS();fs.race='stage-content-change';result=self.apply(fs)
        self.assertEqual(result['status'],'RECONCILIATION_REQUIRED_NO_REPLAY')
        self.assertEqual(fs.files[str(m.JOURNAL/'staged/0')]['raw'],b'UNKNOWN_PUBLIC_STAGE');self.preserved(fs)
    def test_stage_inode_replacement_before_unlink_is_not_removed(self):
        fs=MemoryFS();fs.race='stage-inode-change-before-unlink';result=self.apply(fs)
        self.assertEqual(result['status'],'RECONCILIATION_REQUIRED_NO_REPLAY')
        self.assertIn(str(m.JOURNAL/'staged/0'),fs.files);self.preserved(fs)
    def test_retained_pin_changes_after_first_install_stops_before_second(self):
        fs=MemoryFS()
        def change(kind,path):
            if path.endswith('0022.json'):fs.external[next(iter(EXTERNAL))]='f'*64
        # Observe the first installed marker instead of assuming an event number.
        def observed(kind,path):
            if kind=='create' and path.endswith('.json') and Path(path).parent==m.JOURNAL:
                event=json.loads(fs.files[path]['raw'])
                if event.get('event')=='installed' and event.get('index')==0:fs.external[next(iter(EXTERNAL))]='f'*64
        fs.on_effect=observed;result=self.apply(fs)
        self.assertEqual(result['status'],'RECONCILIATION_REQUIRED_NO_REPLAY')
        self.assertEqual(fs.files[m.TARGETS[1]]['raw'],BEFORE[m.TARGETS[1]]);self.preserved(fs)
    def test_reconcile_unknown_state_is_read_only_and_no_restore(self):
        fs=MemoryFS();fs.fail_at=24;self.apply(fs);fs.put(m.TARGETS[1],b'PUBLIC_UNKNOWN')
        count=len(fs.effects);result=self.engine(fs).reconcile()
        self.assertEqual(result['rows'][1]['state'],'UNKNOWN_PRESERVED');self.assertEqual(len(fs.effects),count)
        self.assertFalse(result['automatic_retry']);self.assertFalse(result['automatic_rollback'])
    def test_complete_is_consumed_and_reconcile_does_not_reapply(self):
        fs=MemoryFS();self.apply(fs);count=len(fs.effects)
        with self.assertRaises(ValueError):self.apply(fs)
        self.assertEqual(len(fs.effects),count)
        self.assertEqual({r['state'] for r in self.engine(fs).reconcile()['rows']},{'MATCHES_AFTER'})
        self.assertEqual(len(fs.effects),count)

    def test_even_whitespace_admission_drift_blocks_before_any_effect(self):
        fs=MemoryFS();raw=fs.files[str(m.JOURNAL/'ADMISSION.json')]['raw']
        with self.assertRaises(ValueError):self.apply(fs,refresh=lambda:raw+b' ')
        self.assertEqual(fs.effects,[])

    def test_keyboard_interrupt_after_first_install_is_durable_no_replay(self):
        fs=MemoryFS()
        def interrupt(kind,path):
            if kind=='create' and Path(path).parent==m.JOURNAL:
                value=json.loads(fs.files[path]['raw'])
                if value.get('event')=='installed' and value.get('index')==0:raise KeyboardInterrupt()
        fs.on_effect=interrupt;result=self.apply(fs)
        self.assertEqual(result['status'],'RECONCILIATION_REQUIRED_NO_REPLAY')
        self.assertEqual(result['error_class'],'KeyboardInterrupt');self.preserved(fs)
        count=len(fs.effects)
        with self.assertRaises(ValueError):self.apply(fs)
        self.assertEqual(len(fs.effects),count)


class StreamingPinTests(unittest.TestCase):
    def bridge(self,path):
        value=object.__new__(m.SystemFS);value.allowed_external={str(path)};return value
    def metadata(self,size=6,mtime=1):
        return types.SimpleNamespace(st_mode=stat.S_IFREG|0o644,st_dev=1,st_ino=7,st_size=size,st_mtime_ns=mtime,st_ctime_ns=1)
    def test_only_listed_pins_can_open(self):
        with mock.patch.object(m.os,'open',side_effect=AssertionError('NO_REAL_FD')):
            with self.assertRaises(ValueError):self.bridge('/PUBLIC').pin_hash('/OTHER')
    def test_stable_regular_stream_hash_uses_only_fake_fd(self):
        meta=self.metadata();path=Path('/PUBLIC')
        with mock.patch.object(Path,'is_symlink',return_value=False),mock.patch.object(Path,'lstat',return_value=meta),\
             mock.patch.object(m.os,'open',return_value=9) as opened,mock.patch.object(m.os,'fstat',return_value=meta),\
             mock.patch.object(m.os,'read',side_effect=[b'PUBLIC',b'']),mock.patch.object(m.os,'close') as close:
            self.assertEqual(self.bridge(path).pin_hash(path),hashlib.sha256(b'PUBLIC').hexdigest());close.assert_called_once_with(9)
            self.assertTrue(opened.call_args.args[1]&os.O_NOFOLLOW)
    def test_public_pin_change_during_read_rejected_and_fake_fd_closed(self):
        path=Path('/PUBLIC');meta=self.metadata()
        with mock.patch.object(Path,'is_symlink',return_value=False),mock.patch.object(Path,'lstat',return_value=meta),\
             mock.patch.object(m.os,'open',return_value=9),mock.patch.object(m.os,'fstat',side_effect=[meta,self.metadata(mtime=2)]),\
             mock.patch.object(m.os,'read',side_effect=[b'PUBLIC',b'']),mock.patch.object(m.os,'close') as close:
            with self.assertRaises(ValueError):self.bridge(path).pin_hash(path)
            close.assert_called_once_with(9)
    def test_only_supported_interpreter_alias_target_is_accepted(self):
        with mock.patch.object(Path,'resolve',return_value=Path('/WRONG')),mock.patch.object(m.os,'open',side_effect=AssertionError('NO_REAL_FD')):
            with self.assertRaises(ValueError):self.bridge(m.PYTHON_ALIAS).pin_hash(m.PYTHON_ALIAS)
    def test_unbounded_file_and_nonregular_file_stop_before_open(self):
        for mode,size in [(stat.S_IFREG,513*1024*1024),(stat.S_IFIFO,0)]:
            meta=self.metadata(size);meta.st_mode=mode
            with mock.patch.object(Path,'is_symlink',return_value=False),mock.patch.object(Path,'lstat',return_value=meta),\
                 mock.patch.object(m.os,'open',side_effect=AssertionError('NO_REAL_FD')):
                with self.assertRaises(ValueError):self.bridge('/PUBLIC').pin_hash('/PUBLIC')




class UpgradeCliExitTests(unittest.TestCase):
    def setUp(self):
        self.base=UpgradeTests();self.base.setUp();self.addCleanup(self.base.doCleanups)
    def invoke(self,mode='apply',partial=False,invalid_admission=False,override=None):
        import ast
        record=admission();record['updater_sha256']=record['updater_published_source_sha256']=m.digest(raw)
        if invalid_admission:record['status']='PUBLIC_INVALID'
        fs=MemoryFS(record);fs.guard=types.SimpleNamespace(private_read=lambda p,limit=0:m.encoded(record))
        fired=[False]
        def inject(kind,path):
            if partial and kind=='move' and not fired[0]:fired[0]=True;raise InterruptedError('PUBLIC_AFTER_FIRST_MOVE')
        fs.on_effect=inject
        if mode=='reconcile':fs.put(m.JOURNAL/'STARTED.json',b'PUBLIC_EXISTING_START')
        entry=next(n for n in reversed(ast.parse(raw).body) if isinstance(n,ast.If) and ast.unparse(n.test)=="__name__ == '__main__'")
        code=compile(ast.fix_missing_locations(ast.Module(body=[entry],type_ignores=[])),'<exact-public-entry>','exec')
        stdout,stderr=io.StringIO(),io.StringIO();exit_code=0
        with contextlib.ExitStack() as stack:
            stack.enter_context(mock.patch.object(m,'load_inputs',return_value=(PLAN,PAYLOADS,RETAINED,EXTERNAL)))
            stack.enter_context(mock.patch.object(m,'load_primitives',return_value=object()))
            stack.enter_context(mock.patch.object(m,'SystemFS',return_value=fs))
            stack.enter_context(mock.patch.object(m.sys,'argv',['upgrade_reviewed_source.py',mode]))
            if override is not None:stack.enter_context(mock.patch.object(m.Upgrade,'apply',return_value=override))
            stack.enter_context(contextlib.redirect_stdout(stdout));stack.enter_context(contextlib.redirect_stderr(stderr))
            try:exec(code,{'__name__':'__main__','main':m.main,'json':json,'sys':m.sys})
            except SystemExit as e:exit_code=e.code
        return exit_code,json.loads(stdout.getvalue() or stderr.getvalue()),fs
    def test_successful_apply_exit_zero_and_exact_status(self):
        code,result,fs=self.invoke()
        self.assertEqual(code,0);self.assertEqual(result['status'],'PASS_EXACT_THREE_FILE_SOURCE_ADOPTION')
    def test_partial_apply_nonzero_preserves_reconciliation_and_originals(self):
        code,result,fs=self.invoke(partial=True)
        self.assertEqual(code,1);self.assertEqual(result['status'],'RECONCILIATION_REQUIRED_NO_REPLAY')
        self.assertTrue(fs.exists(m.JOURNAL/'RECONCILIATION-REQUIRED.json'))
        self.assertFalse(fs.exists(m.TARGETS[0]));self.assertEqual(fs.snapshot(m.JOURNAL/'before/original-0')['raw'],BEFORE[m.TARGETS[0]])
        self.base.preserved(fs);self.assertFalse(result['automatic_retry'])
    def test_apply_unknown_or_missing_status_is_nonzero(self):
        for value in ({},{'status':'PUBLIC_UNKNOWN_STATUS'}):
            with self.subTest(value=value):
                code,result,fs=self.invoke(override=value)
                self.assertEqual(code,1);self.assertEqual(result,value);self.assertEqual(fs.effects,[])
    def test_inspect_stays_zero_without_write(self):
        code,result,fs=self.invoke(mode='inspect')
        self.assertEqual(code,0);self.assertTrue(result['preflight_passed']);self.assertFalse(result['will_apply']);self.assertEqual(fs.effects,[])
    def test_readonly_reconcile_stays_zero_without_write(self):
        code,result,fs=self.invoke(mode='reconcile')
        self.assertEqual(code,0);self.assertEqual(result['status'],'READ_ONLY_RECONCILIATION');self.assertEqual(fs.effects,[])
    def test_bad_admission_existing_stop_exit_is_still_nonzero_before_effects(self):
        code,result,fs=self.invoke(invalid_admission=True)
        self.assertEqual(code,1);self.assertEqual(result['status'],'STOPPED_NO_AUTOMATIC_RETRY');self.assertEqual(fs.effects,[])

if __name__=='__main__':unittest.main(verbosity=2)
