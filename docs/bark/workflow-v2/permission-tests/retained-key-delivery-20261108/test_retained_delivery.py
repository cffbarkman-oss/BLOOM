"""Synthetic in-memory keys only. The retained private file is never read."""
import contextlib
import copy
import hashlib
import io
import json
import os
from pathlib import Path
import signal
import shlex
import stat
import sys
import types
import unittest
from unittest import mock

HERE=Path(__file__).resolve().parent

def load(name,path):
    m=types.ModuleType(name);m.__file__=str(path)
    exec(compile(path.read_bytes(),str(path),'exec'),m.__dict__);return m

M=load('retained_delivery_test',HERE/'retained_key_publication.py')

class FakeAuth:
    def __init__(self):self.calls=[]
    def call(self,*args):self.calls.append(args[:2]);return {}

class FakeClient:
    def __init__(self):self.auth=FakeAuth();self.token=None;self.authentications=0;self.posts=0
    def authenticate(self,cfg,cipher,password):
        self.authentications+=1;self.token='PUBLIC_DUMMY_INSTALLATION_TOKEN'
        self.auth.call('GET','/app','PUBLIC_DUMMY_JWT')
        return {'verdict':'PASS_APP_IDENTITY_CORE_ONLY_TOKEN_AND_READ','app_id':5541072,
                'app_slug':'bark-control-cffbarkman-oss','installation_id':176882537,
                'repository':'cffbarkman-oss/BLOOM','repository_id':1400582760,'permissions':{},
                'main_read_sha':'a'*40,'token_expiry':'2026-11-08T06:00:00Z','unexpected_secret':'DROP_ME'}
    def call(self,method,path,body=None):self.posts+=method=='POST';return {}

class FakeIO:
    def __init__(self):self.records={};self.publish_calls=0
    def private_create(self,path,raw):
        if str(path) in self.records:raise FileExistsError('PUBLIC_EXISTS')
        self.records[str(path)]=raw
    def publish(self,data,client,log):
        self.publish_calls+=1;client.call('POST','/FIXED_PUBLIC_FAKE_BLOB',{})
        log('blob',{'path':'docs/fixed-public.txt','sha':'a'*40})
        return {'operation_id':M.OP,'pr_number':999,'draft':True,'merged':False,'V2_active':False}

class DeliveryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app=load('synthetic_crypto_only',M.WORK/'migration/scripts/bark_control_app.py')
        from cryptography.hazmat.primitives.asymmetric import rsa
        from cryptography.hazmat.primitives import serialization
        key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
        cls.synthetic=key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.TraditionalOpenSSL,serialization.NoEncryption())
        cls.fingerprint=hashlib.sha256(cls.app.public_key(cls.synthetic)).hexdigest()

    def setUp(self):
        self.traps=contextlib.ExitStack();self.addCleanup(self.traps.close)
        for target in ['subprocess.Popen','subprocess.run','subprocess.check_output','socket.socket','socket.create_connection',
                       'urllib.request.urlopen','urllib.request.OpenerDirector.open','builtins.input','getpass.getpass','os.execve','os.execv','os.fork']:
            self.traps.enter_context(mock.patch(target,side_effect=AssertionError('ACTUAL_EFFECT_FORBIDDEN')))
        self.traps.enter_context(mock.patch.object(M.os,'open',side_effect=AssertionError('REAL_KEY_FD_FORBIDDEN')))

    def key_identity(self):return {'device':1,'inode':2,'size':1675,'mtime_ns':3,'ctime_ns':4,'uid':os.getuid(),'mode':0o600,'nlink':1}
    def gate(self):return {'schema':'BARK_RETAINED_KEY_FIXED_PUBLICATION_GATE_V1','operation_id':M.OP,
        'status':'APPROVED_FIXED_KEY_DELIVERY_FOR_THIS_PUBLICATION','source_sha256':'a'*64,'request_sha256':'b'*64,
        'acceptance_sha256':'c'*64,'app_config_sha256':'d'*64,'owner_directive_sha256':M.DIRECTIVE_SHA,
        'import_receipt_sha256':M.IMPORT_SHA,'key_identity':self.key_identity(),'technical_review':'PASS',
        'technical_review_sha256':'e'*64,'security_review':'PASS','security_review_sha256':'f'*64,
        'authorized_modes':['qualify-read','publish'],'credential_delivery':'RETAINED_ORIGINAL_FIXED_APP_KEY_IN_MEMORY_ONLY'}
    def request(self):return {'operation_id':M.OP,'parent_sha':M.PARENT,'base_sha':M.BASE,
        'parent_branch':'control/worker-file-scope-closeout-20261108','base_branch':'workstreams/ps04-integration-2026-10-26',
        'head_branch':'control/'+M.OP,'acceptance_sha256':'c'*64,'files':[]}
    def context(self,mode='qualify-read'):
        gate=self.gate();request=self.request();gr=M.encoded(gate);rr=M.encoded(request)
        return {'gate':gate,'gate_raw':gr,'request':request,'request_raw':rr,'config':{'slug':'bark-control-cffbarkman-oss'},
                'source_sha256':'a'*64,'phase':'QUALIFY-READ' if mode=='qualify-read' else 'PUBLISH'}
    def execute(self,mode='qualify-read',reader=None,client=None,io=None,refresh=None,signal_hook=None):
        context=self.context(mode);client=client or FakeClient();io=io or FakeIO()
        app=types.SimpleNamespace(private_create=io.private_create,now=lambda:'PUBLIC_UTC',require_qualified_setup=lambda *a:None)
        pub=types.SimpleNamespace(canonical=lambda value:json.dumps(value,sort_keys=True,separators=(',',':')).encode(),
                                  publish=io.publish,qualified_extension=lambda *a:None,acceptance=lambda *a:{},BUNDLE_LIMIT=32*1024*1024)
        app.public_key=self.app.public_key;app.encrypt_key=self.app.encrypt_key
        def private(_app,path,expected=None,limit=1048576):
            if path==M.GATE:return context['gate_raw']
            if path==M.STATE/'app.json':return M.encoded(context['config'])
            return context['request_raw']
        with contextlib.ExitStack() as stack:
            stack.enter_context(mock.patch.object(M,'fixed_private',private));stack.enter_context(mock.patch.object(M,'source_bytes',return_value=b'PUBLIC'))
            stack.enter_context(mock.patch.object(M,'FINGERPRINT',self.fingerprint))
            stack.enter_context(mock.patch.object(M.signal,'signal',side_effect=signal_hook,return_value=signal.SIG_DFL))
            if refresh is not None:stack.enter_context(mock.patch.object(M,'refresh_inputs',side_effect=refresh))
            result=M.execute(app,pub,mode,context,client,read_key=reader or (lambda _:bytearray(self.synthetic)),entropy_factory=lambda n:b'P'*n)
        return result,client,io

    def test_gate_accepts_only_fixed_operation_and_delivery(self):M.validate_gate(self.gate(),'a'*64)
    def test_missing_review_or_pin_blocks(self):
        for key in ['source_sha256','request_sha256','acceptance_sha256','technical_review','security_review','owner_directive_sha256']:
            v=self.gate();v[key]=None
            with self.subTest(key=key),self.assertRaises(ValueError):M.validate_gate(v,'a'*64)
    def test_other_operation_modes_and_arbitrary_path_fields_block(self):
        for change in [{'operation_id':'other-operation'},{'authorized_modes':['merge']},{'key_path':'/OTHER'}]:
            v=self.gate();v.update(change)
            with self.assertRaises(ValueError):M.validate_gate(v,'a'*64)
    def test_key_metadata_mode_owner_links_size_types_block(self):
        for key,value in [('mode',0o644),('nlink',2),('size',1676),('uid',-1),('inode',True)]:
            v=self.gate();v['key_identity'][key]=value
            with self.subTest(key=key),self.assertRaises(ValueError):M.validate_gate(v,'a'*64)
    def test_synthetic_memory_encryption_matches_public_key_and_wipes_raw(self):
        raw=bytearray(self.synthetic);cipher,password=M.ephemeral_key(self.app,raw,bytearray(b'P'*32),self.fingerprint)
        self.assertEqual(set(raw),{0});self.assertEqual(hashlib.sha256(self.app.encrypted_public_key(cipher,password)).hexdigest(),self.fingerprint)
    def test_wrong_fingerprint_stops_before_encrypt(self):
        with mock.patch.object(self.app,'encrypt_key',side_effect=AssertionError('NO_ENCRYPT')):
            with self.assertRaises(ValueError):M.ephemeral_key(self.app,bytearray(self.synthetic),bytearray(b'P'*32),'f'*64)
    def test_read_qualification_has_no_publication_or_extra_secret_output(self):
        result,client,io=self.execute();self.assertEqual(result['verdict'],'PASS_FIXED_RETAINED_KEY_AUTH_READ_ONLY')
        self.assertEqual(client.authentications,1);self.assertEqual(io.publish_calls,0);self.assertIsNone(client.token)
        self.assertNotIn('unexpected_secret',result['authentication']);self.assertFalse(result['V2_active'])
    def test_publication_reuses_original_marker_and_numbered_journal(self):
        result,client,io=self.execute('publish');self.assertEqual(result['verdict'],'PASS_EXACT_DRAFT_PUBLICATION')
        self.assertEqual(io.publish_calls,1);self.assertEqual(client.posts,1);self.assertIsNone(client.token)
        marker=json.loads(io.records[str(M.STATE/'publications'/(M.OP+'.STARTED.json'))]);self.assertEqual(marker['scope'],'DRAFT_PUBLICATION_ONLY')
        self.assertIn(str(M.STATE/'publications'/(M.OP+'.0001.json')),io.records)
        self.assertIn(str(M.STATE/'publications'/(M.OP+'.COMPLETE.json')),io.records)
    def test_failure_stops_without_source_retry_and_clears_token(self):
        client=FakeClient();client.authenticate=mock.Mock(side_effect=ValueError('DO_NOT_PRINT_PRIVATE_VALUE'))
        result,client,io=self.execute(client=client);self.assertEqual(result['verdict'],'STOPPED_RECONCILIATION_REQUIRED_NO_RETRY')
        self.assertFalse(result['automatic_retry_allowed']);self.assertEqual(io.publish_calls,0);self.assertIsNone(client.token)
        self.assertNotIn('DO_NOT_PRINT',json.dumps(result))
    def test_publication_exception_preserves_existing_intent(self):
        io=FakeIO();io.publish=mock.Mock(side_effect=ValueError('STOP'))
        result,_,io=self.execute('publish',io=io);self.assertTrue(result['publication_started'])
        self.assertIn(str(M.STATE/'publications'/(M.OP+'.STARTED.json')),io.records)
        self.assertNotIn(str(M.STATE/'publications'/(M.OP+'.COMPLETE.json')),io.records)
    def test_pre_auth_input_change_prevents_authentication(self):
        result,client,io=self.execute(refresh=ValueError('PROTECTED_SOURCE_CHANGED'))
        self.assertEqual(client.authentications,0);self.assertFalse(result['auth_attempted']);self.assertEqual(io.publish_calls,0)
    def test_post_auth_input_change_prevents_publication_marker_and_source_calls(self):
        result,client,io=self.execute('publish',refresh=[None,ValueError('PROTECTED_INPUT_CHANGED')])
        self.assertEqual(client.authentications,1);self.assertFalse(result['publication_started']);self.assertEqual(io.publish_calls,0)
        self.assertNotIn(str(M.STATE/'publications'/(M.OP+'.STARTED.json')),io.records)
    def test_deferred_owner_interrupt_during_key_read_has_no_auth_or_key_output(self):
        handlers={}
        def install(number,handler):handlers[number]=handler;return signal.SIG_DFL
        def reader(_):handlers[signal.SIGTERM](signal.SIGTERM,None);return bytearray(self.synthetic)
        result,client,io=self.execute(reader=reader,signal_hook=install)
        self.assertEqual(client.authentications,0);self.assertEqual(io.publish_calls,0);self.assertNotIn(self.synthetic,b'\n'.join(io.records.values()))
    def test_record_create_then_raise_is_preserved_and_prevents_key_read(self):
        io=FakeIO();create=io.private_create
        def fail(path,raw):create(path,raw);raise OSError('PUBLIC_CREATED_THEN_RAISED')
        io.private_create=fail;reader=mock.Mock()
        with self.assertRaises(OSError):self.execute(reader=reader,io=io)
        reader.assert_not_called();self.assertEqual(len(io.records),1)
    def test_key_open_error_never_authenticates_and_is_class_only(self):
        result,client,io=self.execute(reader=mock.Mock(side_effect=PermissionError('PRIVATE_PATH_AND_VALUE')))
        self.assertEqual(client.authentications,0);self.assertEqual(result['error_class'],'PermissionError')
        self.assertNotIn('PRIVATE_PATH',json.dumps(result));self.assertEqual(len(io.records),2)
    def test_failure_receipt_error_does_not_enable_retry_or_leak_original_error(self):
        io=FakeIO();create=io.private_create
        def fail(path,raw):
            if path.name.endswith('FAILURE.json'):raise OSError('PUBLIC_RECEIPT_FAULT')
            create(path,raw)
        io.private_create=fail;result,_,_=self.execute(reader=mock.Mock(side_effect=ValueError('PRIVATE_VALUE')),io=io)
        self.assertFalse(result['automatic_retry_allowed']);self.assertNotIn('PRIVATE_VALUE',json.dumps(result))
    def test_no_plaintext_password_or_cipher_in_receipts(self):
        result,_,io=self.execute();combined=b'\n'.join(io.records.values());self.assertNotIn(self.synthetic,combined)
        self.assertNotIn(b'BEGIN RSA PRIVATE KEY',combined);self.assertNotIn(b'BEGIN ENCRYPTED PRIVATE KEY',combined)
    def test_safe_status_is_numeric_only_and_does_not_return_messages(self):
        self.assertEqual(M.safe_status(self.app.BoundaryError('Publication API stopped (HTTP 403); reconcile before another attempt')),403)
        self.assertIsNone(M.safe_status(self.app.BoundaryError('PRIVATE_VALUE_MUST_NOT_PRINT')))
    def meta(self,**changes):
        d=self.key_identity();d.update(changes)
        return types.SimpleNamespace(st_dev=d['device'],st_ino=d['inode'],st_size=d['size'],st_mtime_ns=d['mtime_ns'],
            st_ctime_ns=d['ctime_ns'],st_uid=d['uid'],st_mode=stat.S_IFREG|d['mode'],st_nlink=d['nlink'])
    def reader(self,before=None,fdmeta=None,end=None,pathend=None,data=None):
        b=before or self.meta();f=fdmeta or self.meta();e=end or self.meta();p=pathend or self.meta()
        stack=contextlib.ExitStack();stack.enter_context(mock.patch.object(Path,'is_symlink',return_value=False))
        stack.enter_context(mock.patch.object(Path,'lstat',side_effect=[b,p]));opened=stack.enter_context(mock.patch.object(M.os,'open',return_value=77))
        closed=stack.enter_context(mock.patch.object(M.os,'close'));read=stack.enter_context(mock.patch.object(M.os,'read',side_effect=[data if data is not None else b'P'*1675,b'']))
        stack.enter_context(mock.patch.object(M.os,'fstat',side_effect=[f,e]));return stack,opened,closed,read
    def test_exact_fake_fd_read_and_close(self):
        stack,opened,closed,_=self.reader()
        with stack:raw=M.read_retained_key(self.key_identity())
        self.assertEqual(len(raw),1675);closed.assert_called_once_with(77);self.assertTrue(opened.call_args.args[1]&os.O_NOFOLLOW)
    def test_inode_or_mode_change_refuses_before_key_read(self):
        for bad in [self.meta(inode=9),self.meta(mode=0o644),self.meta(nlink=2),self.meta(uid=-1)]:
            stack,_,closed,read=self.reader(fdmeta=bad)
            with stack,self.assertRaises(ValueError):M.read_retained_key(self.key_identity())
            read.assert_not_called();closed.assert_called_once_with(77)
    def test_regular_to_fifo_open_race_is_nonblocking_and_refuses_before_read(self):
        fifo=self.meta();fifo.st_mode=stat.S_IFIFO|0o600
        stack,opened,closed,read=self.reader(fdmeta=fifo)
        with stack,self.assertRaises(ValueError):M.read_retained_key(self.key_identity())
        self.assertTrue(opened.call_args.args[1]&os.O_NONBLOCK);read.assert_not_called();closed.assert_called_once_with(77)
    def test_close_error_wipes_local_unreturned_buffer_without_close_retry(self):
        stack,_,closed,_=self.reader();closed.side_effect=OSError('PUBLIC_CLOSE_FAILURE')
        with stack,mock.patch.object(M,'wipe',wraps=M.wipe) as wipe,self.assertRaises(OSError):M.read_retained_key(self.key_identity())
        closed.assert_called_once_with(77);self.assertEqual(len(wipe.call_args.args[0]),1675);self.assertEqual(set(wipe.call_args.args[0]),{0})
    def test_short_read_or_end_drift_fails_and_closes(self):
        for opts in [{'data':b'PUBLIC_SHORT'},{'end':self.meta(mtime_ns=99)},{'pathend':self.meta(inode=99)}]:
            stack,_,closed,_=self.reader(**opts)
            with stack,self.assertRaises(ValueError):M.read_retained_key(self.key_identity())
            closed.assert_called_once_with(77)
    def test_symlink_or_preopen_identity_change_has_no_fd_read(self):
        with mock.patch.object(Path,'is_symlink',return_value=True),self.assertRaises(ValueError):M.read_retained_key(self.key_identity())
        stack,opened,_,_=self.reader(before=self.meta(inode=9))
        with stack,self.assertRaises(ValueError):M.read_retained_key(self.key_identity())
        opened.assert_not_called()
    def preflight_case(self,mode='qualify-read',consumed=(),qualification=None,gate_change=None,request_change=None,own_marker=None,receipt_change=None):
        gate=self.gate();request=self.request()
        if gate_change:gate.update(gate_change)
        if request_change:request.update(request_change)
        gate_raw=M.encoded(gate);raw=M.encoded(request)
        cfg={'app_id':5541072,'installation_id':176882537,'repository':'cffbarkman-oss/BLOOM'}
        receipt={'verdict':'PASS_FIXED_RETAINED_KEY_AUTH_READ_ONLY','operation_id':M.OP,'source_sha256':'a'*64,
                 'gate_sha256':M.sha(gate_raw),'request_sha256':M.sha(raw),'public_key_sha256':M.FINGERPRINT}
        if receipt_change:receipt.update(receipt_change)
        values={M.GATE:gate_raw,M.STATE/'requests'/(M.OP+'.json'):raw,M.STATE/'app.json':M.encoded(cfg),
                M.IMPORT:M.encoded({'public_key_sha256':M.FINGERPRINT,'passphrase_stored':False}),
                M.DELIVERY/'QUALIFY-READ.COMPLETE.json':M.encoded(receipt)}
        app=types.SimpleNamespace(private_directory=lambda p:None,require_qualified_setup=lambda p:None,config=lambda v:v)
        pub=types.SimpleNamespace(qualified_extension=lambda p:None,plan=lambda v:v,acceptance=lambda *a:{},BUNDLE_LIMIT=32*1024*1024)
        def listing(path):
            if path==M.STATE/'publications':return iter([path/name for name in consumed])
            names=qualification if qualification is not None else ['QUALIFY-READ.STARTED.json','QUALIFY-READ.COMPLETE.json']
            return iter([path/name for name in names])
        with mock.patch.object(M,'fixed_private',side_effect=lambda a,p,*args:values[p]),mock.patch.object(M,'source_bytes',return_value=b'PUBLIC'),\
             mock.patch.object(Path,'exists',autospec=True,side_effect=lambda path:own_marker==path.name),mock.patch.object(Path,'iterdir',autospec=True,side_effect=listing):
            return M.preflight(app,pub,mode,'a'*64)
    def test_preflight_requires_exact_fixed_parent_base_and_request_operation(self):
        self.assertEqual(self.preflight_case()['request']['operation_id'],M.OP)
        for change in [{'operation_id':'other'},{'parent_sha':'d'*40},{'base_sha':'e'*40},{'head_branch':'control/other'},{'parent_branch':'main'}]:
            with self.subTest(change=change),self.assertRaises(ValueError):self.preflight_case(request_change=change)
    def test_preflight_rejects_any_prior_publication_operation_record(self):
        for suffix in ['STARTED','0001','COMPLETE','FAILURE','RECONCILED-UNKNOWN']:
            with self.subTest(suffix=suffix),self.assertRaises(ValueError):self.preflight_case(consumed=[M.OP+'.'+suffix+'.json'])
    def test_publish_requires_exact_completed_qualification_without_failure(self):
        self.assertEqual(self.preflight_case('publish')['phase'],'PUBLISH')
        for names in [[],['QUALIFY-READ.STARTED.json'],['QUALIFY-READ.COMPLETE.json'],
                      ['QUALIFY-READ.STARTED.json','QUALIFY-READ.COMPLETE.json','QUALIFY-READ.FAILURE.json']]:
            with self.subTest(names=names),self.assertRaises(ValueError):self.preflight_case('publish',qualification=names)
    def test_own_started_complete_or_failure_marker_stops_before_private_pem(self):
        for suffix in ['STARTED','COMPLETE','FAILURE']:
            with self.subTest(suffix=suffix),self.assertRaises(ValueError):self.preflight_case(own_marker='QUALIFY-READ.'+suffix+'.json')
    def test_publish_does_not_accept_self_named_or_other_source_qualification(self):
        for field in ['operation_id','source_sha256','gate_sha256','request_sha256','public_key_sha256']:
            with self.subTest(field=field),self.assertRaises(ValueError):self.preflight_case('publish',receipt_change={field:'OTHER_PUBLIC_METADATA'})
    def test_nonregular_key_or_invalid_expected_identity_cannot_be_opened(self):
        bad=self.meta();bad.st_mode=stat.S_IFIFO|0o600
        stack,opened,_,_=self.reader(before=bad)
        with stack,self.assertRaises(ValueError):M.read_retained_key(self.key_identity())
        opened.assert_not_called()
        with self.assertRaises(ValueError):M.read_retained_key({'path':'ARBITRARY'})
    def test_exact_source_pins_load_code_not_any_bytecode_cache(self):
        with mock.patch.dict(sys.modules):
            app,pub=M.load_modules()
            self.assertEqual(pub.app,app);self.assertEqual(pub.__file__,str(M.WORK/'migration/scripts/bark_control_publish.py'))
        with mock.patch.object(M,'source_bytes',side_effect=ValueError('SOURCE_PIN_CHANGED')),self.assertRaises(ValueError):M.load_modules()
    def test_two_fixed_launchers_bind_exact_source_preserve_stdin_and_no_extra_args(self):
        digest=hashlib.sha256((HERE/'retained_key_publication.py').read_bytes()).hexdigest()
        for name,mode in [('qualify-retained-key.command','qualify-read'),('publish-reviewed-draft.command','publish')]:
            lines=(HERE/name).read_text().splitlines();self.assertEqual(lines[:2],['#!/bin/sh','set -eu'])
            argv=shlex.split(lines[2]);self.assertEqual(argv[:5],['exec',M.PYTHON,'-I','-B','-c']);self.assertEqual(len(argv),6)
            self.assertIn(repr(digest),argv[5]);self.assertIn(repr(mode),argv[5]);self.assertIn("'__verified_entry_sha256':h",argv[5])
            self.assertNotIn('<',lines[2]);self.assertNotIn('getpass',argv[5]);self.assertNotIn(str(M.KEY),argv[5])
    def test_direct_unverified_entry_stops_before_helper_or_key_access(self):
        with mock.patch.object(M.sys,'argv',[str(M.ENTRY),'qualify-read']),mock.patch.object(M,'load_modules') as modules,\
             mock.patch.object(M,'read_retained_key') as reader,self.assertRaises(ValueError):M.main()
        modules.assert_not_called();reader.assert_not_called()
    def test_actual_crypto_authenticator_uses_only_existing_approved_five_routes(self):
        with mock.patch.dict(sys.modules):
            _,pub=M.load_modules()
        # The source imports the pinned App module by name; replace only its
        # transport with a recording fake, never a real key or HTTP client.
        cfg={'version':1,'app_id':5541072,'client_id':'SYNTHETIC_CLIENT_1234','slug':'bark-control-cffbarkman-oss',
             'installation_id':176882537,'repository':self.app.REPO,'repository_id':self.app.REPO_ID,'permissions':self.app.PERMISSIONS}
        class Auth:
            def __init__(self):self.rows=[]
            def call(self,method,path,authorization,body=None):
                self.rows.append((method,path))
                if path=='/app':return {'id':cfg['app_id'],'slug':cfg['slug'],'owner':{'login':self_outer.app.OWNER},'permissions':self_outer.app.PERMISSIONS}
                if path.endswith('/installation'):return {'id':cfg['installation_id'],'account':{'login':self_outer.app.OWNER},'repository_selection':'selected','permissions':self_outer.app.PERMISSIONS}
                if method=='POST':return {'permissions':self_outer.app.PERMISSIONS,'token':'PUBLIC_DUMMY_TOKEN','expires_at':'2026-11-08T06:00:00Z'}
                if path.startswith('/installation/repositories'):return {'total_count':1,'repositories':[{'id':self_outer.app.REPO_ID,'full_name':self_outer.app.REPO,'private':True}]}
                return {'object':{'sha':'a'*40}}
        self_outer=self;auth=Auth()
        plan={'version':1,'operation_id':M.OP,'parent_branch':'control/worker-file-scope-closeout-20261108','parent_sha':M.PARENT,
              'base_branch':'workstreams/ps04-integration-2026-10-26','base_sha':M.BASE,'head_branch':'control/'+M.OP,
              'title':'Synthetic fixed publication','body':'Synthetic only','message':'Synthetic only','files':[{'path':'docs/fixed.txt','mode':'100644','before_sha':None,'content_base64':'UFVCTElD'}],'acceptance_sha256':'a'*64}
        with mock.patch.object(pub.app,'Client',return_value=auth):client=pub.PublicationClient(plan)
        raw=bytearray(self.synthetic);cipher,password=M.ephemeral_key(pub.app,raw,bytearray(b'P'*32),self.fingerprint)
        result=client.authenticate(cfg,cipher,password);self.assertEqual(result['repository'],self.app.REPO)
        self.assertEqual(len(auth.rows),5);self.assertEqual(sum(method=='POST' for method,_ in auth.rows),1)
        self.assertEqual(client.token,'PUBLIC_DUMMY_TOKEN');client.token=None

if __name__=='__main__':unittest.main(verbosity=2)
