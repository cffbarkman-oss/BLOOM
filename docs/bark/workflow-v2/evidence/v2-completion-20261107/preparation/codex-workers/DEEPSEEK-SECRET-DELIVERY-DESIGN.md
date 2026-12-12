DeepSeek next secret-delivery candidate — design only, not adopted

The current environment-based DeepSeek profiles stay blocked for real keys.
Preserve the original fake-environment failure and every UNQUALIFIED dummy
receipt. Do not rerun consumed one-shot diagnostics or reinterpret their partial
successes as complete isolation. No actual provider key, account store, parent
environment, arbitrary process, memory map or real API endpoint was inspected in
this assignment.

Use native Codex command-backed provider authentication as the smallest supported
candidate. Parent freshly verified the official advanced configuration reference:
https://learn.chatgpt.com/docs/config-file/config-advanced . It documents
model_providers.<id>.auth.command, args, timeout_ms and refresh_interval_ms=0,
no command stdin, token on stdout, and incompatibility with env_key,
experimental_bearer_token and requires_openai_auth. This documented interface
is an API transport mechanism, not an OS secrecy guarantee.

Reuse the existing reviewed private-channel/FIFO design and native executable;
do not add an HTTP proxy, service, orchestration agent, container or alternate
provider. Keep the direct DeepSeek origin, selected model alias, reasoning and
worker restrictions. The new candidate's fixed command is the pinned isolated
Python interpreter with -I -B and the reviewed resolver's fixed arguments/cwd.
Remove all environment/header/fallback credential sources in the candidate.
This is a future sensitive authentication-route change: do not apply it to any
live profile without the owner's approval of its exact implementation/evidence.

The owner-facing launcher takes hidden input outside the worker tool profile and
holds the token only in memory. Its startup environment, child argv/environment,
config, handoff, logs and evidence contain no token. The transient private channel
is created exclusively outside worker read/write access, has one owner/operation
identity and fixed lifetime, and is available to the auth resolver only. No real
key is written to an ordinary file or catalog. Do not assume a helper can read
stdin: this native interface supplies none. Any alternative inherited descriptor
or Keychain path is a separate unverified implementation, and Keychain/account
changes need owner approval. Reuse the already reviewed finite FIFO compatibility
evidence rather than inventing a second secret broker.

Critical unresolved guarantees to test with public dummy data only:

- A worker cannot read the private channel, modify its path/ancestors/helper/
  interpreter/config, invoke the resolver itself to obtain a token, create a
  second authorized reader or substitute another operation identity.
- No key exists in launcher/native/helper startup environments or argv. The
  original fixed sysctl startup-environment route is no longer relevant only
  when this is actually observed for the exact new delivery mechanism.
- A key still enters launcher, resolver and native Codex memory and transient
  resolver stdout. Same-account unsandboxed host processes and worker-accessible
  memory/task-port/descriptor interfaces remain material threats. Secret-free
  startup environment and shell inheritance do not prove those boundaries.
- Existing dummy native compatibility observed two auth callbacks after a fixed
  401 even with refresh_interval_ms=0. The resolver must explicitly bound and
  reject unauthorized refresh/re-entry rather than assume one callback. Specify
  fail-closed behavior for 401, timeout, malformed/empty output, interrupted
  callback, reused channel, expired operation and unavailable launcher. Never
  silently fall back, persist a key, retry provider writes or restart a worker.
- Stdout contains only the resolver token for the native client and is never
  echoed to tools, general logs, model transcript or handoff. Worker-created
  stdout/stderr/log sinks must not intercept it. Error records retain only
  bounded non-secret classes and counts.
- Before returning success, the exact owned helpers/worker are joined or a
  durable reconciliation-required record holds their identity. Clean up only
  the operation's own channel after reader quiescence. No broad process kills,
  arbitrary PID checks or automatic key/worker restart.

The preserved Stage 1 evidence says direct in-profile FIFO read failed and the
helper returned exit77/empty output while external controls succeeded. The R4
native candidate observed two matching dummy headers to a fixed loopback 401
responder and verified regular artifacts offline. These are finite compatibility
facts. Their overall UNQUALIFIED outcomes remain; they do not test actual
launcher/native memory isolation, every worker execution surface, provider
success, recovery or real-key safety. Do not repeat them merely for new hashes.

The prior Mach diagnostic stopped before its target check because its self
control assumption failed. The revised source-only proposal distinguishes direct
self-memory controls from external task_for_pid controls; it remains only a
proposal until separately admitted. Generic task_for_pid failure with no valid
target right is not universal memory isolation. Missing entitlements/external
controls must remain UNQUALIFIED. Do not weaken SIP, signing, entitlements,
filesystem or network policy to manufacture a pass.

Next concrete sequence: independently review one new minimal command-auth
candidate, test its failure/refresh/cleanup logic offline with fake values, then
admit a fresh exact bounded dummy run only under the parent's applicable
authorization. Keep arbitrary PIDs, real credentials and live provider traffic
out. Include working positive controls for every claimed denial and exact
runtime/profile/source pins. Record unsupported interfaces as unknown rather
than pass. If current native OS/profile limits cannot satisfy mandatory process
isolation, present the exact gap and options to the owner before any separate
identity/VM/Keychain/privilege/access adoption. Do not infer such infrastructure
is already approved or necessary from a single test.

Only after technical evidence and the owner's concrete sensitive-route decision
can one approved manual DeepSeek pilot use existing authorized billing. No
purchase, credit top-up, new payment, broad access or autonomous run is covered.
Qualified transport still does not establish complete individual workers,
handoff/recovery/CONTROL integration or concurrency. WORKING 1 and CONTROL's
native Codex environments stay unchanged.
