# Devnet LaunchLab layout review, 30 Dec 2026

Status: **reviewed layouts, unapproved plan.**
This page records what the deployed devnet program accepts.
It approves no plan and no transaction.
`APPROVED_PLAN_SHA256` stays `null`.
This is same-model review, not an audit.
Nothing here is cleared for real funds.

Every read used the public devnet RPC, after a genesis check.
The genesis hash is `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`.
No key was loaded, and nothing was signed or sent.

## The deployment

| Field | Value |
| --- | --- |
| Program | `DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6` |
| Programdata account | `8wUGvU4BkShhads6JsNkyQu5cz8T5sQXSfT4dtG5Qd6a` |
| Programdata slot | 535460444 (2026-12-21 09:40:26 UTC) |
| Executable SHA-256 | `254eca2ed3932f828810c6782f4ce78c24863da7ca26a125b305cf08725d0924` |
| Upgrade authority | `DRayw6sn9fCvbhx5ZLtAVGAgAk6qAAX7UT7urzkXTeM5` |
| Last read | slot 538715990, finalized |
| Previous pin | slot 529464268, `7c2d65a95f4ba5a0f92a137a3bd6adbe4d6a658916351d2563f7320178ee1b05` |

The slot and hash equal the values the task named.
Two reads on 30 Dec gave the same result.
The other six programs in the draft plan are unchanged.

## Draft plan digests

| Draft | SHA-256 of the exact bytes | Approved |
| --- | --- | --- |
| New | `029f29201b935f4de218f61d5403ef152eee26a9a5018f07a116d7e278b0521a` | no |
| Previous | `b95847b50cb754acc5f84f1c6ff60204a03d3d6ff0c312f73579af83e0ab2d35` | no |

Only the LaunchLab slot and hash differ between the two.
Limits, budgets, steps and the program list did not move.

## Which IDL release is deployed

It is the official release `2026-12-21-2`.
The file is `public/idl/launchlab/2026-12-21-2/raydium_launchpad.json`.
The repository is `raydium-io/raydium-docs-v1`, licence MIT.
The commit is `8d93a0cff56e46b079729c023c9a9ce201c03e15`.

| IDL release | Full file SHA-256 |
| --- | --- |
| 2026-09-09 | `94f2405a89d172ef6cf632682076455dba927f9c103ed32178d0b237c643b3bb` |
| 2026-12-07 | `ea68c063a88afb4c2c0685dd801c99473d35d8727dc8faa75bdd83a037d76f7a` |
| 2026-12-21 | `a1e16ae53de0a2508939b3106b167ebad939561339572f8625142d0233e5067a` |
| 2026-12-21-2 | `46c800c254f4f566858ef9c3085ab79021e65446b1d892839af13eea2d6a6fca` |

Three facts identify the release:

- The program holds all 28 instruction discriminators of `2026-12-21-2`.
- It lacks `migrate_fee_vault`, an instruction of the two earlier December releases.
  A simulated call with that discriminator failed: 101, fallback function not found.
- It holds the `DustFinalizedEvent` discriminator, which `2026-09-09` lacks.

The IDL differences from `2026-09-09` to `2026-12-21-2` are small.
Both claim instructions gained seed hints. That one event was added.
Launch, trade, migration and account layouts are the same.
So both committed excerpts in `packages/venues/idl/` stay valid.
Their NOTICE rows now carry this review.

The on-chain IDL account is stale and was not used.
It is `3n9vvtNVMutbyHgyWVHhRxN71dNiF6xySpXH6RwWe4hq`.
It lists 27 instructions and last changed at slot 492856979.

## Instructions

The fixture is [`launchlab-devnet-layout-535460444.json`](../../packages/venues/test/fixtures/launchlab-devnet-layout-535460444.json).
It holds the layouts and one recorded success of each instruction.
The sample was 293 transactions, slots 535570682 to 538692358.

| Instruction | Discriminator | Accounts | Data bytes | Successes seen |
| --- | --- | --- | --- | --- |
| `initialize_v2` | `4399af27da102620` | 18 | varies with text | 13 |
| `buy_exact_in` | `faea0d7bd59c13ec` | 15 + 3 | 32 | 68 |
| `sell_exact_in` | `9527de9bd37c981a` | 15 + 3 | 32 | 50 |
| `migrate_to_cpswap` | `885cc8671cda908c` | 28 + 10 | 8 | 3 |
| `claim_creator_fee` | `1a618acb84ab8dfc` | 8 | 8 | 31 |
| `claim_platform_fee_from_vault` | `75f1c6a8f8da501d` | 9 | 8 | 29 |

