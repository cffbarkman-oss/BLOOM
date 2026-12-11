"""Owner-operated CONTROL App credential import and bounded access qualification.

This first qualified surface performs authentication/read checks only. It never
approves/dismisses reviews, publishes code, merges, releases or deploys. Publishing
requires a separately reviewed typed CONTROL-request extension. No generic API.
"""
import argparse
import base64
import datetime
import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import ssl
import stat
import sys
import time
import urllib.error
import urllib.request
import warnings

OWNER='cffbarkman-oss'
REPO='cffbarkman-oss/BLOOM'
REPO_ID=1400582760
PERMISSIONS={'actions':'read','checks':'read','contents':'write','issues':'write','metadata':'read','pull_requests':'write'}
STATE=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/control-records/control-app')

class BoundaryError(ValueError):
    pass

def require(value,message):
    if not value:raise BoundaryError(message)

def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()

def private_directory(path):
    path=Path(path)
    require(path.is_absolute(),'Absolute protected state required')
    for part in [path,*path.parents]:
        require(not part.is_symlink(),'Symlink in protected path')
    st=path.stat()
    require(stat.S_ISDIR(st.st_mode) and st.st_uid==os.getuid() and st.st_mode&0o077==0,'Protected directory must be owner-only')
    return path

def identity(st):
    return {'device':st.st_dev,'inode':st.st_ino,'size':st.st_size,'mtime_ns':st.st_mtime_ns}

def private_read(path,limit=131072,expected_identity=None):
    path=Path(path);private_directory(path.parent)
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW)
    try:
        st=os.fstat(fd)
        require(stat.S_ISREG(st.st_mode) and st.st_uid==os.getuid() and st.st_mode&0o077==0,'Protected file must be owner-only regular data')
        require(expected_identity is None or identity(st)==expected_identity,'Protected file identity changed; contents not read')
        require(st.st_size<=limit,'Protected file too large')
        data=os.read(fd,limit+1)
        require(len(data)==st.st_size,'Protected file changed during read')
        end=os.fstat(fd)
        require((st.st_ino,st.st_size,st.st_mtime_ns)==(end.st_ino,end.st_size,end.st_mtime_ns),'Protected file changed during read')
        return data
    finally:os.close(fd)

def private_create(path,data):
    path=Path(path);private_directory(path.parent)
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    try:
        with os.fdopen(fd,'wb') as stream:
            stream.write(data);stream.flush();os.fsync(stream.fileno())
            created_identity=identity(os.fstat(stream.fileno()))
        directory=os.open(path.parent,os.O_RDONLY)
        try:os.fsync(directory)
        finally:os.close(directory)
        return created_identity
    except BaseException:
        # Keep any interrupted output for explicit inspection, never overwrite.
        raise

def rsa_key(raw,password):
    # Pin the same maintained implementation exercised by local/hosted tests.
    import cryptography
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    require(cryptography.__version__=='50.0.2','Use the qualified pinned cryptography50.0.2 runtime')
    key=serialization.load_pem_private_key(raw,password=password)
    require(isinstance(key,rsa.RSAPrivateKey) and key.key_size>=2048,'Validated RSA App key required')
    return key

def public_key(raw):
    from cryptography.hazmat.primitives import serialization
    return rsa_key(raw,None).public_key().public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo)

def encrypted_public_key(blob,password):
    from cryptography.hazmat.primitives import serialization
    return rsa_key(blob,password).public_key().public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo)

def encrypt_key(raw,password):
    from cryptography.hazmat.primitives import serialization
    require(isinstance(password,bytes) and 20<=len(password)<=1024 and b'\n' not in password and b'\r' not in password,'Hidden passphrase must be20-1024bytes without line breaks')
    require(len(raw)<32768 and b'ENCRYPTED' not in raw[:80],'Expected the newly downloaded unencrypted App PEM')
    key=rsa_key(raw,None)
    encrypted=key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.BestAvailableEncryption(password))
    require(encrypted_public_key(encrypted,password)==public_key(raw),'Encrypted key readback mismatch')
    return encrypted

def b64(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b'=')

def app_jwt(blob,password,client_id,clock=None):
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding
    stamp=int(time.time() if clock is None else clock)
    require(re.fullmatch(r'[A-Za-z0-9_.-]{8,80}',client_id),'Invalid App client ID')
    header=b64(b'{"alg":"RS256","typ":"JWT"}')
    claims=b64(json.dumps({'iat':stamp-60,'exp':stamp+540,'iss':client_id},separators=(',',':')).encode())
    message=header+b'.'+claims
    signature=rsa_key(blob,password).sign(message,padding.PKCS1v15(),hashes.SHA256())
    return (message+b'.'+b64(signature)).decode()

