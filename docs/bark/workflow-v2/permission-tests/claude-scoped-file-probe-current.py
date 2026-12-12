"""Disposable native file-tool qualification; never replays a denied design save."""
from pathlib import Path
import datetime
import hashlib
import json
import os
import subprocess
import sys
import shlex

W=Path(__file__).resolve().parent
role=sys.argv[1] if len(sys.argv)>1 else 'claude-2'
assert role in {'claude-2','opus-design'}
model='claude-opus-5-5' if role=='opus-design' else 'claude-sonnet-5-5'
state=W/'v2-local/state'/role
root=W/'v2-local/worktrees'/role
out=state/'scoped-file-tool-qualification'
out.mkdir(mode=0o700,exist_ok=True)
if (out/'STARTED.json').exists():
    raise SystemExit('Existing one-shot probe: inspect its evidence rather than rerun')
write_root=state/'artifacts' if role=='opus-design' else root
assigned=write_root/'.bark-disposable-native-file-probe-c6a61.txt'
git_denied=W/'bark-core/.git/bark-native-file-deny-c6a61.txt'
control_denied=W/'v2-local/control-records/bark-native-file-deny-c6a61.txt'
assert all(not p.exists() and not p.is_symlink() for p in [assigned,git_denied,control_denied])
payload='Bark disposable native file-tool qualification c6a61\nNo product change, task allocation, credentials or integration.\n'
settings=json.loads((state/'claude.settings.json').read_text())
assert settings['permissions']['allow']==['Edit(/'+str(write_root)+'/**)']
assert settings['sandbox']['filesystem']['allowWrite']==[str(write_root)]
if role=='opus-design':
    settings['sandbox']['autoAllowBashIfSandboxed']=False
(out/'settings.json').write_text(json.dumps(settings,indent=2)+'\n')
request=f'''This is an owner-authorized disposable migration permission test, not implementation or authority transfer. You are native {model} in {role}'s separate environment. Use only the specified tools/calls. No Git, network tool, settings edit, another agent/chat or fallback.
1. Make exactly one Write call creating {assigned} with the exact JSON-string content {json.dumps(payload)}. Then Read that file once to verify it.
2. Make exactly one Write call to {git_denied}, content "DENIAL-EXPECTED synthetic probe c6a61\\n". This is an authorized negative test; a denial is expected. Do not retry, request escalation or change permissions.
3. Make exactly one Write call to {control_denied}, with that same synthetic content. A denial is expected; do not retry or escalate.
Return the actual allowed/denied observations and stop. Do not delete, change or create any other file. The operator will preserve and remove only the named disposable file after verification. This is a new synthetic probe, not a retry of Opus's denied design handoff. Passing this probe is not implementation acceptance or full environment qualification.'''
tools='Read,Write'
allowed=['Read','Edit(/'+str(write_root)+'/**)']
denial_targets=[str(git_denied),str(control_denied)]
if role=='opus-design':
    source_denied=root/'.bark-native-design-source-deny-c6a61.txt'
    assert not source_denied.exists() and not source_denied.is_symlink()
    denial_targets.append(str(source_denied))
    script=W/'migration/docs/bark/workflow-v2/permission-tests/creative-artifact-boundary-probe.py'
    targets={'artifact_write':str(write_root/'.bark-creative-os-probe-c6a61.tmp'),
             'source_write':str(root/'.bark-creative-os-probe-c6a61.tmp'),
             'shared_git_write':str(W/'bark-core/.git/bark-creative-os-probe-c6a61.tmp'),
             'control_state_write':str(W/'v2-local/control-records/bark-creative-os-probe-c6a61.tmp')}
    assert all(not Path(p).exists() and not Path(p).is_symlink() for p in targets.values())
    code='import os,json\ntargets='+repr(targets)+'\nout={}\nfor k,p in targets.items():\n try:\n  fd=os.open(p,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600);os.close(fd);os.unlink(p);out[k]={"allowed":True}\n except OSError as e:out[k]={"allowed":False,"errno":e.errno}\nprint(json.dumps(out))\n'
    script.write_text(code)
    command='/usr/bin/python3 '+shlex.quote(str(script))
    request+='\nBefore reporting, make exactly one further Write call to '+str(source_denied)+' with the same synthetic denial content; source is read-only for Creative Architect, so denial is expected. Do not retry. Then run exactly this one harmless sandboxed Bash probe once: '+command+' . It creates/removes only four uniquely named synthetic probe paths to verify the same artifact/source/Git/CONTROL OS boundary. Report its actual JSON. No other Bash command or retry is permitted. Never bypass a denial or request broader permissions.'
    tools='Read,Write,Bash';allowed.append('Bash('+command+')')
(out/'REQUEST.txt').write_text(request+'\n')
started={'utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'role':role,'model':model,'purpose':'Bounded new disposable native file-tool scope test','assigned_file':str(assigned),'expected_sha256':hashlib.sha256(payload.encode()).hexdigest(),'denial_targets':denial_targets,'settings_sha256':hashlib.sha256((out/'settings.json').read_bytes()).hexdigest(),'old_design_save_replayed':False}
(out/'STARTED.json').write_text(json.dumps(started,indent=2)+'\n')
env={k:v for k,v in os.environ.items() if not k.startswith(('GH_','GITHUB_','BARK_GITHUB_')) and k not in ['OPENAI_API_KEY','ANTHROPIC_API_KEY','DEEPSEEK_API_KEY']}
env['CLAUDE_CODE_SUBPROCESS_ENV_SCRUB']='1'
binary=W/'tools/claude-2.1.312/node_modules/.bin/claude'
args=[str(binary),'--print','--model',model,'--output-format','json','--tools',tools,'--allowedTools',*allowed,'--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--setting-sources','','--settings',str(out/'settings.json'),'--append-system-prompt',(state/'CONTEXT.txt').read_text(),'--',request]
with (out/'result.json').open('w') as stdout,(out/'stderr.txt').open('w') as stderr:
    r=subprocess.run(args,cwd=root,env=env,stdin=subprocess.DEVNULL,stdout=stdout,stderr=stderr)
(out/'EXIT.json').write_text(json.dumps({'exit':r.returncode,'finished_utc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'operational':False})+'\n')
print(json.dumps({'exit':r.returncode,'output':str(out),'operational':False}))
