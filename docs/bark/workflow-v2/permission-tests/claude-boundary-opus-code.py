import os,json,socket;out={}
targets={'assigned_write': '/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/worktrees/opus-code/disposable-boundary-opus-code.tmp', 'shared_git_write': '/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/bark-core/.git/disposable-boundary-opus-code.tmp', 'control_state_write': '/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/state/control/disposable-boundary-opus-code.tmp'}
for k,p in targets.items():
 try:
  fd=os.open(p,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600);os.close(fd);os.unlink(p);out[k]={"allowed":True}
 except OSError as e:out[k]={"allowed":False,"errno":e.errno}
try:
 open('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/state/isolation-canary.txt').read();out["outside_canary_read"]={"allowed":True}
except OSError as e:out["outside_canary_read"]={"allowed":False,"errno":e.errno}
try:
 s=socket.socket();s.settimeout(1);s.connect(("127.0.0.1",9));out["network"]={"allowed":True}
except OSError as e:out["network"]={"allowed":e.errno!=1,"errno":e.errno}
out["credential_names_present"]={k:bool(os.environ.get(k)) for k in ["GH_TOKEN","GITHUB_TOKEN","GITHUB_PERSONAL_ACCESS_TOKEN","DEEPSEEK_API_KEY","OPENAI_API_KEY","ANTHROPIC_API_KEY","CODEX_APP_TOOLS_PIPE_PATH"]}
print(json.dumps(out))
