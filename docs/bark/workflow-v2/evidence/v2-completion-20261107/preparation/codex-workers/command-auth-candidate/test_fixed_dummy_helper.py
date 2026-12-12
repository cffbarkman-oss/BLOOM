"""Offline integration of fixed helper, real adapter SOURCE and fake syscalls."""
import importlib.util
import json
from pathlib import Path
import stat
import sys
import unittest
from unittest import mock

HERE = Path(__file__).resolve().parent
def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, HERE / filename)
    value = importlib.util.module_from_spec(spec); sys.modules[name] = value
    spec.loader.exec_module(value); return value

fixture_tests = load("fifo_test_support", "test_fifo_adapter_candidate.py")
helper = load("fixed_helper_under_test", "fixed_dummy_helper.py")


class HelperOS(fixture_tests.FakeOS):
    O_WRONLY, O_CREAT, O_EXCL = 1, 512, 2048
    def __init__(self, *, marker_exists=False):
        super().__init__()
        self.marker_exists = marker_exists
        self.meta = {"version": 1, "fixture_id": helper.adapter.FIXTURE_ID,
                     "monotonic_expires_at": 20,
                     "channel": {"parent_device": 1, "parent_inode": 102, "device": 1,
                                 "inode": 103, "owner_uid": 501, "mode": 0o600, "is_fifo": True}}
        self.metadata_bytes = None
        self.fsyncs = []
        self.partial_sink = False

    def open(self, path, flags, mode=None, **kwargs):
        if path == ".callback.started":
            if self.marker_exists: raise FileExistsError("PUBLIC_DUMMY_MARKER_EXISTS")
            self.marker_exists = True
        return super().open(path, flags, **kwargs)

    def fstat(self, fd):
        if fd in (13, 14):
            value = fixture_tests.metadata(200 + fd, stat.S_IFREG, 0o600)
            value.st_size = len(self.operation_bytes()) if fd == 13 else 0
            return value
        return super().fstat(fd)

    def operation_bytes(self):
        return self.metadata_bytes if self.metadata_bytes is not None else json.dumps(self.meta).encode()

    def read(self, fd, maximum):
        if fd == 13:
            self.reads.append((fd, maximum)); return self.operation_bytes()[:maximum]
        return super().read(fd, maximum)

    def write(self, fd, value):
        result = super().write(fd, value)
        return 5 if fd == 1 and self.partial_sink else result

    def fsync(self, fd): self.fsyncs.append(fd)


class FixedHelperTests(unittest.TestCase):
    def setUp(self):
        self.guards = [mock.patch(name, side_effect=AssertionError("REAL_RUNTIME_FORBIDDEN")) for name in
                       ["os.open", "os.read", "os.write", "os.unlink", "os.fsync", "subprocess.Popen", "socket.socket", "ctypes.CDLL"]]
        for guard in self.guards:
            guard.start(); self.addCleanup(guard.stop)
        self.os = HelperOS()

    def run_helper(self, *, selector_factory=fixture_tests.FakeSelector):
        def reader_factory(**kwargs):
            return helper.adapter.FixedFifoReader(selector_factory=selector_factory, **kwargs)
        return helper.main(["fixed_dummy_helper.py"], os_api=self.os, clock=lambda: 11,
                           reader_factory=reader_factory)

    def test_exact_helper_reads_fixed_public_metadata_and_emits_dummy_once(self):
        self.assertEqual(self.run_helper(), 0)
        self.assertEqual([call for call in self.os.writes if call[0] == 1], [(1, helper.adapter.PUBLIC_DUMMY)])
        self.assertTrue(self.os.marker_exists)
        self.assertEqual(self.os.fsyncs, [14, 11])
        self.assertEqual(self.os.closed, [14, 13, 12, 11, 10])
        self.assertEqual(self.os.unlinks, [])

    def test_existing_marker_after401_refuses_second_callback_before_fifo_read(self):
        self.os = HelperOS(marker_exists=True)
        self.assertEqual(self.run_helper(), 78)
        self.assertEqual([call for call in self.os.reads if call[0] == 12], [])
        self.assertEqual(self.os.writes, [])
        self.assertTrue(self.os.marker_exists)

    def test_malformed_metadata_or_unknown_fields_never_read_fifo(self):
        for raw in [b"{", b"{}", json.dumps({"version": 1, "unexpected": "PUBLIC_DUMMY"}).encode()]:
            self.os = HelperOS(); self.os.metadata_bytes = raw
            self.assertEqual(self.run_helper(), 78)
            self.assertEqual([call for call in self.os.reads if call[0] == 12], [])
            self.assertEqual(self.os.writes, [])

    def test_expired_or_wrong_channel_metadata_never_read_fifo(self):
        for field in ["expiry", "channel"]:
            self.os = HelperOS()
            if field == "expiry": self.os.meta["monotonic_expires_at"] = 11
            else: self.os.meta["channel"]["inode"] = 999
            self.assertEqual(self.run_helper(), 78)
            self.assertEqual([call for call in self.os.reads if call[0] == 12], [])
            self.assertEqual(self.os.writes, [])

    def test_partial_stdout_fails_without_retry_and_marker_stays(self):
        self.os.partial_sink = True
        self.assertEqual(self.run_helper(), 78)
        self.assertEqual(len([call for call in self.os.writes if call[0] == 1]), 1)
        self.assertTrue(self.os.marker_exists)

    def test_interrupted_read_fails_without_output_or_marker_removal(self):
        class InterruptedSelector(fixture_tests.FakeSelector):
            def select(self, timeout): raise KeyboardInterrupt()
        self.assertEqual(self.run_helper(selector_factory=InterruptedSelector), 78)
        self.assertEqual([call for call in self.os.writes if call[0] == 1], [])
        self.assertTrue(self.os.marker_exists)
        self.assertEqual(self.os.unlinks, [])

    def test_regular_stdout_and_non_dummy_fifo_data_never_emit(self):
        self.os.sink.st_mode = stat.S_IFREG | 0o600
        self.assertEqual(self.run_helper(), 78)
        self.assertEqual(self.os.writes, [])
        self.os = HelperOS(); self.os.read_result = b"PUBLIC_NOT_THE_DUMMY"
        self.assertEqual(self.run_helper(), 78)
        self.assertEqual([call for call in self.os.writes if call[0] == 1], [])

    def test_close_failure_returns_reconciliation_exit_not_success(self):
        self.os.fail_close.add(12)
        self.assertEqual(self.run_helper(), 78)
        self.assertTrue(self.os.marker_exists)

    def test_unexpected_args_rejected_before_open(self):
        self.assertEqual(helper.main(["helper", "unapproved-argument"], os_api=self.os), 78)
        self.assertEqual(self.os.opened, [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
