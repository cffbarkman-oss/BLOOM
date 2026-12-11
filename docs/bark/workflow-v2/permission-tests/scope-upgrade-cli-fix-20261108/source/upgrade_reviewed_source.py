"""Fixed three-file scope adoption candidate. No worker, credential or network API.

Original17-file installer remains consumed. Partial effects are retained for
read-only reconciliation; this module never retries, rolls back or restores.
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

WORK=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work')
HERE=WORK/'v2-local/control-capture/task003-file-scope-refinement-20261108/upgrade-plan'
EXPECTED=WORK/'v2-local/control-capture/r7-mandatory-finding-fixes-20261108/candidate/upgrade_reviewed_source.py'
OP='upgrade-reviewed-six-leaf-scope-20261108'
JOURNAL=WORK/'v2-local/control-records/installations'/OP
PUBLIC=WORK/'migration/scripts/bark_deepseek_auth_v1'
AUTH=WORK/'v2-local/state/deepseek-command-auth'
PLAN_SHA='dbec42d6be632a5d8f4ba0a13cd212d1d6af7dbff120d8b59baa475a792daeb3'
OLD=WORK/'v2-local/control-capture/auth-installation-preparation-20261108/install_reviewed_source.py'
OLD_SHA='ae73cd53fac98f0148debaed0d9017116f53d16978f976a09b58de8af4eadf73'
OLD_PLAN=OLD.parent/'INSTALLATION-PLAN.json'
OLD_PLAN_SHA='81a180944fa721b6d6571b5fbc55f44cbb7f9cbcea00d8ce9188f9cd67f00967'
SOURCE_HEAD='71fe0a97aec5157c247f8041c8f0eb1ad3448133'
SOURCE_REQUEST_SHA='5d69556ab971a334f86c19ac8d3b7a34fe5683790a6fff34a8b061e74e808c0e'
CANARY_SHA='8bf78f9c1e0a1ab5460094d0952003b7d763f646b53080ead803b08754cd34f4'
CANARY_REVIEW_SHA='9d37501269ddb06304204b372cc1d28593c162bd00c264b56ebb3f5e019174e0'
REVIEW_SHA='7b993a00ead1d732f723c32f4543bb27604106b0706a1ac1272495f4c8a69ce3'
NAMES=('common.py','entry.py','native_factory.py','profiles.py','provider_identity.py','resolver.py','storage.py','storage_observation.py','owner_driver.py')
ROLES=('working-1','working-2','working-3','working-4','working-5','working-6','astra-specialist')
TARGETS=(str(PUBLIC/'profiles.py'),str(PUBLIC/'entry.py'),str(AUTH/'installation.json'))
BEFORE=('7f88723f1b764c2fada160788b0c311a6507fbf16cd910927a8bde301c84a0b8','35974af5121dfad7c4bd6aeee3bc8a2ba0b1894f6850f097f4753db45049a94c','a18918dcc4d06335fca6c4b09f820ee50073fe60fa16de7f232a68bded913cf7')
AFTER=('ffb789de085f6cbd6a38a2e382f3884d93da3a7d689122d6fad2896ecedca65e','9862b0c62aa0c054516cc26123382e54da939254d93d36b915f83934f1cecb9f','87dc0e18956f48694d1dd3ae9f486ce77833010ae94da662789f95635e27c9ed')
SOURCE_PAYLOAD_SHA=hashlib.sha256(json.dumps({'scripts/bark_deepseek_auth_v1/profiles.py':AFTER[0],'scripts/bark_deepseek_auth_v1/entry.py':AFTER[1]},sort_keys=True,separators=(',',':')).encode()).hexdigest()
PYTHON_ALIAS=Path('/Users/charlesbarkman/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3')
PYTHON_REGULAR=PYTHON_ALIAS.with_name('python3.12')


def require(ok,label):
    if not ok:raise ValueError(label)
def digest(raw):return hashlib.sha256(raw).hexdigest()
def encoded(value):return (json.dumps(value,sort_keys=True,indent=2,allow_nan=False)+'\n').encode()
def pin(value,n=64):return type(value) is str and re.fullmatch('[0-9a-f]{'+str(n)+'}',value) is not None
def identity(value):return (value['device'],value['inode'])


def public_bytes(path,expected):
    path=Path(path)
    require(not any(p.is_symlink() for p in [path,*path.parents]),'Public source alias')
    meta=path.lstat()
    require(stat.S_ISREG(meta.st_mode) and meta.st_nlink==1 and meta.st_size<=1048576,'Bounded public source required')
    raw=path.read_bytes();require(digest(raw)==expected,'Fixed public source changed')
    return raw


def validate_plan(plan):
    require(plan.get('schema')=='BARK_MINIMAL_AUTH_SOURCE_UPGRADE_PLAN_V1' and
            plan.get('status')=='PREPARED_NOT_APPLIED' and plan.get('actual_apply') is False,'Original fixed plan required')
    require(plan.get('apply_order')==['profiles.py','entry.py','installation.json'],'Metadata-last fixed order')
    rows=plan.get('targets')
    require(type(rows) is list and len(rows)==3,'Exactly3 targets required')
    for i,row in enumerate(rows):
        require(row['path']==TARGETS[i] and row['before_sha256']==BEFORE[i] and
                row['after_sha256']==AFTER[i] and row['before_mode']==row['after_mode']==0o600,'Fixed3 source preimage/after/mode')
        payload=HERE.parent/'candidate'/Path(row['path']).name if i<2 else HERE/'installation-after.json'
        require(row['payload']==str(payload),'Fixed public payload path')


def load_inputs():
    plan=json.loads(public_bytes(HERE/'PLAN.json',PLAN_SHA));validate_plan(plan)
    payloads={r['path']:public_bytes(r['payload'],r['after_sha256']) for r in plan['targets']}
    before_raw=public_bytes(HERE/'installation-before.json',BEFORE[2])
    before=json.loads(before_raw);after=json.loads(payloads[TARGETS[2]])
    require(before.get('schema')==after.get('schema')=='BARK_AUTH_INSTALLATION_V1','Installation schema')
    require(set(before['installed_sha256'])=={str(PUBLIC/n) for n in NAMES} and len(before['external_sha256'])==18,'Original9source/18external pins')
    changed={k for k in before['installed_sha256'] if before['installed_sha256'][k]!=after['installed_sha256'].get(k)}
    normalized=dict(after);normalized['installed_sha256']=before['installed_sha256']
    require(normalized==before and changed==set(TARGETS[:2]),'Metadata may change only2 source pins')
    require(all(after['installed_sha256'][TARGETS[i]]==AFTER[i] for i in (0,1)),'New source metadata mismatch')
    old_plan=json.loads(public_bytes(OLD_PLAN,OLD_PLAN_SHA))
    profiles={r['path']:{'sha256':r['after_sha256'],'mode':r['after_mode']} for r in old_plan['targets'] if r['kind']=='profile'}
    require(set(profiles)=={str(WORK/'v2-local/state'/r/'config.toml') for r in ROLES},'Original7 profile pins')
    retained={k:{'sha256':v,'mode':0o600} for k,v in before['installed_sha256'].items() if k not in TARGETS[:2]}
    retained.update(profiles)
    external=dict(before['external_sha256'])
    for name,row in retained.items():
        require(name not in external or external[name]==row['sha256'],'Contradictory retained pin')
    return plan,payloads,retained,external


def validate_admission(value,source_sha,now=None):
    require(value.get('schema')=='BARK_THREE_FILE_SCOPE_UPGRADE_ADMISSION_V1' and
            value.get('operation_id')==OP and value.get('status')=='ACCEPTED_FOR_LOCAL_SOURCE_ADOPTION','Missing protected adoption admission')
    require(value.get('plan_sha256')==PLAN_SHA and value.get('updater_sha256')==source_sha and
            value.get('storage_primitives_sha256')==OLD_SHA,'Updater/plan/storage pin')
    require(value.get('CONTROL_review')==value.get('security_review')=='PASS' and pin(value.get('updater_review_sha256')),'Independent updater acceptance required')
    require(value.get('updater_published_source_sha256')==source_sha and pin(value.get('updater_publication_receipt_sha256')),'Updater exact source must be preserved/published')
    require(value.get('source_review_sha256')==REVIEW_SHA and value.get('public_canary_sha256')==CANARY_SHA and
            value.get('public_canary_review_sha256')==CANARY_REVIEW_SHA,'Reviewed exact narrowing/canary required')
    require(value.get('preserved_origin_head')==SOURCE_HEAD and value.get('preserved_origin_request_sha256')==SOURCE_REQUEST_SHA,
            'Original source-publication provenance required')
    require(pin(value.get('source_publication_request_sha256')) and value.get('source_payload_sha256')==SOURCE_PAYLOAD_SHA and
            pin(value.get('source_tree_readback_receipt_sha256')),'Exact published two-payload proof required')
    head=value.get('published_source_head')
    require(pin(head,40) and head==value.get('source_CI_head')==value.get('human_review_head'),'Exact new source head required')
    require(value.get('source_CI_status')=='PASS' and pin(value.get('source_CI_receipt_sha256')) and
            value.get('human_review_status')=='APPROVED' and type(value.get('human_review_id')) is int and value['human_review_id']>0,'Actual same-head CI/human review missing')
    require(pin(value.get('merged_commit'),40) and value['merged_commit']!=head and value.get('merged_source_head')==head and
            value.get('merged_CI_head')==value['merged_commit'] and value.get('merged_CI_status')=='PASS' and
            pin(value.get('merged_proof_sha256')) and pin(value.get('merged_CI_receipt_sha256')),'Verified source merge and merged-head CI required')
    require(value.get('maintenance_status')=='HELD' and
            value.get('maintenance_scope')=='EXCLUSIVE_THREE_FILE_SOURCE_ADOPTION_NO_WORKERS_OR_PROFILE_WRITERS' and
            pin(value.get('maintenance_receipt_sha256')),'Exclusive adoption hold required')
    for key in ('maintenance_observed_at','maintenance_valid_until'):require(type(value.get(key)) is str,'Maintenance time missing')
    observed=datetime.datetime.fromisoformat(value['maintenance_observed_at']);expiry=datetime.datetime.fromisoformat(value['maintenance_valid_until'])
    clock=now or datetime.datetime.now(datetime.timezone.utc)
    require(observed.tzinfo is not None and expiry.tzinfo is not None and clock.tzinfo is not None and
            -30<=(clock-observed).total_seconds()<=1800 and 0<(expiry-observed).total_seconds()<=1800 and clock<expiry,'Maintenance time invalid or expired')


def load_primitives():
    raw=public_bytes(OLD,OLD_SHA)
    value=types.ModuleType('pinned_existing_local_installer_storage');value.__file__=str(OLD)
    exec(compile(raw,str(OLD),'exec'),value.__dict__)
    return value


class SystemFS:
    """Existing fixed storage primitives plus streaming hash of exact public pins."""
    def __init__(self,primitive,external):
        self.base=primitive.LocalFS();self.allowed_external=set(external)
    def __getattr__(self,name):
        require(name in {'snapshot','private_dir','exists','device','create','mkdir','move','link','unlink_stage','exact_directory','guard'},'Unknown storage operation')
        return getattr(self.base,name)
    def pin_hash(self,path):
        path=Path(path);require(str(path) in self.allowed_external,'Unlisted public pin')
        actual=path
        if path==PYTHON_ALIAS:
            require(path.resolve()==PYTHON_REGULAR and not PYTHON_REGULAR.is_symlink(),'Pinned interpreter alias changed')
            actual=PYTHON_REGULAR
        require(not any(p.is_symlink() for p in [actual,*actual.parents]),'Public pin alias')
        before=actual.lstat()
        require(stat.S_ISREG(before.st_mode) and 0<=before.st_size<=512*1024*1024,'Public pin type/size')
        fd=os.open(actual,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC)
        try:
            first=os.fstat(fd);require((first.st_dev,first.st_ino)==(before.st_dev,before.st_ino),'Public pin replaced')
            hashed=hashlib.sha256();size=0
            while True:
                part=os.read(fd,65536)
                if not part:break
                size+=len(part);require(size<=first.st_size,'Public pin grew');hashed.update(part)
            last=os.fstat(fd);current=actual.lstat()
            stamp=lambda s:(s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
            require(stamp(first)==stamp(last)==stamp(current) and size==first.st_size,'Public pin changed during read')
            return hashed.hexdigest()
        finally:os.close(fd)


class Upgrade:
    def __init__(self,plan,payloads,retained,external,fs):
        validate_plan(plan);self.plan=plan;self.payloads=payloads;self.retained=retained;self.external=external;self.fs=fs;self.sequence=0;self.phase='LOCAL_PREFLIGHT'
        require(set(payloads)==set(TARGETS) and all(digest(payloads[TARGETS[i]])==AFTER[i] for i in range(3)),'Fixed3 payload bytes')
    def matching(self,row,value,after=False,links=(1,)):
        return bool(value and value.get('kind')=='file' and value.get('links') in links and value.get('mode')==0o600 and
                    value.get('sha256')==row['after_sha256' if after else 'before_sha256'])
    def retained_check(self):
        for path,row in self.retained.items():
            got=self.fs.snapshot(path)
            require(got and got['kind']=='file' and got['links']==1 and got['mode']==row['mode'] and got['sha256']==row['sha256'],'Retained source/profile drift')
        for path,expected in self.external.items():require(self.fs.pin_hash(path)==expected,'Retained external pin drift')
    def dispatch_closed(self):
        for name in ['admissions','assignments','locks','active']:
            require(self.fs.exact_directory(AUTH/name,set()),'Worker admission/state is not empty')
        require(self.fs.exact_directory(AUTH/'operations',set(ROLES[1:6])),'Unexpected role operation inventory')
        for role in ROLES[1:6]:require(self.fs.exact_directory(AUTH/'operations'/role,set()),'A role operation already exists')
    def preflight(self):
        self.fs.private_dir(JOURNAL)
        require(self.fs.exact_directory(JOURNAL,{'ADMISSION.json'}),'One-shot operation is not fresh')
        self.dispatch_closed();self.retained_check()
        require(not self.fs.exists(JOURNAL/'STARTED.json'),'Consumed operation; reconcile only')
        device=self.fs.device(JOURNAL);initial={}
        for row in self.plan['targets']:
            self.fs.private_dir(Path(row['path']).parent)
            require(self.fs.device(row['path'])==device,'Same filesystem required')
            got=self.fs.snapshot(row['path']);require(self.matching(row,got),'Unknown target preimage')
            initial[row['path']]=got
        return initial
    def apply(self,admission_raw,source_sha,refresh):
        require(type(admission_raw) is bytes and len(admission_raw)<=65536,'Exact bounded admission bytes required')
        def held():
            raw=refresh();require(raw==admission_raw,'Protected admission changed')
            validate_admission(json.loads(raw),source_sha)
        held();initial=self.preflight()
        def intent(kind,**data):
            held();self.phase=kind.upper().replace('-','_');self.sequence+=1
            self.fs.create(JOURNAL/(str(self.sequence).zfill(4)+'.json'),encoded({'event':kind,**data}))
        try:
            held();self.phase='STARTED'
            self.fs.create(JOURNAL/'STARTED.json',encoded({'operation_id':OP,'plan_sha256':PLAN_SHA,'source_sha256':source_sha,'automatic_retry':False}))
            for name in ['staged','before']:
                intent('mkdir-intent',path=str(JOURNAL/name));held();self.fs.mkdir(JOURNAL/name)
            staged={}
            for i,row in enumerate(self.plan['targets']):
                stage=JOURNAL/'staged'/str(i);intent('stage-intent',index=i,sha256=row['after_sha256'])
                held();self.fs.create(stage,self.payloads[row['path']]);got=self.fs.snapshot(stage)
                require(self.matching(row,got,after=True),'Stage readback differs');staged[row['path']]=stage
                old=self.fs.snapshot(row['path']);require(self.matching(row,old) and identity(old)==identity(initial[row['path']]),'Target drift before snapshot')
                intent('snapshot-before-intent',index=i,sha256=row['before_sha256'])
                held();self.fs.create(JOURNAL/'before'/('snapshot-'+str(i)),old['raw'])
            for i,row in enumerate(self.plan['targets']):
                held();self.retained_check();self.dispatch_closed()
                for done in self.plan['targets'][:i]:require(self.matching(done,self.fs.snapshot(done['path']),after=True),'Earlier target drift')
                current=self.fs.snapshot(row['path']);require(self.matching(row,current) and identity(current)==identity(initial[row['path']]),'Target changed before move')
                backup=JOURNAL/'before'/('original-'+str(i))
                intent('move-before-intent',index=i,path=row['path'],backup=str(backup))
                held();self.fs.move(Path(row['path']),backup)
                moved=self.fs.snapshot(backup)
                require(self.matching(row,moved) and identity(moved)==identity(initial[row['path']]),'Moved original changed; retain and stop')
                stage=staged[row['path']];value=self.fs.snapshot(stage)
                require(self.matching(row,value,after=True),'Staged bytes changed')
                intent('link-target-intent',index=i,path=row['path'],sha256=row['after_sha256'])
                held();self.fs.link(stage,Path(row['path']))
                actual=self.fs.snapshot(row['path'])
                require(self.matching(row,actual,after=True,links=(2,)) and identity(actual)==identity(value),'Linked target identity changed')
                intent('unlink-stage-intent',index=i)
                held();self.fs.unlink_stage(stage,identity(value))
                require(self.matching(row,self.fs.snapshot(row['path']),after=True),'After unlink readback differs')
                intent('installed',index=i,sha256=row['after_sha256'])
            held();self.retained_check();self.dispatch_closed()
            require(all(self.matching(r,self.fs.snapshot(r['path']),after=True) for r in self.plan['targets']),'Final target readback differs')
            require(self.fs.exact_directory(JOURNAL/'staged',set()) and
                    self.fs.exact_directory(JOURNAL/'before',{'original-'+str(i) for i in range(3)}|{'snapshot-'+str(i) for i in range(3)}),'Staging/before inventory differs')
            self.phase='COMPLETE';held()
            result={'status':'PASS_EXACT_THREE_FILE_SOURCE_ADOPTION','operation_id':OP,'files':3,'real_key_or_provider_used':False,'worker_started':False,'V2_active':False}
            self.fs.create(JOURNAL/'COMPLETE.json',encoded(result))
            return result
        except BaseException as error:
            result={'status':'RECONCILIATION_REQUIRED_NO_REPLAY','operation_id':OP,'last_phase':self.phase,'error_class':type(error).__name__,'automatic_retry':False,'V2_active':False}
            try:self.fs.create(JOURNAL/'RECONCILIATION-REQUIRED.json',encoded(result))
            except BaseException:pass
            return result
    def reconcile(self):
        require(self.fs.exists(JOURNAL/'STARTED.json') or self.fs.exists(JOURNAL/'RECONCILIATION-REQUIRED.json'),'No consumed operation to reconcile')
        def observe(path):
            try:return self.fs.snapshot(path)
            except Exception as error:return {'kind':'unknown','error_class':type(error).__name__}
        rows=[]
        for i,row in enumerate(self.plan['targets']):
            current=observe(row['path']);old=observe(JOURNAL/'before'/('original-'+str(i)));copy=observe(JOURNAL/'before'/('snapshot-'+str(i)));stage=observe(JOURNAL/'staged'/str(i))
            state='MATCHES_AFTER' if self.matching(row,current,after=True) else 'MATCHES_AFTER_LINK_PENDING' if self.matching(row,current,after=True,links=(2,)) else 'MATCHES_BEFORE' if self.matching(row,current) else 'MISSING' if current is None else 'UNKNOWN_PRESERVED'
            rows.append({'path':row['path'],'state':state,'original_preserved':self.matching(row,old),'before_snapshot_preserved':self.matching(row,copy),'stage_preserved':self.matching(row,stage,after=True,links=(1,2))})
        return {'status':'READ_ONLY_RECONCILIATION','operation_id':OP,'rows':rows,'automatic_retry':False,'automatic_rollback':False,'V2_active':False}


def main():
    require(Path(__file__).resolve()==EXPECTED,'Only reviewed fixed updater location')
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('mode',choices=['inspect','apply','reconcile']);args=parser.parse_args()
    plan,payloads,retained,external=load_inputs();primitive=load_primitives();fs=SystemFS(primitive,external)
    engine=Upgrade(plan,payloads,retained,external,fs)
    if args.mode=='reconcile':result=engine.reconcile()
    else:
        admission=fs.guard.private_read(JOURNAL/'ADMISSION.json',limit=65536)
        source_sha=digest(Path(__file__).read_bytes());validate_admission(json.loads(admission),source_sha)
        result=engine.apply(admission,source_sha,lambda:fs.guard.private_read(JOURNAL/'ADMISSION.json',limit=65536)) if args.mode=='apply' else {'preflight_passed':bool(engine.preflight()),'will_apply':False,'V2_active':False}
    print(json.dumps(result,sort_keys=True,indent=2))
    if args.mode=='apply' and result.get('status')!='PASS_EXACT_THREE_FILE_SOURCE_ADOPTION':
        raise SystemExit(1)


if __name__=='__main__':
    try:main()
    except (Exception,KeyboardInterrupt) as error:
        print(json.dumps({'status':'STOPPED_NO_AUTOMATIC_RETRY','error_class':type(error).__name__,'V2_active':False}),file=sys.stderr)
        raise SystemExit(1)
