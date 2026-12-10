# LaunchLab exact-input account observations

One finalized devnet buy (slot 529704124, transaction 13) and one finalized devnet sell (slot 529703924, transaction 6) each invoked LaunchLab at outer instruction 4. Both used 18 positions. Of the three positions beyond A09b's licensed prefix, position 15 was read-only and positions 16 and 17 were writable. All three were non-signers at message level. Their roles remain unknown.

## Position table

Positions and message indices are zero-based. The index, flags and owner evidence in each row apply to both instructions. Identity columns are corpus-local equality labels. Repeated labels denote the same resolved address across either transaction. “SPL Token” means the pre- or post-token balance at the message index identifies the original SPL Token program as the account's program. A dash means historical owner evidence is unavailable.

| Position | Message index | Signer | Writable | Owner program | Identity (buy) | Identity (sell) |
| ---: | ---: | --- | --- | --- | ---: | ---: |
| 0 | 0 | yes | yes | — | 0 | 0 |
| 1 | 13 | no | no | — | 13 | 13 |
| 2 | 14 | no | no | — | 14 | 14 |
| 3 | 15 | no | no | — | 15 | 15 |
| 4 | 2 | no | yes | — | 2 | 2 |
| 5 | 3 | no | yes | SPL Token | 3 | 3 |
| 6 | 1 | no | yes | — | 1 | 18 |
| 7 | 4 | no | yes | SPL Token | 4 | 4 |
| 8 | 5 | no | yes | SPL Token | 5 | 5 |
| 9 | 16 | no | no | — | 16 | 16 |
| 10 | 11 | no | no | — | 11 | 11 |
| 11 | 10 | no | no | — | 10 | 10 |
| 12 | 10 | no | no | — | 10 | 10 |
| 13 | 17 | no | no | — | 17 | 17 |
| 14 | 12 | no | no | — | 12 | 12 |
| 15 | 9 | no | no | — | 9 | 9 |
| 16 | 6 | no | yes | SPL Token | 6 | 6 |
| 17 | 7 | no | yes | SPL Token | 7 | 7 |

Position 6 supplies a counterexample to treating identical message indices as stable identities. The address changed at index 1. Positions 11 and 12 alias the same address within each transaction. Each trailing position kept its own identity in both trades. The two samples also share the same payer and fixed pool-state address under the A09b prefix. This leaves constant, per-pool and per-user explanations indistinguishable for the trailing positions. No seed derivation was demonstrated.

## Reproduction and limits

After a workspace build, run the offline tabulator from the repository root.

```sh
BARK_FRONTIER_PROFILE=test node scripts/frontier/launchlab-observed.mjs
```

The tabulator selects the A09b LaunchLab projections, decodes their recorded instruction bytes and joins the ordered account indices to the supplement by wire digest. It counts distinct transactions per direction and prints a row for each instruction position. It compares resolved identities across the combined sample. The CPMM swap supplies zero LaunchLab observations. S101 retained zero LaunchLab records. [A09b captures](../handoff/astra-A09b-f6-raydium-partial.md) · [S101 capture outcome](../handoff/wave4-101-devnet-corpus-capture-run.md)

The supplement was captured on 6 December 2026 with the following read-only command. It prints the minimal projection for comparison with the committed fixture.

```sh
BARK_FRONTIER_PROFILE=devnet node scripts/frontier/launchlab-observed.mjs --capture
```

The capture checks the devnet genesis, resolves the finalized block locator, checks the wire digest against A09b and matches the parsed instruction's program, bytes and ordered addresses. The parsed message supplies transaction-wide signer and writable flags. Other instructions can raise these privileges. The original SPL Token label comes from the token-balance program ID, distinct from the balance's wallet-owner field. No current account reads substitute for historical ownership. The supplement retains ordinal identities, flags and observed program IDs. [Recorded supplement](../../packages/frontier-solana/test/fixtures/recorded/devnet/launchlab-accounts.recorded.json)

The threshold for proposing an `observed-inferred` role is at least three distinct buys and three distinct sells, followed by consistent position-level evidence and derivation checks. This corpus is short by two transactions per direction. No role has that label. Both planners remain disabled. R3-G7a-002 remains open for executable correspondence, privileges and economic effects. Independent Sol replay, human G7 review, N5 and Q01 remain outstanding. Recorded third-party evidence contributes zero qualifying G7/G8 executions.
