"""One owner-authorized CONTROL App merge of the accepted PR19 baseline.

Fixed repository, PR, head, base and method. No generic API, reviews, source
publication, ref deletion, releases or activation. An uncertain PUT is never
retried. Existing publication and credential interfaces remain unchanged.
"""
import argparse
import datetime
import hashlib
import json
from pathlib import Path
import re
import sys
import urllib.error
import urllib.request
import bark_control_app as app

PREFIX='/repos/cffbarkman-oss/BLOOM'
PR=19
HEAD='42401a20069c127773eeee896f30289d9263f1bb'
BASE='d9d282f871a105c2c7944383d1fc9d46ab89f05c'
TREE='7f6f72bdeed9e93012022262d2aac616815f257e'
BRANCH='workstreams/ps04-integration-2026-10-26'
HEAD_BRANCH='control/task-001-publication-recovery-20261102'
BOT='bark-control-cffbarkman-oss[bot]'
REVIEW=5738326006
ORIGINAL_OP='task-001-pr19-merge-20261102'
OP='task-001-pr19-merge-reconciled-20261102'
QUALIFICATION_FILE='QUALIFIED-PR19-RECONCILED-MERGE.json'
HOLD_FILE='PR19-WRITER-HOLD-RECONCILED.json'
PATH=PREFIX+'/pulls/19'
REF=PREFIX+'/git/ref/heads/'+BRANCH
REVIEWS=PATH+'/reviews?per_page=100'
CHECKS=PREFIX+'/commits/'+HEAD+'/check-runs?filter=all&per_page=100'
STATUS=PREFIX+'/commits/'+HEAD+'/status?per_page=100'
OPEN_PRS=PREFIX+'/pulls?state=open&per_page=100'
CHECK_IDS={125329872847,125329872094,125329871608,125329837534,125329837103,125329836886}
NAMES={'Static artifact integrity','Bark workflow contract and handoff','Bark accepted runtime contracts'}
PAYLOAD={'sha':HEAD,'merge_method':'merge',
 'commit_title':'Integrate accepted Bark V2 construction and Task 001 (PR #19)',
 'commit_message':'CONTROL-accepted exact head '+HEAD+'. Human review '+str(REVIEW)+'. Migration baseline only; V2 inactive. No release or historical task resumption.'}
LIMIT=8*1024*1024

def digest(raw):return hashlib.sha256(raw).hexdigest()
def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':')).encode()

class MergeClient:
    def __init__(self):
        self.auth=app.Client();self.token=None;self.write_attempted=False
        self.last_phase='NOT_AUTHENTICATED';self.last_http_status=None
        # All three approved required CI contexts are GitHub Actions check runs.
        # Legacy commit statuses have a separate ungranted permission and are
        # deliberately absent from the transport as well as the preflight.
        self.reads={PATH,REF,REVIEWS,CHECKS,OPEN_PRS,PREFIX+'/git/commits/'+HEAD}

    def authenticate(self,cfg,encrypted,password):
        outer=self
        class AuthOnly:
            def call(self,method,path,authorization,body=None):
                outer.last_phase={('GET','/app'):'AUTH_APP_IDENTITY',
                  ('GET',PREFIX+'/installation'):'AUTH_INSTALLATION_IDENTITY',
                  ('GET','/installation/repositories?per_page=100'):'AUTH_SELECTED_REPOSITORIES',
                  ('GET',PREFIX+'/git/ref/heads/main'):'AUTH_MAIN_READ'}.get((method,path),'AUTH_SELECTED_TOKEN')
                outer.last_http_status=None
                try:result=outer.auth.call(method,path,authorization,body)
                except app.BoundaryError as error:
                    # The fixed helper reports only an HTTP integer here. Never
                    # record its authorization argument, request or response.
                    match=re.search(r'\(HTTP ([0-9]{3})\)',str(error))
                    if match:outer.last_http_status=int(match[1])
                    raise
                if method=='POST':outer.token=result.get('token')
                return result
        result=app.verify_access(cfg,encrypted,password,AuthOnly())
        app.require(self.token,'No scoped installation token')
        return result

    def merged_commit(self,sha):
        app.require(isinstance(sha,str) and re.fullmatch('[0-9a-f]{40}',sha),'Invalid merge commit')
        self.reads.add(PREFIX+'/git/commits/'+sha)

    def call(self,method,path,body=None):
        app.require(self.token,'Authenticate with the scoped CONTROL App first')
        write=method=='PUT' and path==PATH+'/merge' and body==PAYLOAD
        app.require((method=='GET' and path in self.reads and body is None) or write,'Outside exact PR19 merge surface')
        self.last_phase=({PATH:'READ_PR',REF:'READ_TARGET_REF',REVIEWS:'READ_REVIEWS',
          CHECKS:'READ_REQUIRED_CHECK_RUNS',OPEN_PRS:'READ_AUTO_MERGE_ROUTES',
          PREFIX+'/git/commits/'+HEAD:'READ_ACCEPTED_TREE'}.get(path,'READ_MERGE_COMMIT')
          if method=='GET' else 'MERGE_PUT')
        self.last_http_status=None
        if write:
            app.require(not self.write_attempted,'PUT already attempted; reconcile, never retry')
            self.write_attempted=True
        request=urllib.request.Request('https://api.github.com'+path,method=method,
          data=canonical(body) if body is not None else None,
          headers={'Authorization':'Bearer '+self.token,'Accept':'application/vnd.github+json',
            'Content-Type':'application/json','X-GitHub-Api-Version':'2026-03-10'})
        try:
            with self.auth.opener.open(request,timeout=30) as response:
                app.require('rel="next"' not in response.headers.get('Link',''),'Incomplete pagination; no merge qualification')
                raw=response.read(LIMIT+1);app.require(len(raw)<=LIMIT,'Oversized response')
        except urllib.error.HTTPError as error:
            self.last_http_status=error.code
            raise app.BoundaryError('PR19 API stopped (HTTP '+str(error.code)+'); preserve and reconcile, never retry PUT') from None
        return json.loads(raw)

