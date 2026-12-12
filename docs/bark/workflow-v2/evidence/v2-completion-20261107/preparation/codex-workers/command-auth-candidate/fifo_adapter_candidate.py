"""Actual FIFO/pipe adapter source for ONE new public-dummy fixture only.

No main/CLI and no import-time I/O. Not installed, executed or qualified under a
worker/native profile. Reuses the earlier helper's bounded nonblocking FIFO and
pipe-output mechanism; adds directory-descriptor pinning and one-read/cleanup
consumption. Never looks up a key, environment, config or arbitrary caller path.
This source is not permission or same-user memory-isolation evidence.
"""
import os
import math
from pathlib import Path
import selectors
import stat
import time

FIXTURE_ID = "v2-completion-auth-r2-20261107"
PRIVATE_ROOT = Path(__file__).parent / "private"
PUBLIC_DUMMY = b"DUMMY_ONLY_COMMAND_AUTH_V2_COMPLETION_20261107"


class FixtureError(ValueError):
    pass


class RetainedTransportError(FixtureError):
    def __init__(self, transport):
        super().__init__("DESCRIPTOR_CLOSE_RECONCILIATION_REQUIRED")
        # Caller must retain this exception/transport; never serialize its repr.
        self.transport = transport


def _identity(metadata):
    return (metadata.st_dev, metadata.st_ino, metadata.st_uid, stat.S_IMODE(metadata.st_mode))