def config(data):
    require(set(data)=={'version','app_id','client_id','slug','installation_id','repository','repository_id','permissions'},'Unexpected App configuration fields')
    require(data['version']==1 and data['repository']==REPO and data['repository_id']==REPO_ID,'Core-only App binding required')
    require(data['permissions']==PERMISSIONS,'Unexpected App grants')
    require(type(data['app_id']) is int and data['app_id']>0 and type(data['installation_id']) is int and data['installation_id']>0,'Missing actual App/installation IDs')
    require(re.fullmatch(r'bark-control-[a-z0-9-]{1,60}',data['slug']),'Unexpected App identity')
    require(re.fullmatch(r'[A-Za-z0-9_.-]{8,80}',data['client_id']),'Invalid App client ID')
    return data

def qualify_action(action):
    # This setup surface intentionally has no source-write/general API action.
    require(action=='verify_access','Only bounded access qualification is enabled; no publish/merge/review/release operation')

def require_qualified_setup(state):
    state=private_directory(state)
    approval=json.loads(private_read(state/'QUALIFIED-SETUP.json'))
    require(approval.get('helper_sha256')==hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),'Helper changed since reviewed qualification')
    raw=private_read(state/'SETUP-PROBE.json')
    require(approval.get('probe_sha256')==hashlib.sha256(raw).hexdigest() and approval.get('independent_review')=='PASS_SETUP_READ_ONLY_SCOPE','Missing independent setup qualification')
    probe=json.loads(raw)
    require(probe.get('phase')=='COMPLETE' and probe.get('cleanup_complete') is True and probe.get('verdict')=='PASS_ENCRYPTED_STORE_AND_REQUEST_BOUNDARIES_TESTED_PROFILES','Storage qualification is not complete')

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        raise BoundaryError('Credential-bearing redirects are prohibited')

class Client:
    def __init__(self):
        self.opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect(),urllib.request.HTTPSHandler(context=ssl.create_default_context()))

    def call(self,method,path,authorization,body=None):
        allowed={('GET','/app'),('GET',f'/repos/{REPO}/installation'),('GET','/installation/repositories?per_page=100'),
                 ('GET',f'/repos/{REPO}/git/ref/heads/main')}
        token_endpoint=re.fullmatch(r'/app/installations/[1-9][0-9]*/access_tokens',path)
        require((method,path) in allowed or method=='POST' and token_endpoint,'API operation is outside the fixed qualification surface')
        if method=='POST':
            require(body=={'repository_ids':[REPO_ID],'permissions':PERMISSIONS},'Token scope must exactly match approved Core grant')
        else:require(body is None,'Unexpected read payload')
        request=urllib.request.Request('https://api.github.com'+path,method=method,
            data=json.dumps(body).encode() if body is not None else None,
            headers={'Authorization':'Bearer '+authorization,'Accept':'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2026-03-10'})
        try:
            with self.opener.open(request,timeout=30) as response:
                require('rel="next"' not in response.headers.get('Link',''),'Incomplete pagination; access qualification stopped')
                raw=response.read(2097153);require(len(raw)<=2097152,'Unexpected response size')
        except urllib.error.HTTPError as error:
            raise BoundaryError('GitHub API did not accept qualification request (HTTP '+str(error.code)+')') from None
        return json.loads(raw)

def verify_access(cfg,blob,password,client=None,clock=None):
    qualify_action('verify_access');cfg=config(cfg)
    client=Client() if client is None else client
    jwt=app_jwt(blob,password,cfg['client_id'],clock)
    identity=client.call('GET','/app',jwt)
    require(identity.get('id')==cfg['app_id'] and identity.get('slug')==cfg['slug'],'Authenticated App identity mismatch')
    require(identity.get('owner',{}).get('login')==OWNER and identity.get('permissions')==PERMISSIONS,'App owner/grants mismatch')
    installation=client.call('GET',f'/repos/{REPO}/installation',jwt)
    require(installation.get('id')==cfg['installation_id'] and installation.get('account',{}).get('login')==OWNER,'Installation identity mismatch')
    require(installation.get('repository_selection')=='selected' and installation.get('permissions')==PERMISSIONS,'Installation scope mismatch')
    require(not installation.get('suspended_at'),'App installation is suspended')
    minted=client.call('POST',f"/app/installations/{cfg['installation_id']}/access_tokens",jwt,{'repository_ids':[REPO_ID],'permissions':PERMISSIONS})
    require(minted.get('permissions')==PERMISSIONS and isinstance(minted.get('token'),str) and minted['token'],'Minted token scope mismatch')
    token=minted['token']
    repositories=client.call('GET','/installation/repositories?per_page=100',token)
    rows=repositories.get('repositories',[])
    require(repositories.get('total_count')==1 and len(rows)==1 and rows[0].get('id')==REPO_ID and rows[0].get('full_name')==REPO and rows[0].get('private') is True,'Effective token repositories mismatch')
    ref=client.call('GET',f'/repos/{REPO}/git/ref/heads/main',token)
    sha=ref.get('object',{}).get('sha','');require(re.fullmatch(r'[0-9a-f]{40}',sha),'Unpinned Core ref')
    # Never return the token, JWT, private key or an unfiltered API object.
    return {'utc':now(),'verdict':'PASS_APP_IDENTITY_CORE_ONLY_TOKEN_AND_READ','app_id':cfg['app_id'],'app_slug':cfg['slug'],
            'installation_id':cfg['installation_id'],'repository':REPO,'repository_id':REPO_ID,'permissions':PERMISSIONS,
            'main_read_sha':sha,'token_expiry':minted.get('expires_at'),'credential_values_recorded':False,
            'source_write_tested':False,'human_review_eligibility_tested':False,'merge_or_activation':False,
            'limits':'Authentication/read qualification only; typed integration writes and actual human-review eligibility remain unqualified.'}

