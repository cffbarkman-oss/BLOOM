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

R1 was rejected after independent review found callback-state overwrite and
recursive cleanup counterexamples despite its fourteen passing tests. Preserve
rejected-r1/ and independent-review/REPORT.json. The current source is R2 and
requires another independent review; it is not accepted by its own new tests.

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

OFFLINE-TESTS-R2.txt records twenty lifecycle tests, including the independent
counterexamples: interruption/401 during read cannot be overwritten, output
interruption is uncertain, cleanup is consumed before its callback, and expiry
is rechecked after blocking callbacks. OFFLINE-ADAPTER-TESTS-R2.txt records ten
fake-syscall tests of actual FIFO/pipe adapter source, including fake full binding
to the guard. OFFLINE-HELPER-TESTS-R2.txt records nine offline helper/adapter tests.
All39 pass with actual process, socket, CDLL, FIFO and unlink calls trapped.
These prove candidate source behavior with fake syscalls, not OS permission
enforcement, real native authentication or secrecy.

fifo_adapter_candidate.py now supplies actual nonblocking FIFO/pipe source,
using fixed new paths, pinned directory descriptors, exact object/UID/mode
checks, bounded expiry/read, consume-before-I/O and retained close-failure state.
No adapter constructor or runtime syscall was executed outside those fake tables.

fixed_dummy_helper.py is a concrete native auth.command resolver entrypoint for
the new fixed PUBLIC DUMMY ONLY. It reads only a known bounded public operation
record, verifies its complete channel identity/expiry, consumes an exclusive
non-secret .callback.started marker before reading the FIFO, emits the exact
dummy only to descriptor1 if it is a pipe, and closes its own descriptors. A401
second callback encounters the marker and fails before FIFO read. Malformed/
oversized/public-operation data, output failure, interruption and close failure
fail without log output, automatic retry, marker deletion or cleanup of another
process. No token, API key or auth store is read or supported. It has not been
configured as an auth command or invoked in a native subprocess.

Before runtime qualification, a reviewed outside-profile owner launcher must
create the new fixed dummy fixture/public operation record and bind these checks
to the existing FIFO/helper transport, preserving its own
opaque child objects before spawning initialization, retaining them on partial
construction, and recording exact join evidence. Keep helper/launcher/interpreter
and channel ancestors out of worker writes. The helper must never independently
choose an operation/secret source. A command-auth helper receives no stdin.
Do not turn this file itself into a generic unrestricted auth.command executable.

The native client may ask for a second callback following401 even with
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

- Actual native/OS binding is unexecuted. Real adapter/helper source exists, but
  fake syscall tables are not proof of a real FIFO, stdout consumer, resolver
  caller or worker-profile denial. The owner launcher/preparation step remains
  unbound and the fixed private fixture has not been created by this source work.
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
- Public monotonic expiry and a consumed one-time callback marker are finite
  fixture controls, not a cross-reboot durable journal or crash-isolation proof.
  A future new run needs fresh operation/runtime/source identity and must never
  delete/reset the consumed marker, reuse this fixture or replay a prior probe.
- All real runtime denial, private caller/transport isolation, fresh OS/native
  pins, positive controls, complete log exclusion, recovery and cleanup facts
  need separately reviewed bounded dummy execution. No such execution occurred.

Do not label DeepSeek2–6 safe or operational from this extension. Real-key
adoption, applicable owner-dispatched provider pilot, full handoff/recovery,
CONTROL integration and concurrent capacity remain separate gates. Preserve the
owner's current billing and access choices; no purchase or access action is part
of this source preparation.
