Native command-auth candidate: source-only lifecycle extension

The prior reviewed R4 FIFO helper/holder are retained unchanged at their original
paths. Their finite native compatibility result is sufficient to show that exact
dummy route passed token bytes to the native client's fixed loopback responder.
That test returned UNQUALIFIED overall. Nothing here repeats or overrides it.

The prior helper already checks fixed dummy bytes, a FIFO's owner/mode/inode,
bounded reads/timeouts and pipe-only stdout. The holder bounds delivery to two
commands and exits cooperatively on EOF. It has no expiry, explicit 401-terminal
guard or complete operation/owned-child cleanup lifecycle. It is consequently
insufficient for real-credential admission.

delivery_candidate.py is ONE additive lifecycle candidate for that existing
transport, with fake adapters for offline tests. It supplies a retained owner
operation with consume-before-I/O admission, one complete dummy emission,
second-callback refusal, terminal 401, expiry/invalid-clock checks, wrong object/
parent identity rejection, malformed/oversized input rejection, private output
requirement, partial/interrupted-output uncertainty, retained exact child handles
and no cleanup until each is observed joined. Cleanup mismatches/interruption
remain reconciliation-required. It never launches, kills, queries or restarts a
process; reads credentials/environment/files; opens a FIFO/socket; changes config;
or makes a provider request. It accepts only its fixed public dummy. It is not a
credential service, new broker or new orchestration system.

OFFLINE-TESTS.txt records fourteen tests with all transport/process/native work
mocked. Popen, socket, ctypes.CDLL, os.open and os.unlink are trapped as forbidden
inside the tests. All tests pass. These prove the pure lifecycle checks and
uncertain-output reporting, not OS permission enforcement or real native auth.

Before a new runtime candidate exists, a reviewed outside-profile owner launcher
must bind these checks to the existing FIFO/helper transport, preserving its own
opaque child objects before spawning initialization, retaining them on partial
construction, and recording exact join evidence. Keep helper/launcher/interpreter
and channel ancestors out of worker writes. The helper must never independently
choose an operation/secret source. A command-auth helper receives no stdin.
Do not turn this file itself into a generic unrestricted auth.command executable.

The native client may ask for a second callback following 401 even with
refresh_interval_ms=0. This candidate intentionally refuses a second delivery and
requires owner reconciliation; it does not pretend to support automatic refresh
for long sessions. No fallback credentials or automatic real-provider retries
are allowed. The exact eventual long-session refresh policy still needs review.

No live config fragment is installed. A future new command-auth candidate must
remove env_key, experimental_bearer_token and requires_openai_auth entirely,
use the supported auth.command/args/timeout_ms/refresh_interval_ms fields, and
retain the approved direct DeepSeek transport and worker permissions. Owner
approval is required before this sensitive authentication-route adoption.

Remaining mandatory gaps:

- Actual adapter binding is absent. Caller-supplied FakeChannel/FakeOutput
  assertions are not proof of a real FIFO, stdout consumer or trusted caller.
- A prechecked channel identity does not make unlink atomic. The real adapter
  must preserve trusted directory descriptors and reject path/ancestor swaps
  through deletion; no path-based check/unlink race is claimed repaired here.
- The native launcher, auth helper and client still hold real credentials in
  memory if eventually adopted. Same-user task ports, process memory, descriptor
  handles, stdout interception and unsandboxed host processes remain unqualified.
  No key is actually accessed in this candidate. The original fake environment
  leak remains a recorded failure, with no evidence of an actual-key compromise.
- Interruption, exceptions and cleanup retain local object references only while
  the owner process survives. SIGKILL, crash, power loss and arbitrary teardown
  are not made safe by this object; durable operation records and manual
  reconciliation are still necessary before reuse. No blind replay is allowed.
- All real runtime denial, private caller/transport isolation, fresh OS/native
  pins, positive controls, complete log exclusion, recovery and cleanup facts
  need separately reviewed bounded dummy execution. No such execution occurred.

Do not label DeepSeek2–6 safe or operational from this extension. Real-key
adoption, applicable owner-dispatched provider pilot, full handoff/recovery,
CONTROL integration and concurrent capacity remain separate gates. Preserve the
owner's current billing and access choices; no purchase or access action is part
of this source preparation.
