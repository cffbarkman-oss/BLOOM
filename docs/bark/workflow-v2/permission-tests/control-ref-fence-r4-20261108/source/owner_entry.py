"""Prepared owner-only entry for one reviewed ref-fence integration merge.

No code runs on import. Protected existing qualifications remain authoritative;
the additional protected sidecar binds this entry, adapter and policy proof.
"""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import types

HERE=Path(__file__).resolve().parent
EXPECTED=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/control-capture/control-ref-fence-merge-r4-20261108')
SCRIPTS=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/migration/scripts')
MODULES=(
    ('bark_handoff','cee937adce56d8acf3acee75042ff9abc1eaac4b583d9dd9baf51a5beb3d9f0c'),
    ('bark_control_app','1b12959c97c18b7bdd44948dccded2b0479a9fc32a4fde5496e4d9e0d2eb839d'),
    ('bark_control_publish','ce899b82eaf14eed26448546dc40b8124ff98e1ec6227ac8dcfe26ee8d579876'),
    ('bark_control_merge','38b6dd1e1fefef23c87e2b76380a57a4b930471e49accadfa8066b11102e49af'))
ADAPTER_SHA='aad4590d27a8399f752f2438b58ffee2bcc94e4348a6d1fee50a1d4384ed2698'

def digest(raw):return hashlib.sha256(raw).hexdigest()
def require(ok,message):
    if not ok:raise ValueError(message)
def read_source(path):
    require(not path.is_symlink(),'Source alias');return path.read_bytes()
def compile_source(name,path,pin):
    raw=read_source(path);require(digest(raw)==pin,'Source changed before import')
    module=types.ModuleType(name);module.__file__=str(path);sys.modules[name]=module
    exec(compile(raw,str(path),'exec'),module.__dict__);return module

def load_runtime():
    require(HERE==EXPECTED,'Exact reviewed entry path required')
    values={}
    for name,pin in MODULES:values[name]=compile_source(name,SCRIPTS/(name+'.py'),pin)
    adapter=compile_source('bark_exact_ref_fence_adapter',HERE/'ref_fence_adapter.py',ADAPTER_SHA)
    return values['bark_control_merge'],adapter

def source_snapshot():
    raw=read_source(HERE/'MANIFEST.json');manifest=json.loads(raw)
    require(manifest.get('schema')=='BARK_REF_FENCE_SYNC_MERGE_ADAPTER_SOURCE_V1','Source manifest missing or wrong')
    require(manifest.get('status')=='SOURCE_PREPARED_NOT_INSTALLED_NOT_ADMITTED','Unexpected source manifest lifecycle')
    required={'owner_entry.py','ref_fence_adapter.py'}
    require(type(manifest.get('files')) is dict and required<=set(manifest['files']),'Entry/adapter manifest pins missing')
    for name,row in manifest['files'].items():
        path=Path(name);require(not path.is_absolute() and '..' not in path.parts,'Manifest path traversal')
        require(digest(read_source(HERE/path))==row['sha256'],'Manifest source changed')
    hashes={'entry':digest(read_source(HERE/'owner_entry.py')),
            'adapter':digest(read_source(HERE/'ref_fence_adapter.py')),
            'source_manifest':digest(raw)}
    for name,pin in MODULES:
        require(digest(read_source(SCRIPTS/(name+'.py')))==pin,'Original helper changed')
        hashes[name]=pin
    return hashes

def load_bundle(base,adapter,operation,*,existing_admission_sha256=None):
    hashes=source_snapshot()
    state=base.app.private_directory(base.app.STATE)
    s,q,hold,folder=base.load_qualified(state,operation,existing_admission_sha256=existing_admission_sha256)
    base_q_raw=base.app.private_read(state/'merge-qualifications'/(operation+'.json'))
    require(base.strict_json(base_q_raw)==q,'Base qualification changed during additional checks')
    extra_raw=base.app.private_read(state/'merge-qualifications'/(operation+'.ref-fence.json'))
    extra=base.strict_json(extra_raw)
    fields={'schema','operation_id','repository','pr_number','request_sha256','base_qualification_sha256',
            'source_hashes','proof_sha256','CONTROL_review','security_review','negative_controls','evidence'}
    require(type(extra) is dict and set(extra)==fields and extra['schema']=='BARK_REF_FENCE_OWNER_ENTRY_QUALIFICATION_V1',
            'Missing exact protected ref-fence qualification')
    require(extra['operation_id']==operation==s['operation_id'] and extra['repository']==base.app.REPO
        and extra['pr_number']==s['pr_number'] and extra['request_sha256']==q['request_sha256']
        and extra['base_qualification_sha256']==digest(base_q_raw),'Additional qualification source binding differs')
    require(extra['source_hashes']==hashes,'Entry/adapter/source manifest not independently qualified')
    require(all(extra[key]=='PASS' for key in ('CONTROL_review','security_review','negative_controls'))
        and type(extra['evidence']) is list and extra['evidence'] and all(type(x) is str and x for x in extra['evidence']),
        'Additional independent review missing')
    proof_raw=base.app.private_read(state/'merge-requests'/(operation+'.ref-fence-proof.json'))
    adapter.proof(proof_raw,extra['proof_sha256'],s)
    return {'state':state,'spec':s,'base_qualification':q,'hold':hold,'folder':folder,
        'extra':extra,'extra_sha256':digest(extra_raw),'proof_raw':proof_raw,'source_hashes':hashes}

