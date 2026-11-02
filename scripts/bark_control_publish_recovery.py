"""Owner-operated, reviewed recovery from one preserved App commit; no replay."""
import argparse
import base64
import json
from pathlib import Path
import sys
import time

import bark_control_publish as pub

def verify_original(data,record,client):
    """Reconcile only reads before reusing an accepted, existing intermediate commit."""
    original=pub.plan(data);p=client.data
    pub.app.require(original['parent_branch']==p['parent_branch'] and original['parent_sha']==p['parent_sha'] and
                    original['base_branch']==p['base_branch'] and original['base_sha']==p['base_sha'],
                    'Recovery source/destination differs from original intent')
    commit=record['existing_commit'];tree=record['existing_tree']
    pub.app.require(pub.sha(commit) and pub.sha(tree),'Invalid preserved commit/tree')
    old_ref=pub.branch_path(original['head_branch'])
    old_prs=pub.PublicationClient(original).pr_list_path()
    client.reads.update({old_ref,old_prs});client.optional.add(old_ref)
    pub.app.require(client.call('GET',old_ref) is None and client.call('GET',old_prs)==[],
                    'Original ref/PR has an unresolved effect; do not duplicate it')
    client.allow_object_read('commits',commit)
    authored=client.call('GET',pub.commit_identity_path(commit))
    pub.app.require(authored.get('sha')==commit,'Preserved commit identity mismatch')
    attribution=pub.verify_app_commit_identity(authored,client.app_slug)
    pub.app.require(authored.get('commit',{}).get('tree',{}).get('sha')==tree and
                    [x['sha'] for x in authored.get('parents',[])]==[original['parent_sha']] and
                    authored.get('commit',{}).get('message')==original['message'],
                    'Preserved commit is not the exact original intent')
    parent=client.call('GET',pub.PREFIX+'/git/commits/'+original['parent_sha'])
    old_tree=parent['tree']['sha'];client.allow_object_read('git/trees',old_tree)
    expected=pub.leaf_tree(client.call('GET',pub.PREFIX+'/git/trees/'+old_tree+'?recursive=1'))
    for row in original['files']:
        before=expected.get(row['path'])
        pub.app.require((before['sha'] if before else None)==row['before_sha'],'Original preimage differs')
        if row['content_base64'] is None:expected.pop(row['path'])
        else:
            raw=base64.b64decode(row['content_base64'],validate=True);s=pub.blob(raw)
            client.allow_object_read('git/blobs',s);actual=client.call('GET',pub.PREFIX+'/git/blobs/'+s)
            pub.app.require(actual.get('sha')==s and actual.get('encoding')=='base64' and
                            ''.join(actual.get('content','').split())==row['content_base64'],
                            'Original published blob differs from accepted bytes')
            expected[row['path']]={'mode':row['mode'],'type':'blob','sha':s}
    pub.validate_projected_paths(expected);client.allow_object_read('git/trees',tree)
    pub.app.require(pub.leaf_tree(client.call('GET',pub.PREFIX+'/git/trees/'+tree+'?recursive=1'))==expected,
                    'Preserved full tree differs from original accepted bundle')
    return {'existing_commit':commit,'existing_tree':tree,'attribution':attribution,'original_blobs_verified':len(original['files'])}

