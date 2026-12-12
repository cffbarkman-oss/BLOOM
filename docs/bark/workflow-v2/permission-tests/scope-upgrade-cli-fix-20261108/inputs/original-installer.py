"""Fixed local source/config installation candidate. Never launches a client.

Apply is closed until protected CONTROL admission follows real publication,
CI and human review. An interrupted operation is inspected, never replayed.
"""
import argparse
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import types

HERE=Path(__file__).resolve().parent
WORK=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work')
OP='install-reviewed-auth-agents-20261108'
JOURNAL=WORK/'v2-local/control-records/installations'/OP
AUTH=WORK/'v2-local/state/deepseek-command-auth'
PUBLIC=WORK/'migration/scripts/bark_deepseek_auth_v1'
PLAN_SHA256='81a180944fa721b6d6571b5fbc55f44cbb7f9cbcea00d8ce9188f9cd67f00967'
GUARD=WORK/'migration/scripts/bark_control_app.py'
GUARD_SHA256='1b12959c97c18b7bdd44948dccded2b0479a9fc32a4fde5496e4d9e0d2eb839d'
SOURCES=('common.py','entry.py','native_factory.py','profiles.py','provider_identity.py','resolver.py','storage.py','storage_observation.py','owner_driver.py')
ROLES=('working-1','working-2','working-3','working-4','working-5','working-6','astra-specialist')


def require(ok,message):
    if not ok:raise ValueError(message)
def digest(raw):return hashlib.sha256(raw).hexdigest()
def encoded(value):return (json.dumps(value,indent=2,sort_keys=True,allow_nan=False)+'\n').encode()
def pin(value):return type(value) is str and re.fullmatch('[0-9a-f]{64}',value) is not None


def load_plan():
    raw=(HERE/'INSTALLATION-PLAN.json').read_bytes()
    require(digest(raw)==PLAN_SHA256,'Fixed reviewed installation plan changed')
    value=json.loads(raw);validate_plan(value)
    payloads={}
    for row in [*value['targets'],value['installation_record']]:
        relative=Path(row['payload']);require(not relative.is_absolute() and '..' not in relative.parts,'Payload path')
        path=HERE/relative;require(not path.is_symlink(),'Payload alias')
        payloads[row['path']]=path.read_bytes()
        require(digest(payloads[row['path']])==row['after_sha256'],'Reviewed payload changed')
    return value,payloads


def validate_plan(plan):
    require(plan.get('schema')=='BARK_FIXED_SOURCE_INSTALLATION_PLAN_V1' and plan.get('operation_id')==OP,'Wrong fixed plan')
    require(pin(plan.get('publication_request_sha256')) and pin(plan.get('publication_files_sha256')),'Unbound publication')
    expected={str(PUBLIC/n) for n in SOURCES}|{str(WORK/'v2-local/state'/r/'config.toml') for r in ROLES}
    rows=plan.get('targets');require(type(rows) is list and len(rows)==16 and {r['path'] for r in rows}==expected,'Fixed16 targets required')
    for row in rows:
        require(pin(row['after_sha256']),'After pin')
        if row['kind']=='source':require(row['path'] in {str(PUBLIC/n) for n in SOURCES} and row['before_sha256'] is None and row['after_mode']==0o600,'Source create-only')
        else:require(row['kind']=='profile' and row['before_mode']==row['after_mode']==0o644 and pin(row['before_sha256']),'Profile preimage/mode')
    require(plan['installation_record']['path']==str(AUTH/'installation.json') and pin(plan['installation_record']['after_sha256']),'Fixed dormant record')
    expected_dirs={str(PUBLIC),str(AUTH),*[str(AUTH/n) for n in ['admissions','assignments','locks','active','operations']],*[str(AUTH/'operations'/r) for r in ROLES[1:6]]}
    require(set(plan['new_directories'])==expected_dirs and len(plan['new_directories'])==len(expected_dirs),'Fixed empty scaffold only')


