"""Synthetic ref-fence merge cases. Every live network/key/process API trapped."""
import copy
import datetime
import importlib.util
from pathlib import Path
import sys
import unittest
from unittest import mock

HERE=Path(__file__).resolve().parent
ROOT=Path('/Users/charlesbarkman/Documents/Codex/2026-10-28/h')
def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path);module=importlib.util.module_from_spec(spec);sys.modules[name]=module;spec.loader.exec_module(module);return module
a=load('test_ref_fence_candidate',HERE/'ref_fence_adapter.py')
old=load('test_unchanged_typed_merge_fixture',ROOT/'work/migration/tests/test_bark_control_merge.py')
b=old.m

def policy(rid=26770475,target='branch'):
    return {'id':rid,'target':target,'source':b.app.REPO,'source_type':'Repository','enforcement':'active',
        'conditions':{'ref_name':{'exclude':[],'include':['~ALL']}},'rules':copy.deepcopy(a.RULES),
        'updated_at':'2026-11-07T20:47:00.296+01:00',
        'bypass_actors':[{'actor_id':a.APP,'actor_type':'Integration','bypass_mode':'always'}] if target=='branch' else [],
        'current_user_can_bypass':'always' if target=='branch' else 'never'}

def proof(s):
    return {'schema':'BARK_REF_FENCE_MERGE_PROOF_V1',
        **{key:s[key] for key in ('operation_id','pr_number','head_sha','base_sha','tree_sha','main_sha','base_branch')},
        'observed_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),
        'caller':{'app_id':a.APP,'installation_id':a.INSTALLATION},'owner_branch_rule':policy(),'owner_immutable_rule':immutable_policy(),
        'classic':{**a.CLASSIC,'required_GitHub_Actions_checks':sorted(a.NAMES)},
        'source_receipt_sha256':{'app_context':'1'*64,'owner_rule':'2'*64,'classic_UI':'3'*64,'immutable_rule':'4'*64}}

def immutable_policy():
    value=policy(a.IMMUTABLE_RULE,'branch')
    value.update(conditions=copy.deepcopy(a.IMMUTABLE_CONDITIONS),rules=copy.deepcopy(a.IMMUTABLE_RULES),
        updated_at=a.IMMUTABLE_VERSION,bypass_actors=[],current_user_can_bypass='never')
    return value

class Client(old.FakeClient):
    def __init__(self):
        super().__init__();self.reads=set();self.branch=policy();self.tag=policy(a.TAG_RULE,'tag');self.immutable=immutable_policy();self.policy_calls=0
        self.policy_list_override=None
        self.override['pr']=old.pr(self.spec);self.override['pr']['mergeable_state']='blocked'
        self.fail_put=False
    def call(self,method,path,body=None):
        routes=a.policy_paths(b)
        if path in routes.values():
            assert method=='GET' and body is None
            self.calls.append((method,path));self.policy_calls+=1
            if path==routes['rulesets']:return copy.deepcopy(self.policy_list_override if self.policy_list_override is not None else [self.branch,self.tag,self.immutable])
            return copy.deepcopy(self.branch if path==routes['branch_rule'] else self.tag if path==routes['tag_rule'] else self.immutable)
        if method=='PUT' and self.fail_put:
            self.calls.append((method,path));self.write_attempted=True;raise ValueError('SYNTHETIC_SERVER_405')
        return super().call(method,path,body)

