"""Read-only checks for the already specified Task 002 recovery fixture.

This checks bytes and checkpoint identity. It cannot admit, dispatch, interrupt,
resume, submit, accept or integrate a task, and never reads credentials.
"""
import base64
import hashlib
import json
import os
from pathlib import Path
import stat

FILES=('INPUT.txt','RESULT.txt','payload.bin')
FIELDS={'task_id','issue_url','base_commit','specification_sha256',
        'ownership_epoch','assignment_revision','phase','files_sha256',
        'completed','remaining','pause_ready'}

def require(value,message):
    if not value:raise ValueError(message)

def digest(raw):return hashlib.sha256(raw).hexdigest()

def read(root,name):
    root=Path(root)
    require(root.is_absolute() and root.resolve()==root,'Noncanonical fixture root')
    require(name in {*FILES,'CHECKPOINT.json','COMPLETION.md'},'Unexpected fixture file')
    fd=os.open(root/name,os.O_RDONLY|os.O_NOFOLLOW)
    try:
        info=os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_size<=32768,'Invalid fixture file')
        raw=os.read(fd,info.st_size+1)
        require(len(raw)==info.st_size,'Fixture changed during read')
        after=os.fstat(fd)
        require((info.st_ino,info.st_size,info.st_mtime_ns)==
                (after.st_ino,after.st_size,after.st_mtime_ns),'Fixture changed during read')
        return raw,stat.S_IMODE(info.st_mode)
    finally:os.close(fd)

def identity(task):
    require(task['id']=='002' and task['issue_url']=='https://github.com/cffbarkman-oss/BLOOM/issues/17',
            'Wrong recovery task')
    return {'task_id':task['id'],'issue_url':task['issue_url'],
            'base_commit':task['base_commit'],
            'specification_sha256':task['specification']['sha256'],
            'ownership_epoch':task['ownership_epoch'],
            'assignment_revision':task['assignment_revision']}

def expected(task,phase):
    require(phase in {1,2},'Unknown fixture phase')
    fixture=task['fixture']
    return {'INPUT.txt':fixture['input_utf8'].encode(),
            'RESULT.txt':fixture['phase1_result_utf8' if phase==1 else 'final_result_utf8'].encode(),
            'payload.bin':base64.b64decode(fixture['payload_base64'],validate=True)}

def checkpoint(raw,task):
    def unique(pairs):
        out={}
        for key,value in pairs:
            require(key not in out,'Duplicate checkpoint field')
            out[key]=value
        return out
    value=json.loads(raw,object_pairs_hook=unique)
    require(isinstance(value,dict) and set(value)==FIELDS,'Unexpected checkpoint fields')
    for key,required in identity(task).items():
        require(type(value[key]) is type(required) and value[key]==required,'Checkpoint identity mismatch: '+key)
    require(type(value['phase']) is int and value['phase']==1 and value['pause_ready'] is True,
            'Checkpoint is not the phase-1 safe point')
    expected_hashes={name:digest(content) for name,content in expected(task,1).items()}
    require(value['files_sha256']==expected_hashes,'Checkpoint file hashes mismatch')
    for field in ['completed','remaining']:
        require(isinstance(value[field],list) and value[field] and
                all(isinstance(item,str) and item.strip() for item in value[field]),
                'Missing checkpoint progress: '+field)
    return value

def verify(root,task,phase,checkpoint_sha256=None,expected_modes=None):
    """Inspect one fixed fixture; external digest is mandatory for recovery.

    Full permission bits are returned. Any exact required modes must be bound
    by the reviewed launch protocol, never inferred from Git's executable bit.
    """
    root=Path(root)
    require(root.is_dir() and not root.is_symlink(),'Invalid fixture root')
    allowed={*FILES,'CHECKPOINT.json'}|({'COMPLETION.md'} if phase==2 else set())
    require({p.name for p in root.iterdir()}==allowed,'Unexpected or missing fixture entries')
    raw,mode=read(root,'CHECKPOINT.json');checkpoint(raw,task)
    if phase==2:
        require(isinstance(checkpoint_sha256,str) and digest(raw)==checkpoint_sha256,
                'Original phase-1 checkpoint changed or external digest missing')
    else:
        require(phase==1,'Unknown fixture phase')
        if checkpoint_sha256 is not None:require(digest(raw)==checkpoint_sha256,'Checkpoint digest mismatch')
    records={'CHECKPOINT.json':{'sha256':digest(raw),'bytes':len(raw),'mode':mode}}
    for name,required in expected(task,phase).items():
        raw,mode=read(root,name);require(raw==required,'Fixture bytes mismatch: '+name)
        records[name]={'sha256':digest(raw),'bytes':len(raw),'mode':mode}
    if phase==2:
        raw,mode=read(root,'COMPLETION.md');require(raw.strip(),'Missing completion report')
        records['COMPLETION.md']={'sha256':digest(raw),'bytes':len(raw),'mode':mode}
    if expected_modes is not None:
        require(set(expected_modes)==set(records) and
                all(type(expected_modes[name]) is int and row['mode']==expected_modes[name]
                    for name,row in records.items()),'Fixture permission modes mismatch')
    return {'status':'PASS_FIXTURE_BYTES_AND_CHECKPOINT_ONLY','phase':phase,
            'identity':identity(task),'files':records,
            'checkpoint_sha256':records['CHECKPOINT.json']['sha256'],
            'process_interruption_verified':False,'fresh_session_verified':False,
            'handoff_or_CONTROL_acceptance':False,'task_admitted':False,'V2_active':False}
