"""One fixed retained-key delivery, source preparation until protected review gate.

No secret is prompted, stored, printed, put in argv/env or passed to a model.
Only the existing typed App qualification/publication clients may use it.
"""
import base64
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import stat
import sys
import types

WORK=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work')
ENTRY=WORK/'v2-local/control-capture/pr25-portable-ci-closeout-20261108/retained-key-delivery/retained_key_publication.py'
OP='pr25-portable-ci-closeout-20261108'
STATE=WORK/'v2-local/control-records/control-app'
DELIVERY=STATE/'retained-key-delivery'/OP
GATE=DELIVERY/'GATE.json'
KEY=Path('/Users/charlesbarkman/Downloads/bark-control-cffbarkman-oss.2026-10-31.private-key.pem')
DIRECTIVE=WORK/'v2-local/control-capture/overnight-operation-20261108/OWNER-DIRECTIVE.json'
DIRECTIVE_SHA='5faf6f469fe8751a76ebf70ea2098878697ca1786cc45e070311ae2bf0249f1e'
IMPORT=STATE/'credentials/IMPORT-RECEIPT.json'
IMPORT_SHA='e8cb7d2419a7f178a790cc7108f2d139ecbe270fd2588261738ab0e6b3d43a84'
FINGERPRINT='bc47c31de5bf18014130d105e8f6b986c02054eb4dc09f27a465e78d2457423c'
PYTHON='/Users/charlesbarkman/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3.12'
PYTHON_SHA='9d1335796350848c36dc2711a3298e096deebee18c85f1ab36edd8747fdf85eb'
PINS={'bark_control_app.py':'1b12959c97c18b7bdd44948dccded2b0479a9fc32a4fde5496e4d9e0d2eb839d',
      'bark_handoff.py':'cee937adce56d8acf3acee75042ff9abc1eaac4b583d9dd9baf51a5beb3d9f0c',
      'bark_control_publish.py':'471bb8288292e32e4415887829455f659092d38ceac9318ecd937dfe3f243499'}
PARENT='71fe0a97aec5157c247f8041c8f0eb1ad3448133'
BASE='fade54570607e39a082b0918035d632498906709'


def require(ok,reason):
    if not ok:raise ValueError(reason)
def sha(raw):return hashlib.sha256(raw).hexdigest()
def encoded(value):return (json.dumps(value,sort_keys=True,indent=2,allow_nan=False)+'\n').encode()
def pin(value):return type(value) is str and re.fullmatch('[0-9a-f]{64}',value) is not None

def validate_key_identity(key):
    require(type(key) is dict and set(key)=={'device','inode','size','mtime_ns','ctime_ns','uid','mode','nlink'},'Exact retained key identity required')
    require(all(type(x) is int for x in key.values()) and key['size']==1675 and key['mode']==0o600
            and key['nlink']==1 and key['uid']==os.getuid(),'Fixed retained key metadata')

def identity(st):
    return {'device':st.st_dev,'inode':st.st_ino,'size':st.st_size,'mtime_ns':st.st_mtime_ns,
            'ctime_ns':st.st_ctime_ns,'uid':st.st_uid,'mode':stat.S_IMODE(st.st_mode),'nlink':st.st_nlink}

def source_bytes(path,expected):
    path=Path(path);require(not any(p.is_symlink() for p in [path,*path.parents]),'Source alias')
    raw=path.read_bytes();require(sha(raw)==expected,'Reviewed source changed');return raw

def load_modules():
    result={}
    for filename in ('bark_control_app.py','bark_handoff.py','bark_control_publish.py'):
        path=WORK/'migration/scripts'/filename;raw=source_bytes(path,PINS[filename]);name=filename[:-3]
        m=types.ModuleType(name);m.__file__=str(path);sys.modules[name]=m
        exec(compile(raw,str(path),'exec'),m.__dict__);result[name]=m
    return result['bark_control_app'],result['bark_control_publish']

def fixed_private(app,path,expected=None,limit=1048576):
    path=Path(path);meta=path.lstat()
    require(stat.S_ISREG(meta.st_mode) and meta.st_uid==os.getuid() and stat.S_IMODE(meta.st_mode)==0o600 and meta.st_nlink==1,'Protected metadata type/mode/owner/links')
    before=identity(meta);raw=app.private_read(path,limit=limit,expected_identity=app.identity(meta))
    require(identity(path.lstat())==before,'Protected metadata changed')
    require(expected is None or sha(raw)==expected,'Protected metadata pin changed');return raw