def same_bundle(left,right):
    require(left==right,'Protected source, proof or qualification changed; no merge')

def execute(base,adapter,operation):
    bundle=load_bundle(base,adapter,operation)
    require(sys.stdin.isatty() and sys.stdout.isatty(),'Owner-operated Terminal required')
    s=bundle['spec'];phrase='MERGE PR'+str(s['pr_number'])
    print(json.dumps({'pr_number':s['pr_number'],'head':s['head_sha'],'base':s['base_sha'],'tree':s['tree_sha'],
        'method':'merge','existing_ref_rule_exemption_only':True,'main_changes':False,'V2_active':False},indent=2))
    require(input('Type '+phrase+' to confirm one merge and retain the writer hold: ')==phrase,'Owner did not authorize this merge')
    same_bundle(bundle,load_bundle(base,adapter,operation))
    admitted=False;client=None;password=None
    try:
        admission_raw=base.canonical({'operation_id':operation,'pr_number':s['pr_number'],'owner_phrase':phrase,
            'owner_authorized_merge_and_prospective_hold':True,'request_sha256':bundle['base_qualification']['request_sha256'],
            'source_hashes':bundle['source_hashes'],'extra_qualification_sha256':bundle['extra_sha256'],
            'ref_fence_proof_sha256':bundle['extra']['proof_sha256'],'admitted_utc':base.app.now(),'V2_active':False})+b'\n'
        base.app.private_create(bundle['folder']/(operation+'.ADMITTED.json'),admission_raw);admitted=True
        password=base.app.hidden('Local App-key passphrase (hidden, not saved): ').encode()
        cfg=base.app.config(base.strict_json(base.app.private_read(bundle['state']/'app.json')))
        client=base.MergeClient(s)
        client.authenticate(cfg,base.app.private_read(bundle['state']/'credentials/app-key.pkcs8.pem'),password)
        password=None
        same_bundle(bundle,load_bundle(base,adapter,operation,existing_admission_sha256=digest(admission_raw)))
        def record(kind,value):
            base.app.private_create(bundle['folder']/(operation+'.'+kind+'.json'),base.canonical(value)+b'\n')
        result=adapter.merge_once(base,client,record,bundle['hold'],bundle['proof_raw'],bundle['extra']['proof_sha256'],owner_authorized=True)
        print(json.dumps(result,indent=2));return result
    except (Exception,KeyboardInterrupt) as error:
        if admitted:
            facts={'operation_id':operation,'error_class':type(error).__name__,
                'last_phase':client.last_phase if client else 'HIDDEN_ENTRY_OR_CONFIG',
                'http_status':client.last_http_status if client else None,
                'merge_put_attempted':client.write_attempted if client else False,
                'automatic_retry_allowed':False,'credential_values_recorded':False,'V2_active':False}
            if callable(getattr(adapter,'failure_details',None)):facts.update(adapter.failure_details(error))
            try:base.app.private_create(bundle['folder']/(operation+'.FAILURE.json'),base.canonical(facts)+b'\n')
            except Exception:print('Failure receipt unavailable; preserve all existing records.',file=sys.stderr)
            print(json.dumps(facts),file=sys.stderr)
        raise
    finally:
        password=None
        if client is not None:client.token=None

def main():
    require(sys.flags.isolated and sys.flags.dont_write_bytecode,'Pinned isolated no-bytecode owner launch required')
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command',choices=['merge']);parser.add_argument('operation_id');args=parser.parse_args()
    base,adapter=load_runtime();execute(base,adapter,args.operation_id)

if __name__=='__main__':
    try:main()
    except (Exception,KeyboardInterrupt) as error:
        print('CONTROL ref-fence merge stopped: '+type(error).__name__+'. Preserve records; do not rerun.',file=sys.stderr)
        raise SystemExit(1)
