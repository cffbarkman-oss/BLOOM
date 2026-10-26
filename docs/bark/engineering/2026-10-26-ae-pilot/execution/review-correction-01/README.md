# AE02/03 review correction 01

26 October 2026. Offline engineering correction of independently reported P2 terminal/identity defects and the P3 line-comment parser omission. Predecessor `187b73ab2c3a5a128bf2e8e76abdbfa0135b381e` and every original receipt remain unchanged. This is a new candidate requiring independent acceptance, not a successful real-model pilot.

A `turn.completed` event now records `completion_pending`. The trusted stream adapter admits `checks` only after iterator closure and a coherent terminal sequence, through `close_stream` bound to the current session/turn. `freeze` also requires the closed-stream marker. A late failure, fatal transport error, conflicting completion, foreign identity or thrown stream leaves reconciliation/cancellation uncertainty and cannot freeze. An accidental event after closure also invalidates checks. Existing legacy `checks` rows without this evidence cannot newly freeze; opening an old in-flight store still uses the original reconciliation/fence behavior. No original database or attempt was rewritten by these tests.

Known session and turn receipts cannot silently rebind. Resume payload session must match the journal's known session, and its receipt must match both the attempt and outbox identity. An explicit same-session resume records the previous turn and leaves the new turn unknown until a started receipt binds it. This permits a legitimate new turn without accepting an arbitrary foreign completion. Missing SDK turn IDs remain unknown; no ID is invented. Resume transport remains blocked by pending host permission.

The existing conservative dynamic-import precheck now recognizes all ECMAScript line-comment terminators (LF, CR, CRLF, U+2028 and U+2029). `vm.SourceTextModule` remains parse-only; no source linking/evaluation or new parser dependency was introduced.

## Evidence

- `terminal-BEFORE.txt` and `identity-BEFORE.txt` preserve the unchanged reviewer scripts failing against 187.
- The same unchanged scripts now report no failures in `terminal-AFTER.txt` and `identity-AFTER.txt`. `closure-independent-AFTER.txt` records the independent parser script's five rejection cases. Reviewer source identities/hashes are in `EVIDENCE.json`; invoking them did not make their author an acceptance authority for this candidate.
- `STORE-RESULTS.txt`: 22 isolated SQLite groups, including atomic foreign-session/turn rejection, mismatched resume payload, pending-completion freeze refusal, and a new started turn after explicit resume.
- `NODE-RESULTS.txt`: 15 controller + 6 synthetic SDK groups. Ordinary completion/duplicate/failure/stream closure, late fatal/contradictory/foreign events, missing terminal, thrown iterator, cancellation ordering and actual fixture descendant cleanup are covered. SDK fixture usage is supplied synthetic transport data, not real-model recovery or cost evidence.
- `CLOSURE-RESULTS.txt`: five static-parser groups; static imports still parse, source is never evaluated, all five line endings fail closed for dynamic imports.
- `HISTORICAL-VERIFY.txt` verifies the original 103-file receipt at 187. Current changed sources are covered by the explicit successor `EVIDENCE.json` and `verify.mjs` here; the old verifier is deliberately not relabelled as current.

Run the current successor check from repository root:

`node docs/bark/engineering/2026-10-26-ae-pilot/execution/review-correction-01/verify.mjs`

## Current gates and limits

No new model/provider/network request, SDK install, credential inspection, configuration change or financial action occurred. The original 1,751.689-second/35-error attempt remains failed transport and safely stopped, usage unknown. CONNECT403 to chatgpt.com:443 remains blocked pending explicit host-egress capability/authorization; no guard-only retry or same-session recovery was attempted. Successful real task, real interruption/recovery and real successor progression remain BLOCKED/NOT RUN. Existing SDK/license/lock and isolation receipts remain exact predecessor evidence, not new security acceptance. Roll back by using the existing accepted WORKING product path; do not reset/delete the pilot journal or redispatch an uncertain attempt.
