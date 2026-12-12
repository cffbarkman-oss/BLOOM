"""Fixed PR24 known-no-PUT recovery entry. No live operation on import."""
import argparse
import hashlib
import importlib.metadata
import json
from pathlib import Path
import sys
import types

ROOT=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h/work/v2-local/control-capture/control-ref-fence-merge-r4-20261108')
OWNER_ENTRY_SHA='425cb0cc03f6ef2bb269af84d23e73caa540f1d2775b9560e8938ac1283f5548'
OLD='pr24-reviewed-source-merge-20261108'
NEW='pr24-timezone-reconciled-merge-20261108'
ORIGINAL_SHA={
 'merge-holds/'+OLD+'.json':'301a58e83c52883b43ad78958c1745aba4ef3553407e143cc7333e176c732f61',
 'merge-qualifications/'+OLD+'.json':'1bd1058445c6f9ed7c968e27c4c0431bfdb8bf0dba16f484ecf35400b50fad26',
 'merge-qualifications/'+OLD+'.ref-fence.json':'248817fb04c1306d200494fa9bb776f7f1caa882c37a739c83f7d82a3f0b24f1',
 'merge-requests/'+OLD+'.json':'ac6575e1807e995bd821f63692b0b7220cf1caa154c14ef931e6007c093d8476',
 'merge-requests/'+OLD+'.ref-fence-proof.json':'d9aaa3fb0949f5e4e2a6168bbf3f23631057f4a8183635d3d3d031e7aaa4e7b3',
 'merge-attempts/24/'+OLD+'.ADMITTED.json':'344cbfb937995645d469d0682c7d4c7edd95bec74b5edc9202033a3971b341fe',
 'merge-attempts/24/'+OLD+'.FAILURE.json':'0677bf7d35e4c59a16abe9cec169903e4e79c9396835b1d49f276e44ea6c7a93'}
FIXED={'pr_number':24,'repository':'cffbarkman-oss/BLOOM','head_sha':'f7cedc2fede5ad98fbd77130b1391348a19f5665','base_sha':'c244949cb062e4c7956a6a8fa7dca19c0331742b','tree_sha':'ae49a8e4ee2c5e52b85d2491b0a837608c37b438','main_sha':'a1eb2d0dbc6944dc354e11ae6f0d1438ecc1097f','base_branch':'workstreams/ps04-integration-2026-10-26','human_review_id':5815929826}
SAME_FIELDS=tuple(FIXED)+('head_branch','publication_kind','publication_operation','check_ids')
REASONS={'RECOVERY_OPERATION','ORIGINAL_RECORD_DRIFT','ORIGINAL_FAILURE_NOT_NO_PUT','SOURCE_IDENTITY_DRIFT','ATTEMPT_SET','OWN_ADMISSION_DRIFT','RECOVERY_QUALIFICATION','SOURCE_MANIFEST','BUNDLE_DRIFT','OWNER_TERMINAL','OWNER_PHRASE','INVALID_RULE_TIMESTAMP','RULESET_INVENTORY','RULESET_SOURCE_ENFORCEMENT','RULE_SCOPE_CONTENT','OWNER_APP_VERSION_OR_CONTENT','APP_BYPASS_SCOPE','BRANCH_BYPASS_ACTORS','IMMUTABLE_POLICY_OR_BYPASS','UNCLASSIFIED_GUARD_OR_TRANSPORT'}
PHASES={'LOAD','OWNER_ENTRY','ADMISSION','AUTHENTICATION','POSTAUTH_BUNDLE','MERGE_PREFLIGHT','NOT_AUTHENTICATED','SCOPED_APP_AUTHENTICATION','PR','REF','MAIN','REVIEWS','CHECKS','OPEN_PRS','HEAD','MERGE_PUT','MERGED_COMMIT'} | {'POLICY_'+stage+'_'+part for stage in ['FIRST','FINAL'] for part in ['RULESETS','BRANCH_RULE','TAG_RULE','IMMUTABLE_RULE']}
class RecoveryGuard(ValueError):
 def __init__(self,code):
  self.reason_class=code if code in REASONS else 'UNCLASSIFIED_GUARD_OR_TRANSPORT';super().__init__(self.reason_class)