class Tests(unittest.TestCase):
    def setUp(self):
        guards=['urllib.request.OpenerDirector.open','socket.socket','socket.create_connection','subprocess.Popen',
            'subprocess.run','subprocess.check_output','builtins.input','getpass.getpass','ctypes.CDLL','sqlite3.connect']
        self.guards=[mock.patch(name,side_effect=AssertionError('LIVE_EFFECT_FORBIDDEN')) for name in guards]
        for guard in self.guards:guard.start();self.addCleanup(guard.stop)
    def run_one(self,c=None,p=None):
        c=c or Client();p=p or proof(c.spec);raw=a.canonical(p);records=[]
        result=a.merge_once(b,c,lambda name,data:records.append((name,data)),old.hold(c.spec),raw,a.sha(raw),owner_authorized=True)
        return c,records,result
    def test_old_clean_predicate_rejects_ref_exemption_but_scoped_adapter_preserves_blocked_fact(self):
        c=Client()
        with self.assertRaises(b.app.BoundaryError):b.preflight(c)
        self.assertFalse(c.write_attempted)
        c,rows,result=self.run_one()
        self.assertEqual(rows[0][1]['observed_mergeable_state'],'blocked')
        self.assertFalse(rows[0][1]['ref_fence_exemption']['classic_bypass_permitted'])
        self.assertEqual(sum(method=='PUT' for method,path in c.calls),1)
        self.assertFalse(result['writer_hold_released']);self.assertFalse(result['V2_active'])
    def test_proof_wrong_hash_or_stale_or_other_operation_rejected_before_put(self):
        for key,value in [('observed_at','2000-01-01T00:00:00+00:00'),('head_sha','a'*40),('caller',{'app_id':1,'installation_id':a.INSTALLATION})]:
            c=Client();p=proof(c.spec);p[key]=value
            with self.subTest(key=key),self.assertRaises(ValueError):self.run_one(c,p)
            self.assertFalse(c.write_attempted)
        c=Client();raw=a.canonical(proof(c.spec))
        with self.assertRaises(ValueError):a.preflight(b,c,raw,'0'*64)
        self.assertFalse(c.calls)
    def test_other_bypass_actor_or_classic_weakening_rejected(self):
        for change in ('actor','approval','admin','checks'):
            c=Client();p=proof(c.spec)
            if change=='actor':p['owner_branch_rule']['bypass_actors'].append({'actor_id':1,'actor_type':'RepositoryRole','bypass_mode':'always'})
            elif change=='approval':p['classic']['approvals']=0
            elif change=='admin':p['classic']['admin_bypass_disabled']=False
            else:p['classic']['required_GitHub_Actions_checks']=[]
            with self.subTest(change=change),self.assertRaises(ValueError):self.run_one(c,p)
            self.assertFalse(c.write_attempted)
    def test_changed_live_rule_or_caller_scope_rejected(self):
        for change in ('bypass','updated','rules','source','conditions'):
            c=Client()
            if change=='bypass':c.branch['current_user_can_bypass']='never'
            elif change=='updated':c.branch['updated_at']='OTHER'
            elif change=='rules':c.branch['rules'].append({'type':'pull_request'})
            elif change=='source':c.branch['source']='other/repo'
            else:c.branch['conditions']={'ref_name':{'include':['~DEFAULT_BRANCH'],'exclude':[]}}
            with self.subTest(change=change),self.assertRaises(ValueError):self.run_one(c)
            self.assertFalse(c.write_attempted)
    def test_original_base_head_review_ci_automerge_checks_still_block(self):
        for key,value in [('base','a'*40),('main','a'*40),('head',{'sha':'a'*40}),('reviews',[]),
              ('checks',{'total_count':0,'check_runs':[]}),('open_prs',[{'base':{'ref':b.BRANCH},'auto_merge':{'enabled':True}}])]:
            c=Client();c.override[key]=value
            with self.subTest(key=key),self.assertRaises(ValueError):self.run_one(c)
            self.assertFalse(c.write_attempted)
    def test_blocked_path_keeps_every_original_pr_identity_axis(self):
        for key in ('number','author','head_ref','base_ref','repo','draft','merged','state','mergeable'):
            c=Client();p=c.override['pr']
            if key=='number':p['number']+=1
            elif key=='author':p['user']['login']='OTHER'
            elif key=='head_ref':p['head']['ref']='OTHER'
            elif key=='base_ref':p['base']['ref']='main'
            elif key=='repo':p['base']['repo']['id']=1
            elif key=='draft':p['draft']=True
            elif key=='merged':p['merged']=True
            elif key=='state':p['state']='closed'
            else:p['mergeable']=None
            with self.subTest(axis=key),self.assertRaises(ValueError):self.run_one(c)
            self.assertFalse(c.write_attempted)
    def test_non_ref_mergeability_states_are_not_exempt(self):
        for state in ('dirty','unstable','unknown',None):
            c=Client();c.override['pr']['mergeable_state']=state
            with self.subTest(state=state),self.assertRaises(ValueError):self.run_one(c)
            self.assertFalse(c.write_attempted)
    def test_missing_extra_or_bypassable_third_rule_blocks_before_put(self):
        for change in ('missing','extra','actor','caller'):
            c=Client()
            if change=='missing':c.policy_list_override=[c.branch,c.tag]
            elif change=='extra':c.policy_list_override=[c.branch,c.tag,c.immutable,policy(999)]
            elif change=='actor':c.immutable['bypass_actors']=[{'actor_id':a.APP,'actor_type':'Integration','bypass_mode':'always'}]
            else:c.immutable['current_user_can_bypass']='always'
            with self.subTest(change=change),self.assertRaises(ValueError):self.run_one(c)
            self.assertFalse(c.write_attempted)
    def test_third_rule_scope_version_or_owner_proof_cannot_widen(self):
        for change in ('exclude_main','extra_exclusion','version','target','rules','owner_bypass'):
            c=Client();p=proof(c.spec)
            if change=='exclude_main':c.immutable['conditions']['ref_name']['exclude']=['refs/heads/main']
            elif change=='extra_exclusion':c.immutable['conditions']['ref_name']['exclude'].append('refs/heads/main')
            elif change=='version':c.immutable['updated_at']='OTHER'
            elif change=='target':c.immutable['target']='tag'
            elif change=='rules':c.immutable['rules'].append({'type':'creation'})
            else:p['owner_immutable_rule']['bypass_actors']=[{'actor_id':a.APP,'actor_type':'Integration','bypass_mode':'always'}]
            with self.subTest(change=change),self.assertRaises(ValueError):self.run_one(c,p)
            self.assertFalse(c.write_attempted)
    def test_retarget_to_main_rejected_with_three_correct_rules(self):
        c=Client();c.override['pr']['base']['ref']='main'
        with self.assertRaises(ValueError):self.run_one(c)
        self.assertFalse(c.write_attempted)
    def test_server_denial_has_one_attempt_no_async_or_retry(self):
        c=Client();c.fail_put=True
        with self.assertRaisesRegex(ValueError,'405'):self.run_one(c)
        puts=[path for method,path in c.calls if method=='PUT'];self.assertEqual(puts,[c.path['merge']])
        self.assertFalse(any('async' in path for method,path in c.calls))
    def test_postmerge_tree_parents_actor_ref_and_main_remain_required(self):
        for kind in ('parents','actor','ref','main'):
            c=Client()
            if kind=='parents':c.override['commit']={'sha':c.merge_sha,'tree':{'sha':c.spec['tree_sha']},'parents':[]}
            elif kind=='actor':p=old.pr(c.spec,True);p['merged_by']['login']='OTHER';c.override['merged_pr']=p
            elif kind=='ref':c.override['final_ref']='a'*40
            else:
                orig=c.call
                def changed(method,path,body=None):
                    if c.write_attempted and path==c.path['main']:return {'object':{'sha':'a'*40}}
                    return orig(method,path,body)
                c.call=changed
            with self.subTest(kind=kind),self.assertRaises((ValueError,b.app.BoundaryError)):self.run_one(c)
            self.assertTrue(c.write_attempted)
    def test_missing_owner_hold_or_start_receipt_failure_prevents_put(self):
        c=Client();raw=a.canonical(proof(c.spec))
        with self.assertRaises(ValueError):a.merge_once(b,c,lambda *_:None,old.hold(c.spec),raw,a.sha(raw))
        self.assertFalse(c.calls)
        def failure(*args):raise OSError('SYNTHETIC_RECEIPT_FAULT')
        with self.assertRaises(OSError):a.merge_once(b,c,failure,old.hold(c.spec),raw,a.sha(raw),owner_authorized=True)
        self.assertFalse(c.write_attempted)

if __name__=='__main__':unittest.main(verbosity=2)
