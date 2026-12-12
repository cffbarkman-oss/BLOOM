# Protected change fragments

New protected change rows go here, one fragment file per queue item or pull
request, named `<item-id>.md` (for example `prot-14-example.md`). The shared
[protected-changes.md](../protected-changes.md) is frozen history: its rows
stay valid and append-only, but new rows are not added to it. One file per
item means two protected pull requests no longer edit the same lines, so they
do not conflict and need no trunk merges for the register alone.

A fragment holds rows in exactly the table format of the shared file, under
the same header line and separator:

```text
| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
| whole:packages/example/ | <64 hex digest> | self | <reason> | frontier review: pending |
```

Prose before the table (for example a `#` title) is allowed, as in the shared
file. Write a row with:

```sh
node scripts/register-self-row.mjs [--id <item-id>] <region> <sha256> "<reason>"
```

Without `--id` the item comes from the runner branch name
`queue/<item-id>-<YYYY-MM-DD>`. The script creates the fragment with the
table header if it is missing and never writes to the shared file.

## What the gates do with fragments

- `scripts/check-protected.mjs` reads the shared file, then every `*.md` file
  here except this README in sorted file-name order, with the same parser and
  the same validation. A row is valid or invalid whichever file holds it. The
  same row in two files fails as a duplicate, as inside one file. A missing
  directory is fine. Self-row provenance follows the row through the whole
  register, so a row that a merge carries in keeps its introducing commit.
- Any other entry in this directory (a subdirectory, a non-`.md` file, a
  name that is not an item id) fails the gate, so a row cannot sit where the
  gate does not read it.
- Each fragment is append-only against the pull request's base in the same
  way as the shared file: a row that the merge base holds is never deleted,
  rewritten, moved to another file or reordered, and a fragment that the
  merge base holds is never deleted.
- `scripts/check-commit-scope.mjs` accepts a commit-bound approval from a row
  in the shared file or in any fragment. Changing a fragment counts as
  changing the approvals, under the same scope rules as the shared file.

## Merged view

`node scripts/protected-changes-index.mjs` prints every row (shared file
first, then the fragments in sorted file-name order) as one table with a
Source column; `--revision <rev>` reads a commit instead of the working tree.
The output is for reading only. Do not commit it: a committed index would be a
new shared file that every protected pull request edits.
