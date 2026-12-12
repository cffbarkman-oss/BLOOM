import copy
import datetime
import io
import tempfile
import urllib.error
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import bark_control_merge_pr19 as m
import bark_control_app as app

def hold():
    now=datetime.datetime.now(datetime.timezone.utc)
    return {"operation_id":m.OP,"repository":app.REPO,"branch":m.BRANCH,"head":m.HEAD,"base":m.BASE,
      "valid_from":(now-datetime.timedelta(minutes=1)).isoformat(),"admission_expires":(now+datetime.timedelta(minutes=30)).isoformat(),
      "owner_confirmation":{"status":"CONFIRMED_BY_HUMAN_OWNER","source":"synthetic fixture only","exact_text":"dummy held"},
      "trust_model":"TRUSTED_OWNER_WRITER_EXCLUSION_NOT_SERVER_ATOMICITY",
      "release_rule":"EXPLICIT_OPERATOR_RELEASE_AFTER_POSTMERGE_OR_RECONCILIATION",
      "known_writer_routes":[{"route":"dummy","held":True,"evidence":"synthetic only","qualification":"not a live hold"}],"unresolved_routes":[]}

def run_merge(c,record):return m.merge_once(c,record,hold())

def pr():
    repo={'id':app.REPO_ID,'full_name':app.REPO}
    return {'number':19,'user':{'login':m.BOT},'head':{'sha':m.HEAD,'ref':m.HEAD_BRANCH,'repo':repo},
      'base':{'sha':m.BASE,'ref':m.BRANCH,'repo':repo},'merged':False,'draft':False,
      'state':'open','mergeable':True,'mergeable_state':'clean'}

class Fake:
    def __init__(self):
        self.p=pr();self.ref=m.BASE;self.calls=[];self.change=None;self.posts=0
        self.reviews=[{'id':m.REVIEW,'state':'APPROVED','commit_id':m.HEAD,
          'user':{'login':'cffbarkman-oss','id':312189392}}]
        names=sorted(m.NAMES)*2
        self.checks={'total_count':6,'check_runs':[{'id':id,'name':name,
          'head_sha':m.HEAD,'status':'completed','conclusion':'success','app':{'slug':'github-actions'}}
          for id,name in zip(sorted(m.CHECK_IDS),names)]}
        self.status={'total_count':0,'statuses':[]}
        self.commit={'sha':'e'*40,'tree':{'sha':m.TREE},'parents':[{'sha':m.BASE},{'sha':m.HEAD}]}
    def merged_commit(self,sha):self.registered=sha
    def call(self,method,path,body=None):
        self.calls.append((method,path,body))
        if method=='GET' and path==m.PATH:r=self.p
        elif method=='GET' and path==m.REF:r={'object':{'sha':self.ref}}
        elif method=='GET' and path==m.REVIEWS:r=self.reviews
        elif method=='GET' and path==m.CHECKS:r=self.checks
        elif method=='GET' and path==m.STATUS:r=self.status
        elif method=='GET' and path==m.OPEN_PRS:r=[self.p]
        elif method=='GET' and path==m.PREFIX+'/git/commits/'+m.HEAD:r={'sha':m.HEAD,'tree':{'sha':m.TREE}}
        elif method=='PUT' and path==m.PATH+'/merge':
            assert body==m.PAYLOAD
            self.posts+=1;self.ref=self.commit['sha'];self.p.update(merged=True,state='closed',merge_commit_sha=self.ref,merged_by={'login':m.BOT})
            r={'merged':True,'sha':self.ref,'message':'Pull Request successfully merged'}
        elif method=='GET' and path==m.PREFIX+'/git/commits/'+'e'*40:r=self.commit
        else:raise AssertionError((method,path))
        result=copy.deepcopy(r)
        return self.change(method,path,result) if self.change else result

