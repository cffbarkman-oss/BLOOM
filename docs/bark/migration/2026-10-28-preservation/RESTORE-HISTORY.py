#!/usr/bin/env python3
"""Restore history into a NEW backup only. No checkout, task, hook or controller run."""
import argparse,pathlib,subprocess,json,hashlib
a=argparse.ArgumentParser();a.add_argument('--payload',type=pathlib.Path,required=True);a.add_argument('--bundle',type=pathlib.Path,required=True);a.add_argument('--destination',type=pathlib.Path,required=True);n=a.parse_args()
n.destination.mkdir(parents=True,exist_ok=False)
def run(*args,**kw):return subprocess.run(list(args),check=True,capture_output=True,**kw)
run('git','init','--bare',str(n.destination))
sh=n.payload/'GIT-SHALLOW.txt'
if sh.exists():(n.destination/'shallow').write_bytes(sh.read_bytes())
run('git','--git-dir',str(n.destination),'bundle','verify',str(n.bundle.resolve()))
run('git','--git-dir',str(n.destination),'bundle','unbundle',str(n.bundle.resolve()))
for rec in json.loads((n.payload/'ORPHAN-GIT-OBJECTS.json').read_text()):
    b=(n.payload/'orphan-git-objects'/rec['oid']).read_bytes()
    assert len(b)==rec['bytes'] and hashlib.sha256(b).hexdigest()==rec['sha256']
    out=run('git','--git-dir',str(n.destination),'hash-object','-t',rec['type'],'-w','--stdin',input=b).stdout.decode().strip();assert out==rec['oid']
sy={line.split()[0]:line.split()[1] for line in (n.payload/'SYMBOLIC-REFS.txt').read_text().splitlines() if len(line.split())==2}
refs=json.loads((n.payload/'REFS.before.json').read_text())
commands=''.join('update '+name+' '+oid+'\n' for name,oid,kind in (row.split() for row in refs) if name not in sy)
run('git','--git-dir',str(n.destination),'update-ref','--stdin',input=commands.encode())
for name,target in sy.items():run('git','--git-dir',str(n.destination),'symbolic-ref',name,target)
run('git','--git-dir',str(n.destination),'symbolic-ref','HEAD',(n.payload/'ROOT-HEAD.txt').read_text().strip())
assert run('git','--git-dir',str(n.destination),'for-each-ref','--format=%(refname) %(objectname) %(objecttype)').stdout.decode().splitlines()==refs
print(json.dumps({'status':'PASS','refs':len(refs),'destination':str(n.destination),'shallow_history':sh.exists(),'original_refs_changed':False,'tasks_started':False}))