def require(ok,code):
 if not ok:raise RecoveryGuard(code)
def digest(raw):return hashlib.sha256(raw).hexdigest()
def load_runtime():
 require(Path(__file__).resolve()==ROOT/'recovery_entry.py','SOURCE_MANIFEST')
 path=ROOT/'owner_entry.py';require(not path.is_symlink(),'SOURCE_MANIFEST');raw=path.read_bytes();require(digest(raw)==OWNER_ENTRY_SHA,'SOURCE_MANIFEST')
 entry=types.ModuleType('bark_recovery_owner_entry');entry.__file__=str(path);sys.modules[entry.__name__]=entry;exec(compile(raw,str(path),'exec'),entry.__dict__)
 base,adapter=entry.load_runtime();return entry,base,adapter

def recovery_source_snapshot(entry):
 hashes=entry.source_snapshot();raw=entry.read_source(ROOT/'MANIFEST.json');manifest=json.loads(raw)
 require('recovery_entry.py' in manifest['files'] and 'test_recovery_entry.py' in manifest['files'],'SOURCE_MANIFEST')
 own=entry.read_source(ROOT/'recovery_entry.py');require(digest(own)==manifest['files']['recovery_entry.py']['sha256'],'SOURCE_MANIFEST')
 return {**hashes,'recovery_entry':digest(own)}

def original_no_put(base,state,s,folder,existing_admission_sha256):
 require(s['operation_id']==NEW and s['operation_id']!=OLD,'RECOVERY_OPERATION')
 raw={rel:base.app.private_read(state/rel) for rel in ORIGINAL_SHA}
 require(all(digest(raw[rel])==pin for rel,pin in ORIGINAL_SHA.items()),'ORIGINAL_RECORD_DRIFT')
 old=base.intent(base.strict_json(raw['merge-requests/'+OLD+'.json']))
 require(old['operation_id']==OLD and all(s.get(k)==value==old.get(k) for k,value in FIXED.items()) and all(s.get(k)==old.get(k) for k in SAME_FIELDS),'SOURCE_IDENTITY_DRIFT')
 admission=base.strict_json(raw['merge-attempts/24/'+OLD+'.ADMITTED.json']);failure=base.strict_json(raw['merge-attempts/24/'+OLD+'.FAILURE.json'])
 require(admission.get('operation_id')==OLD and admission.get('request_sha256')==ORIGINAL_SHA['merge-requests/'+OLD+'.json'] and admission.get('owner_authorized_merge_and_prospective_hold') is True,'ORIGINAL_RECORD_DRIFT')
 require(failure.get('operation_id')==OLD and failure.get('merge_put_attempted') is False and failure.get('automatic_retry_allowed') is False and failure.get('error_class')=='ValueError','ORIGINAL_FAILURE_NOT_NO_PUT')
 expected={folder/(OLD+'.ADMITTED.json'),folder/(OLD+'.FAILURE.json')}
 if existing_admission_sha256 is not None:
  own=folder/(NEW+'.ADMITTED.json');expected.add(own);require(digest(base.app.private_read(own))==existing_admission_sha256,'OWN_ADMISSION_DRIFT')
 require(set(folder.iterdir())==expected,'ATTEMPT_SET')
 return {'original_operation_id':OLD,'original_records_sha256':dict(ORIGINAL_SHA)}

