# Decoder robustness checks (S133)

## Admission and scope

The S133 checkout entered at `8722a4f`. `node scripts/runner-preflight.mjs`
returned exit 0, `clean worktree`, before any editing. The older S109 STOP
was due to an already dirty checkout; its exact dirty-file list is unknown.
There is no top-level `fixtures/` corpus in this entry tree. Existing decoder
fixtures are under the individual packages' test directories.

This pass adds **fixed offline decoder contracts**, not a mutation fuzzer or
crash-search/reproduction system. No input mutation campaign, targeted
length-field inflation, crash minimization or long fuzz workload was run.
Consequently this document does not claim arbitrary-input robustness, a fuzz
coverage denominator, or a demonstrated per-input time bound.

## Running the checks

```sh
npm run build
node scripts/decoder-contracts.mjs --check
```

The four fixed suites are also included by the existing `npm test` package
globs. The focused script runs only those suites, with a pinned TAP reporter
and an overall two-minute child-process timeout. There is no adjustable
corpus, target, network endpoint or output path. The tests read checked-in
fixtures or use in-memory synthetic records; the command writes no corpus,
crash files or reports. Redirect any optional command output to an external
OS temporary directory, not the working tree. After the runner commits the
intended source and handoff edits, preflight should again report clean.

`BARK_FUZZ_LONG=1` is not implemented in this pass. Repeating the same normal
fixture contracts thousands of times would not be evidence of fuzz coverage.

## Contract coverage

- Pump.fun and PumpSwap: complete previously captured and synthetic layouts,
  byte-view consistency, typed errors for ordinary incomplete account/event
  records, and refusal to attribute an event without invocation context.
- Bags/Meteora: two recorded account layouts, synthetic migration and pool
  initialization identity records, typed refusals for missing or incomplete
  inputs, byte-view parity, and no program-owner claim by shape-only readers.
- Indexer: complete observation plumbing through an injected decoder,
  distinction between failed/unavailable/unclassified observations, and an
  explicit missing-time diagnostic without an invented event.

A byte-only layout decoder cannot establish on-chain ownership. The indexer
accepts its source label from the caller and delegates program verification
to the injected decoder; neither is independent verification. There is no
new transaction encoding, building, signing, sending or network access.
Fixtures retain their existing provenance; synthetic observations are not
qualification evidence and existing owner gates remain pending.

## Results

Focused decoder contract check: 16 passed, 0 failed. The new typed-error
contracts failed first in three tests; the new missing-time diagnostic
failed first in one. All four pass after the reader/diagnostic fixes.
Workspace verification: 4,247 registered, 4,108 passed, 139 unchanged TODO,
0 failed. System verification passed 82/82; offline E2E passed 19/19.
The full runner check exited 0 with all 73 aggregate gates green.

## Remaining assurance

A reviewed independent robustness assessment covering the requested decoder
surfaces, reporting aggregate input-class coverage, completion, resource
bounds and remediation status, would address the unmeasured fuzz coverage.
This pass does not include automated discovery or minimized crash payloads.
No crash regression fixture is claimed. See the S133 handoff for exact
contract tests, results and unresolved items.
