"""Test actual adapter code with a fake syscall table; never open real objects."""
import importlib.util
import os
from pathlib import Path
import stat
import sys
from types import SimpleNamespace
import unittest
from unittest import mock

HERE = Path(__file__).resolve().parent
def load(name, filename):
    spec = importlib.util.spec_from_file_location(name, HERE / filename)
    value = importlib.util.module_from_spec(spec)
    sys.modules[name] = value
    spec.loader.exec_module(value)
    return value

lifecycle = load("lifecycle_for_fifo_tests", "delivery_candidate.py")
adapter = load("fifo_adapter_for_tests", "fifo_adapter_candidate.py")


def metadata(inode, kind, mode):
    return SimpleNamespace(st_dev=1, st_ino=inode, st_uid=501, st_mode=kind | mode)


class FakeOS:
    O_RDONLY, O_DIRECTORY, O_NOFOLLOW, O_CLOEXEC, O_NONBLOCK = [getattr(os, key) for key in
        ["O_RDONLY", "O_DIRECTORY", "O_NOFOLLOW", "O_CLOEXEC", "O_NONBLOCK"]]
    def __init__(self):
        self.root = metadata(101, stat.S_IFDIR, 0o700)
        self.parent = metadata(102, stat.S_IFDIR, 0o700)
        self.fifo = metadata(103, stat.S_IFIFO, 0o600)
        self.active_fifo = self.fifo
        self.active_parent = self.parent
        self.sink = metadata(104, stat.S_IFIFO, 0o600)
        self.read_result = adapter.PUBLIC_DUMMY
        self.opened, self.closed, self.reads, self.writes, self.unlinks = [], [], [], [], []
        self.fail_close = set()

    def getuid(self): return 501
    def open(self, path, flags, **kwargs):
        fd = 10 + len(self.opened)
        self.opened.append((path, flags, kwargs))
        return fd
    def fstat(self, fd): return {10: self.root, 11: self.parent, 12: self.fifo, 1: self.sink}[fd]
    def stat(self, path, **kwargs):
        if path == adapter.FIXTURE_ID: return self.active_parent
        if path == "key.pipe": return self.active_fifo
        raise AssertionError("UNEXPECTED_FAKE_PATH")
    def read(self, fd, maximum):
        self.reads.append((fd, maximum))
        return self.read_result[:maximum]
    def write(self, fd, value):
        self.writes.append((fd, value))
        return len(value)
    def unlink(self, path, **kwargs): self.unlinks.append((path, kwargs))
    def close(self, fd):
        if fd in self.fail_close: raise OSError("PUBLIC_FAKE_CLOSE_FAILURE")
        self.closed.append(fd)


class FakeSelector:
    def __init__(self, *, ready=True): self.ready = ready
    def __enter__(self): return self
    def __exit__(self, *args): return False
    def register(self, fd, event): self.registration = (fd, event)
    def select(self, timeout):
        if not 0 < timeout <= 5: raise AssertionError("UNBOUNDED_TIMEOUT")
        return [(None, None)] if self.ready else []


