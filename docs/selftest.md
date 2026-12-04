# Selftest: do the guards actually guard?

The repository's checks compare generated artifacts, documented counts, route and command
contracts, and CI's effective gate list to their sources of truth. A checker that never fires looks
exactly like a checker that passes. So `scripts/selftest.mjs` deliberately corrupts inputs, runs the
real checkers, and requires them to fail.

```sh
node scripts/selftest.mjs
```

## What a mutation check proves

1. The real checker is invoked with its actual arguments (including `--offline` for sources).
   There must be a change to the input; an unmatched replacement is itself a test failure.
2. The checker rejects the mutated input and leaves its bytes unchanged. In particular, count
   drift cannot be silently repaired by `--check`.
3. Mutations are restored in `finally`; the real tree is checked afterwards by the clean checkers.
   Do not run selftest concurrently with edits to the files it mutates.

The CI parity cases reject an omitted typecheck, a truncated aggregate invocation, a duplicate CI
step, and drift between the local runner and the verification index. The offline source cases
exercise source bookkeeping and reject invalid observation dates; a network probe is not run.
The frontier registry controls run in a disposable synthetic source tree: valid multi-marker
lines, missing/malformed/unknown items, stale source inventories and hand-edited documents.
The clean registry is also checked on the real tree.

## What it does not cover

- A full mutation-testing pass over package behavior.
- Upstream source liveness; [source probes](sources-check.md) are manual and network dependent.
- Independent review or production readiness.

## Why it is in CI

The whole value of this repository is that its claims are checked. A check that silently stopped
checking would leave statuses unverified while the pipeline stayed green.