def validate_admission(value,plan,source_sha256,now=None):
    require(value.get('schema')=='BARK_SOURCE_INSTALL_ADMISSION_V1' and value.get('operation_id')==OP,'Missing installation admission')
    require(value.get('plan_sha256')==PLAN_SHA256 and value.get('installer_sha256')==source_sha256,'Unreviewed installer/plan')
    require(value.get('publication_request_sha256')==plan['publication_request_sha256'],'Wrong reviewed source publication')
    commit=value.get('published_commit');require(type(commit) is str and re.fullmatch('[0-9a-f]{40}',commit),'Actual publication commit missing')
    require(value.get('CI_head')==commit and value.get('CI_status')=='PASS' and pin(value.get('CI_receipt_sha256')),'Actual same-head CI missing')
    require(value.get('human_review_head')==commit and value.get('human_review_status')=='APPROVED'
            and type(value.get('human_review_id')) is int and value['human_review_id']>0,'Actual same-head human review missing')
    require(value.get('CONTROL_review')=='PASS' and value.get('security_review')=='PASS'
            and pin(value.get('installer_review_sha256')),'Installer independent acceptance missing')
    require(value.get('maintenance_hold')=='EXCLUSIVE_PAUSED_WORKERS_AND_NO_OTHER_PROFILE_WRITERS'
            and pin(value.get('maintenance_receipt_sha256')),'Exclusive source/config maintenance window missing')
    require(value.get('maintenance_status')=='HELD','Maintenance hold is not active')
    require(type(value.get('maintenance_observed_at')) is str and type(value.get('maintenance_valid_until')) is str,'Maintenance times missing')
    observed=datetime.datetime.fromisoformat(value.get('maintenance_observed_at',''))
    expires=datetime.datetime.fromisoformat(value.get('maintenance_valid_until',''))
    clock=now or datetime.datetime.now(datetime.timezone.utc)
    require(observed.tzinfo is not None and expires.tzinfo is not None and clock.tzinfo is not None
            and -30 <= (clock-observed).total_seconds() <= 1800
            and 0 < (expires-observed).total_seconds() <= 1800 and clock<expires,'Maintenance observation expired or invalid')


class LocalFS:
    """Only fixed-source engine paths are passed here; no key/config-store API."""
    def __init__(self):
        raw=GUARD.read_bytes();require(digest(raw)==GUARD_SHA256,'Existing private-file guard changed')
        self.guard=types.ModuleType('existing_installation_file_guard');self.guard.__file__=str(GUARD)
        exec(compile(raw,str(GUARD),'exec'),self.guard.__dict__)
    def private_dir(self,path):return self.guard.private_directory(path)
    def snapshot(self,path):
        path=Path(path)
        for parent in path.parents:require(not parent.is_symlink(),'Path parent alias')
        try:before=path.lstat()
        except FileNotFoundError:return None
        if not stat.S_ISREG(before.st_mode):return {'kind':'other','device':before.st_dev,'inode':before.st_ino}
        require(before.st_uid==os.getuid() and before.st_nlink in (1,2) and before.st_size<=1024*1024,'Unexpected regular-file owner/links/size')
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC)
        try:
            actual=os.fstat(fd);require((actual.st_dev,actual.st_ino)==(before.st_dev,before.st_ino),'File replaced before read')
            raw=b''
            while len(raw)<=actual.st_size:
                chunk=os.read(fd,min(65536,actual.st_size+1-len(raw)))
                if not chunk:break
                raw+=chunk
            after=os.fstat(fd);current=path.lstat()
            keys=lambda x:(x.st_dev,x.st_ino,x.st_size,x.st_mtime_ns,x.st_ctime_ns)
            require(keys(actual)==keys(after)==keys(current) and len(raw)==actual.st_size,'File changed during read')
            return {'kind':'file','device':actual.st_dev,'inode':actual.st_ino,'mode':stat.S_IMODE(actual.st_mode),
                    'links':actual.st_nlink,'sha256':digest(raw),'raw':raw}
        finally:os.close(fd)
    def device(self,path):
        p=Path(path)
        while not p.exists():p=p.parent
        for parent in [p,*p.parents]:require(not parent.is_symlink(),'Filesystem parent alias')
        return p.stat().st_dev
    def exists(self,path):return Path(path).exists() or Path(path).is_symlink()
    def create(self,path,raw):self.guard.private_create(path,raw)
    def mode_stage(self,path,identity,mode):
        require(mode in (0o600,0o644),'Unsupported fixed stage mode')
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC)
        try:
            meta=os.fstat(fd)
            require((meta.st_dev,meta.st_ino)==identity and stat.S_ISREG(meta.st_mode)
                    and meta.st_nlink==1 and meta.st_uid==os.getuid(),'Stage replaced before mode preservation')
            os.fchmod(fd,mode);os.fsync(fd)
        finally:os.close(fd)
    def sync_dir(self,path):
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC)
        try:os.fsync(fd)
        finally:os.close(fd)
    def mkdir(self,path):os.mkdir(path,0o700);self.private_dir(path);self.sync_dir(Path(path).parent)
    def move(self,source,dest):
        require(not self.exists(dest),'Before-image destination already exists')
        os.rename(source,dest)
        self.sync_dir(Path(source).parent);self.sync_dir(Path(dest).parent)
    def link(self,source,dest):
        os.link(source,dest,follow_symlinks=False);self.sync_dir(Path(dest).parent)
    def unlink_stage(self,path,identity):
        current=self.snapshot(path);require(current and (current['device'],current['inode'])==identity,'Stage identity changed')
        os.unlink(path);self.sync_dir(Path(path).parent)
    def exact_directory(self,path,names):
        self.private_dir(path);return set(os.listdir(path))==set(names)


