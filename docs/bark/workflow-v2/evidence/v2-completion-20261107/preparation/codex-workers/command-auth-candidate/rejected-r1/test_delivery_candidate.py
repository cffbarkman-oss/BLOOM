"""Offline public-dummy tests. Adapters fake all I/O; no process/probe/network."""
import importlib.util
from pathlib import Path
import sys
import unittest
from unittest import mock

spec = importlib.util.spec_from_file_location("delivery_candidate", Path(__file__).with_name("delivery_candidate.py"))
module = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = module
spec.loader.exec_module(module)


class FakeChannel:
    def __init__(self, identity, data=module.PUBLIC_DUMMY):
        self.value = identity
        self.data = data
        self.reads = 0

    def identity(self):
        return self.value

    def read_bounded(self, limit):
        self.reads += 1
        return self.data[:limit]


class FakeOutput:
    def __init__(self, *, private=True, result=None):
        self.private = private
        self.result = result
        self.calls = 0

    def is_private_pipe(self):
        return self.private

    def write_once(self, value):
        self.calls += 1
        if isinstance(self.result, BaseException):
            raise self.result
        return len(value) if self.result is None else self.result


class LifecycleTests(unittest.TestCase):
    def setUp(self):
        # Trap accidental runtime calls; the source candidate needs none.
        self.guards = [mock.patch(name, side_effect=AssertionError("OFFLINE_RUNTIME_FORBIDDEN"))
                       for name in ["subprocess.Popen", "socket.socket", "ctypes.CDLL", "os.open", "os.unlink"]]
        for guard in self.guards:
            guard.start()
            self.addCleanup(guard.stop)
        self.identity = module.ChannelIdentity(1, 101, 1, 102, 501, 0o600, True)
        self.op = module.DummyDelivery(self.identity, now=10, expires_at=20)
        self.channel = FakeChannel(self.identity)
        self.output = FakeOutput()
        self.removals = []

    def remove(self, identity):
        self.removals.append(identity)
        return True

    def test_one_native_callback_and_exact_join_allow_cleanup(self):
        child = object()
        self.op.retain_owned_child(child)
        self.op.deliver(self.channel, self.output, now=11)
        self.op.observe_joined(child, 0)
        self.op.cleanup(self.channel, self.remove)
        self.assertEqual(self.op.summary()["state"], "CLEANED")
        self.assertEqual(self.op.summary()["complete_dummy_token_emissions"], 1)
        self.assertEqual(self.removals, [self.identity])

    def test_second_callback_never_reads_or_emits(self):
        self.op.deliver(self.channel, self.output, now=11)
        with self.assertRaisesRegex(module.ClosedDelivery, "REENTRY_REFUSED"):
            self.op.deliver(self.channel, self.output, now=12)
        self.assertEqual((self.channel.reads, self.output.calls), (1, 1))

    def test_401_followed_by_callback_has_no_refresh_or_fallback(self):
        self.op.deliver(self.channel, self.output, now=11)
        self.op.provider_unauthorized()
        with self.assertRaises(module.ClosedDelivery):
            self.op.deliver(self.channel, self.output, now=12)
        self.assertEqual(self.op.summary()["state"], "PROVIDER_REJECTED")
        self.assertEqual((self.channel.reads, self.output.calls), (1, 1))

    def test_reentrant_writer_callback_is_blocked(self):
        def recurse(value):
            self.op.deliver(self.channel, self.output, now=11)
        self.output.write_once = recurse
        with self.assertRaises(module.ClosedDelivery):
            self.op.deliver(self.channel, self.output, now=11)
        self.assertEqual(self.op.summary()["state"], "RECONCILIATION_REQUIRED")
        self.assertEqual(self.channel.reads, 1)

    def test_empty_malformed_nonbytes_and_oversized_values_emit_nothing(self):
        for value in [b"", b"PUBLIC_WRONG_DUMMY", module.PUBLIC_DUMMY + b"X", "text"]:
            with self.subTest(kind=type(value).__name__, length=len(value)):
                op = module.DummyDelivery(self.identity, now=10, expires_at=20)
                output = FakeOutput()
                with self.assertRaisesRegex(module.ClosedDelivery, "MALFORMED_OR_NON_DUMMY_INPUT"):
                    op.deliver(FakeChannel(self.identity, value), output, now=11)
                self.assertEqual(output.calls, 0)

    def test_expiry_clock_reversal_nan_and_boundary_emit_nothing(self):
        for now in [9, 20, 21, float("nan"), float("inf"), True]:
            with self.subTest(now=str(now)):
                op = module.DummyDelivery(self.identity, now=10, expires_at=20)
                with self.assertRaisesRegex(module.ClosedDelivery, "EXPIRED_OR_INVALID_CLOCK"):
                    op.deliver(self.channel, self.output, now=now)
        self.assertEqual((self.channel.reads, self.output.calls), (0, 0))

    def test_wrong_channel_and_parent_inode_refuse_delivery(self):
        self.channel.value = module.ChannelIdentity(1, 999, 1, 102, 501, 0o600, True)
        with self.assertRaisesRegex(module.ClosedDelivery, "CHANNEL_IDENTITY_CHANGED"):
            self.op.deliver(self.channel, self.output, now=11)
        self.assertEqual((self.channel.reads, self.output.calls), (0, 0))

    def test_regular_or_terminal_output_sink_refused_before_read(self):
        with self.assertRaisesRegex(module.ClosedDelivery, "UNQUALIFIED_OUTPUT_SINK"):
            self.op.deliver(self.channel, FakeOutput(private=False), now=11)
        self.assertEqual(self.channel.reads, 0)

    def test_partial_or_interrupted_output_consumes_operation(self):
        for result in [0, 5, True, KeyboardInterrupt()]:
            with self.subTest(kind=type(result).__name__):
                op = module.DummyDelivery(self.identity, now=10, expires_at=20)
                with self.assertRaises(module.ClosedDelivery):
                    op.deliver(self.channel, FakeOutput(result=result), now=11)
                self.assertEqual(op.summary()["state"], "RECONCILIATION_REQUIRED")
                self.assertTrue(op.summary()["partial_or_uncertain_output"])
                with self.assertRaises(module.ClosedDelivery):
                    op.deliver(self.channel, FakeOutput(), now=11)

    def test_interrupt_retains_child_and_refuses_early_cleanup(self):
        child = object()
        self.op.retain_owned_child(child)
        self.op.interrupt()
        with self.assertRaisesRegex(module.ClosedDelivery, "UNQUIESCED_OWNERS_RETAINED"):
            self.op.cleanup(self.channel, self.remove)
        self.assertEqual(self.removals, [])
        self.assertIs(self.op.children[0].handle, child)
        self.op.observe_joined(child, -2)
        self.op.cleanup(self.channel, self.remove)
        self.assertEqual(self.op.summary()["state"], "CLEANED")

    def test_wrong_child_identity_does_not_release_owned_handle(self):
        child = object()
        self.op.retain_owned_child(child)
        with self.assertRaisesRegex(module.ClosedDelivery, "UNOWNED_OR_INVALID_JOIN"):
            self.op.observe_joined(object(), 0)
        self.assertFalse(self.op.children[0].joined)
        self.assertIs(self.op.children[0].handle, child)

    def test_cleanup_mismatch_does_not_delete_other_channel(self):
        self.op.interrupt()
        self.channel.value = module.ChannelIdentity(1, 101, 1, 999, 501, 0o600, True)
        with self.assertRaisesRegex(module.ClosedDelivery, "CLEANUP_IDENTITY_CHANGED"):
            self.op.cleanup(self.channel, self.remove)
        self.assertEqual(self.removals, [])

    def test_unconfirmed_and_interrupted_cleanup_remain_reconciling(self):
        for cleanup in [lambda identity: False, mock.Mock(side_effect=KeyboardInterrupt())]:
            op = module.DummyDelivery(self.identity, now=10, expires_at=20)
            op.interrupt()
            with self.assertRaises(module.ClosedDelivery):
                op.cleanup(self.channel, cleanup)
            self.assertFalse(op.summary()["cleanup_completed"])
            self.assertEqual(op.summary()["state"], "RECONCILIATION_REQUIRED")

    def test_summary_contains_no_payload_or_handles(self):
        self.op.deliver(self.channel, self.output, now=11)
        import json
        data = json.dumps(self.op.summary())
        self.assertNotIn(module.PUBLIC_DUMMY.decode(), data)
        self.assertNotIn("owner_uid", data)
        self.assertFalse(self.op.summary()["real_key_supported"])
        self.assertFalse(self.op.summary()["runtime_adapter_bound"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
