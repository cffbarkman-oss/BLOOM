# A09b · Raydium fixed-account parity for G7

Date: 2026-12-05

Disposition: pass-with-limitations — three finalized devnet trades decoded. Both planners remain disabled pending independent G7 binding and Q01.

| Round-1 STOP | A09b handling |
| --- | --- |
| The licensed LaunchLab release ends at account 15. | Implemented the published fixed prefix and retained an unconditional incomplete-account-list result. The observed trailing positions carry no role names. |

blocked: LaunchLab trailing account roles and privileges need a verified allow-listed source. If CC-BY-4.0 documentation is proposed, N3 requires a decision from Charlie or counsel. No such layout was used.

blocked: G7 binding for both deployments requires a different reviewer to reproduce the reads, verify executable and release correspondence, validate account identities, privileges and economic effects, and review local execution evidence. Capture and offline replay alone do not qualify either deployment.

decision-needed: Q01 Which provider path and configuration does the owner select? Activation requires a recorded owner decision and G7 review.

assumptions-invoked: ASSUME-Q01-CANDIDATE-PATHS

## Implementation and observations

The internal decoder reads the exact discriminator and two CPMM or three LaunchLab little-endian u64 arguments. Both release digests matched the [MIT source register](../frontier/DEPENDENCIES.md#a09-raydium-instruction-layout-sources). The decoder associates instruction positions with transaction account indices, including repeated indices. Both named-index planners return unqualified-partial descriptions. The LaunchLab result always identifies the missing account list. CPMM always identifies the missing G7 binding. Neither result satisfies the message compiler's input type. Both fail its runtime checks. The public package exports no planner and the existing Q01 activation guard remains in force.

A read-only query took 24 recent finalized signatures per devnet program. Targeted samples from successful transactions covered both exact-input directions and the CPMM base-input swap. Wave-3 per-signature capture checked the parsed and binary observations. A third JSON read supplied message account indices, resolving loaded writable and readonly addresses and matching the captured account list and encoded instruction digest. Each linked fixture contains the finalized slot and transaction index, wire digest, supported instruction bytes, coordinates and ordered indices. The corpus is a sample of three trades.

| Finalized devnet observation | Slot | Accounts | Additional zero-based instruction position → message index |
| --- | ---: | ---: | --- |
| [LaunchLab buy](../../packages/frontier-solana/test/fixtures/recorded/devnet/raydium-buy-exact-in.json) | 529704124 | 18 | 15 → 9, 16 → 6, 17 → 7 |
| [LaunchLab sell](../../packages/frontier-solana/test/fixtures/recorded/devnet/raydium-sell-exact-in.json) | 529703924 | 18 | 15 → 9, 16 → 6, 17 → 7 |
| [CPMM swap](../../packages/frontier-solana/test/fixtures/recorded/devnet/raydium-swap-base-input.json) | 529727164 | 13 | None beyond the 13 published positions |

The labels are recorded=true, synthetic=false, profile=devnet and commitment=finalized. No transaction was sent. The runner reported 0 devnet SOL. Deterministic test-profile synthetic vectors exercise decoder and planner mechanics only and contribute zero G7/G8 evidence. No random seeds in the new cases. No local execution claim.

## Files and reproduction

- `packages/frontier-solana/src/instruction-data.ts` implements both internal mappings and planners. The workspace manifest, project reference and lockfile register the test-only message compiler.
- `packages/frontier-solana/test/{partial-plan.synthetic,parity}.test.ts` cover compiler rejection, malformed inputs and recorded capture replay. The existing trade-data synthetic fixture now records its test profile.
- `scripts/frontier/raydium-parity.mjs` lists recent successful public signatures or captures one. After building, run `BARK_FRONTIER_PROFILE=devnet node scripts/frontier/raydium-parity.mjs launchlab` or substitute `cpmm`. Append the finalized slot/index locator to replay the live read (buy `529704124/13`, sell `529703924/6`, swap `529727164/16`). The capture timestamp will change.
- The assumption generator, source register, protected-changes log, review surface, generated counts, handoff index and frontier status record the change and pending review.

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 3,808 / 3,673 / 135 / 0 | 3,811 / 3,676 / 135 / 0 |
| Frontier Solana item | 8 / 8 / 0 / 0 | 11 / 11 / 0 / 0 |

Item command: `node --test packages/frontier-solana/dist/test/*.test.js`.

Clean install, build and typecheck succeeded. All 76 system tests and 19 offline end-to-end steps passed. All three live slot/index replays matched their recorded projections except for the new capture timestamps.

The full runner verification sequence, including the aggregate `npm run check`, exited 0.