def pr_identity(p,*,merged=False):
    app.require(p.get('number')==PR and p.get('user',{}).get('login')==BOT,'Wrong PR identity')
    app.require(p.get('head',{}).get('sha')==HEAD and p['head'].get('ref')==HEAD_BRANCH,'Head changed')
    app.require(p.get('base',{}).get('ref')==BRANCH,'Wrong integration target')
    for key in ['head','base']:
        repo=p[key].get('repo') or {}
        app.require(repo.get('id')==app.REPO_ID and repo.get('full_name')==app.REPO,'Repository substitution')
    app.require(p.get('merged') is merged and p.get('draft') is False,'Unexpected draft/merged state')
    if not merged:
        app.require(p['base'].get('sha')==BASE,'Base changed; new integration qualification required')
        app.require(p.get('state')=='open' and p.get('mergeable') is True and p.get('mergeable_state')=='clean','GitHub merge conditions are not clean')

def preflight(client):
    p=client.call('GET',PATH);pr_identity(p)
    app.require(client.call('GET',REF).get('object',{}).get('sha')==BASE,'Target ref changed')
    head=client.call('GET',PREFIX+'/git/commits/'+HEAD)
    app.require(head.get('sha')==HEAD and head.get('tree',{}).get('sha')==TREE,'Accepted tree changed')
    reviews=client.call('GET',REVIEWS)
    app.require(isinstance(reviews,list),'Invalid reviews')
    latest={}
    for r in sorted(reviews,key=lambda x:x['id']):
        if r.get('state') not in {'PENDING','COMMENTED'}:latest[r['user']['login']]=r
    r=latest.get('cffbarkman-oss',{})
    app.require(r.get('id')==REVIEW and r.get('state')=='APPROVED' and r.get('commit_id')==HEAD and
                r.get('user',{}).get('id')==312189392,'Exact independent human approval missing')
    app.require(not any(r.get('state')=='CHANGES_REQUESTED' for r in latest.values()),'Unresolved requested changes')
    checks=client.call('GET',CHECKS);rows=checks.get('check_runs')
    app.require(isinstance(rows,list) and checks.get('total_count')==len(rows)==6,'Incomplete or changed check inventory')
    app.require({r.get('id') for r in rows}==CHECK_IDS and {r.get('name') for r in rows}==NAMES,'Check identity changed')
    app.require(all(r.get('head_sha')==HEAD and r.get('status')=='completed' and r.get('conclusion')=='success' and
                    r.get('app',{}).get('slug')=='github-actions' for r in rows),'Required exact-head CI is not successful')
    open_prs=client.call('GET',OPEN_PRS)
    app.require(isinstance(open_prs,list) and all(p.get('auto_merge') is None for p in open_prs
      if p.get('base',{}).get('ref')==BRANCH),'A competing auto-merge route is active')
    # Last read catches changed identity/base/readiness after inspecting reviews.
    pr_identity(client.call('GET',PATH))
    return {'PR':PR,'head':HEAD,'base':BASE,'tree':TREE,'review_id':REVIEW,'checks_passed':6,
      'merge_method':'merge','GitHub_mergeable_state':'clean','V2_active':False}

