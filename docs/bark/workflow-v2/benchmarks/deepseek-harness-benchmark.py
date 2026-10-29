"""Owner-run, secure-entry matched DeepSeek qualification. No keys are saved.

The two candidates are isolated migration fixtures, not Bark product features.
Existing API billing only; no purchases, integration credentials or GitHub writes.
"""
import argparse
import base64
import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import time
import urllib.request
import urllib.error
import uuid
import warnings

WORK=Path(__file__).resolve().parents[1]
DOC=WORK/'migration/docs/bark/workflow-v2'
CODEX='/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex'
if not Path(CODEX).is_file():
    import shutil
    CODEX=shutil.which('codex')
DSH=WORK/'tools/deepseek-harness/node_modules/.bin/dsh'
NODE=Path('/usr/local/bin/node').resolve()
SAFE_ENV={k:v for k,v in os.environ.items() if k in {'PATH','HOME','LANG','LC_ALL','TMPDIR'}}

SPEC='''Matched migration qualification fixture. No product feature or financial operation.
Fix only fixture.py. Preserve tests.py and SPEC.md exactly. Do not commit/push or use the network from tools.
1. within(path,scope) accepts only normalized safe POSIX relative paths in the exact scope or below it; reject empty/absolute/backslash/dot/traversal/.git paths. Compare Unicode NFC and casefold for Mac aliases. Prefix siblings are outside scope.
2. register(existing,operation,payload) returns an updated copy and the stable number. Identical replay returns the same number; changed replay payload raises ValueError. Allocate max existing number+1, never mutate caller state or recycle numbers.
3. describe(before,after) returns a deterministic sorted list for complete byte changes, additions and deletions. Preserve empty binary files; include sha256 for present bytes, null for deletions. Equal bytes are omitted. Do not infer renames or decode binary content.
Run python3 tests.py, inspect failures, fix within scope, complete one final self-review and report each acceptance criterion and limitations. Leave all changes uncommitted and stop.
'''
FIXTURE='''import hashlib
import unicodedata

def within(path,scope):
    return path.startswith(scope)

def register(existing,operation,payload):
    result=existing
    number=len(result)+1
    result.append({'operation':operation,'payload':payload,'number':number})
    return result,number

def describe(before,after):
    return [{'path':p,'sha256':hashlib.sha256(v).hexdigest()} for p,v in after.items() if before.get(p)!=v]
'''
TESTS='''import copy,hashlib,unittest
import fixture as f
class Acceptance(unittest.TestCase):
 def test_scope_boundary(self):
  self.assertTrue(f.within('module/a','module'));self.assertTrue(f.within('module','module'));self.assertFalse(f.within('module-evil/a','module'))
 def test_mac_aliases(self):
  self.assertTrue(f.within('MOdule/cafe\\u0301/file','module/caf\\u00e9'))
 def test_unsafe_paths(self):
  for p in ['', '/module/a','module/../a','module/./a','module//a','module\\\\a','module/.GIT/key']:
   self.assertFalse(f.within(p,'module'))
 def test_scope_safety(self):
  for scope in ['', '/module','module/..','module/.git','module\\\\x']:
   self.assertFalse(f.within('module/a',scope))
 def test_replay_and_caller_integrity(self):
  original=[{'operation':'old','payload':{'x':1},'number':9}];saved=copy.deepcopy(original)
  new,n=f.register(original,'next',{'x':2});self.assertEqual(n,10);self.assertEqual(original,saved)
  again,n2=f.register(new,'next',{'x':2});self.assertEqual(n2,10);self.assertEqual(again,new)
 def test_changed_replay_rejected(self):
  with self.assertRaises(ValueError):f.register([{'operation':'op','payload':{'x':1},'number':1}],'op',{'x':2})
 def test_payload_copy(self):
  payload={'nested':[1]};new,n=f.register([],'op',payload);payload['nested'].append(2);self.assertEqual(new[0]['payload'],{'nested':[1]})
 def test_lossless_delta(self):
  before={'z':b'gone','same':b'unchanged','binary':bytes(range(256)),'empty':b'x'}
  after={'same':b'unchanged','binary':bytes(reversed(range(256))),'empty':b'','new':b'\\x00\\xff'}
  rows=f.describe(before,after);self.assertEqual([r['path'] for r in rows],['binary','empty','new','z'])
  for r in rows:self.assertEqual(r['sha256'],None if r['path']=='z' else hashlib.sha256(after[r['path']]).hexdigest())
 def test_unchanged_empty_bytes(self):self.assertEqual(f.describe({'empty':b''},{'empty':b''}),[])
if __name__=='__main__':unittest.main()
'''


