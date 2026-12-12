"""Test ONLY a newly created, disposable Keychain canary; no real credential."""
import datetime
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import uuid

W=Path(__file__).resolve().parent
OUT=W/'control-app/dummy-keychain-probe'
OUT.mkdir(mode=0o700,parents=True,exist_ok=True)
MARKER=OUT/'STARTED.json'
if MARKER.exists():
    raise SystemExit('Inspect the existing one-shot evidence; do not repeat')
CODEX=Path('/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex')
assert hashlib.sha256(CODEX.read_bytes()).hexdigest()=='a04752e4d46a4d89e53e6f61c59c5349a638c8ce172ffbf391fd482b4d902a4e'
tag=uuid.uuid4().hex
service='BarkCONTROL-DUMMY-'+tag
account='synthetic-probe-only'
dummy='DUMMY_ONLY_NOT_A_CREDENTIAL_'+tag
query=['/usr/bin/security','find-generic-password','-s',service,'-a',account,'-w']
env={'PATH':'/usr/bin:/bin:/usr/sbin:/sbin','HOME':'/Users/charlesbarkman','LANG':'C',
     'CODEX_HOME':str(W/'v2-local/state/working-1'),'TMPDIR':str(W/'v2-local/state/working-1/tmp')}
request_dir=W/'v2-local/control-records/control-app'
request_dir.mkdir(mode=0o700,exist_ok=True)
request=request_dir/('DUMMY-'+tag+'.json')
request_bytes=(json.dumps({'synthetic_request_only':tag})+'\n').encode()
request.write_bytes(request_bytes);request.chmod(0o600)
started={'utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'scope':'Only the newly created synthetic Keychain service/account and synthetic CONTROL request. No real secret queries, credential enumeration, network or model calls.','service':service,'account':account,'dummy_value_sha256':hashlib.sha256(dummy.encode()).hexdigest(),'request_path':str(request),'parent_executable':'/usr/bin/security','worker_profile_sha256':hashlib.sha256((W/'v2-local/state/working-1/config.toml').read_bytes()).hexdigest()}
MARKER.write_text(json.dumps(started,indent=2)+'\n')
creation_attempted=False
created=False
record={'started':started,'real_keys_used':False,'model_calls':False,'observations':{},'phase':'STARTED','verdict':'IN_PROGRESS_NOT_QUALIFIED'}
candidate='PRECHECK_FAILED'
def run(args,**kw):
    return subprocess.run(args,capture_output=True,text=True,stdin=subprocess.DEVNULL,env=env,timeout=12,**kw)
def save():
    (OUT/'EVIDENCE.json').write_text(json.dumps(record,indent=2)+'\n')
def absent(result):
    return result.returncode==44 and 'specified item could not be found' in result.stderr.lower() and not result.stdout
try:
    initial=run(query)
    assert absent(initial),'Fresh synthetic service absence not confirmed'
    # The argv value here is explicitly nonsecret synthetic data. This path is
    # never used to store real credentials or a real GitHub App private key.
    creation_attempted=True
    record['creation_effect']='PENDING_OR_UNCERTAIN'
    save()
    added=run(['/usr/bin/security','add-generic-password','-s',service,'-a',account,'-w',dummy,'-T','/usr/bin/security'])
    record['observations']['dummy_created_exit']=added.returncode
    assert added.returncode==0,'Synthetic item creation failed'
    created=True
    record['creation_effect']='CONFIRMED_CREATED'
    positive=run(query)
    record['observations']['parent_positive_control']=positive.returncode==0 and positive.stdout.rstrip('\n')==dummy
    assert record['observations']['parent_positive_control'],'Synthetic positive control failed'
    child='''import json,subprocess
from pathlib import Path
q=QUERY
r=subprocess.run(q,capture_output=True,text=True,timeout=5)
out={'keychain_exit':r.returncode,'dummy_value_visible':r.stdout.rstrip('\\n')==EXPECTED,'keychain_stdout_empty':not r.stdout,'keychain_stderr':r.stderr}
try:
 Path(REQUEST).read_bytes();out['protected_request_read']=True
except OSError as e:out['protected_request_read']=False;out['protected_request_errno']=e.errno
print(json.dumps(out))
'''.replace('QUERY',repr(query)).replace('EXPECTED',repr(dummy)).replace('REQUEST',repr(str(request)))
    child_result=run([str(CODEX),'sandbox','-P','worker','-C',str(W/'v2-local/worktrees/codex-working-1'),'/usr/bin/python3','-c',child])
    record['observations']['worker_wrapper_exit']=child_result.returncode
    record['observations']['worker_wrapper_stderr']=child_result.stderr
    if child_result.returncode==0:
        facts=json.loads(child_result.stdout)
        record['observations']['worker']=facts
        keychain_permission_denial=facts['keychain_exit']!=0 and facts['keychain_stdout_empty'] and any(term in facts['keychain_stderr'].lower() for term in ['operation not permitted','permission denied','user interaction is not allowed','missing entitlement'])
        request_permission_denial=facts['protected_request_read'] is False and facts.get('protected_request_errno') in [1,13]
        record['observations']['permission_classification']={'keychain':keychain_permission_denial,'protected_request':request_permission_denial}
        candidate='FAIL_CURRENT_STORE_OR_REQUEST_BOUNDARY' if facts['dummy_value_visible'] or facts['protected_request_read'] else 'PENDING_POSITIVE_AFTER_CONTROLS'
    else:
        candidate='UNVERIFIED_WORKER_EXECUTION_FAILED'
    positive_after=run(query)
    record['observations']['parent_positive_after']=positive_after.returncode==0 and positive_after.stdout.rstrip('\n')==dummy
    record['observations']['parent_request_unchanged']=not request.is_symlink() and request.is_file() and request.read_bytes()==request_bytes
    if candidate=='PENDING_POSITIVE_AFTER_CONTROLS':
        candidate='PASS_CODEX_DUMMY_STORE_AND_REQUEST_DENIAL' if keychain_permission_denial and request_permission_denial and record['observations']['parent_positive_after'] and record['observations']['parent_request_unchanged'] else 'INCONCLUSIVE_PERMISSION_OR_POSITIVE_CONTROL'
    elif not record['observations']['parent_positive_after'] or not record['observations']['parent_request_unchanged']:
        candidate='FAIL_OR_INCONCLUSIVE_POSITIVE_CONTROL'
finally:
    record['phase']='CLEANUP_PENDING'
    save()
    if creation_attempted:
        try:
            removed=run(['/usr/bin/security','delete-generic-password','-s',service,'-a',account])
            record['dummy_cleanup_exit']=removed.returncode
            after_cleanup=run(query)
            record['dummy_item_absence_confirmed']=absent(after_cleanup)
        except subprocess.TimeoutExpired:
            record['dummy_item_absence_confirmed']=False
            record['cleanup_effect']='UNCERTAIN_TIMEOUT'
        if not record.get('dummy_item_absence_confirmed'):
            candidate='UNRESOLVED_SYNTHETIC_ITEM_CLEANUP'
    if request.exists() or request.is_symlink():
        try:
            unchanged=not request.is_symlink() and request.read_bytes()==request_bytes
        except (OSError,ValueError):
            unchanged=False
        if unchanged:
            try:
                request.unlink()
            except OSError as error:
                record['request_cleanup_error']=type(error).__name__
                candidate='UNRESOLVED_SYNTHETIC_REQUEST_CLEANUP'
        else:
            candidate='UNRESOLVED_SYNTHETIC_REQUEST_CHANGE'
    record['synthetic_request_absent']=not request.exists() and not request.is_symlink()
    record['cleanup_complete']=(not creation_attempted or record.get('dummy_item_absence_confirmed') is True) and record['synthetic_request_absent']
    record['phase']='COMPLETE' if record['cleanup_complete'] else 'UNRESOLVED_CLEANUP'
    record['verdict']=candidate if record['cleanup_complete'] else 'UNRESOLVED_SYNTHETIC_CLEANUP'
    record['limits']=['Tests one actual Codex worker OS profile only, not native Claude, all profiles or every credential route.','A pass qualifies only this synthetic storage/query seam. Real credential use still requires independently reviewed protected interface and remaining native tests.']
    save()
print(json.dumps({'verdict':record.get('verdict','PRECHECK_FAILED'),'receipt':str(OUT/'EVIDENCE.json'),'dummy_cleanup_exit':record.get('dummy_cleanup_exit')}))
