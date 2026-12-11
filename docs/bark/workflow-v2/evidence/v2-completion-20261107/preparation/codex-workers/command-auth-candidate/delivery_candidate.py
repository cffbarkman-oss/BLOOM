"""DUMMY-ONLY lifecycle hardening for the existing native-auth FIFO fixture.

Source candidate only: no CLI, process launch, filesystem/network/credential I/O,
real-key support or live configuration. The existing reviewed FIFO adapters must
be bound and independently reviewed before any separately admitted runtime test.
This module does not establish OS process, memory, descriptor or sandbox secrecy.
"""
from dataclasses import dataclass
import math

PUBLIC_DUMMY = b"DUMMY_ONLY_COMMAND_AUTH_V2_COMPLETION_20261107"


class ClosedDelivery(ValueError):
    """A bounded failure; no source exception or input data is interpolated."""


@dataclass(frozen=True)
class ChannelIdentity:
    """Identity observed by a future reviewed transport, never arbitrary PIDs."""
    parent_device: int
    parent_inode: int
    device: int
    inode: int
    owner_uid: int
    mode: int
    is_fifo: bool


@dataclass
class OwnedChild:
    handle: object
    joined: bool = False
    exit_code: int | None = None


class DummyDelivery:
    """One owner-created operation; one token emission, with no re-entry.

    The owner retains this object outside worker execution until cleanup or
    explicit reconciliation. Secret/channel ownership must not be inferred from
    a caller-supplied dictionary; actual transport binding remains unqualified.
    """
    def __init__(self, identity, *, now, expires_at, clock):
        if not isinstance(identity, ChannelIdentity) or identity.mode != 0o600 or not identity.is_fifo:
            raise ClosedDelivery("INVALID_INITIAL_CHANNEL")
        if not self._valid_time(now) or not self._valid_time(expires_at) or expires_at <= now or not callable(clock):
            raise ClosedDelivery("INVALID_EXPIRY")
        self.identity = identity
        self.started = now
        self.expires_at = expires_at
        self.clock = clock
        self.last_observed_time = now
        self.state = "READY"
        self.attempts = 0
        self.emissions = 0
        self.output_attempted = False
        self.reasons = []
        self.children = []
        self.cleanup_attempted = False
        self.cleanup_completed = False

    @staticmethod
    def _valid_time(value):
        return type(value) in (int, float) and math.isfinite(value)

    def _stop(self, reason, state="CLOSED"):
        self.state = state
        self.reasons.append(reason)
        raise ClosedDelivery(reason)

    def _require_state(self, expected):
        if self.state != expected:
            # An adapter can trigger interruption,401 or nested admission. Never
            # overwrite that observation with a later outer-callback success.
            self._stop("CALLBACK_CHANGED_OPERATION_STATE", self.state)

    def _check_lifetime(self):
        # Every callback may block or interrupt: recheck both state and expiry.
        observed_now = self.clock()
        self._require_state("DELIVERING")
        if not self._valid_time(observed_now) or observed_now < self.last_observed_time or observed_now >= self.expires_at:
            self._stop("EXPIRED_OR_INVALID_CLOCK")
        self.last_observed_time = observed_now

    def retain_owned_child(self, handle):
        # Retain exactly the caller-owned object, never search or signal a PID.
        if handle is None or any(child.handle is handle for child in self.children) or self.state != "READY":
            self._stop("INVALID_CHILD_REGISTRATION", "RECONCILIATION_REQUIRED")
        self.children.append(OwnedChild(handle))

    def observe_joined(self, handle, exit_code):
        child = next((child for child in self.children if child.handle is handle), None)
        if child is None or child.joined or type(exit_code) is not int:
            self._stop("UNOWNED_OR_INVALID_JOIN", "RECONCILIATION_REQUIRED")
        child.joined = True
        child.exit_code = exit_code

    def deliver(self, channel, output, *, now):
        """Inject reviewed adapters; consume before reading/writing any payload.

        channel.identity() -> ChannelIdentity; channel.read_bounded(maximum) -> bytes
        output.is_private_pipe() -> bool; output.write_once(bytes) -> byte count
        Adapters MUST be bound by the outside-profile owner, not a worker input.
        """
        self.attempts += 1
        if self.state != "READY":
            self._stop("REENTRY_REFUSED", "RECONCILIATION_REQUIRED" if self.state == "DELIVERING" else self.state)
        self.state = "DELIVERING"  # Count is durable in retained owner memory before I/O.
        if not self._valid_time(now) or now < self.started or now >= self.expires_at:
            self._stop("EXPIRED_OR_INVALID_CLOCK")
        self.last_observed_time = now
        try:
            self._check_lifetime()
            observed_identity = channel.identity()
            self._require_state("DELIVERING")
            self._check_lifetime()
            if observed_identity != self.identity:
                self._stop("CHANNEL_IDENTITY_CHANGED", "RECONCILIATION_REQUIRED")
            private_output = output.is_private_pipe()
            self._require_state("DELIVERING")
            self._check_lifetime()
            if private_output is not True:
                self._stop("UNQUALIFIED_OUTPUT_SINK")
            value = channel.read_bounded(len(PUBLIC_DUMMY) + 1)
            self._require_state("DELIVERING")
            self._check_lifetime()
            if type(value) is not bytes or value != PUBLIC_DUMMY:
                self._stop("MALFORMED_OR_NON_DUMMY_INPUT")
            # Recheck after read to catch replacement visible to the adapter.
            observed_identity = channel.identity()
            self._require_state("DELIVERING")
            self._check_lifetime()
            if observed_identity != self.identity:
                self._stop("CHANNEL_IDENTITY_CHANGED", "RECONCILIATION_REQUIRED")
            self.output_attempted = True  # Partial/exceptional writes remain uncertain.
            count = output.write_once(value)
            self._require_state("DELIVERING")
            self._check_lifetime()
            if type(count) is not int or count != len(PUBLIC_DUMMY):
                self._stop("PARTIAL_OR_INVALID_OUTPUT", "RECONCILIATION_REQUIRED")
            self.emissions = 1
            self.state = "DELIVERED"
        except ClosedDelivery:
            raise
        except BaseException:
            # No error contents, token or arbitrary object repr enters evidence.
            self.state = "RECONCILIATION_REQUIRED"
            self.reasons.append("ADAPTER_OR_OUTPUT_INTERRUPTED")
            raise ClosedDelivery("ADAPTER_OR_OUTPUT_INTERRUPTED") from None

    def provider_unauthorized(self):
        # refresh_interval_ms=0 does not prevent a native callback after a 401.
        # The pilot candidate closes rather than serve the same token again.
        self.state = "PROVIDER_REJECTED"
        self.reasons.append("HTTP401_TERMINAL_NO_FALLBACK")

    def interrupt(self):
        self.state = "RECONCILIATION_REQUIRED"
        self.reasons.append("OWNER_INTERRUPTION_NO_AUTOMATIC_RESTART")

    def cleanup(self, channel, remove_exact_channel):
        """No unlink before the owner's exact children are confirmed joined.

        remove_exact_channel(identity) must perform its own atomic/path-safe
        identity check; a precheck here cannot prove race-free filesystem cleanup.
        No deletion or child process API is implemented by this pure module.
        """
        if self.cleanup_attempted:
            self._stop("CLEANUP_REENTRY_REFUSED", "RECONCILIATION_REQUIRED")
        if self.state in {"READY", "DELIVERING"} or any(not c.joined for c in self.children):
            self._stop("UNQUIESCED_OWNERS_RETAINED", "RECONCILIATION_REQUIRED")
        self.cleanup_attempted = True  # Consume before invoking any adapter.
        self.state = "CLEANING"
        try:
            observed_identity = channel.identity()
            self._require_state("CLEANING")
            if observed_identity != self.identity:
                self._stop("CLEANUP_IDENTITY_CHANGED", "RECONCILIATION_REQUIRED")
            removed = remove_exact_channel(self.identity)
            self._require_state("CLEANING")
            if removed is not True:
                self._stop("CLEANUP_NOT_CONFIRMED", "RECONCILIATION_REQUIRED")
            self.cleanup_completed = True
            self.state = "CLEANED"
        except ClosedDelivery:
            raise
        except BaseException:
            self.state = "RECONCILIATION_REQUIRED"
            self.reasons.append("CLEANUP_INTERRUPTED")
            raise ClosedDelivery("CLEANUP_INTERRUPTED") from None

    def summary(self):
        return {"state": self.state, "callback_attempts": self.attempts,
                "complete_dummy_token_emissions": self.emissions,
                "output_attempted": self.output_attempted,
                "partial_or_uncertain_output": self.output_attempted and self.emissions != 1,
                "owned_children": len(self.children),
                "joined_children": sum(c.joined for c in self.children),
                "cleanup_attempted": self.cleanup_attempted,
                "cleanup_completed": self.cleanup_completed, "reason_classes": list(self.reasons),
                "real_key_supported": False, "runtime_adapter_bound": False,
                "process_memory_isolation_verified": False}
