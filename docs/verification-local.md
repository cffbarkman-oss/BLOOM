# One command for the gate list, because the list drifted twice

Two consecutive rounds went red on `commands-doc --check`. Both times the local checklist was green:
it named fewer gates than CI. The check was right and the shortlist was wrong.

CI now uses the same aggregate runner as a developer, rather than duplicating its steps:

```sh
npm ci
npm run build
npm run typecheck
npm run check
```

`scripts/check-all.mjs` (`npm run check`) runs the offline gate list in order, and stops at the first
failure with the last twenty-five lines of output. `--from <gate>` resumes at a named gate for local
iteration only. CI always runs the entire list.

The verification index expands the aggregate into its individual commands for the reference in
[verification.md](verification.md). Its check rejects a workflow with missing, duplicated, extra or
reordered run commands, a changed aggregate entry point, or an undocumented local gate. Selftest
exercises those drift guards. When adding a gate, change the runner and its verification metadata,
then regenerate with `node scripts/verify-index.mjs`.

The explicit install, build and typecheck commands are prerequisites, not repeated inside the
aggregate. The source inventory gate uses `--offline`; the network-dependent `npm run check:sources`
is a [manual job](sources-check.md), not part of CI or the aggregate.
