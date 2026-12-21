# docs-05e-lifecycle-doc-gate: the lifecycle reference gets its own aggregate gate

Queue item docs-05e-lifecycle-doc-gate, from research-05 finding F7, released by T3 on 16 Dec 2026 (Charlie t265u).
This item changes no protected region, so the protected changes table at the end of this file has no rows.
It records why the new gate may share the pool (`POOL_SAFE_GATES` in `scripts/check-all.mjs`).
That list names only gates that were read and traced, as ci-13b (`ci-13b-check-all-pool-no-workflow.md`) did for the others.

## The gate

- Name `lifecycle doc`, command `node scripts/lifecycle-doc.mjs --check`, placed right after `routes doc` in `GATES`.
- The script imports `packages/lifecycle/dist/src/table.js` and `states.js`, then renders the whole reference in memory.
  It then compares the result with `docs/lifecycle.md`, byte for byte.
- Any difference prints `docs/lifecycle.md is stale; run node scripts/lifecycle-doc.mjs after build` and exits 1.
- Without the lifecycle build output the import fails, and without `docs/lifecycle.md` the read fails. Both exit 1, so neither passes.
- The gate is heavy only, because it needs `npm run build`. `scripts/ci-tier.mjs` lists `docs/lifecycle.md` under it.
  The `unit tests` entry already kept that file out of the light tier, so the set of light-eligible paths does not change.

Before this item, the `unit tests` gate already ran the same check through `packages/lifecycle/test/doc.test.ts`.
Finding F7 missed that test, so the reference was not unchecked, only checked under another name.
The named gate gives a drift its own summary line, its own verification row and its own mutation case.

## Why it may share the pool

The script is 75 lines long. Only its branch without `--check` writes, and the gate never takes that branch.

The trace ran once on base `1d149623` (this item does not change the script) with Node v22.23.5.
A preload module recorded every file write and read, every child process, each listen and connect call,
and each ES module loaded. In a control run the same preload recorded a planted write, a listen and a spawn.

| What the trace looked for | What it saw |
| --- | --- |
| Modules loaded | `scripts/lifecycle-doc.mjs`, `packages/lifecycle/dist/src/table.js`, `packages/lifecycle/dist/src/states.js` |
| Files read | `docs/lifecycle.md` |
| Files written, folders made or removed | none |
| Child processes | none |
| Listen or connect | none |
| Exit code | 0 |

So the gate writes nothing, starts no server, binds no port and edits no tracked file. It has no timeout or timing assertion.
It reads the build output, which exists before any gate starts, and no output of another gate.
Per the ci-13b trace, no pool-safe gate writes into `packages/lifecycle/dist/` or `docs/lifecycle.md`, and an exclusive gate never overlaps it.
The 15 exclusive gates stay as they are, as `scripts/ci-gate-summary.synthetic.test.mjs` pins.

## Negative controls

Case added to `scripts/gate-mutations-late.mjs`: in the disposable copy, the compiled guard `validateDraft` is renamed.
The doc is not regenerated, which is the drift the gate exists for.

```text
$ BARK_GATE_MUTATIONS=1 node scripts/gate-mutations.mjs --gate "lifecycle doc"
CAUGHT lifecycle doc (control=0, mutant=1)
synthetic gate mutations: 1 caught, 0 advisory, 0 missed, 0 errors (1 cases)
```

On `origin/main` (`1d149623`) the same command prints the usage line and exits 1, since that tree has no such case.

Six more controls ran once through the same runner (`runMutation`), each in its own disposable copy, and none was committed:

| Planted change | Expected diagnostic | Verdict |
| --- | --- | --- |
| One appended line in `docs/lifecycle.md` | stale | CAUGHT |
| One word changed in the prose of `docs/lifecycle.md` | stale | CAUGHT |
| A trailing newline added to `docs/lifecycle.md` | stale | CAUGHT |
| A terminal state dropped from the compiled `states.js` | stale | CAUGHT |
| `docs/lifecycle.md` deleted | `ENOENT` | CAUGHT |
| `packages/lifecycle/dist/` deleted | `ERR_MODULE_NOT_FOUND` | CAUGHT |

## Protected changes

| Region | New SHA-256 | Commit | Reason | Frontier review |
| --- | --- | --- | --- | --- |