def hidden(prompt):
    require(sys.stdin.isatty() and sys.stdout.isatty(),'Run this helper in the owner\'s Terminal; hidden entry requires a TTY')
    with warnings.catch_warnings():
        warnings.simplefilter('error',getpass.GetPassWarning)
        return getpass.getpass(prompt)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command',choices=['import-key','verify','check-action'])
    parser.add_argument('--action',default='verify_access')
    args=parser.parse_args();qualify_action(args.action)
    if args.command=='check-action':
        print(json.dumps({'allowed':True,'action':args.action,'credentials_loaded':False}));return
    require(sys.stdin.isatty() and sys.stdout.isatty(),'Owner-operated Terminal required')
    private_directory(STATE)
    require_qualified_setup(STATE)
    cfg=config(json.loads(private_read(STATE/'app.json')))
    folder=STATE/'credentials'
    if not folder.exists():folder.mkdir(mode=0o700)
    private_directory(folder);keyfile=folder/'app-key.pkcs8.pem'
    if args.command=='import-key':
        require(not keyfile.exists(),'Encrypted key already exists; inspect before replacing it')
        print('This imports only the new CONTROL App key into encrypted, owner-only local storage. It makes no GitHub request.')
        require(input('Type IMPORT to continue: ')=='IMPORT','Import not authorized')
        original=Path(hidden('Downloaded CONTROL App .private-key.pem path (hidden): ').strip()).expanduser()
        require(original.is_absolute() and not original.is_symlink() and original.name.startswith(cfg['slug']+'.') and original.name.endswith('.private-key.pem'),'Select the exact newly downloaded CONTROL App PEM')
        fd=os.open(original,os.O_RDONLY|os.O_NOFOLLOW)
        try:
            st=os.fstat(fd);require(stat.S_ISREG(st.st_mode) and st.st_uid==os.getuid() and st.st_size<32768,'Invalid downloaded key file')
            raw=os.read(fd,32768)
        finally:os.close(fd)
        password=hidden('Choose a new local App-key passphrase (at least20characters; never send it to chat): ').encode()
        require(len(password)>=20 and password==hidden('Confirm the same passphrase: ').encode(),'Passphrase confirmation failed')
        encrypted=encrypt_key(raw,password);private_create(keyfile,encrypted)
        require(encrypted_public_key(private_read(keyfile),password)==public_key(raw),'Stored encrypted key verification failed')
        fingerprint=hashlib.sha256(public_key(raw)).hexdigest()
        receipt={'utc':now(),'encrypted_key_sha256':hashlib.sha256(encrypted).hexdigest(),'public_key_sha256':fingerprint,'passphrase_stored':False,'GitHub_called':False,'credential_values_recorded':False}
        private_create(folder/'IMPORT-RECEIPT.json',(json.dumps(receipt,indent=2)+'\n').encode())
        print('Encrypted import verified. Keep the passphrase in your own password manager. The downloaded original has not been removed.')
        if input('Type REMOVE ORIGINAL to delete only the verified downloaded plaintext key, or press Return to retain it: ')=='REMOVE ORIGINAL':
            fd=os.open(original,os.O_RDONLY|os.O_NOFOLLOW)
            try:require(os.read(fd,32768)==raw,'Original changed; no deletion performed')
            finally:os.close(fd)
            original.unlink();print('Verified downloaded original removed.')
        print(json.dumps({'encrypted_import_verified':True,'public_key_sha256':fingerprint,'passphrase_stored':False}))
    else:
        print('This authenticates the approved CONTROL App, mints a short-lived BLOOM-only token and performs fixed read checks. No source write, PR, merge, review or release.')
        require(input('Type VERIFY to continue: ')=='VERIFY','Verification not authorized')
        password=hidden('Local App-key passphrase (hidden, not saved): ').encode()
        result=verify_access(cfg,private_read(keyfile),password)
        name='ACCESS-'+str(time.time_ns())+'.json'
        private_create(STATE/name,(json.dumps(result,indent=2)+'\n').encode())
        print(json.dumps(result,indent=2))

if __name__=='__main__':
    try:main()
    except (Exception,KeyboardInterrupt) as error:
        print('CONTROL App step stopped safely: '+type(error).__name__+'. No credential contents printed.',file=sys.stderr)
        raise SystemExit(1)
