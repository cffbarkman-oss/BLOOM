# Map references, checked

The map names files, packages and scripts constantly - "docs/pnl.md", "packages/runner",
"scripts/claims.mjs". Nothing verified those paths exist, so a rename left the report describing code
that had moved: **the same failure the claim ledger had before its citations were checked.**

~~~text
$ node scripts/map-check.mjs
map references ok: 17 paths exist, 68 findings all indexed
~~~

---

## Two checks

| Check | Catches |
| --- | --- |
| every docs/…, packages/… or scripts/… path in the map exists | a renamed or moved file the report still cites |
| every finding has an index row, and every row a finding | a finding nobody can find, or a row pointing at nothing |

Both directions of the second check matter: F62 was once in the body but missing from the index, and
an index row with no finding is the same bug from the other side.

---

## A false positive that was real

The first run failed on **"docs/pages"** - which was not a path at all, but the phrase *"verified from
docs/pages"* in a table cell. A path-shaped phrase in prose is ambiguous to a reader too, so the
sentence was rephrased rather than the checker loosened. **A checker that gets quieter to accommodate
ambiguous prose stops being a checker.**

---

## Mutation-tested, and in the selftest

`scripts/selftest.mjs` now appends a reference to a document that does not exist, requires the check
to fail, and restores the file in a `finally`.

Worth recording: the first manual mutation **was not restored** because the backup directory did not
exist, and the fabricated line stayed in the map until the next run caught it. That is exactly the
mishap the selftest's `finally` exists to prevent, and it is why mutation testing belongs in a script
rather than in a person's careful afternoon.
