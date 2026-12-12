"""Bark artifact capture/validation only. Never starts agents, commits, pushes or integrates."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import tarfile
import tempfile
import unicodedata

STATES = {'proposed','approved','reserved','implementing','submitted','control-review',
          'needs-correction','accepted','pr-open','merged','verified','blocked','rejected','superseded'}
ACTIVE = {'reserved','implementing','submitted','control-review','needs-correction','accepted','pr-open'}
V3_STATES = {'Proposed','Awaiting Owner Decision','Ready','Reserved','Implementing',
             'Ready for CONTROL','CONTROL Review','Needs Correction','PR / CI',
             'Merged & Verified','Blocked','Cancelled or Superseded'}
V3_ACTIVE = {'Reserved','Implementing','Ready for CONTROL','CONTROL Review','Needs Correction','PR / CI'}
SECRETS = [rb'gh[pousr]_[A-Za-z0-9]{30,}', rb'github_pat_[A-Za-z0-9_]{30,}',
           rb'-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----', rb'\bsk-[A-Za-z0-9_-]{32,}']

def digest(data):
    return hashlib.sha256(data).hexdigest()

def require(ok, message):
    if not ok:
        raise ValueError(message)

def git(root, *args):
    # CONTROL may inspect a candidate with local Git configuration. Do not let
    # ls-files execute its fsmonitor callback under CONTROL's wider permissions.
    environment={'PATH':'/usr/bin:/bin','LANG':'C','LC_ALL':'C',
                 'GIT_CONFIG_GLOBAL':'/dev/null','GIT_CONFIG_SYSTEM':'/dev/null',
                 'GIT_CONFIG_NOSYSTEM':'1','GIT_NO_REPLACE_OBJECTS':'1'}
    result = subprocess.run(['/usr/bin/git','--no-replace-objects','--no-optional-locks',
                             '-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null',
                             '-C',str(root),*args],capture_output=True,env=environment)
    require(result.returncode == 0, 'Git operation failed: '+result.stderr.decode(errors='replace'))
    return result.stdout

def safe_path(name):
    require(isinstance(name,str) and name and '\\' not in name and '\x00' not in name,
            'Invalid artifact path')
    p = PurePosixPath(name)
    require(not p.is_absolute() and str(p) == name and all(x not in {'..','.git'} for x in map(path_key,p.parts)),
            'Unsafe artifact path: '+name)
    return p

def path_key(name):
    return unicodedata.normalize('NFC',name).casefold()

def validate_file_name(name):
    """Reject known credential files before capture reads their contents."""
    safe_path(name);filename=path_key(PurePosixPath(name).name)
    require(filename not in {'auth.json','.credentials.json','credentials.json','.env','.npmrc','.pypirc',
                             '.netrc','id_rsa','id_ed25519','app-key.pkcs8.pem'} and
            not filename.endswith('.private-key.pem') and
            not (filename.startswith('.env.') and filename not in {'.env.example','.env.sample','.env.template'}),
            'Credential file: '+name)

def validate_file_bytes(name,data):
    """Shared credential exclusion for captured and accepted publication bytes."""
    validate_file_name(name)
    require(not any(re.search(pattern,data) for pattern in SECRETS),'Credential pattern: '+name)

def covered(name, scopes):
    name=path_key(name)
    return any(name == path_key(s.rstrip('/')) or name.startswith(path_key(s.rstrip('/'))+'/') for s in scopes)

def check_tasks(data):
    require(data.get('version') in {2,3}, 'Wrong task contract version')
    modern = data['version'] == 3
    states, active_states = (V3_STATES,V3_ACTIVE) if modern else (STATES,ACTIVE)
    tasks = data.get('tasks')
    require(isinstance(tasks,list), 'Missing tasks')
    by_id = {}
    issue_urls = set()
    for task in tasks:
        required = ['id','objective','priority','human_owner','implementor','status','base_commit',
                    'specification','approval_source','dependencies','scope','risk','verification',
                    'ownership_epoch','assignment_revision','integration_status','acceptance_evidence','issue_url']
        require(all(k in task for k in required), 'Incomplete task contract')
        require(task['id'] not in by_id, 'Duplicate task ID')
        require(task['status'] in states, 'Unknown task status')
        if modern:
            require(re.fullmatch(r'(?:00[1-9]|0[1-9][0-9]|[1-9][0-9]{2,})',str(task['id'])) is not None, 'Invalid sequential task number')
            require(isinstance(task.get('title'),str) and task['title'].strip(), 'Missing task title')
            require(re.fullmatch(r'https://github.com/cffbarkman-oss/BLOOM/issues/[1-9][0-9]*',task['issue_url']) is not None, 'Invalid canonical Issue URL')
            require(task['risk'] in {'LOW','MEDIUM','HIGH'}, 'Missing review risk classification')
            require(task['issue_url'] not in issue_urls, 'Duplicate canonical Issue URL')
            issue_urls.add(task['issue_url'])
            require(isinstance(task.get('acceptance_criteria'),list) and task['acceptance_criteria'], 'Missing acceptance criteria')
            require(task.get('review_path') and isinstance(task.get('production_release'),str), 'Review path and separate release state required')
            require('handoff_reference' in task, 'Missing handoff reference field')
            reference=task['handoff_reference']
            if task['status'] in {'Ready for CONTROL','CONTROL Review','PR / CI','Merged & Verified'}:
                require(isinstance(reference,dict) and reference.get('location') and
                        re.fullmatch('[0-9a-f]{64}',reference.get('manifest_sha256','')), 'Missing durable handoff pin')
        require(re.fullmatch('[0-9a-f]{40}', task['base_commit']) is not None, 'Unpinned base')
        require(isinstance(task['specification'],dict) and task['specification'].get('path') and
                re.fullmatch('[0-9a-f]{64}',task['specification'].get('sha256','')) is not None,
                'Unpinned specification')
        require(task['human_owner'] and task['approval_source'] and task['objective'], 'Missing owner authority')
        require(isinstance(task['scope'],list) and task['scope'], 'Empty task scope')
        for scope in task['scope']:
            safe_path(scope.rstrip('/'))
        require(isinstance(task['dependencies'],list), 'Invalid dependencies')
        require(isinstance(task['ownership_epoch'],int) and task['ownership_epoch'] > 0, 'Invalid epoch')
        require(isinstance(task['assignment_revision'],int) and task['assignment_revision'] > 0, 'Invalid assignment revision')
        by_id[task['id']] = task
    visiting, visited = set(), set()
    def visit(task):
        require(task['id'] not in visiting, 'Dependency cycle')
        if task['id'] in visited:
            return
        visiting.add(task['id'])
        for dep in task['dependencies']:
            require(dep in by_id, 'Missing dependency')
            visit(by_id[dep])
        visiting.remove(task['id']); visited.add(task['id'])
    for task in tasks:
        visit(task)
        if task['status'] in active_states:
            require(task['implementor'], 'Unowned active task')
            require(all(by_id[d]['status'] == ('Merged & Verified' if modern else 'verified') for d in task['dependencies']),
                    'Dependency not verified')
    active = [t for t in tasks if t['status'] in active_states]
    for i, left in enumerate(active):
        for right in active[i+1:]:
            require(left['implementor'] != right['implementor'], 'Worker has multiple active tasks')
            require(not any(covered(a.rstrip('/'),right['scope']) or covered(b.rstrip('/'),left['scope'])
                            for a in left['scope'] for b in right['scope']), 'Conflicting scope ownership')
    return by_id

def file_record(root, name):
    safe_path(name)
    p = root/name
    # Never traverse a directory symlink while capturing another member.
    for parent in p.relative_to(root).parents:
        require(not (root/parent).is_symlink(), 'Symlink ancestor: '+name)
    if not p.exists() and not p.is_symlink():
        return {'path':name,'type':'deleted'}, None
    mode = p.lstat().st_mode
    if stat.S_ISLNK(mode):
        data = os.readlink(p).encode()
        target = PurePosixPath(os.readlink(p))
        require(not target.is_absolute() and '..' not in target.parts, 'External symlink: '+name)
        return {'path':name,'type':'symlink','mode':0o777,'bytes':len(data),'sha256':digest(data)}, data
    require(stat.S_ISREG(mode), 'Unsupported file type: '+name)
    validate_file_name(name)
    data = p.read_bytes()
    validate_file_bytes(name,data)
    return {'path':name,'type':'file','mode':stat.S_IMODE(mode),'bytes':len(data),'sha256':digest(data)}, data

def capture(root, task, destination, evidence):
    root = Path(root).resolve(); destination = Path(destination).resolve()
    require(destination != root and root not in destination.parents, 'Snapshot must be outside worktree')
    require(not destination.exists(), 'Refusing to overwrite snapshot')
    require(task['status'] in {'implementing','submitted','needs-correction','Implementing','Ready for CONTROL','Needs Correction'}, 'Task not submit-ready')
    require(git(root,'rev-parse','HEAD').decode().strip() == task['base_commit'], 'Outdated/wrong base')
    require(evidence.get('self_review_complete') is True and isinstance(evidence.get('tests'),list)
            and evidence['tests'], 'Missing self-review or tests')
    require(all(isinstance(t,dict) and t.get('command') and t.get('result') and t.get('evidence')
                for t in evidence['tests']), 'Incomplete test evidence')
    spec = root/task['specification']['path']; safe_path(task['specification']['path'])
    require(spec.is_file() and digest(spec.read_bytes()) == task['specification']['sha256'],
            'Unapproved specification change')
    staged = git(root,'ls-files','--stage','-z')
    require(not any(x.startswith(b'160000 ') for x in staged.split(b'\0')), 'Submodule requires explicit preservation')
    base={}
    for line in git(root,'ls-tree','-r','-z','HEAD').split(b'\0'):
        if not line:continue
        metadata,name=line.split(b'\t',1);mode,kind,oid=metadata.decode().split()
        require(kind=='blob','Submodule requires explicit preservation');base[name.decode()]=(mode,oid)
    def inventory():
        tracked={x.decode() for x in git(root,'ls-files','-z').split(b'\0') if x}|set(base)
        untracked={x.decode() for x in git(root,'ls-files','--others','--exclude-standard','-z').split(b'\0') if x}
        ignored={x.decode() for x in git(root,'ls-files','--others','--ignored','--exclude-standard','-z').split(b'\0')
                 if x and covered(x.decode(),task['scope'])}
        source=tracked|untracked|ignored;names=set(source)
        for extra in evidence.get('extra_paths',[]):
            safe_path(extra);path=root/extra
            require(path.exists(),'Missing evidence path');require(not path.is_symlink(),'Evidence directory cannot be a symlink')
            if path.is_dir():names.update(str(p.relative_to(root)) for p in path.rglob('*') if p.is_file() or p.is_symlink())
            else:names.add(extra)
        return source,names,git(root,'ls-files','--stage','-v','-z')
    source,names,index_before=inventory()
    require(len({path_key(n) for n in names})==len(names),'Case/Unicode path alias collision')
    changes=set()
    for name in source:
        record,raw=file_record(root,name)
        if raw is None:
            if name in base:changes.add(name)
            continue
        oid=hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest()
        mode='120000' if record['type']=='symlink' else ('100755' if record['mode']&0o111 else '100644')
        if base.get(name)!=(mode,oid):changes.add(name)
    require(all(covered(x,task['scope']) for x in changes),'Changes outside reserved scope')
    destination.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as temporary:
        temp = Path(temporary); records=[]
        captured_changes=set()
        with tarfile.open(temp/'files.tar.gz','w:gz') as archive:
            for name in sorted(names):
                record, data = file_record(root,name); records.append(record)
                if name in source:
                    if data is None:
                        if name in base:captured_changes.add(name)
                    else:
                        oid=hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
                        mode='120000' if record['type']=='symlink' else ('100755' if record['mode']&0o111 else '100644')
                        if base.get(name)!=(mode,oid):captured_changes.add(name)
                if data is None:
                    continue
                # Symlink targets are stored as plain bytes; restore never calls extractall.
                info = tarfile.TarInfo(name);info.size=len(data);info.mode=record['mode']
                archive.addfile(info,io.BytesIO(data))
        require(all(covered(x,task['scope']) for x in captured_changes),'Captured changes outside reserved scope')
        require(captured_changes==changes,'Change set changed during capture')
        require(all(file_record(root,r['path'])[0] == r for r in records), 'Work changed during capture')
        require(inventory()==(source,names,index_before),'File membership or index changed during capture')
        require(git(root,'rev-parse','HEAD').decode().strip() == task['base_commit'], 'Base changed during capture')
        manifest={'version':2,'task':task,'evidence':evidence,'files':records,'changes':sorted(changes),
                  'archive_sha256':digest((temp/'files.tar.gz').read_bytes()),'authority':'submitted; not accepted'}
        manifest_bytes=(json.dumps(manifest,indent=2,sort_keys=True)+'\n').encode()
        (temp/'MANIFEST.json').write_bytes(manifest_bytes)
        (temp/'MANIFEST.sha256').write_text(digest(manifest_bytes)+'\n')
        verify(temp)
        os.rename(temp,destination)
    return manifest

def verify(snapshot):
    snapshot=Path(snapshot); raw=(snapshot/'MANIFEST.json').read_bytes()
    require(digest(raw)==(snapshot/'MANIFEST.sha256').read_text().strip(), 'Manifest integrity failure')
    data=json.loads(raw)
    require(data.get('version')==2 and isinstance(data.get('files'),list), 'Invalid manifest')
    require(digest((snapshot/'files.tar.gz').read_bytes())==data['archive_sha256'], 'Archive integrity failure')
    expected={}
    aliases=set()
    for row in data['files']:
        safe_path(row['path']);require(row['path'] not in expected, 'Duplicate manifest path')
        require(path_key(row['path']) not in aliases,'Case/Unicode path alias collision');aliases.add(path_key(row['path']))
        require(row['type'] in {'file','symlink','deleted'}, 'Unsupported manifest type');expected[row['path']]=row
    with tarfile.open(snapshot/'files.tar.gz','r:gz') as archive:
        seen=set()
        for member in archive.getmembers():
            safe_path(member.name)
            require(member.isfile() and member.name not in seen and member.name in expected, 'Unexpected archive member')
            seen.add(member.name);row=expected[member.name];raw=archive.extractfile(member).read()
            require(row['type']!='deleted' and digest(raw)==row['sha256'] and len(raw)==row['bytes'], 'File integrity failure')
        require(seen=={n for n,r in expected.items() if r['type']!='deleted'}, 'Missing handoff files')
    return data

def restore(snapshot,destination):
    data=verify(snapshot);destination=Path(destination)
    require(not destination.exists(), 'Refusing to overwrite reconstruction')
    # Validate the entire path graph before creating any output.
    links={r['path'] for r in data['files'] if r['type']=='symlink'}
    require(not any(str(p) in links for r in data['files'] for p in PurePosixPath(r['path']).parents),
            'Symlink traversal in snapshot')
    destination.mkdir(parents=True)
    with tarfile.open(Path(snapshot)/'files.tar.gz','r:gz') as archive:
        members={m.name:m for m in archive.getmembers()}
        for row in data['files']:
            if row['type']=='deleted':continue
            p=destination/row['path'];p.parent.mkdir(parents=True,exist_ok=True)
            raw=archive.extractfile(members[row['path']]).read()
            if row['type']=='symlink':
                target=PurePosixPath(raw.decode());require(not target.is_absolute() and '..' not in target.parts,'External symlink')
                os.symlink(raw.decode(),p)
            else:
                p.write_bytes(raw);p.chmod(row['mode'])
    require(all(file_record(destination,r['path'])[0] == r for r in data['files']), 'Reconstruction mismatch')
    return data

def validate_submission(snapshot, task, expected_manifest_sha256, current_main):
    data=verify(snapshot)
    require(re.fullmatch('[0-9a-f]{64}',expected_manifest_sha256) is not None, 'Missing authoritative manifest pin')
    require(digest((Path(snapshot)/'MANIFEST.json').read_bytes())==expected_manifest_sha256,
            'Submission differs from authoritative receipt')
    require(task['status'] in {'submitted','control-review','Ready for CONTROL','CONTROL Review'}, 'Task not in review')
    mutable={'status','integration_status','acceptance_evidence','last_review_sha256','handoff_reference'}
    require({k for k in data['task'] if k not in mutable}=={k for k in task if k not in mutable},'Assignment fields changed')
    for field in task:
        if field not in mutable:require(data['task'][field]==task[field], 'Stale or mismatched task binding: '+field)
    require(current_main==task['base_commit'], 'Main advanced: explicit integration requalification required')
    if isinstance(task.get('handoff_reference'),dict):
        require(task['handoff_reference']['manifest_sha256']==expected_manifest_sha256,
                'Current task handoff reference differs from authoritative pin')
    require(all(covered(p,task['scope']) for p in data['changes']), 'Submission outside current scope')
    return data

def main():
    parser=argparse.ArgumentParser(description=__doc__);sub=parser.add_subparsers(dest='command',required=True)
    validate=sub.add_parser('validate-tasks');validate.add_argument('register')
    cap=sub.add_parser('capture');cap.add_argument('root');cap.add_argument('register');cap.add_argument('task_id');cap.add_argument('evidence');cap.add_argument('destination')
    ver=sub.add_parser('verify');ver.add_argument('snapshot')
    res=sub.add_parser('restore');res.add_argument('snapshot');res.add_argument('destination')
    bound=sub.add_parser('validate-submission');bound.add_argument('snapshot');bound.add_argument('register');bound.add_argument('task_id');bound.add_argument('manifest_sha256');bound.add_argument('current_main')
    args=parser.parse_args()
    if args.command=='validate-tasks':check_tasks(json.loads(Path(args.register).read_text()))
    elif args.command=='capture':
        tasks=check_tasks(json.loads(Path(args.register).read_text()));require(args.task_id in tasks,'Unknown task')
        capture(args.root,tasks[args.task_id],args.destination,json.loads(Path(args.evidence).read_text()))
    elif args.command=='verify':verify(args.snapshot)
    elif args.command=='restore':restore(args.snapshot,args.destination)
    elif args.command=='validate-submission':
        tasks=check_tasks(json.loads(Path(args.register).read_text()));require(args.task_id in tasks,'Unknown task')
        validate_submission(args.snapshot,tasks[args.task_id],args.manifest_sha256,args.current_main)
    print('PASS: '+args.command+'; no integration or production action')

if __name__=='__main__':main()