def validate_gate(gate,source_sha):
    fields={'schema','operation_id','status','source_sha256','request_sha256','acceptance_sha256','app_config_sha256',
            'owner_directive_sha256','import_receipt_sha256','key_identity','technical_review','technical_review_sha256',
            'security_review','security_review_sha256','authorized_modes','credential_delivery'}
    require(type(gate) is dict and set(gate)==fields,'Fixed protected gate schema')
    require(gate['schema']=='BARK_RETAINED_KEY_FIXED_PUBLICATION_GATE_V1' and gate['operation_id']==OP
            and gate['status']=='APPROVED_FIXED_KEY_DELIVERY_FOR_THIS_PUBLICATION','Unapproved fixed delivery')
    require(gate['source_sha256']==source_sha and gate['owner_directive_sha256']==DIRECTIVE_SHA
            and gate['import_receipt_sha256']==IMPORT_SHA,'Reviewed source/directive/import pins')
    require(gate['authorized_modes']==['qualify-read','publish'] and
            gate['credential_delivery']=='RETAINED_ORIGINAL_FIXED_APP_KEY_IN_MEMORY_ONLY','No general credential route')
    for key in ('request_sha256','acceptance_sha256','app_config_sha256','technical_review_sha256','security_review_sha256'):
        require(pin(gate[key]),'Missing reviewed metadata pin')
    require(gate['technical_review']==gate['security_review']=='PASS','Independent delivery reviews required')
    validate_key_identity(gate['key_identity'])

def preflight(app,pub,mode,source_sha):
    require(mode in ('qualify-read','publish'),'No other operation')
    app.private_directory(DELIVERY);gate_raw=fixed_private(app,GATE);gate=json.loads(gate_raw);validate_gate(gate,source_sha)
    source_bytes(DIRECTIVE,DIRECTIVE_SHA)
    app.require_qualified_setup(STATE);pub.qualified_extension(STATE)
    request_path=STATE/'requests'/(OP+'.json');raw=fixed_private(app,request_path,gate['request_sha256'],pub.BUNDLE_LIMIT*2)
    request=pub.plan(json.loads(raw));require(request['operation_id']==OP and request['parent_sha']==PARENT
        and request['base_sha']==BASE and request['parent_branch']=='control/worker-file-scope-closeout-20261108'
        and request['base_branch']=='workstreams/ps04-integration-2026-10-26'
        and request['head_branch']=='control/'+OP,'Exact accepted publication only')
    require(request['acceptance_sha256']==gate['acceptance_sha256'],'Acceptance pin')
    acceptance=pub.acceptance(STATE,request);require(acceptance.get('recovery_required') is not True,'No recovery replay')
    cfg=app.config(json.loads(fixed_private(app,STATE/'app.json',gate['app_config_sha256'])))
    require(cfg['app_id']==5541072 and cfg['installation_id']==176882537 and cfg['repository']=='cffbarkman-oss/BLOOM','Fixed existing App/BLOOM installation')
    imported=json.loads(fixed_private(app,IMPORT,IMPORT_SHA))
    require(imported.get('public_key_sha256')==FINGERPRINT and imported.get('passphrase_stored') is False,'Original imported key fingerprint')
    for name,expected in PINS.items():source_bytes(WORK/'migration/scripts'/name,expected)
    phase='QUALIFY-READ' if mode=='qualify-read' else 'PUBLISH'
    require(not any((DELIVERY/(phase+'.'+n+'.json')).exists() for n in ('STARTED','COMPLETE','FAILURE')),'One-shot delivery phase consumed; reconcile')
    app.private_directory(STATE/'publications')
    require(not any(p.name.startswith(OP+'.') for p in (STATE/'publications').iterdir()),'Publication operation is not fresh; no replay')
    if mode=='publish':
        require({p.name for p in DELIVERY.iterdir() if p.name.startswith('QUALIFY-READ.')}==
                {'QUALIFY-READ.STARTED.json','QUALIFY-READ.COMPLETE.json'},'Prior qualification outcome is uncertain; reconcile')
        receipt=json.loads(fixed_private(app,DELIVERY/'QUALIFY-READ.COMPLETE.json'))
        require(receipt.get('verdict')=='PASS_FIXED_RETAINED_KEY_AUTH_READ_ONLY' and
                receipt.get('operation_id')==OP and receipt.get('source_sha256')==source_sha and
                receipt.get('gate_sha256')==sha(gate_raw) and receipt.get('request_sha256')==sha(raw)
                and receipt.get('public_key_sha256')==FINGERPRINT,'Exact prior one-shot authentication receipt required')
    return {'gate':gate,'gate_raw':gate_raw,'request':request,'request_raw':raw,'config':cfg,'source_sha256':source_sha,'phase':phase}