class FifoAdapterTests(unittest.TestCase):
    def setUp(self):
        self.guards = [mock.patch(name, side_effect=AssertionError("REAL_RUNTIME_FORBIDDEN")) for name in
                       ["os.open", "os.read", "os.write", "os.unlink", "subprocess.Popen", "socket.socket", "ctypes.CDLL"]]
        for guard in self.guards:
            guard.start(); self.addCleanup(guard.stop)
        self.os = FakeOS()
        self.clock_time = 11
        self.clock = lambda: self.clock_time

    def reader(self, ready=True):
        return adapter.FixedFifoReader(expires_at=20, identity_type=lifecycle.ChannelIdentity,
            os_api=self.os, selector_factory=lambda: FakeSelector(ready=ready), clock=self.clock)

    def test_actual_reader_guard_and_pipe_source_bind_with_fake_syscalls(self):
        reader = self.reader()
        op = lifecycle.DummyDelivery(reader.expected, now=10, expires_at=20, clock=self.clock)
        child = object(); op.retain_owned_child(child)
        op.deliver(reader, adapter.FixedPrivatePipeOutput(os_api=self.os), now=11)
        self.assertEqual(self.os.writes, [(1, adapter.PUBLIC_DUMMY)])
        op.observe_joined(child, 0)
        op.cleanup(reader, reader.remove_exact_channel)
        self.assertEqual(self.os.unlinks, [("key.pipe", {"dir_fd": 11})])
        self.assertEqual(self.os.closed, [12, 11, 10])
        self.assertEqual(op.summary()["state"], "CLEANED")

    def test_private_directory_mode_mismatch_closes_owned_fd(self):
        self.os.root.st_mode = stat.S_IFDIR | 0o755
        with self.assertRaisesRegex(adapter.FixtureError, "UNTRUSTED_DIRECTORY"):
            self.reader()
        self.assertEqual(self.os.closed, [10])

    def test_fifo_symlink_or_wrong_owner_rejected_before_read(self):
        for kind, owner in [(stat.S_IFLNK, 501), (stat.S_IFIFO, 502)]:
            self.os = FakeOS()
            self.os.fifo.st_mode = kind | 0o600
            self.os.fifo.st_uid = owner
            with self.assertRaises(adapter.FixtureError): self.reader()
            self.assertEqual(self.os.reads, [])

    def test_entry_or_parent_replacement_fails_identity(self):
        for replacement in ["fifo", "parent"]:
            self.os = FakeOS(); reader = self.reader()
            if replacement == "fifo": self.os.active_fifo = metadata(999, stat.S_IFIFO, 0o600)
            else: self.os.active_parent = metadata(999, stat.S_IFDIR, 0o700)
            with self.assertRaises(adapter.FixtureError): reader.identity()
            self.assertEqual(self.os.unlinks, [])

    def test_empty_malformed_or_oversized_input_is_not_delivered(self):
        for payload in [b"", b"PUBLIC_WRONG", adapter.PUBLIC_DUMMY + b"X"]:
            self.os = FakeOS(); reader = self.reader(); self.os.read_result = payload
            with self.assertRaisesRegex(adapter.FixtureError, "NON_DUMMY_INPUT"):
                reader.read_bounded(len(adapter.PUBLIC_DUMMY) + 1)
            self.assertEqual(self.os.writes, [])

    def test_timeout_consumes_read_without_retry(self):
        reader = self.reader(ready=False)
        with self.assertRaises(TimeoutError): reader.read_bounded(len(adapter.PUBLIC_DUMMY) + 1)
        with self.assertRaisesRegex(adapter.FixtureError, "READ_REENTRY"):
            reader.read_bounded(len(adapter.PUBLIC_DUMMY) + 1)
        self.assertEqual(self.os.reads, [])

    def test_expired_lease_does_not_read(self):
        reader = self.reader(); self.clock_time = 20
        with self.assertRaises(TimeoutError): reader.read_bounded(len(adapter.PUBLIC_DUMMY) + 1)
        self.assertEqual(self.os.reads, [])

    def test_second_emission_regular_sink_and_wrong_bytes_fail(self):
        output = adapter.FixedPrivatePipeOutput(os_api=self.os)
        output.write_once(adapter.PUBLIC_DUMMY)
        with self.assertRaises(adapter.FixtureError): output.write_once(adapter.PUBLIC_DUMMY)
        self.assertEqual(len(self.os.writes), 1)
        self.os.sink.st_mode = stat.S_IFREG | 0o600
        with self.assertRaises(adapter.FixtureError): adapter.FixedPrivatePipeOutput(os_api=self.os).write_once(adapter.PUBLIC_DUMMY)
        with self.assertRaises(adapter.FixtureError): adapter.FixedPrivatePipeOutput(os_api=self.os).write_once(b"PUBLIC_WRONG")

    def test_cleanup_reentry_never_unlinks_twice(self):
        reader = self.reader()
        reader.remove_exact_channel(reader.expected)
        with self.assertRaisesRegex(adapter.FixtureError, "REMOVE_REENTRY"):
            reader.remove_exact_channel(reader.expected)
        self.assertEqual(len(self.os.unlinks), 1)

    def test_cleanup_close_failure_retains_transport_in_exception(self):
        reader = self.reader(); self.os.fail_close.add(12)
        with self.assertRaises(adapter.RetainedTransportError) as caught:
            reader.remove_exact_channel(reader.expected)
        self.assertIs(caught.exception.transport, reader)
        self.assertEqual(reader.fds, [12])
        self.assertFalse(reader.closed)


if __name__ == "__main__":
    unittest.main(verbosity=2)
