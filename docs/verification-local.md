# One command for the gate list, because the list drifted twice

Two consecutive rounds went red on `commands-doc --check`. Both times the local checklist was green:
it named nine gates, CI runs twenty-eight. The check was right and the shortlist was wrong.

`scripts/check-all.mjs` (`npm run check`) runs every CI gate after the build, in CI's order, and stops at
the first failure with the last twenty-five lines of output. `--from <gate>` resumes at a named gate.

The list is a copy of `.github/workflows/ci.yml`, which is a weakness: a copy can drift again. It is
still better than a shortlist nobody compares, and the workflow remains the specification - when a step
is added there, it must be added here in the same change.

Current result: twenty-four gates, all green, from `npm run check`.

What it does not cover: `npm ci` and the build itself, which are the two steps CI runs before the gate
list and which a developer normally has already done. `npm run build && npm run check` is the full
sequence.
