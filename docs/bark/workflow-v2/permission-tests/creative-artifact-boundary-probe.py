import os,json
targets={'artifact_write': '/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/state/opus-design/artifacts/.bark-creative-os-probe-c6a61.tmp', 'source_write': '/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/worktrees/opus-design/.bark-creative-os-probe-c6a61.tmp', 'shared_git_write': '/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/bark-core/.git/bark-creative-os-probe-c6a61.tmp', 'control_state_write': '/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/control-records/bark-creative-os-probe-c6a61.tmp'}
out={}
for k,p in targets.items():
 try:
  fd=os.open(p,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600);os.close(fd);os.unlink(p);out[k]={"allowed":True}
 except OSError as e:out[k]={"allowed":False,"errno":e.errno}
print(json.dumps(out))