class FixedFifoReader:
    """A new owner-created private fixture; no old consumed operation is opened.

    The transport owner must create exactly PRIVATE_ROOT/FIXTURE_ID/key.pipe
    outside worker writes, with0700 directories and0600 FIFO, and retain the
    real native/helper ownership. This class does not create the fixture, grant
    access, persist credentials or perform any process operation.
    """
    def __init__(self, *, expires_at, identity_type, os_api=os,
                 selector_factory=selectors.DefaultSelector, clock=time.monotonic):
        self.os = os_api
        self.selector_factory = selector_factory
        self.clock = clock
        self.expires_at = expires_at
        self.identity_type = identity_type
        self.fds = []
        self.read_started = False
        self.remove_started = False
        self.closed = False
        try:
            if type(expires_at) not in (int, float) or not math.isfinite(expires_at) or not PRIVATE_ROOT.is_absolute():
                raise FixtureError("INVALID_FIXED_PATH_OR_EXPIRY")
            directory_flags = self.os.O_RDONLY | self.os.O_DIRECTORY | self.os.O_NOFOLLOW | self.os.O_CLOEXEC
            self.root_fd = self._open(str(PRIVATE_ROOT), directory_flags)
            self.root_pin = self._checked_directory(self.root_fd)
            self.parent_fd = self._open(FIXTURE_ID, directory_flags, dir_fd=self.root_fd)
            self.parent_pin = self._checked_directory(self.parent_fd)
            before = self.os.stat("key.pipe", dir_fd=self.parent_fd, follow_symlinks=False)
            self._checked_fifo(before)
            flags = self.os.O_RDONLY | self.os.O_NONBLOCK | self.os.O_NOFOLLOW | self.os.O_CLOEXEC
            self.fifo_fd = self._open("key.pipe", flags, dir_fd=self.parent_fd)
            after = self.os.fstat(self.fifo_fd)
            self._checked_fifo(after)
            if _identity(before) != _identity(after):
                raise FixtureError("FIFO_REPLACED_DURING_OPEN")
            self.fifo_pin = _identity(after)
            self.expected = identity_type(self.parent_pin[0], self.parent_pin[1], after.st_dev,
                                          after.st_ino, after.st_uid, stat.S_IMODE(after.st_mode), True)
            self.identity()
        except BaseException:
            self._close_owned_descriptors()
            raise

    def _open(self, path, flags, **kwargs):
        fd = self.os.open(path, flags, **kwargs)
        self.fds.append(fd)  # Record ownership immediately after the open returns.
        return fd

    def _checked_directory(self, fd):
        value = self.os.fstat(fd)
        if not stat.S_ISDIR(value.st_mode) or stat.S_IMODE(value.st_mode) != 0o700 or value.st_uid != self.os.getuid():
            raise FixtureError("UNTRUSTED_DIRECTORY")
        return _identity(value)

    def _checked_fifo(self, value):
        if not stat.S_ISFIFO(value.st_mode) or stat.S_IMODE(value.st_mode) != 0o600 or value.st_uid != self.os.getuid():
            raise FixtureError("UNTRUSTED_FIFO")

    def identity(self):
        if self.closed:
            raise FixtureError("TRANSPORT_CLOSED")
        if self._checked_directory(self.root_fd) != self.root_pin or self._checked_directory(self.parent_fd) != self.parent_pin:
            raise FixtureError("PINNED_DIRECTORY_CHANGED")
        active_parent = self.os.stat(FIXTURE_ID, dir_fd=self.root_fd, follow_symlinks=False)
        if _identity(active_parent) != self.parent_pin or not stat.S_ISDIR(active_parent.st_mode):
            raise FixtureError("DIRECTORY_ENTRY_CHANGED")
        held = self.os.fstat(self.fifo_fd)
        active = self.os.stat("key.pipe", dir_fd=self.parent_fd, follow_symlinks=False)
        self._checked_fifo(held)
        self._checked_fifo(active)
        if _identity(held) != self.fifo_pin or _identity(active) != self.fifo_pin:
            raise FixtureError("FIFO_ENTRY_CHANGED")
        return self.expected

    def read_bounded(self, maximum):
        if self.read_started or type(maximum) is not int or maximum != len(PUBLIC_DUMMY) + 1:
            raise FixtureError("READ_REENTRY_OR_UNBOUNDED_REQUEST")
        self.read_started = True
        self.identity()
        deadline = min(self.clock() + 5, self.expires_at)
        remaining = deadline - self.clock()
        if remaining <= 0:
            raise TimeoutError("DUMMY_LEASE_EXPIRED")
        with self.selector_factory() as selector:
            selector.register(self.fifo_fd, selectors.EVENT_READ)
            if not selector.select(remaining):
                raise TimeoutError("DUMMY_CHANNEL_TIMEOUT")
            value = self.os.read(self.fifo_fd, maximum)
        self.identity()
        if self.clock() >= deadline or type(value) is not bytes or value != PUBLIC_DUMMY:
            raise FixtureError("EXPIRED_MALFORMED_OR_NON_DUMMY_INPUT")
        return value

    def remove_exact_channel(self, expected):
        # Lease guard must call this only after all exact owned children joined.
        # dir_fd pinning narrows paths; Python unlink still has no inode-CAS.
        # A hostile unsandboxed same-UID writer remains a qualification gap.
        if self.remove_started:
            raise FixtureError("REMOVE_REENTRY_REFUSED")
        self.remove_started = True
        if self.identity() != expected:
            raise FixtureError("REMOVE_IDENTITY_CHANGED")
        self.os.unlink("key.pipe", dir_fd=self.parent_fd)
        self._close_owned_descriptors()
        return True

    def _close_owned_descriptors(self):
        failures = []
        while self.fds:
            fd = self.fds.pop()
            try:
                self.os.close(fd)
            except BaseException:
                failures.append(fd)
        self.closed = not failures
        if failures:
            # Keep unresolved descriptor identities in memory for reconciliation.
            self.fds.extend(reversed(failures))
            raise RetainedTransportError(self) from None


class FixedPrivatePipeOutput:
    """Exactly descriptor1; fixed dummy only, no stderr/log/terminal fallback."""
    def __init__(self, *, os_api=os):
        self.os = os_api
        self.used = False

    def is_private_pipe(self):
        # Type alone does NOT prove the pipe's recipient is the owned native
        # client. The outside launcher/native binding must qualify that fact.
        return stat.S_ISFIFO(self.os.fstat(1).st_mode)

    def write_once(self, value):
        if self.used or type(value) is not bytes or value != PUBLIC_DUMMY:
            raise FixtureError("OUTPUT_REENTRY_UNTRUSTED_SINK_OR_NON_DUMMY")
        self.used = True
        if not self.is_private_pipe():
            raise FixtureError("OUTPUT_REENTRY_UNTRUSTED_SINK_OR_NON_DUMMY")
        return self.os.write(1, value)
