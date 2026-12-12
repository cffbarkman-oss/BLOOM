# Archive refs and closures (owner decision 7 Dec 2026 17:26)

Old `main` and every closed PR head are preserved as branches on GitHub. The repository's tag ruleset ("Bark V2 migration tag ref freeze", active, no bypass) blocks creating any tag, so archive **branches** are used instead. A branch under `archive/` is not covered by any ruleset. Nothing was deleted or force-moved.

If tags are wanted later, Charlie allows creating `archive/*` tags in the tag ruleset and these can be created from the SHAs below.

| Ref (branch) | SHA | Source |
| --- | --- | --- |
| `archive/bloom-old-main` | `a1eb2d0dbc6944dc354e11ae6f0d1438ecc1097f` | old `main` (frozen since 2 Oct 2026) |
| `archive/bloom-pr5` | `0bb590d00f89e3e3a8db6b87b18c6898a38c9bea` | PR #5, closed 7 Dec (already in the integration branch) |
| `archive/bloom-pr6` | `bc5b78ff3dfe05310fe07b6fa82f98e83c4e1d07` | PR #6, closed 7 Dec (already in the integration branch) |
| `archive/bloom-pr7` | `081590ca56eabcf6e21c5b6433690598e749f2e3` | PR #7, closed 7 Dec (already in the integration branch) |
| `archive/bloom-pr8` | `531557554966a3930994a5762107bfeeeb82c83b` | PR #8, closed 7 Dec (already in the integration branch) |
| `archive/bloom-pr9` | `166d679d9c4b6aad286d115f9c41628afe46a7da` | PR #9, closed 7 Dec (already in the integration branch) |
| `archive/bloom-pr10` | `64bcd9054f1b0ecce222878a6732d3ce69614ca9` | PR #10 = the integration branch tip on 7 Dec. **PR stays open**; this ref is only an extra snapshot. |
| `archive/bloom-pr12` | `74536f6d462695dc2ffc1ef15c4dee512bb3ba42` | PR #12 (CP-C03 clock review), closed 7 Dec. 8 commits not in the integration branch; the same feature was merged as #45. |
| `archive/bloom-pr23` | `66c74986f062c0413c253a3419eb6ade6e5bb864` | PR #23, closed 7 Dec (held CONTROL CI fixture work) |
| `archive/bloom-pr26` | `bcecd04da25d25ad30d0bae3ae0cfe4eb345abfe` | PR #26, closed 7 Dec (held worker CI work) |
| `archive/bloom-pr28` | `e651f06fff0a31f8f3afc2d71f083cafb52a236e` | PR #28, closed 7 Dec (held, T008-related) |
| `archive/bloom-pr29` | `a659706702f7d80b9c05ef8b3c6c9aa75cea754e` | PR #29, closed 7 Dec (held, T008-related) |

Issue T008 (#39, "Repair Bark workflow test discovery and verification") was closed with PRs #28 and #29. Its frozen spec stays in `DECISIONS.md` and `BACKLOG.md`.

## #10 value check

#10's head is the integration branch tip (`64bcd905`), so it holds everything that is live. Closing the PR would not delete the branch, but its base (`phase-a/bark-foundations-2026-10-25`) is a stale branch and the PR is the visible review record. **Verdict: leave #10 open** until Charlie creates the new `main` from the integration branch; then close or retarget it.

## #34 mapping (Task 004, buy/sell recovery contract fixtures) into bark-recon

#34 stays open as an issue; no code moves now. Matching bark-recon work at round3b (`74c3c9a5`), where the fixtures should land when this is picked up:

| #34 asks for | bark-recon equivalent |
| --- | --- |
| Declarative synthetic case table for buy/sell recovery | `packages/harness/scenarios/interruption-recovery.synthetic.json`, `packages/harness/scenarios/unknown-outcome.synthetic.json` |
| "Outcome unknown, do not retry" and what may be retried (6 Dec decision 7, N1/AUD-006) | `packages/frontier-fees/src/outcome.ts`, `packages/frontier-wallet/src/gate.ts`, `packages/frontier-localnet/test/signing.localnet.mjs` |
| Unsafe-outcome negative mutations | the synthetic tests in `packages/orders`, `packages/orderentry`, `packages/execution`, `packages/txbuilder` and `packages/pnl/test/unknown-cost.synthetic.test.ts` |
| Offline, deterministic, inputs unchanged | recon's offline gates in `scripts/check-all.mjs` (all tests are synthetic and offline) |

When #34 is reworked, write it as a bark-recon prompt (not a DeepSeek/Node-test-local validator task) and review it as CRITICAL (money and recovery).