def writer_hold(value,now=None):
    """A trusted-owner exclusion, explicitly not a GitHub base CAS.

    Expiry prevents stale admission. It never releases writers: after STARTED,
    the owner hold lasts until explicit post-readback/reconciliation release.
    """
    now=datetime.datetime.now(datetime.timezone.utc) if now is None else now
    app.require(value.get('operation_id')==OP and value.get('repository')==app.REPO and
      value.get('branch')==BRANCH and value.get('base')==BASE and value.get('head')==HEAD,
      'Writer exclusion has the wrong operation or source')
    app.require(value.get('owner_confirmation',{}).get('status')=='CONFIRMED_BY_HUMAN_OWNER' and
      value['owner_confirmation'].get('source') and value['owner_confirmation'].get('exact_text'),
      'Current owner confirmation of held writers is missing')
    start=datetime.datetime.fromisoformat(value['valid_from'])
    expiry=datetime.datetime.fromisoformat(value['admission_expires'])
    app.require(start.tzinfo is not None and expiry.tzinfo is not None and start<=now<expiry,
      'Writer exclusion admission window is stale')
    app.require(value.get('trust_model')=='TRUSTED_OWNER_WRITER_EXCLUSION_NOT_SERVER_ATOMICITY' and
      value.get('release_rule')=='EXPLICIT_OPERATOR_RELEASE_AFTER_POSTMERGE_OR_RECONCILIATION',
      'Writer exclusion must survive uncertain effects and not claim atomicity')
    rows=value.get('known_writer_routes')
    app.require(isinstance(rows,list) and rows and not value.get('unresolved_routes'),
      'Known alternate writers remain unresolved')
    app.require(all(isinstance(r,dict) and r.get('route') and r.get('held') is True and
      r.get('evidence') and r.get('qualification') for r in rows),'Incomplete writer-hold evidence')
    return {'writer_exclusion_sha256':digest(canonical(value)),
      'trust_model':value['trust_model'],'owner_confirmed':True,'server_base_CAS':False,
      'release_rule':value['release_rule']}

def merge_once(client,record,hold):
    exclusion=writer_hold(hold)
    before=preflight(client)
    writer_hold(hold)
    # The durable owner-intent marker must exist before any mutation. A failure
    # to persist it aborts the PUT; a later failure never triggers a second PUT.
    record('STARTED',{'operation_id':OP,'owner_authorized_merge':True,**before,**exclusion,
      'merge_source_sha256':digest(Path(__file__).read_bytes()),'helper_sha256':digest(Path(app.__file__).read_bytes())})
    result=client.call('PUT',PATH+'/merge',PAYLOAD)
    record('PUT-RESULT',result)
    app.require(result.get('merged') is True,'Merge was not confirmed; reconcile')
    sha=result.get('sha');client.merged_commit(sha)
    commit=client.call('GET',PREFIX+'/git/commits/'+sha)
    app.require(commit.get('sha')==sha and commit.get('tree',{}).get('sha')==TREE,'Merged tree differs from accepted candidate')
    app.require([p.get('sha') for p in commit.get('parents',[])]==[BASE,HEAD],'Merged parent history differs; preserve and reconcile')
    p=client.call('GET',PATH);pr_identity(p,merged=True)
    app.require(p.get('state')=='closed' and p.get('merge_commit_sha')==sha and
                p.get('merged_by',{}).get('login')==BOT,'Merged PR attribution/readback mismatch')
    app.require(client.call('GET',REF).get('object',{}).get('sha')==sha,'Target advanced after merge; reconcile')
    result={'operation_id':OP,'verdict':'PASS_PR19_MERGED_EXACT_TREE_AND_PARENTS',
      'PR':'https://github.com/cffbarkman-oss/BLOOM/pull/19','head':HEAD,'previous_base':BASE,
      'merge_commit':sha,'tree':TREE,'human_review':REVIEW,'merge_put_attempts':1,
      'post_merge_CI':'PENDING_ACTUAL_MERGED_HEAD_CHECKS','task_status':'PR / CI',
      'released':False,'V2_active':False,'limits':'Git/PR readback only. Required merged-head CI and task-state verification still pending. No automatic feature resumption or rollback.'}
    result['writer_exclusion']=exclusion
    record('COMPLETE',result)
    return result

