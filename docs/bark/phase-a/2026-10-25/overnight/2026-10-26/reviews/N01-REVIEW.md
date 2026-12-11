# N01 independent review

Accepted for the bounded local synthetic journal scope at **`ab4f69950e651d9e79e7a069c07508190c3ed41d`**. No remaining material findings. This does not accept N02 or the combined interface, financial/production durability, distributed locking, or malicious-host resistance.

Reviewed `index.mjs`, `journal.test.mjs`, the journal README and JOURNAL-REPORT in a detached test worktree at `/tmp/bark-n01-review.WQFAor`. Implementer worktrees and accepted core/UI/history were not changed. Review artifacts remain on the separate review branch.

## Finding and closure

At `0e96cc218e9146303cf21aa1f19f845c7a30bb0e`, the array encoder checked enumerable keys but invoked the payload's `map` property. A non-enumerable own `map` getter was invoked and the request committed, contrary to strict data-only JSON handling. A custom method could substitute encoded content. The corrected candidate validates all own array keys and reads index descriptors directly. Independent getter/method/symbol/non-enumerable-index controls now reject without invoking behavior or appending a record.

## Actual verification

- `node --test phase-a/launchpad/overnight/journal/journal.test.mjs`: **26/26 pass**, including both accepted session reducers and eight two-process stale-owner racing rounds.
- `node reviews/n01-independent.mjs <absolute candidate index.mjs>`: **15/15 pass**. The script uses disposable copies with pause-only failpoints and real SIGKILL. It checks interrupted empty/header/head initialization; partial append; synced complete append before head; synced head before acknowledgement; and retry without a second transition.
- A controlled stale reclaimer pauses after removing the old lock while retaining the recovery guard. A second process installs and holds a live lock. Resuming the reclaimer rejects as active writer and leaves the new lock bytes unchanged; the replacement writer commits once.
- Missing log/manifest, complete acknowledged-suffix truncation and mismatched acknowledged head fail closed without rewriting damaged evidence. Current and historical duplicate results remain distinct, and duplicate replies detect changed durable storage. Manifest symlinks leave their targets untouched. Close waits for an admitted asynchronous reduction, rejects later dispatch and preserves the acknowledged result across restart.

Candidate `index.mjs` SHA-256: `9a81d3e7183e4fb27b006a0bde0e0cdfb9d49073f6668712b013198ae88bec49`.

Independent script SHA-256: `a48b77c43a8e70628bdfc3981e06b8e9dfd14bdbe547c3c030560f8da87ec0a5`.

Saved result `N01-INDEPENDENT-CHECKS.json` SHA-256: `d00f634387b5767a83acba4cfa5d1259c6bfae2bfa51da55b9420ee6d2ddf528`.

The initial review driver left child stdin open after resuming its controlled race. That driver issue was corrected, its own children and temporary directory were cleaned, and the final script completed successfully. It was not a candidate failure.

## Limits

The implementation is a bounded, single-host, cooperating-writer journal. Hashes and the acknowledged manifest detect the tested local corruption; simultaneous rollback/rewrite of all files, power loss, disk/filesystem guarantees, backups, distributed coordination and production load are not established. An abandoned recovery guard intentionally blocks manual diagnosis rather than guessing ownership. Snapshot getters return detached in-memory state and do not perform asynchronous disk checks. Replay uses an injected deterministic reducer; it must not perform external effects.

No vendor program, provider/network, real wallet/funds, installation, protected project, new agent or model/tier change was used. Effective model/effort/speed and inference cost remain unobservable. The separate overnight deadline and $0 boundary remain unchanged.