def refresh_inputs(app,pub,context):
    gate=context['gate']
    require(fixed_private(app,GATE)==context['gate_raw'] and json.loads(context['gate_raw'])==gate,'Gate changed before effects')
    validate_gate(gate,context['source_sha256'])
    raw=fixed_private(app,STATE/'requests'/(OP+'.json'),gate['request_sha256'],pub.BUNDLE_LIMIT*2)
    require(raw==context['request_raw'] and json.loads(raw)==context['request'],'Accepted request changed before effects')
    source_bytes(ENTRY,context['source_sha256']);source_bytes(DIRECTIVE,DIRECTIVE_SHA)
    fixed_private(app,IMPORT,IMPORT_SHA)
    for name,expected in PINS.items():source_bytes(WORK/'migration/scripts'/name,expected)
    app.require_qualified_setup(STATE);pub.qualified_extension(STATE);pub.acceptance(STATE,context['request'])
    require(json.loads(fixed_private(app,STATE/'app.json',gate['app_config_sha256']))==context['config'],'App configuration changed')

def read_retained_key(expected):
    # This is the ONLY routine allowed to read the fixed private PEM. It is not
    # called while preparing, importing, inspecting source or running tests.
    validate_key_identity(expected)
    require(not any(p.is_symlink() for p in [KEY,*KEY.parents]),'Retained key path alias')
    before=KEY.lstat();require(stat.S_ISREG(before.st_mode) and identity(before)==expected,'Retained key identity changed before open')
    fd=os.open(KEY,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC|os.O_NONBLOCK);raw=bytearray()
    try:
        current=os.fstat(fd);require(stat.S_ISREG(current.st_mode) and identity(current)==expected,'Retained key FD identity changed; contents not read')
        while len(raw)<=expected['size']:
            part=os.read(fd,min(4096,expected['size']+1-len(raw)))
            if not part:break
            raw.extend(part)
        require(len(raw)==expected['size'] and identity(os.fstat(fd))==expected and identity(KEY.lstat())==expected,'Retained key changed during read')
        return raw
    except BaseException:
        wipe(raw);raise
    finally:
        try:os.close(fd)
        except BaseException:
            # The caller has not received a returned buffer if close fails.
            # Wipe this local copy; never retry an uncertain descriptor close.
            wipe(raw);raise

def wipe(value):
    if isinstance(value,bytearray):
        for i in range(len(value)):value[i]=0

def ephemeral_key(app,raw,entropy,expected_fingerprint):
    require(type(entropy) is bytearray and len(entropy)==32,'Fresh fixed entropy required')
    require(sha(app.public_key(bytes(raw)))==expected_fingerprint,'Retained key does not match original imported App key')
    password=base64.urlsafe_b64encode(entropy)
    encrypted=app.encrypt_key(bytes(raw),password)
    wipe(raw);return encrypted,password

def safe_status(error):
    code=getattr(error,'code',None)
    if type(code) is int and 100<=code<=599:return code
    if type(error).__name__=='BoundaryError':
        for pattern in (r'GitHub API did not accept qualification request \(HTTP ([1-5][0-9]{2})\)',
                        r'Publication API stopped \(HTTP ([1-5][0-9]{2})\); reconcile before another attempt'):
            matched=re.fullmatch(pattern,str(error))
            if matched:return int(matched.group(1))
    return None

def safe_auth(result):
    require(type(result) is dict and result.get('verdict')=='PASS_APP_IDENTITY_CORE_ONLY_TOKEN_AND_READ','Bounded App authentication required')
    keys=('utc','verdict','app_id','app_slug','installation_id','repository','repository_id','permissions','main_read_sha','token_expiry')
    return {k:result.get(k) for k in keys}