def qualified(state):
    raw=app.private_read(state/QUALIFICATION_FILE);q=json.loads(raw)
    app.require(q.get('verdict')=='ACCEPT_EXACT_PR19_MERGE_INTERFACE' and
      q.get('merge_source_sha256')==digest(Path(__file__).read_bytes()) and
      q.get('helper_sha256')==digest(Path(app.__file__).read_bytes()),'Merge interface is not independently qualified')
    app.require(q.get('launcher_sha256')==digest(Path(__file__).with_name('bark_control_merge_pr19_reconciled.py').read_bytes()),
      'Reconciled launcher changed since qualification')
    app.require(q.get('head')==HEAD and q.get('base')==BASE and q.get('tree')==TREE and
      q.get('review_id')==REVIEW and q.get('negative_controls')=='PASS' and
      q.get('specialist_review')=='PASS' and q.get('CONTROL_review')=='PASS','Exact merge acceptance is incomplete')
    raw=app.private_read(state/'merges'/(ORIGINAL_OP+'.RECONCILED-PREFLIGHT-STOP.json'))
    app.require(q.get('original_stop_reconciliation_sha256')==digest(raw),'Original stop reconciliation changed')
    original=json.loads(raw)
    app.require(original.get('original_operation')==ORIGINAL_OP and
      original.get('verdict')=='VERIFIED_NO_REPOSITORY_MERGE_ATTEMPT_BEFORE_START_MARKER',
      'Original repository effects are unresolved')
    raw=app.private_read(state/HOLD_FILE)
    app.require(q.get('writer_hold_sha256')==digest(raw),'Protected owner writer-hold binding changed')
    writer_hold(json.loads(raw))
    return q

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('command',choices=['merge']);args=parser.parse_args()
    state=app.private_directory(app.STATE);app.require_qualified_setup(state);qualified(state)
    folder=app.private_directory(state/'merges')
    app.require(not any(folder.glob(OP+'.*.json')),'Merge operation already has records; preserve and reconcile')
    app.require(sys.stdin.isatty() and sys.stdout.isatty(),'Owner Terminal required')
    print(json.dumps({'PR':PR,'head':HEAD,'base_branch':BRANCH,'base':BASE,'tree':TREE,
      'method':'merge','review_id':REVIEW,'production_release':False,'V2_active':False},indent=2))
    phrase='MERGE PR19'
    app.require(input('Type '+phrase+' to continue: ')==phrase,'Owner did not authorize this action')
    q=qualified(state)
    client=None;admitted=False
    try:
        app.private_create(folder/(OP+'.ADMITTED.json'),canonical({'operation_id':OP,
          'original_operation':ORIGINAL_OP,'owner_authorized_merge':True,'head':HEAD,'base':BASE,
          'merge_source_sha256':digest(Path(__file__).read_bytes()),'admitted_utc':app.now(),
          'merge_attempted':False,'V2_active':False})+b'\n')
        admitted=True
        password=app.hidden('Local App-key passphrase (hidden, not saved): ').encode()
        cfg=app.config(json.loads(app.private_read(state/'app.json')));client=MergeClient()
        client.authenticate(cfg,app.private_read(state/'credentials/app-key.pkcs8.pem'),password)
        del password
        def record(kind,value):app.private_create(folder/(OP+'.'+kind+'.json'),canonical(value)+b'\n')
        qualified(state)
        raw=app.private_read(state/HOLD_FILE)
        app.require(q['writer_hold_sha256']==digest(raw),'Hold changed before merge')
        hold=json.loads(raw)
        result=merge_once(client,record,hold)
        print(json.dumps(result,indent=2))
    except (Exception,KeyboardInterrupt) as error:
        if admitted:
            facts={'operation_id':OP,'error_class':type(error).__name__,
              'last_phase':client.last_phase if client else 'HIDDEN_ENTRY_OR_LOCAL_CONFIG',
              'http_status':client.last_http_status if client else None,
              'merge_put_attempted':client.write_attempted if client else False,
              'automatic_retry_allowed':False,'credential_values_recorded':False,'V2_active':False}
            try:app.private_create(folder/(OP+'.FAILURE.json'),canonical(facts)+b'\n')
            except Exception:print('Failure receipt could not be saved; preserve ADMITTED/STARTED records.',file=sys.stderr)
            print(json.dumps(facts),file=sys.stderr)
        raise
    finally:
        if client:client.token=None

if __name__=='__main__':
    try:main()
    except (Exception,KeyboardInterrupt) as error:
        print('CONTROL PR19 merge stopped: '+type(error).__name__+'. Preserve operation records and reconcile; do not rerun. No credential contents printed.',file=sys.stderr)
        raise SystemExit(1)
