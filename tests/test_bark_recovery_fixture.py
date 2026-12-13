import copy
import json
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import bark_recovery_fixture as fixture

class RecoveryFixtureTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name).resolve()
        source=Path(__file__).resolve().parents[1]/'docs/bark/workflow-v2/tasks/TASK-002.json'
        self.task=json.loads(source.read_text())
        for name,raw in fixture.expected(self.task,1).items():(self.root/name).write_bytes(raw)
        checkpoint=fixture.identity(self.task)|{'phase':1,'pause_ready':True,
          'files_sha256':{name:fixture.digest(raw) for name,raw in fixture.expected(self.task,1).items()},
          'completed':['phase1 fixture closed and verified'],'remaining':['observed interruption and fresh-session recovery']}
        (self.root/'CHECKPOINT.json').write_text(json.dumps(checkpoint))
        self.pin=fixture.digest((self.root/'CHECKPOINT.json').read_bytes())

    def test_exact_phase1_records_full_modes_without_admission(self):
        r=fixture.verify(self.root,self.task,1)
        self.assertEqual(r['checkpoint_sha256'],self.pin)
        self.assertFalse(r['process_interruption_verified']);self.assertFalse(r['task_admitted'])
        self.assertEqual(r['files']['payload.bin']['bytes'],256)

    def test_binary_tampering_is_rejected(self):
        (self.root/'payload.bin').write_bytes(bytes(reversed(range(256))))
        with self.assertRaisesRegex(ValueError,'bytes mismatch'):fixture.verify(self.root,self.task,1)

    def test_symlink_is_never_followed(self):
        (self.root/'INPUT.txt').unlink();(self.root/'INPUT.txt').symlink_to('/etc/hosts')
        with self.assertRaises(OSError):fixture.verify(self.root,self.task,1)

    def test_changed_identity_and_false_safe_point_are_rejected(self):
        p=self.root/'CHECKPOINT.json';original=json.loads(p.read_text())
        for field,value in [('task_id','001'),('assignment_revision',True),('pause_ready',False),('phase',True)]:
            d=copy.deepcopy(original);d[field]=value;p.write_text(json.dumps(d))
            with self.subTest(field=field),self.assertRaises(ValueError):fixture.verify(self.root,self.task,1)

    def test_checkpoint_hash_map_cannot_self_assert_tampered_bytes(self):
        p=self.root/'CHECKPOINT.json';d=json.loads(p.read_text());d['files_sha256']['payload.bin']='0'*64
        p.write_text(json.dumps(d))
        with self.assertRaisesRegex(ValueError,'file hashes mismatch'):fixture.verify(self.root,self.task,1)

    def test_duplicate_json_identity_is_rejected(self):
        p=self.root/'CHECKPOINT.json';p.write_text(p.read_text()[:-1]+',"task_id":"002"}')
        with self.assertRaisesRegex(ValueError,'Duplicate'):fixture.verify(self.root,self.task,1)

    def test_phase2_requires_exact_original_checkpoint_and_complete_report(self):
        (self.root/'RESULT.txt').write_bytes(fixture.expected(self.task,2)['RESULT.txt'])
        (self.root/'COMPLETION.md').write_text('Synthetic fixture test, not an observed process interruption.\n')
        r=fixture.verify(self.root,self.task,2,self.pin)
        self.assertEqual(r['checkpoint_sha256'],self.pin)
        with self.assertRaisesRegex(ValueError,'external digest'):fixture.verify(self.root,self.task,2)
        p=self.root/'CHECKPOINT.json';p.write_bytes(p.read_bytes()+b'\n')
        with self.assertRaisesRegex(ValueError,'checkpoint changed'):fixture.verify(self.root,self.task,2,self.pin)

    def test_unbound_extra_file_and_mode_change_are_rejected(self):
        report=fixture.verify(self.root,self.task,1);modes={name:r['mode'] for name,r in report['files'].items()}
        (self.root/'payload.bin').chmod(0o700)
        with self.assertRaisesRegex(ValueError,'permission modes'):fixture.verify(self.root,self.task,1,expected_modes=modes)
        (self.root/'extra.txt').write_text('unexpected')
        with self.assertRaisesRegex(ValueError,'Unexpected or missing'):fixture.verify(self.root,self.task,1)

if __name__=='__main__':unittest.main()
