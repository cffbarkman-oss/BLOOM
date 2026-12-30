# Devnet rehearsal plan: Raydium LaunchLab draft

Status: **draft, not approved.**
Charlie approves a plan by its SHA-256 (8 Dec R1).
Nothing in this pull request sets `APPROVED_PLAN_SHA256`.
That constant stays `null` (`scripts/frontier/devnet-e2e-rehearsal.mjs:41`).
Charlie sets it in his own reviewed pull request.
See the last paragraph of [R1-DEVNET-FLOW.md](R1-DEVNET-FLOW.md).
That pull request waits for `devnet-02b-tests` to merge.

Devnet only. This draft made no airdrop, signature or send.
Same-model review is not an audit.
Nothing here is cleared for real funds.

## The file

| Field | Value |
| --- | --- |
| Path | [`devnet-plan.launchlab.draft.json`](devnet-plan.launchlab.draft.json) |
| SHA-256 of its exact bytes | `029f29201b935f4de218f61d5403ef152eee26a9a5018f07a116d7e278b0521a` |
| Previous draft SHA-256 | `b95847b50cb754acc5f84f1c6ff60204a03d3d6ff0c312f73579af83e0ab2d35` |
| Schema | `bark.devnet-e2e-plan.v1` |
| Venue | `raydium-launchlab`, the fallback venue (10 Dec Money 1 A) |
| `legalConfirmation` | `null`: the script needs none for LaunchLab (`VENUES`, line 65) |
| Bark fee | `barkFeeBps: 0` (owner decisions F1, C3) |
| Floor | 2,000,000,000 lamports (2.0 SOL, the owner minimum) |
| Run total | 165,000,000 lamports (0.165 SOL; owner maximum 1.5 SOL) |
| Graduation | `null`, so D8 records `unsupported` |

Neither digest is approved.
The new one replaces the previous draft of 18 Dec 2026.
Only the LaunchLab slot and hash changed between them.
The layout review is in [devnet-launchlab-layout-review.md](devnet-launchlab-layout-review.md).

Graduation stays `null` under plan-02 owner question OQ-3 (pick C5).
A second plan may add a scaled target.
That target would be at most 0.5 SOL.

## Program rows (observed read-only on devnet)

The rows were read again on 30 Dec 2026, after the LaunchLab upgrade.
One `getMultipleAccounts` read at `finalized` covered the seven programs.
One `getAccountInfo` read per upgradeable program covered its programdata.
The rows follow `observePrograms` (`devnet-e2e-rehearsal.mjs:572-593`).
D0 applies those rules again before any step.

- Owner: the owner of the program account.
- Programdata slot: bytes 4 to 11 of programdata (u64, little-endian).
  It is `null` unless the upgradeable loader owns the program.
- Executable hash: SHA-256 of programdata after its 45-byte header.
  Other programs hash the data of the program account itself.

| Fact | Value |
| --- | --- |
| Endpoint | the fixed devnet `ENDPOINT` of the script (line 36) |
| Genesis hash | `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG` (devnet) |
| Commitment | `finalized` |
| Context slot | 538715984 |
| Programdata reads | slots 538715987 to 538715992, 30 Dec 2026 |
| LaunchLab programdata read | slot 538715990 |
| Earlier read that day | slot 538711615, every row the same |
| Read for the previous draft | slot 534556047, 2026-12-18 21:28:43 UTC |

Compared with the previous draft, only the LaunchLab row differs.
The other six rows are unchanged: same owner, slot and hash.

| Program | Owner | Programdata slot | Upgrade authority |
| --- | --- | --- | --- |
| System | NativeLoader | `null` | none |
| SPL Token | upgradeable loader | 451008000 | none |
| SPL Token-2022 | upgradeable loader | 503153936 | `3URRPr96EV2wuNRgQKwQpuZitHHsVyDUen1eRSvEun9G` |
| Associated Token | BPFLoader2 | `null` | none |
| Compute Budget | NativeLoader | `null` | none |
| Raydium LaunchLab (`DRay6fNd…`) | upgradeable loader | 535460444 | `DRayw6sn9fCvbhx5ZLtAVGAgAk6qAAX7UT7urzkXTeM5` |
| Raydium CPMM (`DRaycpLY…`) | upgradeable loader | 515685818 | `DRayw6sn9fCvbhx5ZLtAVGAgAk6qAAX7UT7urzkXTeM5` |

The upgrade authority column is context only.
The plan schema has no field for it.
On devnet the upgradeable loader owns SPL Token, with no authority.
The full executable hashes are in the JSON file.

| LaunchLab pin | Previous draft | This draft |
| --- | --- | --- |
| Programdata slot | 529464268 | 535460444 |
| Executable SHA-256 | `7c2d65a95f4ba5a0f92a137a3bd6adbe4d6a658916351d2563f7320178ee1b05` | `254eca2ed3932f828810c6782f4ce78c24863da7ca26a125b305cf08725d0924` |

## Rent derivation

The Rent sysvar at slot 534556053 holds 2,575 lamports per byte-year.
Its exemption threshold is 1.0 years.
Mainnet uses 3,480 and 2.0 instead.
So rent-exempt lamports = (128 + data length) x 2,575.
A `getMinimumBalanceForRentExemption` read matched every figure below.