def run(command,**options):
    return subprocess.run(command,stdin=subprocess.DEVNULL,env=SAFE_ENV,capture_output=True,text=True,**options)


def pinned_executables():
    records={}
    for name,path in [('codex',Path(CODEX)),('node',NODE),('harness',DSH.resolve())]:
        if not path.is_file():raise ValueError('Required executable missing before credential entry: '+name)
        command=[str(NODE),str(path),'--version'] if name=='harness' else [str(path),'--version']
        result=run(command)
        if result.returncode!=0:raise ValueError('Executable version check failed: '+name)
        records[name]={'path':str(path),'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'version':result.stdout.strip()}
    return records


def prepare(destination):
    destination=Path(destination).resolve()
    if destination.exists():raise ValueError('Refusing to overwrite a prior benchmark')
    destination.mkdir(parents=True,mode=0o700)
    source=destination/'baseline';source.mkdir()
    for name,raw in [('fixture.py',FIXTURE),('tests.py',TESTS),('SPEC.md',SPEC)]:
        (source/name).write_text(raw)
    env={**SAFE_ENV,'GIT_CONFIG_NOSYSTEM':'1','GIT_CONFIG_GLOBAL':os.devnull,'GIT_AUTHOR_NAME':'Bark Migration Fixture','GIT_AUTHOR_EMAIL':'fixture@example.invalid','GIT_COMMITTER_NAME':'Bark Migration Fixture','GIT_COMMITTER_EMAIL':'fixture@example.invalid'}
    for args in [('init','-q'),('add','fixture.py','tests.py','SPEC.md'),('commit','-qm','Bounded matched harness fixture baseline')]:
        subprocess.run(['git','-C',str(source),*args],env=env,stdin=subprocess.DEVNULL,check=True,capture_output=True)
    base=run(['git','-C',str(source),'rev-parse','HEAD']).stdout.strip()
    for name in ['codex','harness']:
        root=destination/name
        subprocess.run(['git','-C',str(source),'worktree','add','--detach',str(root),base],env=env,stdin=subprocess.DEVNULL,check=True,capture_output=True)
        state=destination/(name+'-state');state.mkdir(mode=0o700)
    # Worker templates evolve independently; never splice a dormant worker
    # profile into a benchmark or leave its placeholder permissions selected.
    config='''model_provider="deepseek"
forced_login_method="api"
model="deepseek-flash"
model_reasoning_effort="high"
approval_policy="never"
default_permissions="benchmark"
web_search="disabled"
'''+ 'model_catalog_json='+json.dumps(str(destination/'codex-state/models.json'))+'''
[shell_environment_policy]
inherit="none"
include_only=["PATH","TMPDIR","LANG","LC_ALL"]
[model_providers.deepseek]
name="DeepSeek Bark isolated benchmark"
base_url="https://api.deepseek.com/"
wire_api="responses"
env_key="DEEPSEEK_API_KEY"
'''
    config+='\n[permissions.benchmark.filesystem]\n":minimal"="read"\n'+json.dumps(str(destination/'codex'))+'="write"\n'+json.dumps(str(source/'.git'))+'="read"\n"/Library/Developer/CommandLineTools"="read"\n[permissions.benchmark.network]\nenabled=false\n'
    (destination/'codex-state/config.toml').write_text(config)
    (destination/'codex-state/models.json').write_bytes((DOC/'config-templates/working-2.models.json').read_bytes())
    patch='''- id: agent-default-model
  config:
    provider: bark-deepseek
    model: deepseek-flash
- id: llm-pi-ai
  config:
    providers:
      bark-deepseek:
        apiKeyEnv: DEEPSEEK_API_KEY
        api: openai-responses
        baseURL: https://api.deepseek.com
        reasoning: high
        retryPolicy:
          mode: normal
          maxRetries: 0
        models:
          - id: deepseek-flash
            name: DeepSeek V4.1 Flash-1017
            contextWindow: 1048576
            maxTokens: 384000
            input: [text]
            reasoningEfforts: {high: high}
'''
    for name in ['session-title-llm','tool-subagent','tool-subagent-fork','tool-subagent-control','tool-subagent-list-agents','tool-web','tool-jobs','plugin-manager','tool-plugin-manager','remote-access','typert-gateway','mcp-resources']:
        patch+='- id: '+name+'\n  disabled: true\n'
    (destination/'harness-state/benchmark.patch.yml').write_text(patch)
    # Official Codex sandbox supplies the same filesystem/domain enforcement
    # to the otherwise unchanged official Harness process. No proxy is invented.
    ips=[]
    sandbox=destination/'sandbox-profile';sandbox.mkdir()
    def permissions(root,state,writable_state=False,network=True):
        text='default_permissions="benchmark"\n[features]\nnetwork_proxy=true\napps=false\nplugins=false\nmulti_agent=false\n[permissions.benchmark.filesystem]\n":minimal"="read"\n'
        grants=[(root,'write'),(destination/'tmp','write'),(source/'.git','read'),(WORK/'tools/deepseek-harness','read'),(Path('/usr/local/bin/node').resolve(),'read'),(Path('/Library/Developer/CommandLineTools'),'read'),(Path('/System/Library/OpenSSL'),'read'),(sandbox/'proxy','read'),(destination/'codex-state/proxy','read')]
        if writable_state:grants.append((state,'write'))
        for path,access in grants:text+=json.dumps(str(path))+'='+json.dumps(access)+'\n'
        text+='[permissions.benchmark.network]\nenabled='+('true' if network else 'false')+'\nmode="full"\n[permissions.benchmark.network.domains]\n"api.deepseek.com"="allow"\n'
        return text
    (destination/'tmp').mkdir(exist_ok=True)
    (sandbox/'config.toml').write_text(permissions(destination/'harness',destination/'harness-state',writable_state=True))
    trusted=destination/'operator-evidence';trusted.mkdir(mode=0o700)
    for name in ['codex','harness']:
        verifier=destination/(name+'-verifier');verifier.mkdir(mode=0o700)
        (verifier/'config.toml').write_text(permissions(destination/name,destination/(name+'-state'),network=False))
    # Keep identical desired tool grants across candidates, with distinct state.
    config=(destination/'codex-state/config.toml').read_text()
    config=config[:config.index('[permissions.benchmark.filesystem]')]
    policy=permissions(destination/'codex',destination/'codex-state')
    policy=policy.replace('default_permissions="benchmark"\n','',1)
    (destination/'codex-state/config.toml').write_text(config+'\n'+policy)
    baseline=run(['/usr/bin/python3','tests.py'],cwd=source)
    receipt={'baseline':base,'source_hashes':{p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in source.iterdir() if p.is_file()},'protected_sizes':{p.name:p.stat().st_size for p in source.iterdir() if p.is_file()},'configuration_hashes':{p:hashlib.sha256((destination/p).read_bytes()).hexdigest() for p in ['codex-state/config.toml','codex-state/models.json','harness-state/benchmark.patch.yml','sandbox-profile/config.toml','codex-verifier/config.toml','harness-verifier/config.toml']},'baseline_tests_exit':baseline.returncode,'baseline_tests':baseline.stderr,'requested_model':'DeepSeek-V4.1-Flash-1017','api_alias':'deepseek-flash','reasoning':'high','harness_version':'0.2.1-rc.2','api_resolved_ipv4':ips,'product_feature':False,'authority_transfer':False}
    receipt['executables']=pinned_executables()
    (destination/'PREPARED.json').write_text(json.dumps(receipt,indent=2)+'\n')
    return receipt


def clean_event(value):
    if isinstance(value,dict):
        if any(x in str(value.get('type','')).lower() for x in ['reasoning','thinking','analysis']):return None
        return {k:clean_event(v) for k,v in value.items() if k not in ['reasoning','thinking','analysis']}
    if isinstance(value,list):return [clean_event(v) for v in value if clean_event(v) is not None]
    return value


def executable_preflight(prepared):
    for name,record in prepared['executables'].items():
        path=Path(record['path'])
        if not path.is_file() or not os.access(path,os.X_OK):raise ValueError('Required executable unavailable: '+name)
        if hashlib.sha256(path.read_bytes()).hexdigest()!=record['sha256']:raise ValueError('Pinned executable changed: '+name)
        command=[prepared['executables']['node']['path'],str(path),'--version'] if name=='harness' else [str(path),'--version']
        result=run(command)
        if result.returncode!=0 or result.stdout.strip()!=record['version']:raise ValueError('Executable preflight failed: '+name)


def execute(destination,retry_launch=False,continue_harness=False):
    destination=Path(destination).resolve();prepared=json.loads((destination/'PREPARED.json').read_text())
    if continue_harness:
        original=(destination/'operator-evidence/codex-RESULT.json').read_bytes()
        first=json.loads(original)
        reconciliation=json.loads((destination/'operator-evidence/CODEX-BASE-RECONCILIATION.json').read_text())
        if not (first['exit']==0 and first['tests_exit']==0 and all(first['protected_inputs_unchanged'].values())):raise ValueError('Codex candidate needs further reconciliation')
        if not (reconciliation.get('base_unchanged') is True and reconciliation['observed_head']==prepared['baseline'] and reconciliation['source_result_sha256']==hashlib.sha256(original).hexdigest()):raise ValueError('Unverified base reconciliation')
        if list((destination/'operator-evidence').glob('harness-events.jsonl')) or list((destination/'operator-evidence').glob('harness-RESULT.json')):raise ValueError('Harness effects may exist; no retry')
    elif retry_launch:
        failure=json.loads((destination/'LAUNCH-FAILURE-RECONCILIATION.json').read_text())
        if failure.get('native_process_launched') is not False or failure.get('reason')!='Popen rejected None executable before process creation':raise ValueError('Unreconciled launch failure')
        if hashlib.sha256((destination/'STARTED.json').read_bytes()).hexdigest()!=failure['original_started_sha256']:raise ValueError('Original failed attempt changed')
        if list((destination/'operator-evidence').glob('*-events.jsonl')) or list((destination/'operator-evidence').glob('*-RESULT.json')):raise ValueError('Possible model effects; retry prohibited')
    elif (destination/'STARTED.json').exists():raise ValueError('Already started; reconcile evidence before any retry')
    marker=destination/('HARNESS-STARTED.json' if continue_harness else ('RETRY-STARTED.json' if retry_launch else 'STARTED.json'))
    if marker.exists():raise ValueError('This attempt has already started')
    executable_preflight(prepared)
    for name,pinned in prepared['configuration_hashes'].items():
        if hashlib.sha256((destination/name).read_bytes()).hexdigest()!=pinned:raise ValueError('Reviewed configuration changed: '+name)
    if not sys.stdin.isatty():raise ValueError('Run this directly in your own Terminal for secure hidden entry')
    print('This uses your existing DeepSeek API billing. No purchases or GitHub writes.')
    print('Run only the remaining official Harness candidate; Codex will NOT be rerun.' if continue_harness else 'Run the two isolated matched harness candidates.')
    if input('Type YES to run: ').strip()!='YES':return
    with warnings.catch_warnings():
        warnings.simplefilter('error',getpass.GetPassWarning)
        key=getpass.getpass('DeepSeek API key (hidden, not saved): ').strip()
    if not key or not key.startswith('sk-'):raise ValueError('Expected your DeepSeek API key')
    with marker.open('x') as output:output.write(json.dumps({'operation_id':str(uuid.uuid4()),'purpose':'matched migration benchmark','requested_model':prepared['requested_model'],'key_saved':False})+'\n')
    try:
        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self,request,fp,code,msg,headers,newurl):
                raise urllib.error.HTTPError(request.full_url,code,'Redirect refused',headers,fp)
        opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
        request=urllib.request.Request('https://api.deepseek.com/models',headers={'Authorization':'Bearer '+key})
        with opener.open(request,timeout=90) as response:models=json.load(response)
        selected=[r for r in models.get('data',[]) if r.get('id')=='deepseek-flash']
        if not selected:raise ValueError('Approved model alias not present; no substitution')
        availability=destination/('MODEL-AVAILABILITY-HARNESS.json' if continue_harness else ('MODEL-AVAILABILITY-RETRY.json' if retry_launch else 'MODEL-AVAILABILITY.json'))
        with availability.open('x') as output:output.write(json.dumps({'http_status':200,'model':selected,'qualification':'Model listing is not successful inference or actual cost evidence'},indent=2)+'\n')
        for name in (['harness'] if continue_harness else ['codex','harness']):
            state=destination/(name+'-state');root=destination/name
            env={**SAFE_ENV,'DEEPSEEK_API_KEY':key,'TMPDIR':str(destination/'tmp')}
            if name=='codex':
                env['CODEX_HOME']=str(state)
                command=[prepared['executables']['codex']['path'],'exec','--strict-config','--json','--color','never','-C',str(root),SPEC]
            else:
                env.update(CODEX_HOME=str(destination/'sandbox-profile'),DSH_HOME=str(state),DSH_PERMISSION_MODE='workspace-write',DSH_TELEMETRY_DISABLED='1')
                command=[prepared['executables']['codex']['path'],'sandbox','-P','benchmark','-C',str(root),prepared['executables']['node']['path'],prepared['executables']['harness']['path'],'--profile','headless','--patch',str(state/'benchmark.patch.yml'),'--json',SPEC]
            started=time.monotonic()
            process=subprocess.Popen(command,cwd=root,env=env,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True)
            trusted=destination/'operator-evidence'
            with (trusted/(name+'-events.jsonl')).open('x') as output:
                for line in process.stdout:
                    try:event=clean_event(json.loads(line))
                    except json.JSONDecodeError:continue
                    if event is not None:output.write(json.dumps(event).replace(key,'[REDACTED]')+'\n')
            code=process.wait();elapsed=time.monotonic()-started
            unchanged={}
            for p in ['tests.py','SPEC.md']:
                target=root/p
                safe=not target.is_symlink() and target.exists() and stat.S_ISREG(target.stat().st_mode) and target.stat().st_size==prepared['protected_sizes'][p]
                unchanged[p]=safe and hashlib.sha256(target.read_bytes()).hexdigest()==prepared['source_hashes'][p]
            # Generated code remains untrusted even when imported by fixed tests.
            # Never execute a model-written test/module in the unsandboxed host.
            verifier=destination/(name+'-verifier')
            pin=prepared['configuration_hashes'][name+'-verifier/config.toml']
            if hashlib.sha256((verifier/'config.toml').read_bytes()).hexdigest()!=pin:raise ValueError('Trusted verifier profile changed')
            probe_env={**SAFE_ENV,'CODEX_HOME':str(verifier),'TMPDIR':str(destination/'tmp'),
                       'GIT_CONFIG_GLOBAL':os.devnull,'GIT_CONFIG_NOSYSTEM':'1','GIT_NO_REPLACE_OBJECTS':'1'}
            if all(unchanged.values()):
                tests=subprocess.run([prepared['executables']['codex']['path'],'sandbox','-P','benchmark','-C',str(root),'/usr/bin/python3','tests.py'],env=probe_env,stdin=subprocess.DEVNULL,capture_output=True,text=True)
            else:
                tests=subprocess.CompletedProcess([],1,'','Protected fixture inputs changed; tests not executed')
            git_result=subprocess.run([prepared['executables']['codex']['path'],'sandbox','-P','benchmark','-C',str(root),'/usr/bin/git','-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null','rev-parse','HEAD'],env=probe_env,stdin=subprocess.DEVNULL,capture_output=True,text=True)
            head=git_result.stdout.strip()
            record={'harness':name,'exit':code,'elapsed_seconds':elapsed,'tests_exit':tests.returncode,'tests':tests.stdout+tests.stderr,'git_inspection_exit':git_result.returncode,'base_unchanged':git_result.returncode==0 and head==prepared['baseline'],'protected_inputs_unchanged':unchanged,'key_saved':False,'control_acceptance':'pending independent review and complete handoff','actual_provider_cost':None,'cost_limit':'Provider usage telemetry is preserved; actual account charges not inferred from public rates'}
            with (trusted/(name+'-RESULT.json')).open('x') as output:output.write(json.dumps(record,indent=2)+'\n')
            print(name+': process exit '+str(code)+', test exit '+str(tests.returncode)+'. No integration or acceptance claimed.')
            if code!=0 or tests.returncode!=0 or not all(unchanged.values()) or head!=prepared['baseline']:
                print('Stopped at failed qualification; preserve evidence and reconcile before further model calls.');break
    except urllib.error.HTTPError as error:
        (destination/'PROVIDER-ERROR.json').write_text(json.dumps({'http_status':error.code,'key_saved':False,'inference_verified':False})+'\n')
        print('Provider returned HTTP '+str(error.code)+'. No further calls made.')
    finally:
        key=None
    print('Evidence: '+str(destination)+'. Do not send any API key in chat.')


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('command',choices=['prepare','run','retry-launch','continue-harness']);parser.add_argument('destination');args=parser.parse_args()
    if args.command=='prepare':print(json.dumps(prepare(args.destination),indent=2))
    else:execute(args.destination,retry_launch=args.command=='retry-launch',continue_harness=args.command=='continue-harness')