class MergeTests(unittest.TestCase):
    def test_http_failure_records_only_safe_phase_and_status(self):
        c=m.MergeClient();c.token='DUMMY_SECRET_MUST_NOT_BE_RECORDED'
        error=urllib.error.HTTPError('https://api.github.com'+m.CHECKS,403,'Forbidden',{},None)
        with patch.object(c.auth.opener,'open',side_effect=error):
            with self.assertRaises(app.BoundaryError):c.call('GET',m.CHECKS)
        self.assertEqual(c.last_phase,'READ_REQUIRED_CHECK_RUNS');self.assertEqual(c.last_http_status,403)
        self.assertFalse(c.write_attempted)

    def test_authenticated_preflight_stop_is_durable_one_shot_without_secret_leak(self):
        class TTY(io.StringIO):
            def isatty(self):return True
        with tempfile.TemporaryDirectory() as temp:
            state=Path(temp).resolve();(state/'merges').mkdir(mode=0o700)
            h=hold();hraw=json.dumps(h).encode();out=TTY();err=TTY()
            def read(path):
                if path.name==m.HOLD_FILE:return hraw
                if path.name=='app.json':return b'{}'
                if path.name=='app-key.pkcs8.pem':return b'DUMMY_ENCRYPTED_KEY'
                raise AssertionError('Unexpected private read')
            def authenticate(c,*args):c.token='DUMMY_SECRET_MUST_NOT_BE_RECORDED'
            error=urllib.error.HTTPError('https://api.github.com'+m.CHECKS,403,'Forbidden',{},None)
            with patch.object(app,'STATE',state),patch.object(app,'require_qualified_setup'),\
              patch.object(m,'qualified',return_value={'writer_hold_sha256':m.digest(hraw)}),\
              patch.object(app,'private_read',side_effect=read),patch.object(app,'config',return_value={}),\
              patch.object(app,'hidden',return_value='DUMMY_PASSPHRASE_MUST_NOT_BE_RECORDED') as hidden,\
              patch.object(m.MergeClient,'authenticate',authenticate),\
              patch.object(m,'preflight',side_effect=lambda c:c.call('GET',m.CHECKS)),\
              patch('urllib.request.OpenerDirector.open',side_effect=error),\
              patch('builtins.input',return_value='MERGE PR19'),patch.object(sys,'argv',['merge','merge']),\
              patch.object(sys,'stdin',TTY()),patch.object(sys,'stdout',out),patch.object(sys,'stderr',err):
                with self.assertRaises(app.BoundaryError):m.main()
                self.assertEqual(hidden.call_count,1)
                with self.assertRaises(app.BoundaryError):m.main()
                self.assertEqual(hidden.call_count,1)
            failure=json.loads((state/'merges'/(m.OP+'.FAILURE.json')).read_text())
            self.assertEqual(failure['last_phase'],'READ_REQUIRED_CHECK_RUNS');self.assertEqual(failure['http_status'],403)
            self.assertFalse(failure['merge_put_attempted']);self.assertFalse(failure['credential_values_recorded'])
            self.assertTrue((state/'merges'/(m.OP+'.ADMITTED.json')).is_file())
            self.assertFalse((state/'merges'/(m.OP+'.STARTED.json')).exists())
            combined=out.getvalue()+err.getvalue()+''.join(p.read_text() for p in (state/'merges').iterdir())
            self.assertNotIn('DUMMY_SECRET',combined);self.assertNotIn('DUMMY_PASSPHRASE',combined)

    def test_no_merge_without_current_owner_writer_exclusion(self):
        values=[]
        for key,value in [('base','a'*40),('head','a'*40),('trust_model','server atomic'),
          ('release_rule','automatic'),('owner_confirmation',{}),('known_writer_routes',[]),
          ('unresolved_routes',['unknown']),('admission_expires','2000-01-01T00:00:00+00:00')]:
            row=hold();row[key]=value;values.append(row)
        row=hold();row['known_writer_routes'][0]['held']=False;values.append(row)
        for value in values:
            c=Fake()
            with self.subTest(value=value),self.assertRaises((app.BoundaryError,ValueError)):
                m.merge_once(c,lambda *a:None,value)
            self.assertEqual(c.calls,[])

    def test_writer_exclusion_never_claims_server_atomicity_or_auto_release(self):
        result=m.writer_hold(hold())
        self.assertFalse(result['server_base_CAS'])
        self.assertEqual(result['release_rule'],'EXPLICIT_OPERATOR_RELEASE_AFTER_POSTMERGE_OR_RECONCILIATION')

    def test_competing_auto_merge_blocks_before_put(self):
        c=Fake()
        c.change=lambda method,path,r:([{**pr(),'auto_merge':{'enabled_by':{'login':'owner'}}}] if path==m.OPEN_PRS else r)
        with self.assertRaises(app.BoundaryError):run_merge(c,lambda *a:None)
        self.assertEqual(c.posts,0)

    def test_base_race_is_postcondition_detection_not_server_atomicity(self):
        c=Fake();records=[]
        def record(kind,row):
            records.append(kind)
            if kind=='STARTED':c.commit['parents'][0]['sha']='a'*40
        with self.assertRaises(app.BoundaryError):run_merge(c,record)
        self.assertEqual(c.posts,1);self.assertNotIn('COMPLETE',records)
        # This intentional residual-race fixture explains the mandatory trusted
        # owner exclusion. Postconditions are never presented as a CAS fence.

    def test_exact_owner_approved_merge_has_one_put_and_verified_readback(self):
        c=Fake();records=[];r=run_merge(c,lambda kind,row:records.append((kind,row)))
        self.assertEqual([x[0] for x in records],['STARTED','PUT-RESULT','COMPLETE'])
        self.assertEqual(c.posts,1);self.assertEqual(r['tree'],m.TREE)
        self.assertEqual(r['post_merge_CI'],'PENDING_ACTUAL_MERGED_HEAD_CHECKS')
        self.assertFalse(r['V2_active']);self.assertEqual(r['task_status'],'PR / CI')

    def test_no_put_without_durable_intent(self):
        c=Fake()
        with self.assertRaises(OSError):run_merge(c,lambda *a:(_ for _ in ()).throw(OSError('fsync')))
        self.assertEqual(c.posts,0)

    def test_wrong_head_base_repository_author_state_or_branch_never_mutates(self):
        cases=[lambda p:p['head'].update(sha='a'*40),lambda p:p['base'].update(sha='b'*40),
          lambda p:p['head']['repo'].update(full_name='other/repo'),lambda p:p['user'].update(login='owner'),
          lambda p:p.update(draft=True),lambda p:p.update(merged=True),lambda p:p.update(mergeable=None),
          lambda p:p.update(mergeable_state='behind'),lambda p:p['base'].update(ref='main')]
        for change in cases:
            c=Fake();change(c.p)
            with self.subTest(change=change),self.assertRaises(app.BoundaryError):run_merge(c,lambda *a:None)
            self.assertEqual(c.posts,0)

    def test_changed_target_ref_or_accepted_tree_is_rejected(self):
        for path in [m.REF,m.PREFIX+'/git/commits/'+m.HEAD]:
            c=Fake()
            c.change=lambda method,p,r:({'object':{'sha':'a'*40}} if p==m.REF else {'sha':m.HEAD,'tree':{'sha':'b'*40}}) if p==path else r
            with self.assertRaises(app.BoundaryError):m.preflight(c)
            self.assertEqual(c.posts,0)

    def test_stale_wrong_missing_or_dismissed_owner_approval_is_rejected(self):
        for change in [lambda r:r.update(commit_id='a'*40),lambda r:r.update(state='DISMISSED'),
          lambda r:r.update(id=m.REVIEW+1),lambda r:r['user'].update(id=1)]:
            c=Fake();change(c.reviews[0])
            with self.assertRaises(app.BoundaryError):m.preflight(c)
        c=Fake();c.reviews=[]
        with self.assertRaises(app.BoundaryError):m.preflight(c)

    def test_later_changes_request_blocks_even_if_owner_approved(self):
        c=Fake();c.reviews.append({'id':m.REVIEW+1,'state':'CHANGES_REQUESTED','commit_id':m.HEAD,'user':{'login':'reviewer'}})
        with self.assertRaises(app.BoundaryError):m.preflight(c)

    def test_pending_failed_spoofed_missing_additional_or_stale_check_blocks(self):
        cases=[lambda c:c['check_runs'][0].update(conclusion='failure'),
          lambda c:c['check_runs'][0].update(status='in_progress'),
          lambda c:c['check_runs'][0].update(head_sha='a'*40),
          lambda c:c['check_runs'][0].update(app={'slug':'other'}),
          lambda c:c.update(total_count=7),lambda c:c['check_runs'].pop(),
          lambda c:c['check_runs'][0].update(id=1)]
        for change in cases:
            c=Fake();change(c.checks)
            with self.subTest(change=change),self.assertRaises(app.BoundaryError):m.preflight(c)

    def test_all_approved_check_runs_are_required_without_legacy_status_permission(self):
        c=Fake()
        original=c.call
        def least_privilege(method,path,body=None):
            if path==m.STATUS:raise AssertionError('Separate ungranted Commit statuses permission')
            return original(method,path,body)
        c.call=least_privilege
        self.assertEqual(m.preflight(c)['checks_passed'],6)
        self.assertFalse(any(path==m.STATUS for _,path,_ in c.calls))
        c.checks['check_runs'][0]['conclusion']='failure'
        with self.assertRaises(app.BoundaryError):m.preflight(c)

    def test_changed_final_pr_read_blocks_before_put(self):
        c=Fake();count=0
        def change(method,path,result):
            nonlocal count
            if path==m.PATH:
                count+=1
                if count==2:result['head']['sha']='a'*40
            return result
        c.change=change
        with self.assertRaises(app.BoundaryError):run_merge(c,lambda *a:None)
        self.assertEqual(c.posts,0)

    def test_uncertain_put_is_not_retried_or_accepted(self):
        c=Fake();records=[]
        def change(method,path,result):
            if method=='PUT':raise TimeoutError('uncertain response')
            return result
        c.change=change
        with self.assertRaises(TimeoutError):run_merge(c,lambda kind,row:records.append(kind))
        self.assertEqual(c.posts,1);self.assertEqual(records,['STARTED'])

    def test_wrong_merge_tree_parent_or_attribution_cannot_be_complete(self):
        for change in [lambda c:c.commit['tree'].update(sha='a'*40),
          lambda c:c.commit.update(parents=[{'sha':'a'*40},{'sha':m.HEAD}]),
          lambda c:c.commit.update(parents=[{'sha':m.HEAD},{'sha':m.BASE}])]:
            c=Fake();change(c);records=[]
            with self.assertRaises(app.BoundaryError):run_merge(c,lambda kind,row:records.append(kind))
            self.assertEqual(c.posts,1);self.assertNotIn('COMPLETE',records)
        c=Fake();c.change=lambda method,path,r:({**r,'merged_by':{'login':'owner'}} if path==m.PATH and r['merged'] else r)
        with self.assertRaises(app.BoundaryError):run_merge(c,lambda *a:None)

    def response(self,value,link='',raw=None):
        class Response:
            headers={'Link':link}
            def __enter__(self):return self
            def __exit__(self,*a):pass
            def read(self,n):return (json.dumps(value).encode() if raw is None else raw)[:n]
        return Response()

    def test_transport_blocks_all_other_mutations_and_nonexact_put(self):
        c=m.MergeClient();c.token='DUMMY_INVALID_NOT_A_REAL_KEY'
        with patch.object(c.auth.opener,'open',side_effect=AssertionError('network must not happen')):
            for method,path,body in [('POST',m.PATH+'/reviews',{}),('DELETE',m.REF,None),
              ('PUT',m.PATH+'/merge',{**m.PAYLOAD,'sha':'a'*40}),('PUT',m.PATH+'/merge',{**m.PAYLOAD,'merge_method':'squash'}),
              ('GET',m.PREFIX+'/git/commits/'+'a'*40,None),('GET',m.STATUS,None),('POST',m.PREFIX+'/releases',{})]:
                with self.subTest(path=path),self.assertRaises(app.BoundaryError):c.call(method,path,body)

    def test_transport_marks_attempt_before_uncertain_io_and_rejects_second_put(self):
        c=m.MergeClient();c.token='DUMMY_INVALID_NOT_A_REAL_KEY'
        with patch.object(c.auth.opener,'open',side_effect=TimeoutError('uncertain')) as opened:
            with self.assertRaises(TimeoutError):c.call('PUT',m.PATH+'/merge',m.PAYLOAD)
            with self.assertRaises(app.BoundaryError):c.call('PUT',m.PATH+'/merge',m.PAYLOAD)
            self.assertEqual(opened.call_count,1)

    def test_pagination_oversize_and_redirects_fail_closed(self):
        c=m.MergeClient();c.token='DUMMY_INVALID_NOT_A_REAL_KEY'
        with patch.object(c.auth.opener,'open',return_value=self.response([],link='x; rel="next"')):
            with self.assertRaises(app.BoundaryError):c.call('GET',m.REVIEWS)
        with patch.object(c.auth.opener,'open',return_value=self.response({},raw=b'x'*(m.LIMIT+1))):
            with self.assertRaises(app.BoundaryError):c.call('GET',m.PATH)
        with self.assertRaises(app.BoundaryError):app.NoRedirect().redirect_request(None,None,302,'found',{},'https://other.example')

    def test_qualification_rejects_unreviewed_code_or_wrong_scope(self):
        q={'verdict':'ACCEPT_EXACT_PR19_MERGE_INTERFACE','merge_source_sha256':m.digest(Path(m.__file__).read_bytes()),
          'helper_sha256':m.digest(Path(app.__file__).read_bytes()),'head':m.HEAD,'base':m.BASE,'tree':m.TREE,
          'review_id':m.REVIEW,'negative_controls':'PASS','specialist_review':'PASS','CONTROL_review':'PASS',
          'launcher_sha256':m.digest(Path(m.__file__).with_name('bark_control_merge_pr19_reconciled.py').read_bytes())}
        hold_raw=json.dumps(hold()).encode();q['writer_hold_sha256']=m.digest(hold_raw)
        original_raw=json.dumps({'original_operation':m.ORIGINAL_OP,'verdict':'VERIFIED_NO_REPOSITORY_MERGE_ATTEMPT_BEFORE_START_MARKER'}).encode()
        q['original_stop_reconciliation_sha256']=m.digest(original_raw)
        def read(path):
            if path.name==m.HOLD_FILE:return hold_raw
            if path.name.endswith('.RECONCILED-PREFLIGHT-STOP.json'):return original_raw
            return json.dumps(q).encode()
        with patch.object(app,'private_read',side_effect=read):self.assertEqual(m.qualified(Path('/unused')),q)
        for key in ['merge_source_sha256','helper_sha256','launcher_sha256','original_stop_reconciliation_sha256','head','base','tree','review_id','specialist_review','CONTROL_review']:
            bad={**q,key:'wrong'}
            def bad_read(path):
                if path.name==m.HOLD_FILE:return hold_raw
                if path.name.endswith('.RECONCILED-PREFLIGHT-STOP.json'):return original_raw
                return json.dumps(bad).encode()
            with patch.object(app,'private_read',side_effect=bad_read),self.assertRaises(app.BoundaryError):m.qualified(Path('/unused'))

if __name__=='__main__':unittest.main()
