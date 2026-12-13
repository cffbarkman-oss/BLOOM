"""Typed publication qualification with a recording fake server; no credentials."""
import base64
import copy
import hashlib
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import bark_control_app as app
import bark_control_publish as pub
import bark_control_publish_recovery as recovery

def request():
    return {'version':1,'operation_id':'qualification-dummy','parent_branch':'migration/workflow-v2-2026-10-28','parent_sha':'a'*40,
            'base_branch':'workstreams/ps04-integration-2026-10-26','base_sha':'b'*40,'head_branch':'control/qualification-dummy',
            'title':'Qualify exact accepted changes','body':'DUMMY qualification only. No real external operation.',
            'message':'Meaningful dummy source correction','acceptance_sha256':'0'*64,
            'files':[{'path':'scripts/dummy.py','mode':'100644','before_sha':pub.blob(b'old'),'content_base64':base64.b64encode(b'new\x00binary').decode()}]}

def approval(p):
    return {'version':1,'status':'ACCEPTED_FOR_DRAFT_PUBLICATION','operation_id':p['operation_id'],'parent_sha':p['parent_sha'],
            'files_sha256':pub.digest(pub.canonical(p['files'])),'title':p['title'],'body':p['body'],'message':p['message'],
            'base_branch':p['base_branch'],'base_sha':p['base_sha'],'technical_review':'PASS','tests':'PASS','risk':'HIGH',
            'specialist_review':'PASS','owner_approval':'APPROVED_FOR_DRAFT_PUBLICATION','evidence':['DUMMY reviewed evidence']}

class FakePublication:
    def __init__(self,p,change=None):
        self.p=p;self.calls=[];self.change=change;self.app_slug='bark-control-dummy';self.branch=None;self.parents_read=0
        self.old={'scripts/dummy.py':{'mode':'100644','type':'blob','sha':pub.blob(b'old')},'docs/keep.txt':{'mode':'100755','type':'blob','sha':pub.blob(b'unchanged')}}
        self.new=copy.deepcopy(self.old);self.files={}
        for row in p['files']:
            if row['content_base64'] is None:self.new.pop(row['path'])
            else:
                raw=base64.b64decode(row['content_base64']);s=pub.blob(raw);self.files[s]=row['content_base64'];self.new[row['path']]={'mode':row['mode'],'type':'blob','sha':s}
    def pr_list_path(self):return 'DUMMY-PR-LIST'
    def allow_payload(self,*args):pass
    def allow_object_read(self,*args):pass
    def call(self,method,path,body=None):
        self.calls.append((method,path,body))
        if path==pub.branch_path(self.p['head_branch']):r={'object':{'sha':self.branch}} if self.branch else None
        elif path==pub.branch_path(self.p['parent_branch']):self.parents_read+=1;r={'object':{'sha':self.p['parent_sha']}}
        elif path==pub.branch_path(self.p['base_branch']):r={'object':{'sha':self.p['base_sha']}}
        elif path=='DUMMY-PR-LIST':r=[]
        elif method=='GET' and path.endswith('/git/commits/'+self.p['parent_sha']):r={'tree':{'sha':'c'*40}}
        elif method=='GET' and '/git/trees/' in path:
            tree=self.old if path.endswith('c'*40+'?recursive=1') else self.new
            r={'truncated':False,'tree':[{'path':p,**v} for p,v in tree.items()]}
        elif method=='GET' and '/git/blobs/' in path:
            s=path.rsplit('/',1)[1];r={'sha':s,'encoding':'base64','content':self.files[s]+'\n'}
        elif method=='POST' and path.endswith('/git/blobs'):r={'sha':pub.blob(base64.b64decode(body['content']))}
        elif method=='POST' and path.endswith('/git/trees'):r={'sha':'d'*40}
        elif method=='POST' and path.endswith('/git/commits'):r={'sha':'e'*40}
        elif method=='GET' and path==pub.commit_identity_path('e'*40):r={'author':{'login':self.app_slug+'[bot]'},'committer':{'login':self.app_slug+'[bot]'},'commit':{'tree':{'sha':'d'*40}},'parents':[{'sha':self.p['parent_sha']}]}
        elif method=='POST' and path.endswith('/git/refs'):self.branch=body['sha'];r={'ref':body['ref'],'object':{'sha':body['sha']}}
        elif method=='POST' and path.endswith('/pulls'):r={'number':23,'html_url':'https://github.com/'+app.REPO+'/pull/23','user':{'login':self.app_slug+'[bot]'},'state':'open','draft':True,'title':body['title'],'body':body['body'],'head':{'sha':self.branch,'ref':self.p['head_branch']},'base':{'ref':self.p['base_branch'],'sha':self.p['base_sha']}}
        else:raise AssertionError('Unexpected request '+method+' '+path)
        if self.change:r=self.change(self,method,path,r)
        return r

