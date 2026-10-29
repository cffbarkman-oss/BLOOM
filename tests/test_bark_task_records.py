import concurrent.futures
import copy
import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import bark_task_records as records
import bark_handoff as handoff


class TaskNumberTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.path=Path(self.temp.name)/'control/numbers.sqlite'

    def allocate(self,n):
        return records.allocate(self.path,f'operation-{n:03}',f'https://github.com/cffbarkman-oss/BLOOM/issues/{n+20}',f'Isolated fixture {n}')

    def test_concurrent_allocator_unique_and_durable(self):
        # Initialize once before concurrent callers, as the single CONTROL does.
        first=self.allocate(0)
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            result=list(pool.map(self.allocate,range(1,33)))
        self.assertEqual({int(x['id']) for x in [first]+result},set(range(1,34)))
        self.assertEqual(self.allocate(0),first)

    def test_operation_replay_cannot_rebind_issue(self):
        self.allocate(0)
        with self.assertRaisesRegex(ValueError,'replay changed'):
            records.allocate(self.path,'operation-000','https://github.com/cffbarkman-oss/BLOOM/issues/999','Other')

    def test_issue_has_only_one_number(self):
        self.allocate(0)
        with self.assertRaisesRegex(ValueError,'already has'):
            records.allocate(self.path,'different-operation','https://github.com/cffbarkman-oss/BLOOM/issues/20','Other')

    def test_other_repository_rejected(self):
        with self.assertRaisesRegex(ValueError,'canonical'):
            records.allocate(self.path,'operation-000','https://github.com/other/repo/issues/1','Wrong authority')
        self.assertFalse(self.path.exists())

    def test_number_does_not_wrap_at_999(self):
        db=records.connect(self.path)
        db.execute("INSERT INTO numbers VALUES(999,'old-op-999','https://github.com/cffbarkman-oss/BLOOM/issues/999','fixture')")
        db.commit();db.close()
        self.assertEqual(self.allocate(1)['id'],'1000')


class CurrentContractTests(unittest.TestCase):
    def task(self,n='001'):
        return {'id':n,'title':'Isolated task','objective':'Fixture','priority':'test',
                'human_owner':'owner','implementor':'WORKING 1','status':'Implementing',
                'base_commit':'a'*40,'specification':{'path':'spec.txt','sha256':'b'*64},
                'approval_source':'owner-fixture','dependencies':[],'scope':['module/'],
                'risk':'LOW','verification':['fixture'],'ownership_epoch':1,'assignment_revision':1,
                'integration_status':'none','acceptance_evidence':[],
                'acceptance_criteria':['All fixture requirements pass'],'review_path':'LOW: CONTROL and CI',
                'production_release':'not-authorized','handoff_reference':None,
                'issue_url':'https://github.com/cffbarkman-oss/BLOOM/issues/20'}

    def test_current_status_and_id(self):
        self.assertIn('001',handoff.check_tasks({'version':3,'tasks':[self.task()]}))

    def test_legacy_id_rejected_only_in_new_contract(self):
        with self.assertRaisesRegex(ValueError,'sequential'):
            handoff.check_tasks({'version':3,'tasks':[self.task('CP-C03') ]})

    def test_preserved_legacy_queue_cannot_enter_control_inbox(self):
        task=self.task('CP-C03');task['status']='implementing'
        legacy={'version':2,'tasks':[task]}
        # Historical inspection remains supported; operational intake is V3-only.
        self.assertIn('CP-C03',handoff.check_tasks(legacy))
        with tempfile.TemporaryDirectory() as temp:
            state=Path(temp)/'control.sqlite'
            with self.assertRaisesRegex(ValueError,'Current task contract required'):
                records.submit(state,Path(temp)/'old-snapshot',legacy,'CP-C03','b'*64,'a'*40)
            self.assertFalse(state.exists(),'Legacy intake must not initialize CONTROL state')

    def test_current_scope_overlap_rejected(self):
        a=self.task();b=self.task('002');b['issue_url']='https://github.com/cffbarkman-oss/BLOOM/issues/21';b['implementor']='CLAUDE 1';b['scope']=['MODULE/nested']
        with self.assertRaisesRegex(ValueError,'Conflicting'):
            handoff.check_tasks({'version':3,'tasks':[a,b]})

    def test_current_unmet_dependency_rejected(self):
        a=self.task();a['dependencies']=['002'];b=self.task('002');b['issue_url']='https://github.com/cffbarkman-oss/BLOOM/issues/21';b['status']='Blocked'
        with self.assertRaisesRegex(ValueError,'not verified'):
            handoff.check_tasks({'version':3,'tasks':[a,b]})

    def test_duplicate_canonical_issue_rejected(self):
        a=self.task();b=self.task('002');b['implementor']='CLAUDE 1';b['scope']=['other/']
        with self.assertRaisesRegex(ValueError,'Duplicate canonical Issue'):
            handoff.check_tasks({'version':3,'tasks':[a,b]})

    def test_ready_for_control_requires_durable_pin(self):
        task=self.task();task['status']='Ready for CONTROL'
        with self.assertRaisesRegex(ValueError,'durable handoff'):
            handoff.check_tasks({'version':3,'tasks':[task]})

    def test_acceptance_criteria_are_not_optional(self):
        task=self.task();task['acceptance_criteria']=[]
        with self.assertRaisesRegex(ValueError,'acceptance criteria'):
            handoff.check_tasks({'version':3,'tasks':[task]})

if __name__=='__main__':unittest.main()
