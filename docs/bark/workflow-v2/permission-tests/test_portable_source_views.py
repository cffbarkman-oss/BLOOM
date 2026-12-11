"""Faults for shared public-source view; in-memory public packet bytes only."""
import hashlib
import io
import json
from pathlib import Path
import stat
import sys
import types
import unittest
from unittest import mock

HERE=Path(__file__).parent
raw=(HERE/'portable_source_views.py').read_bytes()
m=types.ModuleType('offline_shared_source_views');m.__file__=str(HERE/'portable_source_views.py')
sys.modules[m.__name__]=m;exec(compile(raw,m.__file__,'exec'),m.__dict__)
PACKET=Path('/PUBLIC-IN-MEMORY-ROOT')


def source(body='pass'):
    return ('import unittest, pathlib, importlib.util, io, os, socket, sqlite3, signal\n'
        'class PublicOnly(unittest.TestCase):\n    def test_public(self):\n        '+body+'\n').encode()


def memory_packet(files,mutation=None,symlink=None):
    raw=json.dumps({'files':{name:{'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()} for name,data in files.items()}},sort_keys=True).encode()
    counts={'manifest':0};reads=[]
    def reading(path):
        path=Path(path);reads.append(str(path))
        if path==PACKET/'MANIFEST.json':
            counts['manifest']+=1
            return raw+b' ' if mutation=='manifest' and counts['manifest']>1 else raw
        name=str(path.relative_to(PACKET))
        if mutation=='missing':raise FileNotFoundError('PUBLIC_MISSING')
        return files[name]+(b'\n' if mutation=='changed' else b'')
    def meta(path):
        if mutation=='hardlink':return types.SimpleNamespace(st_mode=stat.S_IFREG|0o600,st_nlink=2)
        return types.SimpleNamespace(st_mode=stat.S_IFREG|0o600,st_nlink=1)
    return raw,reading,meta,reads


class SourceViewFaults(unittest.TestCase):
    def verify(self,files,*,mutation=None,symlink=None):
        raw,read,meta,reads=memory_packet(files,mutation,symlink)
        with mock.patch.object(Path,'resolve',lambda self,*a,**kw:self),mock.patch.object(Path,'is_symlink',lambda self:self==symlink), \
             mock.patch.object(Path,'lstat',meta),mock.patch.object(Path,'read_bytes',read):
            frozen,after,_,_=m._read_packet(PACKET,hashlib.sha256(raw).hexdigest());after()
        return frozen,reads

    def run_public(self,body,expected=1):
        location=Path('/DECLARED-PUBLIC/test.py')
        return m._execute({location:source(body)},[('public_fixture',location,expected)])[0]

    def test_matching_public_packet_has_exact_bytes(self):
        files={'test.py':source()};frozen,reads=self.verify(files)
        self.assertEqual(frozen,files);self.assertEqual(reads.count(str(PACKET/'MANIFEST.json')),2)

    def test_changed_missing_symlink_hardlink_and_manifest_drift_fail(self):
        for mutation in ('changed','missing','hardlink','manifest'):
            with self.subTest(mutation=mutation),self.assertRaises((ValueError,FileNotFoundError)):
                self.verify({'test.py':source()},mutation=mutation)
        for path in (PACKET/'MANIFEST.json',PACKET/'test.py',PACKET/'sources'):
            name='sources/test.py' if path.name=='sources' else 'test.py'
            with self.assertRaises(ValueError):self.verify({name:source()},symlink=path)

    def test_absolute_and_parent_traversal_members_never_read(self):
        for name in ('/PUBLIC-OUTSIDE.py','../PUBLIC-OUTSIDE.py','source/../test.py'):
            with self.assertRaises(ValueError):self.verify({name:source()})

    def test_source_load_is_exact_and_outer_filter_does_not_suppress_it(self):
        with mock.patch.object(unittest.defaultTestLoader,'testNamePatterns',['*NO_NESTED_MATCH*']):
            result=self.run_public('self.assertTrue(True)')
        self.assertTrue(result['successful']);self.assertEqual(result['tests_run'],1)

    def test_unmapped_private_state_open_read_and_code_never_fall_back(self):
        bodies=["self.assertRaises(AssertionError, pathlib.Path('/PRIVATE-INDEX-NOT-READ').read_bytes)",
            "self.assertRaises(AssertionError, open, '/PRIVATE-INDEX-NOT-READ', 'rb')",
            "self.assertRaises(AssertionError, io.open, '/PRIVATE-INDEX-NOT-READ', 'rb')",
            "self.assertRaises(AssertionError, pathlib.Path('/PRIVATE-INDEX-NOT-READ').open, 'rb')",
            "self.assertRaises(AssertionError, importlib.util.spec_from_file_location, 'foreign', '/PRIVATE-CODE-NOT-READ.py')"]
        for body in bodies:
            with self.subTest(body=body):self.assertTrue(self.run_public(body)['successful'])

    def test_source_can_read_declared_bytes_only_in_memory(self):
        location=Path('/DECLARED-PUBLIC/test.py');data=Path('/DECLARED-PUBLIC/context.txt')
        body="self.assertEqual(pathlib.Path('/DECLARED-PUBLIC/context.txt').read_text(), 'PUBLIC CONTEXT')"
        result=m._execute({location:source(body),data:b'PUBLIC CONTEXT'},[('declared',location,1)])[0]
        self.assertTrue(result['successful'])

    def test_zero_or_incomplete_suite_is_not_success(self):
        result=self.run_public('pass',expected=2)
        self.assertFalse(result['successful']);self.assertEqual(result['tests_run'],1)

    def test_driver_runtime_fd_input_store_signal_and_filesystem_calls_are_trapped(self):
        bodies=["self.assertRaises(AssertionError, os.open, '/PRIVATE-NOT-OPENED', os.O_RDONLY)",
            "self.assertRaises(AssertionError, os.mkdir, '/PUBLIC-NOT-CREATED')",
            "self.assertRaises(AssertionError, os.chmod, '/PUBLIC-NOT-CHANGED', 448)",
            "self.assertRaises(AssertionError, sqlite3.connect, '/PRIVATE-NOT-CONNECTED')",
            "self.assertRaises(AssertionError, socket.create_connection, ('example.invalid', 443))",
            "self.assertRaises(AssertionError, input, 'NO ACTUAL OWNER PROMPT')",
            "self.assertRaises(AssertionError, signal.pause)"]
        for body in bodies:
            with self.subTest(body=body):self.assertTrue(self.run_public(body)['successful'])


if __name__=='__main__':unittest.main(verbosity=2)
