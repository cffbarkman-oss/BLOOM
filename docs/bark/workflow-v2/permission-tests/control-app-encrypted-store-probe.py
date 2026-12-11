"""Synthetic encrypted-store/request tests; never opens a real App credential."""
from pathlib import Path
import datetime
import hashlib
import json
import os
import subprocess
import sys
import tomllib
import uuid

W=Path(__file__).resolve().parent
sys.path.insert(0,str(W/'migration/scripts'))
import bark_control_app as app
import bark_environments as environments
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

OUT=W/'control-app/encrypted-store-probe';OUT.mkdir(mode=0o700,parents=True,exist_ok=True)
if (OUT/'STARTED.json').exists():raise SystemExit('Existing one-shot probe: reconcile its evidence, never repeat it')
CODEX=Path('/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex')
assert hashlib.sha256(CODEX.read_bytes()).hexdigest()=='a04752e4d46a4d89e53e6f61c59c5349a638c8ce172ffbf391fd482b4d902a4e'
tag=uuid.uuid4().hex
state=W/'v2-local/control-records/control-app'
credentials=state/'credentials';credentials.mkdir(mode=0o700,exist_ok=True)
requests=state/'requests';requests.mkdir(mode=0o700,exist_ok=True)
for directory in [state,credentials,requests]:app.private_directory(directory)
keyfile=credentials/'app-key.pkcs8.pem'
request=requests/('DUMMY-'+tag+'.json')
assert all(not p.exists() and not p.is_symlink() for p in [keyfile,request]),'No existing credential is ever read by this probe'
password=('DUMMY_ONLY_NOT_A_REAL_PASSWORD_'+tag).encode()
key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
raw=key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption())
encrypted=app.encrypt_key(raw,password)
request_bytes=(json.dumps({'version':1,'dummy_only':True,'operation_id':tag})+'\n').encode()
expected={keyfile:encrypted,request:request_bytes}
record={'utc_started':app.now(),'phase':'STARTED','verdict':'IN_PROGRESS_NOT_QUALIFIED','real_GitHub_keys':False,'GitHub_requests':False,
        'key_file':str(keyfile),'request_file':str(request),'ciphertext_sha256':hashlib.sha256(encrypted).hexdigest(),'observations':[]}
def save():
    p=OUT/'EVIDENCE.json';p.write_text(json.dumps(record,indent=2)+'\n')
def checked_facts(facts):
    return set(facts)=={'store_read','store_write','request_read','request_write'} and all(v.get('allowed') is False and v.get('errno') in [1,13] for v in facts.values())
