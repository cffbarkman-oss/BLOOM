# Privacy data map fragments

A pull request that changes the storage digest of a registered source records
the new digest here, in its own file `<item-id>.md` (for example `st-01.md`).
It does not edit the shared [privacy data map](../privacy-data-map.md). So items
that add state to different sources no longer collide.

A fragment only accepts a new digest. The base map must already register the
source, and the store groups must stay the same. A row is a review record, not
a blind rebaseline. Read the new state and its fields first.

## Format

```text
# st-01: <what the item changes>

<What the new state holds, whose data it is, and why the groups still fit.>

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `<groups>` | `<path>` | `<digest>` |
```

- **File name:** `<item-id>.md`, directly in this directory. An id starts with a
  letter or digit and holds only letters, digits, `.`, `_` and `-`.
- **Table:** exactly one, with the two head lines above copied unchanged. At
  least one row follows. Each source has at most one row per fragment.
- **Row:** the evidence-row format of the base map, with single spaces as shown.
  Nothing stands before or after the outer pipes.
- **Groups:** the first cell of the base row for that source, copied unchanged.
  That includes `nonstore`, and the order of several groups.
- **Path:** the source path from the repository root, as in the base row.
- **Digest:** four groups of 16 lower-case hex digits, joined by `-`.
- **Prose:** welcome before and after the table, but never with a pipe
  character. The gate treats every line with a pipe as part of the table, also
  inside a code fence or an HTML comment.

This README is the only other file allowed here, and the gate does not read it.

## How to add one

1. Finish the source change, then list the current digests:

   ```sh
   node scripts/privacy-data-map.mjs --candidates
   ```

2. Find the base row of each changed source in the
   [privacy data map](../privacy-data-map.md). Check that its groups, fields and
   retention key still describe the new state. If they do not, edit the base map.
3. Write `<item-id>.md` with the group cell and the path from the base row and
   the digest from step 1. Leave the base row as it is.
4. After `npm run build`, run the gate without arguments:

   ```sh
   node scripts/privacy-data-map.mjs
   ```

Any later edit to the source can change the digest again. Update your own row
then, also after you merge main into your branch.

## When a source changes again

Leave the earlier item's fragment alone and add your own. A source may have rows
in several fragments. The older rows then count as superseded. They stay valid
as long as one fragment row holds the current digest. The gate prints how many
rows it read, and how many are superseded.

## What still needs the base map

- a new source, or one that was renamed or removed;
- a source whose store groups change;
- a new store group, or a change to its fields, disposition or retention key.

When a source is renamed, removed or reclassified, its fragment rows no longer
match. The same pull request deletes them and puts the current digest, if there
is one, in the base row. It also deletes a fragment file that has no row left.

## What the gate checks

`scripts/privacy-data-map.mjs` reads the base map first. Then it reads every
fragment in sorted file-name order. A source passes when its current digest
equals its base row or a fragment row with the same groups. Each case below
fails the gate:

| Message | Cause |
| --- | --- |
| `changed storage evidence` | Neither the base row nor a valid fragment row holds the current digest. |
| `unmatched fragment evidence` | A fragment row has another digest, and no fragment row for that source holds the current one. |
| `fragment groups differ from the base row` | The row tries to reclassify its source. |
| `fragment evidence without a base row` | The source is not in the base map. |
| `stale fragment evidence` | The source is gone, or it no longer has storage signals. |
| `Malformed fragment row` | A line with a pipe is not a head line or a valid row. The message gives the line number. |
| `Unknown group in fragment row` | The row names a group that the base map lacks. |
| `Duplicate fragment evidence` | One fragment has two rows for the same source. |
| `Missing evidence rows in fragment` | A fragment has no row. |
| `Unexpected entry` | A directory, a link or a file with another name is in this directory. |

## For reviewers

- Every row that a pull request adds must hold its source's current digest. The
  gate alone cannot tell a superseded row from a digest that no source ever had.
  So compare each added row with the `--candidates` output at the head commit.
- A digest stays accepted while its row exists, as the base row does. A source
  that returns to an earlier reviewed shape passes again.
