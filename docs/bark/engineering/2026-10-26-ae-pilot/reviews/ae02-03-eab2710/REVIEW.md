# AE offline correction eab2710: NOT_ACCEPTED

Candidate `eab2710cb7796dd6915eff7cd4bcd163e0c728fb`; predecessor `187b73ab2c3a5a128bf2e8e76abdbfa0135b381e`. First tool 2026-10-26 19:53:21.815394743 UTC; this finite review ends at the receipt timestamp. Disposable snapshot `/tmp/bark-ae-correction-review`. No author/runtime changes were made by the reviewer.

## Original three findings: tested closures

All three unchanged original independent scripts pass against eab2710; their old source/hashes and nonzero outputs remain in the187 review. Separate `terminal-unchanged.txt`, `identity-unchanged.txt`, `parser-unchanged.txt` preserve current results. The changed controller quarantines completion until coherent iterator closure, rejects contradictory/late fatal evidence, and refuses foreign session/turn rebinding. Resume payload/outbox identity now match the known session; the parse-only helper recognizes LF/CR/CRLF/LS/PS line-comment termination. These are scoped source/control closures, **not acceptance of the whole candidate**.

Own `ae-resume-independent.py` passes a valid new started turn after an explicit same-session resume. Seven rejection controls cover stale fence, foreign payload/receipt, completion without new started turn, foreign running turn, freeze before closure and closing against the old turn. After exact stream closure, the new turn reaches review-ready; replay of the exact old start event remains inert and preserves the new identity. No dispatcher/effect is invoked.

Original updated suites reproduced: **22 SQLite, 21 Node (15 controls/6 synthetic SDK fixtures), 5 parser** groups pass. The versioned checker passes **20 changed/new files over103 predecessor file pins**; the historical103-file verifier passes explicitly at187. This reuses the unchanged already verified SDK0.159.2 package bytes, with no install or new binary. Native/model start/resume remains hard-blocked.

## Remaining P2 AE-SDK-FIXTURE-TERMINAL

The changed `engineering/ae-pilot/sdk-adapter.mjs:runFixtureAttempt` implements a second stream loop. It still ignores every event except thread start and completed/failed terminals, so a streamed `error` after completion is discarded. The newly added `close_stream` call then moves `completion_pending` into `checks` and permits freeze.

Reproduction:

```sh
node <this-directory>/ae-sdk-fixture-terminal.mjs /tmp/bark-ae-correction-review
```

The official pinned SDK parses a tiny bwrap-isolated emitter. Ordinary control: `thread.started → turn.completed`, checks/freeze permitted. Fault: `thread.started → turn.completed → error` with a **synthetic literal** CONNECT403 message. The observed SDK event list includes `error`; return says no reconciliation required, SQL state is `checks`, and freeze succeeds. Script exit **1**, retained unchanged in `sdk-fixture-terminal.txt`.

No actual connection to the named host occurs; the emitter reads stdin and writes fixed JSON events under the existing no-auth/no-network fixture boundary. No model/native CLI runs. The issue is the finite synthetic adapter's terminal correctness, not a backend permission bypass or evidence of real model execution. Require this changed adapter to use coherent error/terminal validation before stream closure; keep the ordinary fixture control valid and preserve actual failure evidence.

## Authority and limits

Parent's newer AE-PILOT-06 report approves trusted `chatgpt.com:443` transport, while runtime policy269 still excludes it and no apply control is exposed. The candidate's historical PENDING strings do not create a usable capability or a retry authorization path; **no new model/host request was attempted**. Root owns the current proposal/report. Earlier failed1751.689-second/35-error evidence, original root intent versus absent old SQL cancel, and subsequent fence2 reconciliation remain historical and unchanged.

Actual task success, executable model recovery, live-worker disk emergency, distinct successor progression and production/permanent adoption remain BLOCKED/NOTRUN/NOTQUALIFIED. The trusted coordinator still verifies authority/review receipts; this journal does not authenticate reviewers or provide host-loss/external exactly-once guarantees. No settings, resource/model/effort/speed change, additional agent, credential/config contents, protected project, financial/provider activity, native-device, Solana/security or production qualification is involved. Effective settings remain unobservable.

Verdict is **NOT_ACCEPTED**, pending the narrow remaining author-owned fixture correction and a separately pinned closure review. No more cases on this superseded candidate are requested by this receipt.
