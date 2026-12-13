# AE02/AE03 independent offline review — findings checkpoint

Candidate: `187b73ab2c3a5a128bf2e8e76abdbfa0135b381e`, parent `93439b8931981c2907683d1ae8a2c1b9f969a0f2`. Disposable exact snapshot: `/tmp/bark-ae02-03-review`. First review tool: 2026-10-26 19:32:36 UTC. This checkpoint was recorded at 19:41 UTC; evidence audit continues. Candidate is **not accepted**. Two P2 findings are open; no runtime implementation was edited by the reviewer.

Authority: preserved activation at `received-5fe03b2/activation/ACTIVATION.txt`, the execution/operating packet, and root-preserved AE-PILOT-02 through AE-PILOT-05 at `b3052345067e2499104d4a3e59176d24935e9de3`. WORKING remains the scheduler. Host transport permission for `chatgpt.com:443` is pending. Review requests/configuration were unchanged; effective model/effort/speed are not observable here.

## P2 AE-TERMINAL: contradictory terminal evidence remains successful

`engineering/ae-pilot/model-control.mjs` tracks terminal duplicates by event type. After an ordinary completion sets `terminal=true`, a `turn.failed` event attempts an illegal SQL transition from `checks`. `consumeControlledStream` catches that error but `finish()` still returns `TURN_COMPLETED`, `exitCode:0`. The attempt remains in `checks` and `freeze` succeeds. An explicit fatal CONNECT403 after completion commits cancellation and calls Abort, yet `finish()` still returns success while SQL says `cancel_requested`.

Reproduce (no SDK/native/model request):

```sh
node <this-directory>/ae-terminal-independent.mjs /tmp/bark-ae02-03-review
```

Actual exit **1**, retained unchanged in `terminal-independent.txt`. Ordinary completion and missing-terminal controls pass. `completed-then-failed` records success, `checks`, `freezeAllowed:true`; `completed-then-fatal-connect403` records success alongside `cancel_requested` and an observed abort. This is a local controller correctness defect, not evidence that a real model task ran or was accepted. Require conflicting terminal/control failure to invalidate success and freeze eligibility, while exact duplicate valid terminal evidence remains inert.

## P2 AE-IDENTITY: event/resume payload can change or contradict known identity

`store.py:observe` accepts a new event ID/sequence with a different session and turn, and its `COALESCE` assignment replaces the established values. `resume_intent` then hashes an arbitrary payload without requiring its session to match the known session recorded in the effect identity. Thus the outbox can claim one session while hashing a request naming another. The JS controller also accepts foreign identity on a completion and reaches `checks`/freeze; the direct Python reproduction does not depend on extra fields being in the official SDK completion schema.

```sh
python3 <this-directory>/ae-store-identity-independent.py /tmp/bark-ae02-03-review
```

Actual exit **1**, retained unchanged in `store-identity-independent.txt`. A normal started event records `original-session`/`original-turn`; a new running event silently changes them to `foreign-session`/`foreign-turn`. After restart, a resume payload naming `unrelated-payload-session` produces a `sending` outbox whose identity is `foreign-session`. No external effect is executed. Bind receipts and resume payloads to the known attempt/session; any legitimate new turn needs an explicit verified transition rather than silent rebinding.

## Completed checks

- Original Python suite: **19/19** pass (`store-tests.txt`).
- Controller and official SDK synthetic-fixture suite: **18/18** pass (`node-tests.txt`), including private bwrap task/PID/network namespaces and durable cancel-before-Abort. These are synthetic transport tests, not model execution.
- Parse-only route-closure tests: **4/4** pass (`closure-tests.txt`).
- Exact candidate verifier: **103 files / 2 internal controls** pass (`verifier.txt`). These internal controls compare constructed corruption values; they do not replace independent source corruption tests or runtime correctness review.
- Existing SDK and wrapper package cache bytes independently match the exact lock SHA-512; installed contents match all **6 SDK + 3 wrapper file members**. Copies were made only into the disposable snapshot, with no install, lifecycle script or optional binary. SDK0.159.2/CLI-wrapper0.159.2; Apache-2.0 metadata/license, SDK Node>=18. See `dependency-audit.json`.

The native runner's start/resume path was verified blocked by its original test. No model/host request, global config access/change, auth/credential contents, raw rollout, provider call, paid action or additional agent was used. An initial attempt to locate the package cache at `/root/.npm` was permission-denied; the reviewer then used the existing `/home/agent/.npm` content-addressed cache without changing permissions.

## Remaining scope

Inspect retained sanitized first-attempt/native-boundary/argv evidence and run proportionate independent source/store controls. Original elapsed1751.689s/35-error failed attempt and root SIGINT-vs-missing-old-SQL-cancel history must remain historical. Actual model task, full executable recovery, distinct successor progression, permanent/production adoption remain BLOCKED/NOTRUN even after an offline correction. No financial, Solana/security, native-device or production qualification is given.

Script hashes: `ae-terminal-independent.mjs` SHA-256 `e5b9f3dc6d0a268d4d927bc4ea208cf6567674d4d00c0daa01fc22956da84991`; `ae-store-identity-independent.py` SHA-256 `08a7f23ae623212f2f98c84a0b796ac9e4aebe9b9a3248c0ad4ae48eff87d4ed`. Raw failures retain their original nonzero result. A later corrected candidate requires separate outputs and an independent closure receipt.