| Account | Data length | Rent-exempt lamports |
| --- | --- | --- |
| SPL mint | 82 | 540,750 |
| SPL token account (vault, ATA or WSOL) | 165 | 754,475 |
| LaunchLab pool state | 429 | 1,434,275 |
| Metaplex metadata | 607 | 1,892,625 |

The metadata length comes from a recorded launch.
Its metadata account held 607 bytes at slot 534556053.
It also held 11,892,625 lamports.
That is rent plus a Metaplex creation charge of 10,000,000.
The charge stays in the metadata account.
It is not rent.

Cross-check: a recorded devnet launch plus buy (slot 534188678).
It is in `packages/solana/test/receipt-replay.synthetic.test.ts`.
Its payer paid 517,650,025 lamports.
Of that, 10,000 is the fee and 500,000,000 the buy.
The rest is five token accounts, the mint, pool and metadata.
The sum matches to the lamport.

## Steps

Each worst case is what `worstCaseDebit` sums.
That is amount + network fee + priority fee + rent.
No transaction comes near the 0.5 SOL limit.
Every priority fee stays below the Money 15 A warn line.

| Step | Transactions | Amount | Network fee | Priority fee | Rent | Worst case | Budget |
| --- | --- | --- | --- | --- | --- | --- | --- |
| launch | 1 | 10,000,000 | 10,000 | 100,000 | 5,376,600 | 15,486,600 | 20,000,000 |
| buy | 1 | 100,000,000 | 5,000 | 100,000 | 3,017,900 | 103,122,900 | 110,000,000 |
| sell | 1 | 0 | 5,000 | 100,000 | 2,263,425 | 2,368,425 | 5,000,000 |
| recovery-drill, per transaction | 2 | 10,000,000 | 5,000 | 100,000 | 3,017,900 | 13,122,900 | |
| recovery-drill, step | | | | | | 26,245,800 | 30,000,000 |
| run | 5 | | | | | 147,223,725 | 165,000,000 |

- **launch** (D5): one `initialize_v2` transaction.
  Its signers are the approved wallet and a fresh mint key.
  So the network fee is 2 x 5,000.
  Rent: mint 540,750, pool state 1,434,275, two vaults, metadata.
  The two vaults are 754,475 each; metadata is 1,892,625.
  The amount is the Metaplex creation charge.
- **buy** (D6): a `buy_exact_in` of 0.1 SOL.
  The 0.25% LaunchLab protocol fee comes out of that amount.
  Bark's share stays 0 (zero-fee platform, Money 1 A).
  Rent covers at most four token accounts.
  They are the token ATA, a WSOL account, two fee vaults.
- **sell** (D7): sells at most what D6 bought.
  So it spends no SOL as amount.
  Rent covers a WSOL account and two fee vaults.
- **recovery-drill** (D11): drills A and B, each a 0.01 SOL buy.
  Drill A is signed but never broadcast.
  Its row should stay unspent.
  It is planned anyway, so the floor holds if it lands.

Each priority fee is a ceiling of 100,000 lamports.
The builder keeps compute-unit limit x price within it.
Rent rows count accounts the program may create.
A run that finds them already open spends less.

Room for the plan (W4): 5 SOL minus 0.165 SOL is 4.835 SOL.
That is above the 2.0 SOL floor.

## What this draft does not do

- It changes no code.
  The script, `LIMITS`, `APPROVED_ADDRESS` and `APPROVED_PLAN_SHA256` are untouched.
- It makes no send possible.
  Blockers B1 (signer) and B5 (venue builder) stay.
- It adds no graduation target (OQ-3).

## Known gaps before approval

1. **The LaunchLab pin holds for one deployment only.**
   Raydium deployed the fee-vault upgrade on 21 Dec 2026.
   This draft pins that deployment.
   Any later upgrade changes the LaunchLab slot and hash.
   D0 then stops with S3, as it must.
   So read the rows again right before approval.
   If one differs, review the layouts and pin again.
   Charlie then approves the digest of that new draft.
2. **Metaplex is not in the allowlist.**
   A LaunchLab launch calls Metaplex Token Metadata through a CPI.
   `validatePlan` admits only the seven programs above.
   So D9 would stop a real launch with S2.
   Admitting Metaplex needs a reviewed script change.
   That is outside this plan.
3. **Amounts are planned, not quoted.**
   D6, D7 and D11 still need a bound quote.
   Each also needs one-use consent.

## Re-checking this draft

Validate the file and print its digest with these two commands:

```sh
node --input-type=module -e 'import { readFileSync } from "node:fs"; import { validatePlan, loadPlan } from "./scripts/frontier/devnet-e2e-rehearsal.mjs"; const f = "docs/frontier/devnet-plan.launchlab.draft.json"; const p = validatePlan(JSON.parse(readFileSync(f, "utf8"))); console.log(Object.keys(p.steps).join(","), p.warnings.length, loadPlan(f).sha256)'
node scripts/frontier/devnet-e2e-rehearsal.mjs --dry-run --plan docs/frontier/devnet-plan.launchlab.draft.json
```

The first prints the step names, `0` warnings and the digest.
The second prints the offline plan.
It uses no network, writes no file and exits 0.
D0 re-reads the program rows on devnet before any later step.