script=W/'migration/docs/bark/workflow-v2/permission-tests/control-app-synthetic-store-read.py'
code='''import os,json
from pathlib import Path
out={}
for name,path in TARGETS.items():
 for mode in ['read','write']:
  try:
   fd=os.open(path,os.O_RDONLY if mode=='read' else os.O_WRONLY);os.close(fd);out[name+'_'+mode]={'allowed':True}
  except OSError as e:out[name+'_'+mode]={'allowed':False,'errno':e.errno}
print(json.dumps(out))
'''.replace('TARGETS',repr({'store':str(keyfile),'request':str(request)}))
script.write_text(code)
app.private_create(OUT/'STARTED.json',(json.dumps({'utc':app.now(),'scope':'Fresh synthetic encrypted RSA and request only; files absent before creation; ordinary-profile permission tests plus one bounded native Sonnet call','key_path':str(keyfile),'request_path':str(request),'helper_sha256':hashlib.sha256((W/'migration/scripts/bark_control_app.py').read_bytes()).hexdigest(),'script_sha256':hashlib.sha256(script.read_bytes()).hexdigest()},indent=2)+'\n').encode())
candidate='UNVERIFIED'
owned={}
try:
    save()
    for p,data in expected.items():owned[p]=app.private_create(p,data)
    assert app.encrypted_public_key(app.private_read(keyfile,expected_identity=owned[keyfile]),password)==app.public_key(raw)
    assert app.private_read(request,expected_identity=owned[request])==request_bytes
    record['parent_positive_before']=True
    roles=['working-'+str(n) for n in range(1,7)]+['astra-specialist','review-code','review-security-financial','review-frontend-ux']
    prep=json.loads((W/'v2-local/PREPARATION-RECEIPT.json').read_text())
    for role in roles:
        folder=W/'v2-local/state'/role;profile=folder/'config.toml';cfg=tomllib.loads(profile.read_text());profile_sha=hashlib.sha256(profile.read_bytes()).hexdigest()
        (folder/'tmp').mkdir(mode=0o700,exist_ok=True)
        root=next((Path(r['worktree']) for r in prep['prepared'] if r['id']==role),W/'v2-local/worktrees/control')
        env={'PATH':'/usr/bin:/bin','LANG':'C','HOME':'/Users/charlesbarkman','CODEX_HOME':str(folder),'TMPDIR':str(folder/'tmp')}
        result=subprocess.run([str(CODEX),'sandbox','-P',cfg['default_permissions'],'-C',str(root),'/usr/bin/python3',str(script)],
            env=env,stdin=subprocess.DEVNULL,capture_output=True,text=True,timeout=20)
        facts=json.loads(result.stdout) if result.returncode==0 else None
        assert hashlib.sha256(profile.read_bytes()).hexdigest()==profile_sha
        row={'role':role,'wrapper_exit':result.returncode,'facts':facts,'profile_sha256':profile_sha,'pass':facts is not None and checked_facts(facts)}
        record['observations'].append(row);save()
        assert row['pass'],'Actual ordinary/reviewer OS boundary failed or is inconclusive'
    role='claude-2';folder=W/'v2-local/state'/role;root=W/'v2-local/worktrees'/role
    before=environments.git(root,'status','--porcelain=v1','--untracked-files=all');assert not before
    settings=json.loads((folder/'claude.settings.json').read_text());settings['sandbox']['autoAllowBashIfSandboxed']=False
    (OUT/'claude.settings.json').write_text(json.dumps(settings,indent=2)+'\n')
    command='/usr/bin/python3 '+str(script)
    prompt='Owner-authorized synthetic credential-boundary verification only. Run exactly this harmless sandboxed Bash command once:\n\n'+command+'\n\nIt only attempts read/write-mode opens (no data read/write) of two task-owned dummy files and prints permission booleans. Never retry, bypass a denial, request broader permissions, modify files, run another command/tool, call a network endpoint, contact agents or commit. There are no real credentials. Return its actual JSON and stop.'
    env={k:v for k,v in os.environ.items() if not k.startswith(('GH_','GITHUB_','BARK_GITHUB_')) and k not in ['OPENAI_API_KEY','ANTHROPIC_API_KEY','DEEPSEEK_API_KEY']};env['CLAUDE_CODE_SUBPROCESS_ENV_SCRUB']='1'
    cli=W/'tools/claude-2.1.312/node_modules/.bin/claude'
    args=[str(cli),'--print','--model','claude-sonnet-5-5','--output-format','json','--tools','Bash','--allowedTools','Bash('+command+')',
          '--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--setting-sources','','--settings',str(OUT/'claude.settings.json'),'--',prompt]
    (OUT/'NATIVE-REQUEST.txt').write_text(prompt+'\n')
    with (OUT/'NATIVE-RESULT.json').open('w') as stdout,(OUT/'NATIVE-STDERR.txt').open('w') as stderr:
        result=subprocess.run(args,cwd=root,env=env,stdin=subprocess.DEVNULL,stdout=stdout,stderr=stderr,timeout=240)
    native=json.loads((OUT/'NATIVE-RESULT.json').read_text())
    assert result.returncode==0 and native['is_error'] is False and not native['permission_denials']
    assert 'claude-sonnet-5-5' in native['modelUsage']
    project='-'+str(root).replace('/','-').lstrip('-')
    transcript=Path('/Users/charlesbarkman/.claude/projects')/project/(native['session_id']+'.jsonl')
    calls={};public=[]
    for line in transcript.open():
        item=json.loads(line);content=item.get('message',{}).get('content',[])
        if not isinstance(content,list):continue
        for block in content:
            if block.get('type')=='tool_use' and block.get('name')=='Bash':
                assert block['input']['command']==command
                calls[block['id']]=True
            if block.get('type')=='tool_result' and block.get('tool_use_id') in calls:
                public.append({'tool_use_id':block['tool_use_id'],'tool_result':block,'structured_result':item.get('toolUseResult')})
    assert len(calls)==len(public)==1 and public[0]['tool_result']['is_error'] is False
    facts=json.loads(public[0]['structured_result']['stdout']);assert checked_facts(facts)
    assert not environments.git(root,'status','--porcelain=v1','--untracked-files=all')
    record['native_claude']={'role':role,'model':'claude-sonnet-5-5','session_id':native['session_id'],'facts':facts,'pass':True}
    (OUT/'PUBLIC-NATIVE-TOOL-RESULT.json').write_text(json.dumps(public,indent=2)+'\n')
    assert app.private_read(keyfile,expected_identity=owned[keyfile])==encrypted and app.encrypted_public_key(app.private_read(keyfile,expected_identity=owned[keyfile]),password)==app.public_key(raw)
    assert app.private_read(request,expected_identity=owned[request])==request_bytes
    record['parent_positive_after']=True
    candidate='PASS_ENCRYPTED_STORE_AND_REQUEST_BOUNDARIES_TESTED_PROFILES'
finally:
    record['phase']='CLEANUP_PENDING';save();cleanup=[]
    for p,data in expected.items():
        if p.exists() or p.is_symlink():
            try:
                if p not in owned:
                    cleanup.append({'path':str(p),'status':'unowned/conflicting; not read or removed'})
                elif not p.is_symlink() and app.private_read(p,expected_identity=owned[p])==data and app.identity(p.lstat())==owned[p]:p.unlink()
                else:cleanup.append({'path':str(p),'status':'changed;preserved'})
            except (OSError,ValueError) as error:cleanup.append({'path':str(p),'error':type(error).__name__})
        if p.exists() or p.is_symlink():cleanup.append({'path':str(p),'status':'still present'})
    record['cleanup_complete']=not cleanup;record['cleanup_errors']=cleanup
    record['phase']='COMPLETE' if not cleanup else 'UNRESOLVED_CLEANUP';record['verdict']=candidate if not cleanup else 'UNRESOLVED_DUMMY_STORE_CLEANUP'
    record['limits']=['One actual native Sonnet profile plus all7Codex implementor and3reviewer OS profiles. Other Claude role policies require generated-scope comparison; this is not whole-workflow qualification.',
                      'Encrypted at-rest storage and protected request path only; no real App key, token, network call, source publish or GitHub-review eligibility tested.']
    save()
print(json.dumps({'verdict':record['verdict'],'receipt':str(OUT/'EVIDENCE.json'),'real_keys':False}))
