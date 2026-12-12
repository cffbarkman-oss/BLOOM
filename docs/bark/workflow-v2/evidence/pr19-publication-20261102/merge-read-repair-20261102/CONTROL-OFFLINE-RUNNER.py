"""Review execution guard only. Runs the two requested frozen targets unchanged."""
import atexit
import json
import os
from pathlib import Path
import runpy
import sys

root=Path(__file__).resolve().parent
mode=sys.argv[1]
assert mode in {'focused-tests','permission-replay'}
blocked={'network':0,'process':0,'protected_store':0}
protected='/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/control-records/control-app'
def audit(event,args):
    kind=None
    if event in {'socket.connect','socket.connect_ex','socket.bind','socket.sendto','socket.getaddrinfo','socket.gethostbyname','socket.gethostbyaddr'}:
        kind='network'
    elif event in {'subprocess.Popen','os.system','os.exec','os.posix_spawn','pty.spawn'}:
        kind='process'
    elif event=='open' and isinstance(args[0],(str,bytes,os.PathLike)):
        name=os.fsdecode(args[0])
        if os.path.abspath(name)==protected or os.path.abspath(name).startswith(protected+'/'):
            kind='protected_store'
    if kind:
        blocked[kind]+=1
        raise RuntimeError('CONTROL offline guard rejected '+kind)
sys.addaudithook(audit)
def finish():
    (root/(mode+'.audit.json')).write_text(json.dumps({'mode':mode,'guard':'Python audit hook denies network I/O, subprocess/exec and protected App-store opens','blocked_attempts':blocked,'scope':'Python audit events only; source inspected; mocked HTTP and dummy secrets; no OS-wide tracing claim'},indent=2)+'\n')
atexit.register(finish)
if mode=='focused-tests':
    sys.argv=['unittest','discover','-s',str(root/'code/tests'),'-p','test_bark_control_merge_pr19.py','-v']
    runpy.run_module('unittest',run_name='__main__')
else:
    sys.argv=[str(root/'replay_permission_boundary.py')]
    runpy.run_path(sys.argv[0],run_name='__main__')