class PublicationTests(unittest.TestCase):
    def response(self,data,link='',raw=None):
        class Response:
            headers={'Link':link}
            def __enter__(self):return self
            def __exit__(self,*args):pass
            def read(self,n):return (pub.canonical(data) if raw is None else raw)[:n]
        return Response()

    def test_paginated_commit_read_returns_identity_never_partial_file_inventory(self):
        c=pub.PublicationClient(request());c.token='DUMMY_NOT_A_REAL_TOKEN';s='e'*40
        c.allow_object_read('commits',s);path=pub.commit_identity_path(s)
        data={'sha':s,'author':{'login':'bark-control-dummy[bot]'},
              'committer':{'login':'bark-control-dummy[bot]'},'commit':{'tree':{'sha':'d'*40}},
              'parents':[{'sha':'a'*40}],'files':[{'filename':'partial-only'}],'stats':{'total':1}}
        with patch.object(c.auth.opener,'open',return_value=self.response(data,'<https://api.github.com/next>; rel="next"')) as opened:
            result=c.call('GET',path)
        self.assertTrue(path.endswith('?per_page=1'))
        self.assertEqual(opened.call_args[0][0].full_url,'https://api.github.com'+path)
        self.assertEqual(opened.call_count,1);self.assertNotIn('files',result);self.assertNotIn('stats',result)
        self.assertEqual(pub.verify_app_commit_identity(result,'bark-control-dummy'),'APP_AUTHOR_APP_COMMITTER')
        self.assertEqual(result['parents'],data['parents'])

    def test_tree_and_pr_list_pagination_still_fail_closed(self):
        c=pub.PublicationClient(request());c.token='DUMMY_NOT_A_REAL_TOKEN';c.allow_object_read('git/trees','d'*40)
        for path in [pub.PREFIX+'/git/trees/'+'d'*40+'?recursive=1',c.pr_list_path()]:
            with self.subTest(path=path),patch.object(c.auth.opener,'open',return_value=self.response({},'next; rel="next"')):
                with self.assertRaisesRegex(app.BoundaryError,'Incomplete response pagination'):c.call('GET',path)

    def test_metadata_route_mismatch_and_response_size_still_rejected(self):
        c=pub.PublicationClient(request());c.token='DUMMY_NOT_A_REAL_TOKEN';s='e'*40;c.allow_object_read('commits',s)
        path=pub.commit_identity_path(s)
        with patch.object(c.auth.opener,'open',return_value=self.response({'sha':'f'*40},'next; rel="next"')):
            with self.assertRaisesRegex(app.BoundaryError,'metadata identity mismatch'):c.call('GET',path)
        with patch.object(c.auth.opener,'open',return_value=self.response({},'next; rel="next"',b'x'*(pub.LIMIT+1))):
            with self.assertRaisesRegex(app.BoundaryError,'Response too large'):c.call('GET',path)
        with patch.object(c.auth.opener,'open',side_effect=AssertionError('No unregistered route')):
            for other in [path+'&page=2',pub.PREFIX+'/commits/'+s,pub.commit_identity_path('f'*40)]:
                with self.assertRaises(app.BoundaryError):c.call('GET',other)

    def test_evidence_bundle_can_exceed_response_limit_without_large_individual_blob(self):
        p=request();encoded=base64.b64encode(b'x'*(3*1024*1024)).decode()
        p['files']=[{'path':f'docs/evidence-{i}.txt','mode':'100644','before_sha':None,'content_base64':encoded} for i in range(3)]
        self.assertIs(pub.plan(p),p)
        self.assertLess(pub.FILE_LIMIT*4//3+1024*1024,pub.LIMIT)

    def test_oversized_blob_and_aggregate_refused_before_network(self):
        p=request();p['files'][0]['content_base64']=base64.b64encode(b'x'*(pub.FILE_LIMIT+1)).decode()
        with self.assertRaisesRegex(app.BoundaryError,'readback size'):pub.plan(p)
        encoded=base64.b64encode(b'x'*(4*1024*1024)).decode()
        p=request();p['files']=[{'path':f'docs/oversize-{i}.txt','mode':'100644','before_sha':None,'content_base64':encoded} for i in range(9)]
        with self.assertRaisesRegex(app.BoundaryError,'bundle too large'):pub.plan(p)

    def test_only_named_nonexecutable_entrypoints_and_qualified_parent_added(self):
        for name in ['AGENTS.md','CLAUDE.md']:
            p=request();p['files'][0]['path']=name;p['parent_branch']='control/control-authentication-recovery-20261031'
            self.assertIs(pub.plan(p),p)
            p['files'][0]['mode']='100755'
            with self.assertRaises(app.BoundaryError):pub.plan(p)
            p['files'][0].update(mode=None,content_base64=None)
            with self.assertRaises(app.BoundaryError):pub.plan(p)
        for name in ['README.md','AGENTS.md/extra','.env','CLAUDE.md.bak','config.toml','.github/AGENTS.md']:
            p=request();p['files'][0]['path']=name
            with self.assertRaises(app.BoundaryError):pub.plan(p)
        p=request();p['parent_branch']='control/unknown-unreviewed-parent'
        with self.assertRaises(app.BoundaryError):pub.plan(p)

    def test_exact_binary_bundle_tree_app_identity_and_draft(self):
        p=request();c=FakePublication(p);effects=[];result=pub.publish(p,c,lambda kind,facts:effects.append((kind,facts)))
        self.assertEqual(result['commit'],'e'*40);self.assertEqual(result['pr_url'],'https://github.com/'+app.REPO+'/pull/23')
        self.assertFalse(result['merged']);self.assertFalse(result['human_review_eligibility_tested'])
        self.assertEqual([kind for kind,_ in effects],['blob','tree','commit','branch','pr'])
        posts=[(path,body) for method,path,body in c.calls if method=='POST']
        self.assertEqual(posts[-1][1]['maintainer_can_modify'],False);self.assertTrue(posts[-1][1]['draft'])
        self.assertEqual(c.new['docs/keep.txt'],c.old['docs/keep.txt'])

    def test_forbidden_paths_refs_noops_and_duplicate_files(self):
        for path in ['.github/workflows/ci.yml','../secrets','scripts/../private','/etc/passwd','scripts//foo','scripts/.git/key','other/file','scripts\\key']:
            p=request();p['files'][0]['path']=path
            with self.assertRaises(app.BoundaryError):pub.plan(p)
        for k,v in [('head_branch','main'),('parent_branch','other'),('base_branch','control/evil')]:
            p=request();p[k]=v
            with self.assertRaises(app.BoundaryError):pub.plan(p)
        p=request();p['files'][0]['content_base64']=base64.b64encode(b'old').decode();c=FakePublication(p)
        with self.assertRaises(app.BoundaryError):pub.publish(p,c,lambda *args:None)
        self.assertFalse(any(m=='POST' for m,_,_ in c.calls))
        p=request();p['files']*=2
        with self.assertRaises(app.BoundaryError):pub.plan(p)

    def test_complete_accepted_deletion_preserves_other_files(self):
        p=request();p['files'][0].update(mode=None,content_base64=None);c=FakePublication(p)
        pub.publish(p,c,lambda *args:None)
        trees=[body for method,path,body in c.calls if method=='POST' and path.endswith('/git/trees')]
        self.assertIsNone(trees[0]['tree'][0]['sha']);self.assertNotIn('scripts/dummy.py',c.new);self.assertIn('docs/keep.txt',c.new)

    def test_meaningful_executable_mode_change_is_preserved(self):
        p=request();p['files'][0].update(mode='100755',content_base64=base64.b64encode(b'old').decode());c=FakePublication(p)
        pub.publish(p,c,lambda *args:None)
        self.assertEqual(c.new['scripts/dummy.py']['mode'],'100755');self.assertEqual(c.new['scripts/dummy.py']['sha'],pub.blob(b'old'))

    def test_preimage_or_stale_parent_stops_before_any_git_write(self):
        for mismatch in ['preimage','parent','existing_branch','existing_pr']:
            p=request()
            def change(c,m,path,r):
                if mismatch=='preimage' and '/git/trees/' in path:r['tree'][0]['sha']='f'*40
                if mismatch=='parent' and path==pub.branch_path(p['parent_branch']):r['object']['sha']='f'*40
                if mismatch=='existing_branch' and path==pub.branch_path(p['head_branch']):return {'object':{'sha':'f'*40}}
                if mismatch=='existing_pr' and path=='DUMMY-PR-LIST':return [{'number':13}]
                return r
            c=FakePublication(p,change)
            with self.assertRaises(app.BoundaryError):pub.publish(p,c,lambda *args:None)
            self.assertFalse(any(m=='POST' for m,_,_ in c.calls))

    def test_wrong_blob_bytes_or_incomplete_tree_never_creates_commit(self):
        for mismatch in ['blob','bytes','truncated','unexpected_file']:
            p=request()
            def change(c,m,path,r):
                if mismatch=='blob' and m=='POST' and path.endswith('/git/blobs'):r['sha']='f'*40
                if mismatch=='bytes' and m=='GET' and '/git/blobs/' in path:r['content']=base64.b64encode(b'wrong').decode()
                if '/git/trees/' in path and path.endswith('d'*40+'?recursive=1'):
                    if mismatch=='truncated':r['truncated']=True
                    if mismatch=='unexpected_file':r['tree'].append({'path':'docs/unapproved','mode':'100644','type':'blob','sha':'f'*40})
                return r
            c=FakePublication(p,change)
            with self.assertRaises(app.BoundaryError):pub.publish(p,c,lambda *args:None)
            self.assertFalse(any(m=='POST' and path.endswith('/git/commits') for m,path,_ in c.calls))

    def test_owner_authored_commit_cannot_be_presented_as_app(self):
        p=request()
        def change(c,m,path,r):
            if path==pub.commit_identity_path('e'*40):r['author']['login']=app.OWNER
            return r
        c=FakePublication(p,change)
        with self.assertRaises(app.BoundaryError):pub.publish(p,c,lambda *args:None)
        self.assertFalse(any(m=='POST' and path.endswith('/git/refs') for m,path,_ in c.calls))

    def test_mid_publication_base_change_prevents_ref_creation(self):
        p=request()
        def change(c,m,path,r):
            if path==pub.branch_path(p['parent_branch']) and c.parents_read>1:r['object']['sha']='f'*40
            return r
        c=FakePublication(p,change)
        with self.assertRaises(app.BoundaryError):pub.publish(p,c,lambda *args:None)
        self.assertFalse(any(m=='POST' and path.endswith('/git/refs') for m,path,_ in c.calls))

    def test_uncertain_effect_has_one_attempt_no_retry(self):
        p=request()
        def change(c,m,path,r):
            if m=='POST' and path.endswith('/git/refs'):raise TimeoutError('DUMMY uncertain create')
            return r
        c=FakePublication(p,change)
        with self.assertRaises(TimeoutError):pub.publish(p,c,lambda *args:None)
        self.assertEqual(sum(m=='POST' and path.endswith('/git/refs') for m,path,_ in c.calls),1)
        self.assertFalse(any(m=='POST' and path.endswith('/pulls') for m,path,_ in c.calls))

    def test_reviews_approvals_merges_releases_other_repos_denied(self):
        c=pub.PublicationClient(request());c.token='DUMMY_NOT_A_REAL_TOKEN'
        with patch.object(c.auth.opener,'open',side_effect=AssertionError('No network permitted')):
            for method,path in [('POST',pub.PREFIX+'/pulls/13/reviews'),('PUT',pub.PREFIX+'/pulls/13/reviews/2/dismissals'),('PUT',pub.PREFIX+'/pulls/13/merge'),('POST',pub.PREFIX+'/releases'),('POST',pub.PREFIX+'/deployments'),('PATCH',pub.PREFIX+'/git/refs/heads/main'),('POST','/repos/other/private/git/blobs'),('GET','https://evil.invalid/')]:
                with self.assertRaises(app.BoundaryError):c.call(method,path,{})
            with self.assertRaises(app.BoundaryError):c.call('POST',pub.PREFIX+'/git/refs',{'ref':'refs/heads/main','sha':'a'*40})

    def test_credential_paths_and_payloads_never_reach_network(self):
        for path in ['phase-a/.env','scripts/.GIT/config','phase-a/.Env.local','docs/auth.json','scripts/app-key.pkcs8.pem','scripts/test.private-key.pem']:
            p=request();p['files'][0]['path']=path
            with self.assertRaises(app.BoundaryError):pub.PublicationClient(p)
        patterns=[b'gh'+b'p_'+b'A'*40,b'github_'+b'pat_'+b'A'*40,b'-----BEGIN '+b'PRIVATE KEY-----',b'-----BEGIN '+b'ENCRYPTED PRIVATE KEY-----',b'sk-'+b'A'*40]
        for raw in patterns:
            p=request();p['files'][0]['content_base64']=base64.b64encode(raw).decode()
            with self.assertRaises(app.BoundaryError):pub.PublicationClient(p)
        p=request();p['files'][0]['path']='phase-a/.env.example';pub.plan(p)

    def test_shared_capture_guard_rejects_sensitive_name_before_read(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp);(root/'.env').write_bytes(b'DUMMY-NOT-A-CREDENTIAL')
            with patch.object(Path,'read_bytes',side_effect=AssertionError('Sensitive file contents must not be read')):
                with self.assertRaises(ValueError):pub.handoff.file_record(root,'.env')

    def test_projected_case_and_file_directory_collisions_precede_all_writes(self):
        for path in ['docs/KEEP.txt','Docs/new.txt','docs/keep.txt/child']:
            p=request();p['files'].append({'path':path,'mode':'100644','before_sha':None,'content_base64':base64.b64encode(b'new harmless text').decode()})
            # Roots are intentionally lower-case; exercise component aliases
            # below the supported root separately from the ordinary plan guard.
            if path=='Docs/new.txt':
                with self.assertRaises(app.BoundaryError):pub.plan(p)
                continue
            c=FakePublication(p)
            with self.assertRaises(app.BoundaryError):pub.publish(p,c,lambda *args:None)
            self.assertFalse(any(m=='POST' for m,_,_ in c.calls))
        with self.assertRaises(app.BoundaryError):pub.validate_projected_paths({'docs/Foo/a','docs/foo/b'})

    def test_delete_and_case_rename_is_complete_and_allowed(self):
        p=request();p['files']=[{'path':'docs/KEEP.txt','mode':'100755','before_sha':None,'content_base64':base64.b64encode(b'unchanged').decode()},
                              {'path':'docs/keep.txt','mode':None,'before_sha':pub.blob(b'unchanged'),'content_base64':None}]
        c=FakePublication(p);pub.publish(p,c,lambda *args:None)
        self.assertIn('docs/KEEP.txt',c.new);self.assertNotIn('docs/keep.txt',c.new)

    def test_reconciliation_requires_original_request_and_both_code_pins(self):
        p=request();raw=json.dumps(p).encode()
        marker={'operation_id':p['operation_id'],'scope':'DRAFT_PUBLICATION_ONLY','request_sha256':pub.digest(raw),
                'publisher_sha256':pub.digest(Path(pub.__file__).read_bytes()),'helper_sha256':pub.digest(Path(app.__file__).read_bytes()),'handoff_sha256':pub.digest(Path(pub.handoff.__file__).read_bytes())}
        pub.validate_marker(marker,raw,p['operation_id'])
        for field in ['operation_id','scope','request_sha256','publisher_sha256','helper_sha256','handoff_sha256']:
            bad=dict(marker);bad[field]='0'*64
            with self.assertRaises(app.BoundaryError):pub.validate_marker(bad,raw,p['operation_id'])
        with self.assertRaises(app.BoundaryError):pub.validate_marker(marker,raw+b' ',p['operation_id'])

    def test_acceptance_binds_exact_bundle_description_risk_and_base(self):
        with tempfile.TemporaryDirectory() as temp:
            state=Path(temp).resolve();state.chmod(0o700);(state/'acceptance').mkdir(mode=0o700)
            p=request();a=approval(p)
            def save(data):
                raw=json.dumps(data).encode();p['acceptance_sha256']=pub.digest(raw);app.private_create(state/'acceptance'/(p['acceptance_sha256']+'.json'),raw)
            save(a);pub.acceptance(state,p)
            for field in ['specialist_review','owner_approval','tests','technical_review']:
                bad=dict(a);bad[field]='MISSING';save(bad)
                with self.assertRaises(app.BoundaryError):pub.acceptance(state,p)
            save(a) if not (state/'acceptance'/(pub.digest(json.dumps(a).encode())+'.json')).exists() else None
            p['acceptance_sha256']=pub.digest(json.dumps(a).encode());p['body']='Changed'
            with self.assertRaises(app.BoundaryError):pub.acceptance(state,p)

    def test_changed_code_or_absent_publisher_qualification_blocks(self):
        with tempfile.TemporaryDirectory() as temp:
            state=Path(temp).resolve();state.chmod(0o700)
            with self.assertRaises(FileNotFoundError):pub.qualified_extension(state)
            app.private_create(state/'QUALIFIED-PUBLISHER.json',json.dumps({'publisher_sha256':'0'*64,'helper_sha256':'0'*64,'review':'PASS_TYPED_DRAFT_PUBLICATION_ONLY','negative_controls':'PASS'}).encode())
            with self.assertRaises(app.BoundaryError):pub.qualified_extension(state)
            receipt={'publisher_sha256':pub.digest(Path(pub.__file__).read_bytes()),'helper_sha256':pub.digest(Path(app.__file__).read_bytes()),'handoff_sha256':pub.digest(Path(pub.handoff.__file__).read_bytes()),'review':'PASS_TYPED_DRAFT_PUBLICATION_ONLY','negative_controls':'PASS'}
            (state/'QUALIFIED-PUBLISHER.json').write_text(json.dumps(receipt));pub.qualified_extension(state)
            receipt['handoff_sha256']='0'*64;(state/'QUALIFIED-PUBLISHER.json').write_text(json.dumps(receipt))
            with self.assertRaises(app.BoundaryError):pub.qualified_extension(state)

    def test_cli_uncertain_write_cannot_replay_and_reconcile_is_read_only(self):
        with tempfile.TemporaryDirectory() as temp:
            state=Path(temp).resolve();state.chmod(0o700)
            for name in ['requests','publications','credentials']:(state/name).mkdir(mode=0o700)
            p=request();app.private_create(state/'requests'/(p['operation_id']+'.json'),json.dumps(p).encode())
            cfg={'version':1,'app_id':123,'client_id':'IvDUMMY_ONLY123','slug':'bark-control-dummy','installation_id':456,'repository':app.REPO,'repository_id':app.REPO_ID,'permissions':dict(app.PERMISSIONS)}
            app.private_create(state/'app.json',json.dumps(cfg).encode());app.private_create(state/'credentials/app-key.pkcs8.pem',b'DUMMY-ONLY')
            def uncertain(c,m,path,r):
                if m=='POST' and path.endswith('/git/refs'):raise TimeoutError('DUMMY uncertain create')
                return r
            client=FakePublication(p,uncertain);client.authenticate=lambda *args:None
            common=[patch.object(app,'STATE',state),patch.object(app,'require_qualified_setup'),patch.object(pub,'qualified_extension'),patch.object(pub,'acceptance'),patch.object(pub,'PublicationClient',return_value=client),patch.object(sys.stdin,'isatty',return_value=True),patch.object(sys.stdout,'isatty',return_value=True),patch.object(app,'hidden',return_value='DUMMY'),patch('builtins.input',side_effect=lambda prompt:'RECONCILE' if 'RECONCILE' in prompt else 'PUBLISH'),patch('builtins.print')]
            from contextlib import ExitStack
            with ExitStack() as stack:
                for patcher in common:stack.enter_context(patcher)
                with patch.object(sys,'argv',['publish','publish',p['operation_id']]),self.assertRaises(TimeoutError):pub.main()
                self.assertTrue((state/'publications'/(p['operation_id']+'.STARTED.json')).exists())
                before=list(client.calls)
                with patch.object(sys,'argv',['publish','publish',p['operation_id']]),self.assertRaises(app.BoundaryError):pub.main()
                self.assertEqual(client.calls,before)
                with patch.object(sys,'argv',['publish','reconcile',p['operation_id']]):pub.main()
                self.assertTrue(all(m=='GET' for m,_,_ in client.calls[len(before):]))
                receipts=list((state/'publications').glob('*.RECONCILED-*.json'));self.assertEqual(len(receipts),1)
                r=json.loads(receipts[0].read_text());self.assertFalse(r['automatic_retry_allowed']);self.assertFalse(r['writes_attempted']);self.assertEqual(r['branch_sha'],'e'*40)



FIXTURE=Path(__file__).parent/'fixtures/control-app-github-signed-commit.json'
SLUG='bark-control-cffbarkman-oss'

class IdentityTests(unittest.TestCase):
    def observed(self):return json.loads(FIXTURE.read_text())

    def test_actual_observed_service_signed_app_commit_is_accepted(self):
        result=self.observed()
        self.assertEqual(pub.verify_app_commit_identity(result,SLUG),'APP_AUTHOR_GITHUB_VERIFIED_SERVICE_COMMITTER')
        self.assertEqual(result['author']['id'],350263885)
        self.assertEqual(result['committer']['login'],'web-flow')

    def test_wrong_or_missing_app_author_and_service_identity_are_rejected(self):
        mutations=[('author','login','someone'),('author','id',12),('author','type','User'),
                   ('committer','login','someone'),('committer','id',12),('committer','type','Bot')]
        for section,key,value in mutations:
            with self.subTest(section=section,key=key):
                result=self.observed();result[section][key]=value
                with self.assertRaises(pub.app.BoundaryError):pub.verify_app_commit_identity(result,SLUG)

    def test_unsigned_or_invalid_github_signing_is_rejected(self):
        for key,value in [('verified',False),('reason','unknown_key'),('signature',''),('payload','')]:
            with self.subTest(key=key):
                result=self.observed();result['commit']['verification'][key]=value
                with self.assertRaises(pub.app.BoundaryError):pub.verify_app_commit_identity(result,SLUG)

    def test_raw_identity_spoofing_is_rejected(self):
        for kind,key in [('author','name'),('author','email'),('committer','name'),('committer','email')]:
            result=self.observed();result['commit'][kind][key]='spoof'
            with self.assertRaises(pub.app.BoundaryError):pub.verify_app_commit_identity(result,SLUG)

    def test_signature_payload_cannot_be_reused_for_other_source_or_message(self):
        mutations=[lambda c:c['commit']['tree'].update(sha='f'*40),lambda c:c['parents'][0].update(sha='f'*40),
                   lambda c:c['commit'].update(message='changed'),lambda c:c['commit']['author'].update(date='2026-10-31T22:47:28Z')]
        for change in mutations:
            result=self.observed();change(result)
            with self.assertRaises(pub.app.BoundaryError):pub.verify_app_commit_identity(result,SLUG)

    def test_existing_app_committer_route_remains_supported(self):
        result=self.observed();result['committer']={'login':SLUG+'[bot]'}
        self.assertEqual(pub.verify_app_commit_identity(result,SLUG),'APP_AUTHOR_APP_COMMITTER')

class RecoveryFake(FakePublication):
    existing='1'*40
    existing_tree='2'*40
    def __init__(self,p,original,change=None):
        super().__init__(p,change)
        self.data=p;self.reads=set();self.optional=set()
        self.original=original
        source=FakePublication(original)
        self.root=source.old;self.old=source.new;self.new=copy.deepcopy(self.old)
        self.files.update(source.files)
        for row in p['files']:
            raw=base64.b64decode(row['content_base64']);s=pub.blob(raw)
            self.files[s]=row['content_base64'];self.new[row['path']]={'mode':row['mode'],'type':'blob','sha':s}
    def call(self,m,path,body=None):
        if m=='GET' and path==pub.branch_path(self.original['head_branch']):r=None
        elif path==pub.PublicationClient(self.original).pr_list_path():r=[]
        elif m=='GET' and path==pub.commit_identity_path(self.existing):
            r={'sha':self.existing,'author':{'login':self.app_slug+'[bot]'},'committer':{'login':self.app_slug+'[bot]'},
               'commit':{'tree':{'sha':self.existing_tree},'message':self.original['message']},'parents':[{'sha':self.original['parent_sha']}]}
        elif m=='GET' and path.endswith('/git/commits/'+self.existing):r={'tree':{'sha':self.existing_tree}}
        elif m=='GET' and path.endswith('/git/trees/'+'c'*40+'?recursive=1'):r={'truncated':False,'tree':[{'path':p,**v} for p,v in self.root.items()]}
        elif m=='GET' and path.endswith('/git/trees/'+self.existing_tree+'?recursive=1'):r={'truncated':False,'tree':[{'path':p,**v} for p,v in self.old.items()]}
        else:
            # FakePublication's fresh commit must name the preserved intermediate,
            # while the live source branch remains the original anchor.
            r=super().call(m,path,body)
            if m=='GET' and path==pub.commit_identity_path('e'*40):r['parents']=[{'sha':self.existing}]
            return r
        self.calls.append((m,path,body))
        if self.change:r=self.change(self,m,path,r)
        return r

def repair_request():
    p=request();p['operation_id']='qualification-recovery';p['head_branch']='control/'+p['operation_id']
    p['files']=[{'path':'tests/repair.txt','mode':'100644','before_sha':None,'content_base64':base64.b64encode(b'new repair only').decode()}]
    return p

class RecoveryTests(unittest.TestCase):
    def test_reuse_preserved_commit_and_write_only_new_repair(self):
        original=request();p=repair_request();c=RecoveryFake(p,original)
        record={'existing_commit':c.existing,'existing_tree':c.existing_tree}
        verified=recovery.verify_original(original,record,c)
        self.assertFalse(any(m=='POST' for m,_,_ in c.calls))
        result=pub.publish(p,c,lambda *args:None,verified_source_parent=verified['existing_commit'])
        posts=[(path,b) for m,path,b in c.calls if m=='POST']
        blobs=[b for path,b in posts if path.endswith('/git/blobs')]
        self.assertEqual(len(blobs),1);self.assertEqual(blobs[0]['content'],p['files'][0]['content_base64'])
        commits=[b for path,b in posts if path.endswith('/git/commits')]
        self.assertEqual(commits[0]['parents'],[c.existing]);self.assertEqual(result['source_parent_commit'],c.existing)
        self.assertEqual(c.new['scripts/dummy.py'],c.old['scripts/dummy.py'])

    def test_unresolved_original_branch_or_pr_stops_recovery_before_writes(self):
        for kind in ['branch','pr']:
            original=request();p=repair_request()
            def change(c,m,path,r):
                if kind=='branch' and path==pub.branch_path(original['head_branch']):return {'object':{'sha':'f'*40}}
                if kind=='pr' and path==pub.PublicationClient(original).pr_list_path():return [{'number':99}]
                return r
            c=RecoveryFake(p,original,change)
            with self.assertRaises(pub.app.BoundaryError):recovery.verify_original(original,{'existing_commit':c.existing,'existing_tree':c.existing_tree},c)
            self.assertFalse(any(m=='POST' for m,_,_ in c.calls))

    def test_changed_original_blob_tree_commit_message_or_destination_stops(self):
        for kind in ['blob','tree','message','destination']:
            original=request();p=repair_request()
            def change(c,m,path,r):
                if kind=='blob' and '/git/blobs/' in path:r['content']=base64.b64encode(b'wrong').decode()
                if kind=='tree' and path.endswith(c.existing_tree+'?recursive=1'):r['tree'].append({'path':'docs/unapproved','mode':'100644','type':'blob','sha':'f'*40})
                if kind=='message' and path==pub.commit_identity_path(c.existing):r['commit']['message']='changed'
                return r
            if kind=='destination':original['base_sha']='f'*40
            c=RecoveryFake(p,original,change)
            with self.assertRaises(pub.app.BoundaryError):recovery.verify_original(original,{'existing_commit':c.existing,'existing_tree':c.existing_tree},c)
            self.assertFalse(any(m=='POST' for m,_,_ in c.calls))



class RecoveryIntentTests(unittest.TestCase):
    def test_recovery_reads_original_request_above_old_16mib_bound_before_auth(self):
        with tempfile.TemporaryDirectory() as temp:
            state=Path(temp).resolve();old,repair=self.prepared(state)
            original_path=state/'requests'/(old['operation_id']+'.json')
            original_raw=original_path.read_bytes()+b' '*(pub.LIMIT*2)
            self.assertGreater(len(original_raw),pub.LIMIT*2)
            original_path.write_bytes(original_raw)
            marker_path=state/'publications'/(old['operation_id']+'.STARTED.json')
            marker=json.loads(marker_path.read_bytes());marker['request_sha256']=pub.digest(original_raw)
            marker_path.write_bytes(pub.canonical(marker)+b'\n')
            record_path=state/'recovery'/(repair['operation_id']+'.json')
            record=json.loads(record_path.read_bytes());record.update(original_request_sha256=pub.digest(original_raw),original_marker_sha256=pub.digest(marker_path.read_bytes()))
            record_path.write_bytes(pub.canonical(record)+b'\n')
            with patch.object(app,'hidden',side_effect=AssertionError('No credential prompt')):
                _,actual,_,_,_=recovery.load_recovery(state,repair['operation_id'])
            self.assertEqual(actual,old)
            with original_path.open('wb') as f:f.truncate(pub.BUNDLE_LIMIT*2+1)
            with self.assertRaises(app.BoundaryError):recovery.load_recovery(state,repair['operation_id'])

    def prepared(self,state):
        for name in ['requests','acceptance','publications','recovery']:(state/name).mkdir(mode=0o700)
        old=request();repair=repair_request()
        def save(path,data):
            raw=pub.canonical(data)+b'\n';pub.app.private_create(path,raw);return raw
        requests={}
        for data in [old,repair]:
            record=approval(data)
            if data is repair:record.update(recovery_required=True,source_parent_sha='1'*40)
            raw=pub.canonical(record)+b'\n';s=pub.digest(raw)
            pub.app.private_create(state/'acceptance'/(s+'.json'),raw);data['acceptance_sha256']=s
            requests[data['operation_id']]=save(state/'requests'/(data['operation_id']+'.json'),data)
        archive=b'DUMMY original publisher source; no secrets'
        pub.app.private_create(state/'recovery'/(repair['operation_id']+'.original-publisher.py'),archive)
        marker={'operation_id':old['operation_id'],'scope':'DRAFT_PUBLICATION_ONLY','request_sha256':pub.digest(requests[old['operation_id']]),
                'publisher_sha256':pub.digest(archive),'helper_sha256':pub.digest(Path(app.__file__).read_bytes()),
                'handoff_sha256':pub.digest(Path(pub.handoff.__file__).read_bytes())}
        marker_raw=save(state/'publications'/(old['operation_id']+'.STARTED.json'),marker)
        effects=[{'effect':'blob','path':old['files'][0]['path'],'sha':pub.blob(base64.b64decode(old['files'][0]['content_base64']))},
                 {'effect':'tree','sha':'2'*40},{'effect':'commit','sha':'1'*40}]
        journals={}
        for i,effect in enumerate(effects,1):
            name=old['operation_id']+'.'+str(i).zfill(4)+'.json';journals[name]=pub.digest(save(state/'publications'/name,effect))
        r={'version':1,'operation_id':repair['operation_id'],'status':'ACCEPTED_RECOVERY_NO_ORIGINAL_OBJECT_REPLAY',
           'original_operation_id':old['operation_id'],'original_request_sha256':pub.digest(requests[old['operation_id']]),
           'original_marker_sha256':pub.digest(marker_raw),'original_publisher_sha256':pub.digest(archive),'original_journal_sha256':journals,
           'existing_commit':'1'*40,'existing_tree':'2'*40,'repair_request_sha256':pub.digest(requests[repair['operation_id']])}
        save(state/'recovery'/(repair['operation_id']+'.json'),r)
        save(state/'QUALIFIED-PUBLISHER.json',{'publisher_sha256':pub.digest(Path(pub.__file__).read_bytes()),'helper_sha256':pub.digest(Path(app.__file__).read_bytes()),
             'handoff_sha256':pub.digest(Path(pub.handoff.__file__).read_bytes()),'recovery_sha256':pub.digest(Path(recovery.__file__).read_bytes()),
             'review':'PASS_TYPED_DRAFT_PUBLICATION_ONLY','negative_controls':'PASS'})
        return old,repair

    def test_bound_recovery_loads_without_opening_credentials(self):
        with tempfile.TemporaryDirectory() as temp:
            state=Path(temp).resolve();old,repair=self.prepared(state);read=pub.app.private_read
            def checked(path,*args,**kwargs):
                self.assertNotEqual(Path(path).suffix,'.pem');return read(path,*args,**kwargs)
            with patch.object(pub.app,'private_read',side_effect=checked):
                r,o,p,_,_=recovery.load_recovery(state,repair['operation_id'])
            self.assertEqual(r['existing_commit'],'1'*40);self.assertEqual(o,old);self.assertEqual(p,repair)

    def test_changed_original_marker_or_journal_is_rejected(self):
        for suffix in ['STARTED','0001','extra-effect']:
            with tempfile.TemporaryDirectory() as temp:
                state=Path(temp).resolve();old,repair=self.prepared(state)
                if suffix=='extra-effect':
                    pub.app.private_create(state/'publications'/(old['operation_id']+'.0004.json'),b'{"effect":"branch"}')
                else:
                    path=state/'publications'/(old['operation_id']+'.'+suffix+'.json');path.write_bytes(path.read_bytes()+b' ')
                with self.assertRaises(app.BoundaryError):recovery.load_recovery(state,repair['operation_id'])

    def test_changed_repair_or_unqualified_recovery_code_is_rejected(self):
        for mode in ['request','code']:
            with tempfile.TemporaryDirectory() as temp:
                state=Path(temp).resolve();old,repair=self.prepared(state)
                if mode=='request':
                    path=state/'requests'/(repair['operation_id']+'.json');path.write_bytes(path.read_bytes()+b' ')
                else:
                    path=state/'QUALIFIED-PUBLISHER.json';q=json.loads(path.read_text());q['recovery_sha256']='0'*64;path.write_text(json.dumps(q))
                with self.assertRaises(app.BoundaryError):recovery.load_recovery(state,repair['operation_id'])

    def test_already_completed_original_cannot_start_a_competing_recovery(self):
        with tempfile.TemporaryDirectory() as temp:
            state=Path(temp).resolve();old,repair=self.prepared(state)
            pub.app.private_create(state/'publications'/(old['operation_id']+'.COMPLETE.json'),b'{}')
            with self.assertRaises(app.BoundaryError):recovery.load_recovery(state,repair['operation_id'])

    def test_normal_cli_rejects_recovery_intent_before_key_or_started_marker(self):
        with tempfile.TemporaryDirectory() as temp:
            state=Path(temp).resolve();old,repair=self.prepared(state)
            with patch.object(pub.app,'STATE',state),patch.object(pub.app,'require_qualified_setup'),patch.object(pub,'qualified_extension'),\
                 patch.object(pub.app,'hidden',side_effect=AssertionError('No credential prompt')),\
                 patch.object(sys,'argv',['publisher','publish',repair['operation_id']]),self.assertRaises(app.BoundaryError):
                pub.main()
            self.assertFalse((state/'publications'/(repair['operation_id']+'.STARTED.json')).exists())

def load_tests(loader, suite, pattern):
    # The existing credential-free CI entrypoint runs publication, continuation,
    # and typed integration boundary negatives. Keep all original suites and
    # fail visibly if either dedicated module is missing or cannot import.
    if pattern in (None, 'test_bark_control_publish.py'):
        suite.addTests(loader.loadTestsFromName('test_bark_control_blob_resume'))
        suite.addTests(loader.loadTestsFromName('test_bark_control_merge'))
    return suite


# Exact completed PR25 read-parent controls run in the existing hosted suite.
_completed_read_parent_original=sys.modules[__name__]
_COMPLETED_READ_PARENT='control/worker-file-scope-closeout-20261108'
_COMPLETED_READ_HEAD='71fe0a97aec5157c247f8041c8f0eb1ad3448133'
_COMPLETED_READ_BASE='fade54570607e39a082b0918035d632498906709'

def _completed_read_parent_request():
    value=_completed_read_parent_original.request()
    value.update(parent_branch=_COMPLETED_READ_PARENT,parent_sha=_COMPLETED_READ_HEAD,base_sha=_COMPLETED_READ_BASE)
    return value

class CompletedReadParentTests(unittest.TestCase):
    def test_exact_completed_branch_can_be_read_parent_for_new_draft(self):
        plan=_completed_read_parent_request();client=_completed_read_parent_original.FakePublication(plan)
        result=pub.publish(plan,client,lambda *args:None)
        self.assertEqual(result['source_parent_commit'],_COMPLETED_READ_HEAD)
        blobs=[body for method,path,body in client.calls if method=='POST' and path.endswith('/git/blobs')]
        commits=[body for method,path,body in client.calls if method=='POST' and path.endswith('/git/commits')]
        refs=[body for method,path,body in client.calls if method=='POST' and path.endswith('/git/refs')]
        self.assertEqual(len(blobs),1)
        self.assertEqual(commits[0]['parents'],[_COMPLETED_READ_HEAD])
        self.assertEqual(refs,[{'ref':'refs/heads/'+plan['head_branch'],'sha':'e'*40}])
        self.assertEqual(client.new['docs/keep.txt'],client.old['docs/keep.txt'])
        self.assertFalse(any(method in ('PATCH','PUT','DELETE') for method,path,body in client.calls))

    def test_nearby_changed_or_wildcard_parent_branch_is_rejected(self):
        for branch in [_COMPLETED_READ_PARENT+'x','control/worker-file-scope-closeout-20261109','control/*',_COMPLETED_READ_PARENT+'/extra']:
            value=_completed_read_parent_request();value['parent_branch']=branch
            with self.subTest(branch=branch),self.assertRaises(pub.app.BoundaryError):pub.plan(value)

    def test_changed_requested_or_observed_parent_sha_stops_before_post(self):
        for changed_request in (False,True):
            value=_completed_read_parent_request()
            if changed_request:value['parent_sha']='f'*40
            def change(client,method,path,result):
                if method=='GET' and path==pub.branch_path(_COMPLETED_READ_PARENT):
                    result['object']['sha']=_COMPLETED_READ_HEAD if changed_request else 'f'*40
                return result
            client=_completed_read_parent_original.FakePublication(value,change)
            with self.subTest(changed_request=changed_request),self.assertRaisesRegex(pub.app.BoundaryError,'Parent branch changed'):
                pub.publish(value,client,lambda *args:None)
            self.assertFalse(any(method=='POST' for method,path,body in client.calls))

    def test_unsupported_base_and_changed_base_sha_rejected(self):
        value=_completed_read_parent_request();value['base_branch']='control/not-a-base'
        with self.assertRaises(pub.app.BoundaryError):pub.plan(value)
        value=_completed_read_parent_request()
        def change(client,method,path,result):
            if method=='GET' and path==pub.branch_path(value['base_branch']):result['object']['sha']='f'*40
            return result
        client=_completed_read_parent_original.FakePublication(value,change)
        with self.assertRaisesRegex(pub.app.BoundaryError,'Destination branch changed'):
            pub.publish(value,client,lambda *args:None)
        self.assertFalse(any(method=='POST' for method,path,body in client.calls))

    def test_existing_parent_ref_patch_still_rejected_before_network(self):
        client=pub.PublicationClient(_completed_read_parent_request());client.token='PUBLIC_DUMMY_ONLY'
        with patch.object(client.auth.opener,'open',side_effect=AssertionError('NETWORK_FORBIDDEN')):
            for method in ('PATCH','PUT','DELETE'):
                with self.subTest(method=method),self.assertRaises(pub.app.BoundaryError):
                    client.call(method,pub.branch_path(_COMPLETED_READ_PARENT),{'sha':'f'*40,'force':False})

    def test_acceptance_still_binds_exact_source_parent(self):
        value=_completed_read_parent_request();record=_completed_read_parent_original.approval(value)
        value['parent_sha']='f'*40
        with patch.object(pub.app,'private_read',return_value=pub.canonical(record)):
            value['acceptance_sha256']=pub.digest(pub.canonical(record))
            with self.assertRaisesRegex(pub.app.BoundaryError,'Acceptance/source mismatch'):
                pub.acceptance(Path('/PUBLIC_FAKE_STATE'),value)


if __name__=='__main__':unittest.main()


class RetainedKeyDeliveryHostedTests(unittest.TestCase):
    def test_exact_fixed_retained_delivery_source_in_existing_crypto_lane(self):
        import types as _retained_types
        _retained_root=Path(__file__).resolve().parents[1]
        _retained_source=_retained_root/'tests/test_bark_retained_key_delivery.py'
        _retained_raw=_retained_source.read_bytes()
        self.assertEqual(hashlib.sha256(_retained_raw).hexdigest(),'3495ef84fad443a974798b6e32808bcc5ae6a7ce217e8e3cc389d37879ed2557')
        _retained_module=_retained_types.ModuleType('retained_delivery_hosted_discovery')
        _retained_module.__file__=str(_retained_source)
        exec(compile(_retained_raw,str(_retained_source),'exec'),_retained_module.__dict__)
        _retained_result=_retained_module.run_portable(_retained_root)
        self.assertEqual(_retained_result['test_methods'],34)
        self.assertEqual(_retained_result['failures'],0)
        self.assertEqual(_retained_result['errors'],0)
        self.assertEqual(_retained_result['unknown_read_attempts'],0)
        self.assertEqual(_retained_result['runtime_effect_attempts'],0)
        self.assertTrue(_retained_result['original_fixed_bootstrap_rejected'])
        self.assertTrue(_retained_module.verify_swallowed_write_rejected(_retained_root))


class ReturnedBaseReadbackTests(unittest.TestCase):
    def publish(self,mode):
        p=request();logs=[];state={'base':p['base_sha'],'reads':0}
        def change(c,method,path,result):
            if method=='GET' and path==pub.branch_path(p['base_branch']):
                state['reads']+=1
                if mode=='early' and state['reads']==2:state['base']='f'*40
                result['object']['sha']=state['base']
            if method=='POST' and path.endswith('/git/refs') and mode=='late':state['base']='f'*40
            if method=='POST' and path.endswith('/pulls'):
                result['base']['sha']=state['base']
                if mode=='missing':result['base'].pop('sha')
                if mode=='wrong':result['base']['sha']='f'*40
            return result
        c=FakePublication(p,change)
        try:result=pub.publish(p,c,lambda kind,facts:logs.append({'effect':kind,**facts}));error=None
        except app.BoundaryError as e:result=None;error=type(e).__name__
        return p,c,logs,result,error
    def test_exact_returned_base_succeeds_draft_only(self):
        p,c,logs,result,error=self.publish('same')
        self.assertIsNone(error);self.assertTrue(result['draft']);self.assertFalse(result['merged'])
        self.assertEqual(sum(m=='POST' and path.endswith('/pulls') for m,path,b in c.calls),1)
        self.assertEqual([x['effect'] for x in logs].count('pr'),1)
    def test_late_base_change_stops_after_one_acknowledged_PR_without_retry(self):
        p,c,logs,result,error=self.publish('late')
        self.assertEqual(error,'BoundaryError');self.assertIsNone(result)
        self.assertEqual(sum(m=='POST' and path.endswith('/pulls') for m,path,b in c.calls),1)
        ack=[x for x in logs if x['effect']=='pr'];self.assertEqual(len(ack),1)
        self.assertEqual(ack[0]['number'],23);self.assertEqual(ack[0]['url'],'https://github.com/'+app.REPO+'/pull/23')
        self.assertEqual(ack[0]['sha'],'e'*40)
        self.assertFalse(any(m in ('PUT','PATCH','DELETE') for m,path,b in c.calls))
    def test_wrong_or_missing_returned_base_is_fail_closed_with_identity_ack(self):
        for mode in ('wrong','missing'):
            with self.subTest(mode=mode):
                p,c,logs,result,error=self.publish(mode)
                self.assertEqual(error,'BoundaryError');self.assertIsNone(result)
                self.assertEqual(sum(m=='POST' and path.endswith('/pulls') for m,path,b in c.calls),1)
                self.assertEqual([x['effect'] for x in logs].count('pr'),1)
    def test_early_drift_keeps_existing_before_ref_guard(self):
        p,c,logs,result,error=self.publish('early')
        self.assertEqual(error,'BoundaryError');self.assertIsNone(result)
        self.assertFalse(any(m=='POST' and path.endswith(('/git/refs','/pulls')) for m,path,b in c.calls))

