# ci-31-cli-check-pool: the CLI cases run four at a time

This item changes no protected region, so the protected changes table at the end of this file has no rows.

`scripts/cli-check.mjs` ran its 87 cases one after another. It now runs up to four at once, in the `cli` gate and in the three
runs that `selftest` makes of it.

## What stays the same

- Every case, argument, fixture, expected exit code, text, JSON key and 60-second limit. The printed output is byte for byte the same.
- Cases that share a file which one of them writes carry the same `chain` and run one after another, in list order.
  A case that names such a file without its chain, or the reverse, stops the harness before any case runs.
- `--snapshot` still runs one case at a time.

## Protected changes

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
