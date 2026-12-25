# ci-32-build-cache: the gate shards start from the compiler output of main

Owner decision: Charlie, 25 Dec 2026 ("at least 4x faster ... break things up and parallelize").
This item changes no protected region, so the protected changes table at the end of this file has no rows.
How it works is in `docs/ci.md`, section "Build cache".

## What stays the same

- Every gate runs with the same command, arguments and inputs. The unit suite has six parts instead of four, and six slow
  read-only gates have a shard of their own.
- `build (22)`, `build (24)`, `unit` and `system` compile from nothing, as before. So a compile error cannot hide behind a cache.

## How a cache could hide a failure, and what stops it

| Risk | Guard |
| --- | --- |
| stale output passes a gate | the digest of every output file must equal the one of the `build` job, or every gate of that shard fails |
| the test file of a deleted source still runs | `prepare` drops the output of a project with an unexplained file; the digest also covers file names |
| a pull request poisons the cache | only a push to `main` saves it, and GitHub keeps a pull request's own caches away from `main` |
| another compiler or other options | the key holds the lockfile and every `package.json` and `tsconfig.json` |
| the build job is not compiled from nothing | the workflow schema allows no cache restore there; `selftest` plants one and requires a failure |

## Protected changes

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
