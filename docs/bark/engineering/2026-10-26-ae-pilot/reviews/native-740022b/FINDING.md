# Native740 pre-delivery cancellation finding

Candidate `740022b783d1b7b46470cb98de106ed4de4919ac`; base `2491af3889021a330cb2fabb5f8063981fc2f42b`; immutable publication supplement `6fa881b0097ad17756505676b1c3262b41b44c5b`. First tool 2026-10-26 20:43:52.781557439 UTC. Exact source was fetched once when published; this finding uses a disposable snapshot `/tmp/bark-native-740-review`. Candidate is **NOT_ACCEPTED**, pending author correction and completion of the finite audit.

## P2 NATIVE-CANCEL-BEFORE-DELIVERY

`native-invocation.mjs` checks `signal.aborted` after admission, then awaits journal inspection and SDK construction. Cancellation during that awaited construction is only noticed after sending/resume intent. Although the helper correctly commits cancellation before aborting, it then unconditionally calls `thread.runStreamed(prompt,{signal:abort.signal})` with an already-aborted signal.

Reproduce without any real SDK/CLI/model/host request:

```sh
node <this-directory>/native-cancel-before-delivery.mjs /tmp/bark-native-740-review
```

The local injected factory is held on an explicit promise, the coordinator aborts, then construction is released. Actual exit **1**, retained in `CANCEL-REPRO.txt`. Ordinary control issues one stub call and reaches checks. Race issues one stub call with `signalAlreadyAborted:true`; SQL is `cancel_requested`, cancellation intent exists and the result is unverified. No actual task/model/network effect or false acceptance is claimed. The defect is issuing a delivery API call for already-withdrawn work, relying on the SDK's abort handling instead of declining delivery at the boundary.

Require a post-await/pre-delivery cancellation check so a cancelled attempt never invokes `runStreamed`, preserving durable cancel/outbox state and conservative reconciliation. Do not reset the journal, roll back a possible effect or broaden permissions. A corrected source SHA and unchanged independent repro are required for closure.

The source body and9 source entries were inspected first. Seven declared reused sources are independently byte-identical to accepted998af6 and its shared controller; only the new native module/tests plus four text proof files are added. Full backup-transfer/ownership/local-session portability and layered-checker audit is continuing separately. No execution/restore/admission against preserved state, transport probe, auth/config copying, settings/resource change, additional agent or production/security qualification occurred.