"15 + 3" means named accounts plus remaining accounts.
Two of the launches carried two extra remaining accounts.
Bark's builder refuses platforms that need those.

Signers, as recorded:

- Launch: the payer and the fresh mint.
- Buy and sell: the payer.
- Migration: the payer and the platform's Fee Key mint.
- Creator claim: the creator. Platform claim: the platform fee wallet.

The Metaplex metadata account of a launch is writable.
A launch with that account read-only failed with 2000.
The mint, pool and both vaults must be writable too.

The seeds are in the fixture, next to each account.
The test derives every recorded address from them.

## Accounts

| Account | Size | Discriminator |
| --- | --- | --- |
| PoolState | 429 | `f7ede3f5d7c3de46` |
| GlobalConfig | 371 | `95089ccaa0fcb0d9` |
| PlatformConfig | 944 | `a04e8000f853e6a0` |
| Fee vault | 165 | none: an SPL token account |

All 2,124 PlatformConfigs decoded, each with zero padding (slot 538714285).
All 13,172 pools use six base decimals (slot 538714187).

## Mismatches found and corrected

1. **GlobalConfig index seed.**
   The account stores its index in little-endian order.
   The address seed uses big-endian order.
   `launchlab-launch-ix.ts` used the stored order for both.
   It refused `DQe2B8w3RYKsUkWBRipt1iNCuy6YwmN6krgdQspQBfrd`, the genuine index 1 config.
   Index 0 is the same in both orders, so no test showed it.
   The quote code already had the right order.
2. **Empty `uri`.**
   The builder accepted an empty metadata `uri`.
   The deployed program refuses it with 6002, InvalidInput.
   The builder now needs 1 to 200 bytes.
   The limits for name (32) and symbol (10) were already right.
3. **Claim balance.**
   The claim read added the legacy vault to the current one.
   The deployed program pays a claim from the current vault only.
   The read now also returns `claimable`, the current vault's part.
   `amount` keeps its meaning, so recorded reads stay valid.

## Fee vaults after the upgrade

- Every successful trade and claim used the current, prefixed vaults.
- All 15 sampled trades with a legacy vault failed with 6002.
- Slot 538714187 held 5,603 open fee vaults, all at current addresses.
  No pool's legacy vault was open.
- The legacy balances recorded on 18 Dec have moved to the current addresses.
- An empty vault cannot be claimed: the program answers 2505.
  The zero-amount drill of D10 sends no claim, which fits that.

## Simulated builder output

The unsigned output of the corrected builders was simulated on devnet.
Signature checks were off, and the blockhash was replaced.
The payer was a public devnet address from the sample.

| Case | Result | Slot |
| --- | --- | --- |
| Launch, buy and sell, index 0 config | no error | 538717197 |
| Launch, buy and sell, index 1 config | no error | 538717199 |
| Buy with the legacy platform vault | 6002 | 538717201 |
| Buy with the legacy creator vault | 6002 | 538717203 |
| Sell with the legacy platform vault | 6002 | 538717204 |
| Sell with the legacy creator vault | 6002 | 538717207 |
| Launch with an empty `uri` | 6002 | 538715155 |
| Launch data cut by one byte | 102 | 538714552 |
| Launch with nine base decimals | 6002 | 538715175 |
| Claim from another creator's vault | 2006 | 538715347 |

A simulation is not a landed transaction.
It does not replace the dry run of the rehearsal.

## Still open

- Metaplex is outside the plan's program list.
  So a real launch would stop at D9; see the plan guide's known gaps.
- The index 1 config holds one set byte in `padding_alignment`, at offset 243.
  Its meaning is unverified.
- That config needs a raise of at least 30 SOL.
  The rehearsal cap is 0.5 SOL, so the rehearsal must use index 0.
- Only wrapped SOL and SPL Token mints are covered.
- Three migrations are a small sample.
- The mainnet program was not read or reviewed.

## Checking again

The offline test is `launchlab-devnet-layout-535460444.synthetic.test.ts`.
It compares builders, decoders, plan pin and digests with the fixture.
Rehearsal step D0 compares the live program with the plan.
A new slot or hash needs a new review and a new fixture.