def load_recovery(state,op):
    pub.qualified_extension(state)
    qualified=json.loads(pub.app.private_read(state/'QUALIFIED-PUBLISHER.json'))
    pub.app.require(qualified.get('recovery_sha256')==pub.digest(Path(__file__).read_bytes()),'Recovery code is not independently qualified')
    raw=pub.app.private_read(state/'recovery'/(op+'.json'),limit=pub.LIMIT)
    r=json.loads(raw)
    required={'version','operation_id','status','original_operation_id','original_request_sha256','original_marker_sha256',
              'original_publisher_sha256','original_journal_sha256','existing_commit','existing_tree','repair_request_sha256'}
    pub.app.require(set(r)==required and r['version']==1 and r['operation_id']==op and
                    r['status']=='ACCEPTED_RECOVERY_NO_ORIGINAL_OBJECT_REPLAY','Unaccepted recovery intent')
    old=pub.operation(r['original_operation_id']);pub.app.require(old!=op,'Recovery must preserve the original operation')
    original_raw=pub.app.private_read(state/'requests'/(old+'.json'),limit=pub.BUNDLE_LIMIT*2)
    pub.app.require(pub.digest(original_raw)==r['original_request_sha256'],'Original request changed')
    original=pub.plan(json.loads(original_raw));pub.app.require(original['operation_id']==old,'Original request/operation mismatch');pub.acceptance(state,original)
    marker_raw=pub.app.private_read(state/'publications'/(old+'.STARTED.json'))
    pub.app.require(pub.digest(marker_raw)==r['original_marker_sha256'],'Original start marker changed')
    marker=json.loads(marker_raw)
    pub.app.require(marker.get('operation_id')==old and marker.get('scope')=='DRAFT_PUBLICATION_ONLY' and
                    marker.get('request_sha256')==r['original_request_sha256'] and
                    marker.get('publisher_sha256')==r['original_publisher_sha256'] and
                    marker.get('helper_sha256')==pub.digest(Path(pub.app.__file__).read_bytes()) and
                    marker.get('handoff_sha256')==pub.digest(Path(pub.handoff.__file__).read_bytes()),'Original code/intent binding changed')
    archived=pub.app.private_read(state/'recovery'/(op+'.original-publisher.py'))
    pub.app.require(pub.digest(archived)==r['original_publisher_sha256'],'Original publisher preservation differs')
    journals=r['original_journal_sha256'];count=len(original['files'])
    expected_names=[old+'.'+str(i).zfill(4)+'.json' for i in range(1,count+3)]
    pub.app.require(isinstance(journals,dict) and sorted(journals)==expected_names,'Original journal set differs')
    actual_names={p.name for p in (state/'publications').glob(old+'.[0-9][0-9][0-9][0-9].json')}
    pub.app.require(actual_names==set(expected_names),'Unexpected original effect was not reconciled')
    for index,name in enumerate(expected_names):
        b=pub.app.private_read(state/'publications'/name);pub.app.require(pub.digest(b)==journals[name],'Original journal changed')
        effect=json.loads(b)
        if index<count:
            row=original['files'][index]
            pub.app.require(row['content_base64'] is not None and effect.get('effect')=='blob' and
                            effect.get('path')==row['path'] and effect.get('sha')==pub.blob(base64.b64decode(row['content_base64'])),
                            'Unexpected original blob effect')
        elif index==count:pub.app.require(effect.get('effect')=='tree' and effect.get('sha')==r['existing_tree'],'Unexpected original tree effect')
        else:pub.app.require(effect.get('effect')=='commit' and effect.get('sha')==r['existing_commit'],'Unexpected original commit effect')
    pub.app.require(not (state/'publications'/(old+'.COMPLETE.json')).exists(),'Original operation completed; do not duplicate')
    repair_raw=pub.app.private_read(state/'requests'/(op+'.json'),limit=pub.BUNDLE_LIMIT*2)
    pub.app.require(pub.digest(repair_raw)==r['repair_request_sha256'],'Recovery request changed')
    repair=pub.plan(json.loads(repair_raw));pub.app.require(repair['operation_id']==op,'Recovery operation mismatch');accepted=pub.acceptance(state,repair)
    pub.app.require(accepted.get('recovery_required') is True and accepted.get('source_parent_sha')==r['existing_commit'],
                    'Accepted repair does not bind the preserved source commit')
    return r,original,repair,raw,repair_raw

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('command',choices=['finalize','reconcile']);parser.add_argument('operation_id');args=parser.parse_args()
    op=pub.operation(args.operation_id);state=pub.app.private_directory(pub.app.STATE);pub.app.require_qualified_setup(state)
    r,original,repair,recovery_raw,request_raw=load_recovery(state,op)
    folder=pub.app.private_directory(state/'publications');marker=folder/(op+'.STARTED.json')
    if args.command=='finalize':pub.app.require(not marker.exists(),'Recovery already started; use read-only reconcile')
    else:
        started=json.loads(pub.app.private_read(marker))
        pub.app.require(started.get('recovery_sha256')==pub.digest(Path(__file__).read_bytes()) and
                        started.get('publisher_sha256')==pub.digest(Path(pub.__file__).read_bytes()) and
                        started.get('request_sha256')==pub.digest(request_raw) and started.get('recovery_record_sha256')==pub.digest(recovery_raw),
                        'Recovery intent/code changed since start')
    pub.app.require(sys.stdin.isatty() and sys.stdout.isatty(),'Owner-operated Terminal required')
    print(json.dumps({'operation_id':op,'command':args.command,'reuse_commit':r['existing_commit'],'new_repair_files':len(repair['files']),
                      'original_blob_writes_replayed':False,'new_branch':repair['head_branch'],'merge_allowed':False,'reviews_allowed':False},indent=2))
    pub.app.require(input('Type '+args.command.upper()+' to continue: ')==args.command.upper(),'Recovery not authorized')
    password=pub.app.hidden('Local App-key passphrase (hidden, not saved): ').encode()
    cfg=pub.app.config(json.loads(pub.app.private_read(state/'app.json')))
    client=pub.PublicationClient(repair);client.app_slug=cfg['slug'];client.authenticate(cfg,pub.app.private_read(state/'credentials/app-key.pkcs8.pem'),password)
    verified=verify_original(original,r,client)
    if args.command=='reconcile':
        branch=client.call('GET',pub.branch_path(repair['head_branch']));prs=client.call('GET',client.pr_list_path())
        result={'operation_id':op,'branch_sha':branch.get('object',{}).get('sha') if branch else None,
                'pull_requests':[{'number':x.get('number'),'author':x.get('user',{}).get('login'),'head_sha':x.get('head',{}).get('sha'),'draft':x.get('draft'),'state':x.get('state')} for x in prs],
                'writes_attempted':False,'automatic_retry_allowed':False}
        pub.app.private_create(folder/(op+'.RECONCILED-'+str(time.time_ns())+'.json'),pub.canonical(result)+b'\n');print(json.dumps(result,indent=2));return
    pub.app.private_create(marker,pub.canonical({'utc':pub.app.now(),'operation_id':op,'request_sha256':pub.digest(request_raw),
        'recovery_record_sha256':pub.digest(recovery_raw),'publisher_sha256':pub.digest(Path(pub.__file__).read_bytes()),
        'recovery_sha256':pub.digest(Path(__file__).read_bytes()),'scope':'REVIEWED_EXISTING_COMMIT_PLUS_REPAIR_ONLY'})+b'\n')
    sequence=0
    def log(kind,facts):
        nonlocal sequence
        sequence+=1;pub.app.private_create(folder/(op+'.'+str(sequence).zfill(4)+'.json'),pub.canonical({'utc':pub.app.now(),'effect':kind,**facts})+b'\n')
    result=pub.publish(repair,client,log,verified_source_parent=verified['existing_commit'])
    result.update(original_operation_id=original['operation_id'],original_commit_reused=True,original_blob_writes_replayed=False)
    pub.app.private_create(folder/(op+'.COMPLETE.json'),pub.canonical(result)+b'\n');print(json.dumps(result,indent=2))

if __name__=='__main__':
    try:main()
    except (Exception,KeyboardInterrupt) as error:
        print('CONTROL recovery stopped: '+type(error).__name__+'. Preserve all original and recovery records; no automatic retry or credential contents printed.',file=sys.stderr)
        raise SystemExit(1)