def load_recovery_qualified(base,state,operation,*,existing_admission_sha256=None):
 """Original validation calls, with only the final attempt-set rule replaced."""
 require(operation==NEW,'RECOVERY_OPERATION');op=base.publication.operation(operation)
 base.app.require_qualified_setup(state);base.publication.qualified_extension(state)
 base.app.require(importlib.metadata.version('cryptography')=='50.0.2','Qualified cryptography runtime required before hidden entry')
 raw=base.app.private_read(state/'merge-requests'/(op+'.json'));s=base.intent(base.strict_json(raw));require(s['operation_id']==op,'RECOVERY_OPERATION')
 q=base.strict_json(base.app.private_read(state/'merge-qualifications'/(op+'.json')))
 fields={'version','verdict','request_sha256','source_hashes','CONTROL_review','security_review','negative_controls','evidence','publication_request_sha256','publication_started_sha256','publication_complete_sha256','writer_hold_sha256','app_config_sha256'}
 base.app.require(type(q) is dict and set(q)==fields and type(q['version']) is int and q['version']==1 and q['verdict']=='ACCEPT_EXACT_ORDINARY_PUBLICATION_INTEGRATION_MERGE' and q['request_sha256']==digest(raw) and q['source_hashes']==base.source_hashes(),'Merge interface/source is not qualified')
 base.app.require(all(q[k]=='PASS' for k in ['CONTROL_review','security_review','negative_controls']) and type(q['evidence']) is list and q['evidence'] and all(type(x) is str and x for x in q['evidence']),'Independent merge qualification incomplete')
 cfg=base.app.private_read(state/'app.json');base.app.require(digest(cfg)==q['app_config_sha256'],'Approved App configuration changed');base.exact_app_config(base.strict_json(cfg))
 base.validate_ordinary_publication(state,s,q)
 hold_raw=base.app.private_read(state/'merge-holds'/(op+'.json'));base.app.require(digest(hold_raw)==q['writer_hold_sha256'],'Protected writer exclusion changed');hold=base.strict_json(hold_raw);base.writer_hold(s,hold)
 folder=base.app.private_directory(state/'merge-attempts'/str(s['pr_number']));original=original_no_put(base,state,s,folder,existing_admission_sha256)
 return s,q,hold,folder,original

def load_bundle(entry,base,adapter,operation,*,existing_admission_sha256=None):
 hashes=recovery_source_snapshot(entry);state=base.app.private_directory(base.app.STATE)
 s,q,hold,folder,original=load_recovery_qualified(base,state,operation,existing_admission_sha256=existing_admission_sha256)
 q_raw=base.app.private_read(state/'merge-qualifications'/(operation+'.json'));require(base.strict_json(q_raw)==q,'RECOVERY_QUALIFICATION')
 extra_raw=base.app.private_read(state/'merge-qualifications'/(operation+'.ref-fence.json'));extra=base.strict_json(extra_raw)
 fields={'schema','operation_id','repository','pr_number','request_sha256','base_qualification_sha256','source_hashes','proof_sha256','CONTROL_review','security_review','negative_controls','evidence','original_operation_id','original_records_sha256'}
 require(type(extra) is dict and set(extra)==fields and extra['schema']=='BARK_REF_FENCE_OWNER_RECOVERY_QUALIFICATION_V1','RECOVERY_QUALIFICATION')
 require(extra['operation_id']==operation and extra['repository']==base.app.REPO and extra['pr_number']==24 and extra['request_sha256']==q['request_sha256'] and extra['base_qualification_sha256']==digest(q_raw) and extra['source_hashes']==hashes,'RECOVERY_QUALIFICATION')
 require(extra['original_operation_id']==OLD and extra['original_records_sha256']==ORIGINAL_SHA and all(extra[k]=='PASS' for k in ['CONTROL_review','security_review','negative_controls']) and type(extra['evidence']) is list and extra['evidence'] and all(type(x) is str and x for x in extra['evidence']),'RECOVERY_QUALIFICATION')
 proof=base.app.private_read(state/'merge-requests'/(operation+'.ref-fence-proof.json'));adapter.proof(proof,extra['proof_sha256'],s)
 return {'state':state,'spec':s,'base_qualification':q,'hold':hold,'folder':folder,'original':original,'extra':extra,'extra_sha256':digest(extra_raw),'proof_raw':proof,'source_hashes':hashes}

