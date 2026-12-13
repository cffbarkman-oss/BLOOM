# N34 first-response anchor contract correction

The original fixed anchors are now held in public `case-contract.mjs` and reused by the existing model and response validator. The model also reuses the same fixed deadline wording and complex-review fixture data. No second reducer, new deadline policy, real calendar or financial logic is introduced.

A first response must match its canned case's original occurrence/receipt anchors and report-delay marker; the first receipt-history timestamp must match the same contract. Altering receipt minute64805 to0 is rejected before a view is adopted. Each deadline's target wording must match the existing severity/complex-context label, and an invented empty complex context cannot silently select the20-day wording. Valid views remain identical to the original candidate.

Validation:

```sh
node --test phase-a/launchpad/overnight/case-study/*.test.mjs phase-a/launchpad/overnight/case-study/anchor-review-fix-2026-10-26/*.test.mjs
node phase-a/launchpad/overnight/case-study/anchor-review-fix-2026-10-26/browser-check.mjs
```

Twenty Node checks pass (the original16 plus four focused guards/compatibility checks). Three browser groups reject actual first-response anchor/target spoofing, admit unchanged valid first loads and preserve a newer selected actor/case when a held initial spoof arrives late. Neither browser reads nor exact legacy retry changes journal bytes.

`LEGACY-BASELINE.json` was captured from original4ec859f before the correction: original initial state, snapshots, three acknowledged requests and exact log/manifest. New initial state/views compare equal; the saved old journal replays and exact-retries without changing bytes or event semantics. Original4ec evidence/results, fixtures, app, data normalizer and style remain unchanged; new screenshots/results are separate here.

`ROOT-N34-ANCHOR-REPRO.mjs` is the exact source from root751a026, with its original hash recorded. It was executed unchanged via a Node module-resolution hook mapping its original relative imports to this worktree's corresponding files. Its logical code/output is unchanged; `ROOT-REPRO-RESULT.json` now records `accepted:false`. The hook supplies only original local import destinations, not new code or dependencies.

[Integration receipt](INTEGRATION.json) records new source hashes and preserved artifacts. Independent correction acceptance remains pending. This guard is finite local response fidelity, not production authentication, a security audit, native-device testing or policy/service qualification. No spending, new stage or real case/payment operation occurred.
