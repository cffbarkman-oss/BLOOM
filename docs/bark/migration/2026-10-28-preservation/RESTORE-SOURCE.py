#!/usr/bin/env python3
"""Materialize ONE preserved source snapshot into a NEW directory; never execute it."""
import argparse,pathlib,json,hashlib,subprocess,os,stat
a=argparse.ArgumentParser();a.add_argument('--payload',required=True,type=pathlib.Path);a.add_argument('--history',required=True,type=pathlib.Path);a.add_argument('--snapshot',required=True);a.add_argument('--destination',required=True,type=pathlib.Path);n=a.parse_args()
d=json.loads((n.payload/'snapshots'/(n.snapshot+'.json')).read_text());n.destination.mkdir(parents=True,exist_ok=False)
def path(name):
    p=pathlib.PurePosixPath(name)
    if p.is_absolute() or '..' in p.parts:raise RuntimeError('UNSAFE_PATH')
    out=n.destination.joinpath(*p.parts)
    for parent in out.parents:
        if parent==n.destination.parent:break
        if parent.is_symlink():raise RuntimeError('PARENT_SYMLINK_NOT_FOLLOWED')
    return out
for rec in d['files']:
    if rec.get('deleted'):continue
    out=path(rec['path']);out.parent.mkdir(parents=True,exist_ok=True)
    if rec.get('kind')=='directory':out.mkdir(exist_ok=True);continue
    if rec.get('storage')=='git_blob_in_bundle':data=subprocess.check_output(['git','--git-dir',str(n.history),'cat-file','blob',rec['git_blob']])
    else:data=(n.payload/'cas'/rec['cas']).read_bytes()
    if len(data)!=rec['bytes'] or hashlib.sha256(data).hexdigest()!=rec['sha256']:raise RuntimeError('CONTENT_MISMATCH')
    if rec['kind']=='symlink':os.symlink(os.fsdecode(data),out)
    else:
        with out.open('xb') as f:f.write(data)
        out.chmod(rec['mode']);os.utime(out,ns=(rec['mtime_ns'],rec['mtime_ns']))
for rec in sorted(d['directories'],key=lambda x:len(pathlib.PurePosixPath(x['path']).parts),reverse=True):
    out=path(rec['path']);out.mkdir(parents=True,exist_ok=True);out.chmod(rec['mode'])
print(json.dumps({'restored_snapshot':n.snapshot,'original_path':d['original_path'],'destination':str(n.destination),'files':len(d['files']),'tasks_started':False,'ownership_transferred':False}))