class Installer:
    def __init__(self,plan,payloads,fs):
        validate_plan(plan);self.plan=plan;self.payloads=payloads;self.fs=fs;self.sequence=0
        for row in [*plan['targets'],plan['installation_record']]:require(digest(payloads[row['path']])==row['after_sha256'],'Payload pin')
    def event(self,kind,**data):
        self.sequence+=1
        self.fs.create(JOURNAL/(str(self.sequence).zfill(4)+'.json'),encoded({'event':kind,**data}))
    def before(self,row,actual):
        if row['before_sha256'] is None:return actual is None
        return actual and actual['kind']=='file' and actual['links']==1 and actual['mode']==row['before_mode'] and actual['sha256']==row['before_sha256']
    def preflight(self):
        require(not self.fs.exists(JOURNAL/'STARTED.json'),'Operation consumed; inspect reconciliation only')
        self.fs.private_dir(JOURNAL)
        device=self.fs.device(JOURNAL)
        for row in self.plan['targets']:
            if row['kind']=='profile':self.fs.private_dir(Path(row['path']).parent)
            require(self.fs.device(row['path'])==device,'Same filesystem required')
            require(self.before(row,self.fs.snapshot(row['path'])),'Unknown target state; nothing may be overwritten')
        require(self.fs.device(self.plan['installation_record']['path'])==device,'Same filesystem metadata required')
        for path in [*self.plan['new_directories'],str(JOURNAL/'staged'),str(JOURNAL/'before')]:
            require(not self.fs.exists(path),'Unexpected existing source/scaffold/staging state')
        return True
    def apply(self,admission_raw,source_sha256,refresh_admission):
        require(type(admission_raw) is bytes and len(admission_raw)<=65536,'Exact protected admission bytes required')
        accepted_admission=admission_raw
        def current_hold():
            current_raw=refresh_admission()
            require(current_raw==accepted_admission,'Protected installation admission bytes changed')
            validate_admission(json.loads(current_raw),self.plan,source_sha256)
        current_hold()
        self.preflight()
        self.fs.create(JOURNAL/'STARTED.json',encoded({'operation_id':OP,'plan_sha256':PLAN_SHA256,'automatic_retry':False}))
        try:
            for name in ['staged','before']:
                self.event('mkdir-intent',path=str(JOURNAL/name));self.fs.mkdir(JOURNAL/name)
            staged={}
            allrows=[*self.plan['targets'],self.plan['installation_record']]
            for index,row in enumerate(allrows):
                path=JOURNAL/'staged'/str(index)
                self.event('stage-intent',index=index,sha256=row['after_sha256']);self.fs.create(path,self.payloads[row['path']])
                created=self.fs.snapshot(path)
                self.fs.mode_stage(path,(created['device'],created['inode']),row.get('after_mode',0o600))
                staged[row['path']]=path
                if row.get('kind')=='profile':
                    old=self.fs.snapshot(row['path']);require(self.before(row,old),'Profile changed before snapshot')
                    self.event('snapshot-before-intent',index=index,sha256=row['before_sha256'])
                    self.fs.create(JOURNAL/'before'/('snapshot-'+str(index)),old['raw'])
            current_hold();self.event('mkdir-intent',path=str(PUBLIC));self.fs.mkdir(PUBLIC)
            for index,row in enumerate(self.plan['targets']):
                current_hold()
                target=Path(row['path']);actual=self.fs.snapshot(target)
                require(self.before(row,actual),'Target changed after staging; preserved without overwrite')
                if row['kind']=='profile':
                    backup=JOURNAL/'before'/str(index)
                    self.event('move-before-intent',path=str(target),backup=str(backup),sha256=row['before_sha256'])
                    self.fs.move(target,backup)
                    moved=self.fs.snapshot(backup)
                    require(moved and (moved['device'],moved['inode'])==(actual['device'],actual['inode']) and
                            moved['sha256']==row['before_sha256'],'Moved target changed; preserve it and stop before replacement')
                    self.event('before-preserved',index=index,sha256=moved['sha256'])
                current_hold();self.install_one(row,staged[row['path']],index)
            # No client/admission/key is created. The dormant metadata is last.
            for path in self.plan['new_directories']:
                if path==str(PUBLIC):continue
                current_hold();self.event('mkdir-intent',path=path);self.fs.mkdir(Path(path))
            row=self.plan['installation_record'];current_hold();self.install_one(row,staged[row['path']],len(self.plan['targets']))
            require(all(self.after(row,self.fs.snapshot(row['path'])) for row in allrows),'Final source/config readback differs')
            expected={str(PUBLIC):set(SOURCES),str(AUTH):{'admissions','assignments','locks','active','operations','installation.json'},
                      str(AUTH/'operations'):set(ROLES[1:6])}
            for path in self.plan['new_directories']:
                require(self.fs.exact_directory(path,expected.get(path,set())),'New scaffold is not exact and empty')
            self.fs.create(JOURNAL/'COMPLETE.json',encoded({'status':'PASS_LOCAL_SOURCE_AND_DORMANT_METADATA_INSTALLATION',
                'files':len(allrows),'real_key_or_provider_used':False,'worker_started':False,'V2_active':False}))
            return {'status':'PASS_LOCAL_SOURCE_AND_DORMANT_METADATA_INSTALLATION','files':len(allrows),'V2_active':False}
        except BaseException as error:
            result={'status':'RECONCILIATION_REQUIRED_NO_REPLAY','error_class':type(error).__name__,'automatic_retry':False,'V2_active':False}
            try:self.fs.create(JOURNAL/'RECONCILIATION-REQUIRED.json',encoded(result))
            except BaseException:pass
            return result
    def after(self,row,actual):
        return actual and actual['kind']=='file' and actual['links']==1 and actual['mode']==row.get('after_mode',0o600) and actual['sha256']==row['after_sha256']
    def install_one(self,row,stage,index):
        identity=self.fs.snapshot(stage);require(identity and identity['sha256']==row['after_sha256'],'Stage changed')
        self.event('link-target-intent',index=index,path=row['path'],sha256=row['after_sha256'])
        self.fs.link(stage,Path(row['path']))
        actual=self.fs.snapshot(row['path'])
        require(actual and actual['sha256']==row['after_sha256'] and actual['mode']==row.get('after_mode',0o600) and
                (actual['device'],actual['inode'])==(identity['device'],identity['inode']),'Installed source readback differs')
        self.event('unlink-stage-intent',index=index)
        self.fs.unlink_stage(stage,(identity['device'],identity['inode']))
        require(self.after(row,self.fs.snapshot(row['path'])),'Installed source changed after unlink')
        self.event('installed',index=index,sha256=row['after_sha256'])
    def reconcile(self):
        require(self.fs.exists(JOURNAL/'STARTED.json'),'No consumed operation to reconcile')
        rows=[]
        def observe(path):
            try:return self.fs.snapshot(path)
            except Exception as error:return {'kind':'unknown','error_class':type(error).__name__}
        for index,row in enumerate([*self.plan['targets'],self.plan['installation_record']]):
            current=observe(row['path']);backup=observe(JOURNAL/'before'/str(index));stage=observe(JOURNAL/'staged'/str(index))
            state='MATCHES_AFTER' if self.after(row,current) else 'MISSING' if current is None else 'UNKNOWN_PRESERVED'
            rows.append({'path':row['path'],'state':state,'before_preserved':bool(row.get('before_sha256') and backup and backup.get('kind')=='file' and backup.get('sha256')==row['before_sha256']),
                         'staged_after_preserved':bool(stage and stage.get('sha256')==row['after_sha256'])})
        directories=[]
        for path in self.plan['new_directories']:
            status='MISSING'
            if self.fs.exists(path):
                try:self.fs.private_dir(path);status='PRESENT_OWNER_PRIVATE_RETAINED'
                except Exception:status='UNKNOWN_DIRECTORY_RETAINED'
            directories.append({'path':path,'state':status})
        return {'status':'READ_ONLY_RECONCILIATION','rows':rows,'directories':directories,'automatic_retry':False,'V2_active':False}


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('mode',choices=['inspect','apply','reconcile']);args=parser.parse_args()
    plan,payloads=load_plan();fs=LocalFS();engine=Installer(plan,payloads,fs)
    if args.mode=='reconcile':result=engine.reconcile()
    else:
        admission_raw=fs.guard.private_read(JOURNAL/'ADMISSION.json');admission=json.loads(admission_raw)
        validate_admission(admission,plan,digest(Path(__file__).read_bytes()))
        refresh=lambda:fs.guard.private_read(JOURNAL/'ADMISSION.json')
        result=engine.apply(admission_raw,digest(Path(__file__).read_bytes()),refresh) if args.mode=='apply' else {'preflight_passed':engine.preflight(),'will_apply':False,'V2_active':False}
    print(json.dumps(result,indent=2,sort_keys=True))


if __name__=='__main__':main()
