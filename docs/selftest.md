# Selftest: do the guards actually guard?

Two of this repository's checks compare a **generated artifact** to the repository:

- `scripts/claims.mjs` - the claim ledger against the code
- `scripts/index.mjs` - the package index against `packages/`

Both can be green for the wrong reason: a checker that never fires looks exactly like a checker that
passes. So `scripts/selftest.mjs` **deliberately corrupts each artifact, runs the real checker, and
requires it to fail.**

```text
$ node scripts/selftest.mjs
  ok   package index rejects an invented package (index check fails)
  ok   claim ledger rejects a package that does not exist (claims check fails)
  ok   claim ledger rejects a dangling evidence path (claims check fails)
  ok   the real tree still passes both checks
selftest ok: 3 mutations caught, real tree clean
```

---

## Three decisions

1. **The real checkers run, not a copy of their logic.** A selftest that reimplements the rule proves
   the reimplementation.
2. **The real tree is checked afterwards.** Three caught mutations and a tree that no longer passes
   would mean the restore failed - so a clean run is part of the assertion, not a separate step.
3. **Restore is in a `finally`.** Mutations are in place because the scripts read `process.cwd()`;
   an interrupted run leaves the file as it was, and the following clean check proves it.

---

## What it does not cover

- **The e2e script.** Its failure mode is an import error, which is loud by nature.
- **The test suite.** A mutation-testing pass over 596 tests would be a much larger tool.
- **The map.** Prose has no machine check beyond the ledger.

---

## Why it is in CI

The whole value of this repository is that its claims are checked. A check that silently stopped
checking would leave every status in the ledger unverified while the pipeline stayed green - the
worst possible failure, because it looks like success.