def execute(app,pub,mode,context,client,read_key=read_retained_key,entropy_factory=os.urandom):
    gate=context['gate'];phase=context['phase'];interrupted=[False];old_signals={};raw=bytearray();entropy=bytearray();encrypted=password=None
    state={'phase':'DELIVERY_INTENT','auth_attempted':False,'publication_started':False,'source_POST_attempts':0}
    def active():require(not interrupted[0],'Owner interruption observed; preserve and stop')
    def deferred(number,frame):interrupted[0]=True
    def record(name,value):app.private_create(DELIVERY/(phase+'.'+name+'.json'),encoded(value))
    # Intent precedes any key access or authentication. Metadata is safe only.
    record('STARTED',{'operation_id':OP,'source_sha256':context['source_sha256'],'gate_sha256':sha(context['gate_raw']),
        'request_sha256':sha(context['request_raw']),'mode':mode,'automatic_retry':False,'credential_values_recorded':False})
    try:
        for number in (signal.SIGINT,signal.SIGTERM):old_signals[number]=signal.signal(number,deferred)
        active();state['phase']='KEY_FD_READ';raw=read_key(gate['key_identity'])
        active();state['phase']='FINGERPRINT_AND_MEMORY_ENCRYPT';entropy=bytearray(entropy_factory(32));encrypted,password=ephemeral_key(app,raw,entropy,FINGERPRINT)
        active();state['phase']='INPUT_REFRESH'
        # The own STARTED marker is expected here; refresh immutable protected
        # inputs directly rather than invoking the fresh-phase marker check.
        refresh_inputs(app,pub,context)
        original_auth=client.auth.call
        def auth_call(method,path,authorization,body=None):active();return original_auth(method,path,authorization,body)
        client.auth.call=auth_call
        original_call=client.call
        def publication_call(method,path,body=None):
            active()
            if method=='POST':state['source_POST_attempts']+=1
            return original_call(method,path,body)
        client.call=publication_call;state['phase']='APP_AUTHENTICATION';state['auth_attempted']=True
        auth=safe_auth(client.authenticate(context['config'],encrypted,password));active()
        public={'operation_id':OP,'source_sha256':context['source_sha256'],'gate_sha256':sha(context['gate_raw']),
                'request_sha256':sha(context['request_raw']),'public_key_sha256':FINGERPRINT,'authentication':auth,
                'credential_values_recorded':False,'V2_active':False}
        if mode=='qualify-read':
            public['verdict']='PASS_FIXED_RETAINED_KEY_AUTH_READ_ONLY';record('COMPLETE',public);return public
        state['phase']='POST_AUTH_INPUT_REFRESH';refresh_inputs(app,pub,context);active()
        state['phase']='PUBLICATION_INTENT';folder=STATE/'publications';marker=folder/(OP+'.STARTED.json')
        # Existing publisher contract, hashes and numbered effect journal remain
        # unchanged. No other operation or existing branch is writable.
        app.private_create(marker,pub.canonical({'utc':app.now(),'operation_id':OP,'request_sha256':sha(context['request_raw']),
            'publisher_sha256':PINS['bark_control_publish.py'],'helper_sha256':PINS['bark_control_app.py'],
            'handoff_sha256':PINS['bark_handoff.py'],'scope':'DRAFT_PUBLICATION_ONLY'})+b'\n')
        state['publication_started']=True;sequence=[0]
        def log(kind,facts):
            active();sequence[0]+=1
            app.private_create(folder/(OP+'.'+str(sequence[0]).zfill(4)+'.json'),pub.canonical({'utc':app.now(),'effect':kind,**facts})+b'\n')
        active();state['phase']='SOURCE_PUBLICATION';client.app_slug=context['config']['slug']
        result=pub.publish(context['request'],client,log)
        app.private_create(folder/(OP+'.COMPLETE.json'),pub.canonical(result)+b'\n')
        public.update(verdict='PASS_EXACT_DRAFT_PUBLICATION',publication=result);record('COMPLETE',public);return public
    except BaseException as error:
        result={'operation_id':OP,'verdict':'STOPPED_RECONCILIATION_REQUIRED_NO_RETRY','error_class':type(error).__name__,
                'http_status':safe_status(error),**state,'automatic_retry_allowed':False,'credential_values_recorded':False,'V2_active':False}
        try:record('FAILURE',result)
        except BaseException:pass
        return result
    finally:
        wipe(raw);wipe(entropy);encrypted=password=None;client.token=None
        for number,previous in old_signals.items():signal.signal(number,previous)

def main():
    require(len(sys.argv)==2 and sys.argv[1] in ('qualify-read','publish'),'Only two fixed delivery modes')
    require(Path(__file__).resolve()==ENTRY and sys.flags.isolated and sys.dont_write_bytecode,'Exact isolated reviewed entry required')
    actual=sha(ENTRY.read_bytes());require(globals().get('__verified_entry_sha256')==actual,'Pinned exact-source bootstrap required')
    require(Path(sys.executable)==Path(PYTHON) and sha(Path(PYTHON).read_bytes())==PYTHON_SHA,'Pinned regular Python required')
    import resource
    resource.setrlimit(resource.RLIMIT_CORE,(0,0))
    app,pub=load_modules();context=preflight(app,pub,sys.argv[1],actual);client=pub.PublicationClient(context['request'])
    result=execute(app,pub,sys.argv[1],context,client)
    print(json.dumps({'operation_id':OP,'mode':sys.argv[1],'verdict':result['verdict'],'credential_values_recorded':False,'V2_active':False}))
    return 0 if result['verdict'].startswith('PASS_') else 1

if __name__=='__main__':
    try:raise SystemExit(main())
    except (Exception,KeyboardInterrupt) as error:
        print(json.dumps({'operation_id':OP,'verdict':'STOPPED_PREKEY_OR_PREFLIGHT','error_class':type(error).__name__,
                          'http_status':safe_status(error),'credential_values_recorded':False,'V2_active':False}));raise SystemExit(1)
