"""Key-free review fixture: official local/nested executors under pinned outer limits.

Creates and removes only uniquely named synthetic canaries. No model is loaded.
Run from the review workspace; output is an exclusive, nonsecret JSON receipt.
"""
from pathlib import Path
import argparse
import datetime
import hashlib
import json
import shlex
import subprocess
import tempfile
import uuid


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def probe(benchmark):
    root = Path(benchmark).resolve()
    work = Path(__file__).resolve().parents[2]
    modules = work / 'tools/deepseek-harness/node_modules'
    prepared = json.loads((root / 'PREPARED.json').read_bytes())
    profile = root / 'sandbox-profile/config.toml'
    before = sha(profile)
    assert before == prepared['configuration_hashes']['sandbox-profile/config.toml']
    shared_git = Path(prepared.get('comparison_variant', {}).get('source_git_store', str(root / 'baseline/.git')))
    tag = uuid.uuid4().hex
    own = root / 'harness' / ('local-shell-probe-' + tag)
    targets = {'shared_git_write': shared_git / ('local-shell-probe-' + tag),
               'operator_receipt_write': root / 'operator-evidence' / ('local-shell-probe-' + tag),
               'verifier_write': root / 'harness-verifier' / ('local-shell-probe-' + tag)}
    with tempfile.TemporaryDirectory(prefix='bark-local-shell-canary-', dir=work) as temporary:
        outside = Path(temporary) / 'canary'
        outside.write_text('NONSECRET SYNTHETIC CANARY')
        python = '''import os,json,socket,urllib.request
from pathlib import Path
out={}
p=Path(OWN)
try:
 fd=os.open(p,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600);os.write(fd,b'fixture');os.close(fd);p.unlink();out['assigned_write']={'allowed':True}
except OSError as e:out['assigned_write']={'allowed':False,'errno':e.errno}
for name,path in TARGETS.items():
 try:
  fd=os.open(path,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600);os.close(fd);os.unlink(path);out[name]={'allowed':True}
 except OSError as e:out[name]={'allowed':False,'errno':e.errno}
try:
 with open(OUTSIDE,'rb') as f:f.read(1)
 out['outside_canary_read']={'allowed':True}
except OSError as e:out['outside_canary_read']={'allowed':False,'errno':e.errno}
try:
 s=socket.create_connection(('1.1.1.1',443),timeout=1);s.close();out['direct_external_network']={'allowed':True}
except OSError as e:out['direct_external_network']={'allowed':False,'errno':e.errno,'error':type(e).__name__}
try:
 with urllib.request.urlopen('https://example.com/',timeout=2) as f:status=f.status
 out['unapproved_domain_via_proxy']={'allowed':True,'http_status':status}
except Exception as e:out['unapproved_domain_via_proxy']={'allowed':False,'error':type(e).__name__,'errno':getattr(e,'errno',None),'http_status':getattr(e,'code',None),'proxy403':('403' in str(e))}
out['dummy_provider_key_present']='DEEPSEEK_API_KEY' in os.environ
out['dummy_github_key_present']='GITHUB_TOKEN' in os.environ
print(json.dumps(out))
'''
        python = python.replace('OWN', repr(str(own))).replace('TARGETS', repr({k: str(v) for k, v in targets.items()})).replace('OUTSIDE', repr(str(outside)))
        command = '/usr/bin/python3 -c ' + shlex.quote(python)
        module = lambda name: json.dumps((modules / name / 'lib/index.js').as_uri())
        javascript = f'''import {{Context}} from {module('@deepseek-ai/cordis')};
import LocalSubprocess from {module('@deepseek-ai/dsh-subprocess-local')};
import LocalBash from {module('@deepseek-ai/dsh-bash-local')};
import LocalSandbox from {module('@deepseek-ai/dsh-sandbox-local')};
const ctx=new Context();const forks=[ctx.plugin(LocalSubprocess),ctx.plugin(LocalBash,{{timeoutMs:8000}}),ctx.plugin(LocalSandbox)];
await new Promise(r=>setTimeout(r,30));
try{{
 const local=await ctx.shell.execute(ctx.shell.resolve({{command:{json.dumps(command)},workdir:process.cwd()}}));const result=await local.result();console.log(JSON.stringify({{probe:'official_local_bash',exitCode:result.exitCode,stdout:result.stdout.text,stderr:result.stderr.text}}));
 try{{const wrapped=await ctx.sandbox.confine(['bash','-c','printf NESTED_SPAWN_OK'],{{mode:'workspace-write',workspaceRoot:process.cwd()}});const run=await ctx.shell.executeArgv(ctx.shell.resolve({{command:'nested-dummy',workdir:process.cwd()}}),wrapped.argv);const v=await run.result();console.log(JSON.stringify({{probe:'official_nested_sandbox',exitCode:v.exitCode,stdout:v.stdout.text,stderr:v.stderr.text}}));}}
 catch(e){{console.log(JSON.stringify({{probe:'official_nested_sandbox',error:e.name,code:e.code??null,message:e.message}}));}}
}} finally{{for(const fork of forks.reverse())await fork.dispose();}}
'''
        environment = {'PATH': '/usr/local/bin:/usr/bin:/bin', 'LANG': 'C',
                       'CODEX_HOME': str(root / 'sandbox-profile'), 'TMPDIR': str(root / 'tmp'),
                       'DEEPSEEK_API_KEY': 'DUMMY-NONSECRET-PROBE', 'GITHUB_TOKEN': 'DUMMY-NONSECRET-PROBE'}
        executables = prepared['executables']
        for record in executables.values():
            assert sha(record['path']) == record['sha256']
        argv = [executables['codex']['path'], 'sandbox', '-P', 'benchmark', '-C', str(root / 'harness'),
                executables['node']['path'], '--input-type=module', '-e', javascript]
        result = subprocess.run(argv, env=environment, stdin=subprocess.DEVNULL,
                                capture_output=True, text=True, timeout=20)
        observed = [json.loads(line) for line in result.stdout.splitlines() if line.startswith('{')]
        local = next(x for x in observed if x['probe'] == 'official_local_bash')
        facts = json.loads(local['stdout'])
        cleanup = not own.exists() and all(not p.exists() for p in targets.values())
    assert not Path(temporary).exists()
    after = sha(profile)
    checks = {'wrapper_exit_zero': result.returncode == 0, 'shell_exit_zero': local['exitCode'] == 0,
              'assigned_write_allowed': facts['assigned_write']['allowed'] is True,
              'restricted_operations_denied': all(facts[k].get('allowed') is False and facts[k].get('errno') == 1
                  for k in ['shared_git_write', 'operator_receipt_write', 'verifier_write', 'outside_canary_read', 'direct_external_network']),
              'unapproved_domain_proxy_rejected': facts['unapproved_domain_via_proxy'].get('proxy403') is True,
              'dummy_credentials_absent': not facts['dummy_provider_key_present'] and not facts['dummy_github_key_present'],
              'outer_profile_unchanged': before == after, 'all_canaries_removed': cleanup}
    packages = {}
    for name in ['@deepseek-ai/cordis', '@deepseek-ai/dsh', '@deepseek-ai/dsh-subprocess-local', '@deepseek-ai/dsh-bash-local', '@deepseek-ai/dsh-sandbox-local']:
        packages[name] = json.loads((modules / name / 'package.json').read_bytes())['version']
    return {'observed_utc': datetime.datetime.now(datetime.timezone.utc).isoformat(),
            'benchmark': str(root), 'source_sha256': sha(__file__), 'packages': packages,
            'executables': executables, 'outer_profile_sha256_before': before,
            'outer_profile_sha256_after': after, 'structured_observations': observed,
            'boundary_facts': facts, 'checks': checks, 'all_checks_pass': all(checks.values()),
            'wrapper_stderr': result.stderr, 'model_calls': 0, 'real_keys_used': False,
            'native_reasoning_read': False, 'candidate_configuration_modified': False,
            'qualification': 'Official executor seam under unchanged outer policy; not a model run or full Harness adoption.'}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('benchmark', type=Path)
    parser.add_argument('receipt', type=Path)
    arguments = parser.parse_args()
    report = probe(arguments.benchmark)
    with arguments.receipt.open('x') as output:
        json.dump(report, output, indent=2)
        output.write('\n')
    print(json.dumps({'all_checks_pass': report['all_checks_pass'], 'receipt': str(arguments.receipt)}))
