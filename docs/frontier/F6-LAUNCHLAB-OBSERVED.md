# LaunchLab exact-input account observations

One finalized devnet buy (slot 529704124, transaction 13) and one finalized devnet sell (slot 529703924, transaction 6) each invoked LaunchLab at outer instruction 4. Both used 18 positions. Of the three positions beyond A09b's licensed prefix, position 15 was read-only and positions 16 and 17 were writable. All three were non-signers at message level. A31 left their roles unknown. A69 checks their identities below.

## A31 position table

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

Position 6 supplies a counterexample to treating identical message indices as stable identities. The address changed at index 1. Positions 11 and 12 alias the same address within each transaction. Each trailing position kept its own identity in both trades. The two samples also share the same payer and fixed pool-state address under the A09b prefix. This leaves constant, per-pool and per-user explanations indistinguishable for the trailing positions. A31 did not test a seed derivation.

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

The threshold for proposing an `observed-inferred` role is at least three distinct buys and three distinct sells, followed by consistent position-level evidence and derivation checks. This corpus is short by two transactions per direction. No role has that label. Both planners remain disabled. R3-G7a-002 remains open for executable correspondence, privileges and economic effects. Independent reproduction and human G7 review remain outstanding. Recorded third-party evidence contributes zero qualifying G7/G8 executions.

## A69 attribution and licence verification

**Raydium documentation**, published by the Raydium project. Bark Research used factual descriptions of the account fields, swap arguments, positions and PDA seeds to write an independent read-only inspector. The documentation pages carry the site's default grant. No page-specific exception was found on the four pages retrieved on 2026-12-07 UTC. [Raydium documentation](https://docs.raydium.io) · [Site licence, Documentation section](https://docs.raydium.io/resources/license.md#documentation)

The publisher identifies the grant as “Creative Commons Attribution 4.0” and gives the identifier CC-BY-4.0. The legal text identifies the version as *Attribution 4.0 International*. Its attribution terms are in section 3(a). The following SHA-256 digests identify the exact retrieved bytes. The separately licensed September release supplies the packed ABI and discriminators. [CC BY 4.0 legal text](https://raw.githubusercontent.com/creativecommons/cc-legal-tools-data/826555da0ca72638982991429a9c2a48de3ddb65/docs/licenses/by/4.0/legalcode.txt) · [Pinned release and MIT notice](DEPENDENCIES.md#a09-raydium-instruction-layout-sources)

| Retrieved source | SHA-256 |
| --- | --- |
| [Publisher's licence statement](https://docs.raydium.io/resources/license.md) | `69a58d8b5333326905a4fc9afdc28dea9ccdad1361d2b4924c79702daa350f54` |
| [CC BY 4.0 International legal code](https://raw.githubusercontent.com/creativecommons/cc-legal-tools-data/826555da0ca72638982991429a9c2a48de3ddb65/docs/licenses/by/4.0/legalcode.txt) | `9ba9550ad48438d0836ddab3da480b3b69ffa0aac7b7878b5a0039e7ab429411` |
| [LaunchLab accounts](https://docs.raydium.io/products/launchlab/accounts.md) | `eeb4ccf279abf8b8a6c7e6dc6c5d00c408b531b3903d52dd5df627f44b199c81` |
| [Global config](https://docs.raydium.io/products/launchlab/global-config.md) | `120fe7c9f29947509c9d34ba2e71ec2fe4f052bbd37f59a6b52cc741e231ae99` |
| [Platform config](https://docs.raydium.io/products/launchlab/platform-config.md) | `220c5bb33e3fbd6c189042d46f41f3cc8782e166764b79f3d2adc09006f994f1` |
| [LaunchLab instructions](https://docs.raydium.io/products/launchlab/instructions.md) | `eabba96a14359908f5137b143c0f52d2119930b6af1946de659c365c63faea9a` |

## A69 recorded devnet comparisons

All three sampled instructions specified a zero referral rate. The A09b buy and sell used the same pool. At position 15 the resolved address was the system program. In the A09b pair, positions 16 and 17 matched PDAs derived with the platform and creator fee-vault prefixes respectively, the corresponding owner and the quote mint. Both legacy derivations differed for the A09b pair. At slot 530307172 a second pool was created and traded in one transaction. Its fee vaults matched the legacy derivations and differed from the prefixed addresses. The first two trades predate the site's December 7 changelog date. Their matched addresses establish the derivation used in these two devnet instructions only. Derivation cannot be selected from a calendar date alone. The optional referral receiver and both exact-output variants remain unverified.

| Trade slot | Input base units | Minimum output | TradeEvent output |
| ---: | ---: | ---: | ---: |
| 529704124 (buy) | 5000000 | 63448605407 | 66788005692 |
| 529703924 (sell) | 133699975505 | 9169407 | 9652008 |
| 530307172 (create and buy) | 100000000 | 3502739296723 | 3538120501740 |

One later finalized read of the accounts for each signature found the expected owner, discriminator and exact sizes (429 bytes for pool state, 371 for global config, 944 for platform config). The pool's six mint, vault and config references matched transaction accounts. Its authority bump, creator-derived fee vault, mint decimals and legacy-token flags matched PDA or token balance evidence. The trade events also matched the later pool's total base sell and both virtual reserves. The global config quote mint and config PDA inputs matched. The observed index has identical high and low bytes, so it cannot distinguish byte order. The first pool’s platform fee wallet reproduced its platform config address. The second pool’s did not. The second pool’s creation event also matched supply, graduation target, migration type, creator fee mode and the three initial vesting parameters. Mutable values at the later slot do not establish state at execution. The fixture lists the matched fields individually. Every other field is **unverified**, including fee rates, vesting allocation and other platform authorities. [Recorded comparisons](../../packages/frontier-solana/test/fixtures/recorded/devnet/launchlab-layout.recorded.json)

Reproduce the read after building the workspace. Each retained signature digest hashes the decoded first signature's 64 bytes. The earlier digest binds the complete serialized transaction. Each account digest binds the account bytes at its own read slot. Later reads may have different bytes.

```sh
BARK_FRONTIER_PROFILE=devnet node scripts/frontier/launchlab-observed.mjs --capture-layout
```

All layout interpretations remain internal and unqualified. The A31 inference threshold still applies to claims based on sample frequency. N5 reproduction, deployment parity, minimum instruction privileges, economic effects and N7 review remain open. [Qualification manifest](F6-LAUNCHLAB-QUALIFICATION.json)