def safe_failure(adapter,error,phase,client):
 code=getattr(error,'reason_class',None)
 if code not in REASONS:
  method=getattr(adapter,'failure_details',None);details=method(error) if callable(method) else {};code=details.get('reason_class') if type(details) is dict else None
 code=code if code in REASONS else 'UNCLASSIFIED_GUARD_OR_TRANSPORT'
 value=getattr(client,'last_phase',phase) if client is not None else phase
 return {'error_class':type(error).__name__,'reason_class':code,'last_phase':value if value in PHASES else phase,'http_status':getattr(client,'last_http_status',None) if client is not None else None}

def execute(entry,base,adapter,operation):
 phase='LOAD';bundle=load_bundle(entry,base,adapter,operation);s=bundle['spec'];phase='OWNER_ENTRY'
 require(sys.stdin.isatty() and sys.stdout.isatty(),'OWNER_TERMINAL')
 print(json.dumps({'operation_id':operation,'recovery_of':OLD,'pr_number':24,'head':s['head_sha'],'base':s['base_sha'],'tree':s['tree_sha'],'known_original_merge_PUTs':0,'V2_active':False},indent=2))
 require(input('Type MERGE PR24 to confirm this one reviewed recovery and retained writer hold: ')=='MERGE PR24','OWNER_PHRASE')
 require(bundle==load_bundle(entry,base,adapter,operation),'BUNDLE_DRIFT')
 admitted=False;client=None;password=None
 try:
  phase='ADMISSION';admission=base.canonical({'operation_id':operation,'original_operation_id':OLD,'original_records_sha256':ORIGINAL_SHA,'pr_number':24,'owner_phrase':'MERGE PR24','owner_authorized_merge_and_prospective_hold':True,'request_sha256':bundle['base_qualification']['request_sha256'],'source_hashes':bundle['source_hashes'],'extra_qualification_sha256':bundle['extra_sha256'],'ref_fence_proof_sha256':bundle['extra']['proof_sha256'],'admitted_utc':base.app.now(),'V2_active':False})+b'\n'
  base.app.private_create(bundle['folder']/(NEW+'.ADMITTED.json'),admission);admitted=True
  phase='AUTHENTICATION';password=base.app.hidden('Local App-key passphrase (hidden, not saved): ').encode();cfg=base.app.config(base.strict_json(base.app.private_read(bundle['state']/'app.json')));client=base.MergeClient(s);client.authenticate(cfg,base.app.private_read(bundle['state']/'credentials/app-key.pkcs8.pem'),password);password=None
  phase='POSTAUTH_BUNDLE';require(bundle==load_bundle(entry,base,adapter,operation,existing_admission_sha256=digest(admission)),'BUNDLE_DRIFT')
  def record(kind,value):base.app.private_create(bundle['folder']/(NEW+'.'+kind+'.json'),base.canonical(value)+b'\n')
  phase='MERGE_PREFLIGHT';result=adapter.merge_once(base,client,record,bundle['hold'],bundle['proof_raw'],bundle['extra']['proof_sha256'],owner_authorized=True);print(json.dumps(result,indent=2));return result
 except (Exception,KeyboardInterrupt) as error:
  facts={'operation_id':operation,'original_operation_id':OLD,**safe_failure(adapter,error,phase,client),'merge_put_attempted':bool(client.write_attempted) if client is not None else False,'automatic_retry_allowed':False,'credential_values_recorded':False,'V2_active':False}
  if admitted:
   try:base.app.private_create(bundle['folder']/(NEW+'.FAILURE.json'),base.canonical(facts)+b'\n')
   except (Exception,KeyboardInterrupt):print('Recovery failure receipt unavailable; preserve all records.',file=sys.stderr)
  print(json.dumps(facts),file=sys.stderr);raise
 finally:
  password=None
  if client is not None:client.token=None

def main():
 require(sys.flags.isolated and sys.flags.dont_write_bytecode,'SOURCE_MANIFEST');parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('command',choices=['merge']);parser.add_argument('operation_id',choices=[NEW]);args=parser.parse_args();entry,base,adapter=load_runtime();execute(entry,base,adapter,args.operation_id)
if __name__=='__main__':
 try:main()
 except (Exception,KeyboardInterrupt):print('CONTROL recovery stopped; preserve records and do not rerun.',file=sys.stderr);raise SystemExit(1)
