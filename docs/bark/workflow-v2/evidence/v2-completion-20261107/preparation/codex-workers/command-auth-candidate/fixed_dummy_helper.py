"""Unadopted native auth.command entrypoint for ONE fixed PUBLIC DUMMY only.

Never creates a fixture, looks up secrets/environment/config, spawns a process,
contacts an endpoint, changes permissions or cleans up another process/channel.
No runtime invocation of this entrypoint is authorized by source preparation.
"""
import importlib.util
import json
import math
import os
from pathlib import Path
import stat
import sys
import time


def _load_source(name, filename):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).parent / filename)
    value = importlib.util.module_from_spec(spec)
    sys.modules[name] = value
    spec.loader.exec_module(value)
    return value


adapter = _load_source("bark_dummy_fifo_candidate", "fifo_adapter_candidate.py")
lifecycle = _load_source("bark_dummy_lifecycle_candidate", "delivery_candidate.py")


def load_public_operation(reader, os_api):
    """Fixed known public metadata, never a token or free-form source lookup."""
    fd = os_api.open("operation.json", os_api.O_RDONLY | os_api.O_NOFOLLOW | os_api.O_CLOEXEC,
                     dir_fd=reader.parent_fd)
    reader.fds.append(fd)
    meta = os_api.fstat(fd)
    if (not stat.S_ISREG(meta.st_mode) or stat.S_IMODE(meta.st_mode) != 0o600 or
            meta.st_uid != os_api.getuid() or not 0 < meta.st_size <= 4096):
        raise adapter.FixtureError("INVALID_PUBLIC_OPERATION_METADATA")
    raw = os_api.read(fd, 4097)
    if len(raw) != meta.st_size or len(raw) > 4096:
        raise adapter.FixtureError("PUBLIC_OPERATION_METADATA_SIZE_CHANGED")
    data = json.loads(raw)
    expected_keys = {"version", "fixture_id", "monotonic_expires_at", "channel"}
    if (type(data) is not dict or set(data) != expected_keys or type(data["version"]) is not int or
            data["version"] != 1 or data["fixture_id"] != adapter.FIXTURE_ID):
        raise adapter.FixtureError("INVALID_PUBLIC_OPERATION_BINDING")
    expiry = data["monotonic_expires_at"]
    channel_keys = {"parent_device", "parent_inode", "device", "inode", "owner_uid", "mode", "is_fifo"}
    channel = data["channel"]
    if (type(expiry) not in (int, float) or not math.isfinite(expiry) or
            type(channel) is not dict or set(channel) != channel_keys or
            any(type(value) is not int for key, value in channel.items() if key != "is_fifo") or
            channel.get("is_fifo") is not True):
        raise adapter.FixtureError("INVALID_PUBLIC_OPERATION_FIELDS")
    expected = lifecycle.ChannelIdentity(**channel)
    if reader.identity() != expected:
        raise adapter.FixtureError("PUBLIC_OPERATION_CHANNEL_CHANGED")
    return expiry


def consume_fixed_callback(reader, os_api):
    """Non-secret exclusive marker persists even on error; never delete/reuse."""
    fd = os_api.open(".callback.started", os_api.O_WRONLY | os_api.O_CREAT | os_api.O_EXCL |
                     os_api.O_NOFOLLOW | os_api.O_CLOEXEC, 0o600, dir_fd=reader.parent_fd)
    reader.fds.append(fd)
    value = os_api.fstat(fd)
    if (not stat.S_ISREG(value.st_mode) or stat.S_IMODE(value.st_mode) != 0o600 or
            value.st_uid != os_api.getuid()):
        raise adapter.FixtureError("INVALID_CALLBACK_MARKER")
    marker = (adapter.FIXTURE_ID + "\n").encode("ascii")
    if os_api.write(fd, marker) != len(marker):
        raise adapter.FixtureError("PARTIAL_CALLBACK_MARKER")
    os_api.fsync(fd)
    os_api.fsync(reader.parent_fd)


def main(argv=None, *, os_api=os, clock=time.monotonic, reader_factory=adapter.FixedFifoReader,
         output_factory=adapter.FixedPrivatePipeOutput):
    # Native auth commands receive no stdin. No field is read from stdin/env.
    argv = sys.argv if argv is None else argv
    if len(argv) != 1:
        return 78
    reader = None
    outcome = 78
    try:
        now = clock()
        # Temporary open ceiling only; exact owner-recorded expiry is mandatory
        # before consumption/read. This is not a model execution time limit.
        reader = reader_factory(expires_at=now + 5, identity_type=lifecycle.ChannelIdentity,
                                os_api=os_api, clock=clock)
        expiry = load_public_operation(reader, os_api)
        if expiry <= now:
            return 78
        reader.expires_at = min(expiry, now + 5)
        output = output_factory(os_api=os_api)
        if output.is_private_pipe() is not True:
            return 78
        # Consume before FIFO input/output. A callback after401 gets EEXIST;
        # marker removal, refresh and fallback are deliberately unsupported.
        consume_fixed_callback(reader, os_api)
        lease = lifecycle.DummyDelivery(reader.expected, now=now, expires_at=reader.expires_at, clock=clock)
        lease.deliver(reader, output, now=clock())
        outcome = 0
    except BaseException:
        outcome = 78  # No input, traceback, token or exception repr is printed.
    finally:
        if reader is not None:
            try:
                reader._close_owned_descriptors()
            except BaseException:
                # Source owner must retain/reconcile native helper exit and the
                # exact fixture before cleanup; no automatic native retry.
                outcome = 78
    return outcome


if __name__ == "__main__":
    raise SystemExit(main())
