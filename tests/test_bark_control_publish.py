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
        elif method=='GET' and path.endswith('/commits/'+'e'*40):r={'author':{'login':self.app_slug+'[bot]'},'committer':{'login':self.app_slug+'[bot]'},'commit':{'tree':{'sha':'d'*40}},'parents':[{'sha':self.p['parent_sha']}]}
        elif method=='POST' and path.endswith('/git/refs'):self.branch=body['sha'];r={'ref':body['ref'],'object':{'sha':body['sha']}}
        elif method=='POST' and path.endswith('/pulls'):r={'number':23,'html_url':'https://github.com/'+app.REPO+'/pull/23','user':{'login':self.app_slug+'[bot]'},'state':'open','draft':True,'title':body['title'],'body':body['body'],'head':{'sha':self.branch,'ref':self.p['head_branch']},'base':{'ref':self.p['base_branch']}}
        else:raise AssertionError('Unexpected request '+method+' '+path)
        if self.change:r=self.change(self,method,path,r)
        return r

class PublicationTests(unittest.TestCase):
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
            if path.endswith('/commits/'+'e'*40):r['author']['login']=app.OWNER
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

if __name__=='__main__':unittest.main()
