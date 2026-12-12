R2 source revision — independent R1 failures retained

R1's original source/tests/manifest and successful14-test receipt are preserved
under rejected-r1/. Its independent review found two blocking source defects:
adapter callbacks could call interrupt/provider_unauthorized and then outer
deliver accepted success; remove_exact_channel could recursively call cleanup
twice. The original pass is not acceptance evidence.

R2 changes:

- Check retained state after every callback before further I/O/success. Preserve
  observed interruption/401/re-entry instead of overwriting it. Check a supplied
  monotonic clock after each callback so a blocked read cannot bypass expiry.
- Consume cleanup before calling any adapter; reject re-entry, retain uncertain
  results and never mark callback-interrupted cleanup successful.
- Add explicit output-attempt/partial-uncertainty evidence instead of implying
  a failed write means nothing was emitted.
- Add six regression tests to the original14 lifecycle checks; all20 pass.
- Reuse prior helper's FIFO/pipe mechanism in actual adapter SOURCE with fixed
  new operation path, directory-descriptor pins, exact modes/UID/identity,
  no-follow bounded read and retained close failures. Ten fake-syscall tests pass.
- Add a fixed PUBLIC-DUMMY-only auth-command helper SOURCE with a bounded known
  public operation record and exclusive non-secret callback marker. Nine fake
  helper/adapter integration checks pass, including second callback refusal,
  malformed metadata, expiry, bad identity, interruption, partial stdout and
  close failure. It cannot load a real API key by design.

No real FIFO, native client, security probe, process, provider request, credential,
live profile, permission or auth store was accessed or changed to prepare/test
R2. The new fixture directory/metadata/marker do not exist from this work. There
is no owner-launch command or real-key route to adopt here. Independent review,
actual native/OS/private caller/pipe/process-memory evidence and the owner's
sensitive-route decision remain mandatory. Same-UID unsandboxed interference,
unlink inode-CAS, crash/reboot safety and actual child ownership are not proven.
