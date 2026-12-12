# Notification preference response investigation

N47 is a bounded local proof against unchanged N15 source at `a093da201faffd99d139da00ccabb289fad153bc`. It does not implement a correction or broaden notification authority.

Run from the repository root:

```sh
node phase-a/launchpad/overnight/notification-response-evaluation/proof.mjs
```

The script verifies active source hashes against that frozen Git commit before starting the existing temporary loopback harness and installed Chromium helper. It captures only the mock reader's safe projection and ordinary synthetic preference requests. Existing source/scenario setup uses their ordinary fixture actions; their projections are discarded. There is no private diagnostic or raw journal capture, external opt-in, real recipient, or external transport.

The proof holds the real response to an accepted buy-preference update, substitutes the genuine previous same-reader action response, checks displayed versus actual settings, exercises ordinary synthetic queue/deliver eligibility, then uses the UI's still-enabled exact retry. `PROOF-RESULTS.json` retains the actual safe responses and request-body identity comparison. The screenshot shows the stale UI, not an external delivery.

Feedback is intentionally generic. This proof does not establish a false action-specific saved message or backend permission bypass. Exact retry recovers the current safe projection without duplicate delivery. The subsequent queue/deliver steps are explicit API fixture setup, not browser interaction or autonomous delivery.
