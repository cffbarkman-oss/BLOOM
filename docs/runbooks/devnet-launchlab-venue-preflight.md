# Runbook: LaunchLab venue preflight on devnet

Run this before anyone funds the LaunchLab devnet rehearsal. It answers two questions:

1. Does Bark's zero-fee PlatformConfig exist, and can the rehearsal wallet launch on it?
2. Does GlobalConfig allow the proposed 0.3 SOL curve, and has the migration keeper moved such curves before?

The command only reads. It loads no key and no file. It signs nothing, creates nothing, asks for no airdrop and sends no transaction. The curve is labelled `devnet-scaled: not Config A` throughout.

**A live run is owner-gated.** A pass does not approve funding, the plan or the first `--send`. Those stay with Charlie (R1 to R11, 8 Dec 2026).

## Run it

```sh
npm run build
BARK_FRONTIER_PROFILE=devnet node scripts/frontier/devnet-launchlab-venue-preflight.mjs
BARK_FRONTIER_PROFILE=devnet node scripts/frontier/devnet-launchlab-venue-preflight.mjs --platform <PlatformConfig address>
```

The JSON report goes to stdout. One line per check goes to stderr, so `> report.json` keeps the report clean.

The endpoint is fixed to `api.devnet.solana.com`. No option changes it and redirects are refused. The command stops if `BARK_MAINNET_READ`, `BARK_RPC_URL` or `BARK_DEVNET_RPC` is set.

| Exit code | Meaning |
| --- | --- |
| 0 | Every required check is supported. |
| 1 | Wrong usage or a defect. No report was printed. |
| 2 | At least one check is unsupported or unknown. Read the report. |
| 3 | Refused: another cluster, an override variable, or no frontier profile. |

## Read the verdicts

- `supported`: seen on chain, and it meets the requirement.
- `unsupported`: seen on chain, and it does not.
- `unknown`: not read, stale, unreadable, or not recorded in this repository. It is never an all-clear.

| Check | What `supported` means |
| --- | --- |
| `cluster` | The genesis hash is devnet. This is read first. Otherwise nothing else is read. |
| `freshness` | The opening block is at most 300 seconds from this clock, no reply is older than an earlier one, and the run took at most 2,250 slots. |
| `launchlab-deployment` | The live LaunchLab code has slot 535460444 and the reviewed SHA-256, and the slot is the same at the end. |
| `cpmm-deployment` | The same for CPMM, at slot 515685818. |
| `platform-account` | LaunchLab owns the account, and its size and discriminator are right. |
| `platform-identity` | The address is the PDA of Bark's recorded administrator, and the wallets and texts match the profile. |
| `platform-zero-fee` | Every platform and creator take is exactly 0. |
| `platform-unrestricted` | No allowlist, launch-parameter rule or unreviewed padding byte is set. |
| `graduation-route` | The platform names CPMM AmmConfig index 0. That account is readable, and pool creation is enabled in it (`disable_create_pool` is 0). |
| `global-config` | The wrapped-SOL constant-product config at index 0 is readable. |
| `graduation-target` | The target is at least `min_quote_fund_raising` and at most Bark's 0.5 SOL limit. |
| `curve-parameters` | Supply, base sold, base left, locked base and virtual reserves follow the published rules. |
| `launch-instruction` | The reviewed `initialize_v2` builder accepts this wallet, platform, config and curve. The result is dropped. |
| `keeper-history` | See the next section. |

If the LaunchLab deployment is not the reviewed one, every check that needs a layout stays `unknown`. Nothing is decoded with an old layout. Review the new deployment first (`docs/frontier/devnet-launchlab-layout-review.md`), then update the pin in the script and in the draft plan together.

## Keeper evidence

LaunchLab lets one wallet sign `migrate_to_cpswap`: the one in `GlobalConfig.migrate_to_cpswap_wallet`. It belongs to Raydium. Bark cannot make it act, so configuration alone cannot show what it will do.

`keeper-history` is `supported` only when all of these hold:

- one of its 25 newest successful transactions migrated a curve with a target at or below the proposed one;
- that migration used this GlobalConfig, on the reviewed deployment, within the last 1,512,000 slots (about seven days);
- no curve of at most 0.5 SOL on this GlobalConfig waits for migration now;
- the keeper holds at least as much SOL as the dearest of those migrations cost it.

This is evidence about the past, never a guarantee. The report repeats that in `keeper.guarantee`. Plan the rehearsal so that a curve left waiting is an accepted outcome.

`migrationCosts` reports three values: the LaunchLab migrate fee, the CPMM pool-creation fee, and what the keeper paid per migration. A cost that was not read is `unknown`, never 0. `venueFees` lists the LaunchLab and CPMM fees. The venue sets those, and they are not Bark fees. The Bark fee stays 0.

## Finding the platform

With `--platform`, that address is checked. Without it, the command uses the PDA of the recorded administrator. If none is recorded, it makes two bounded searches: the PDA of the rehearsal wallet, and up to 10 platforms that pay their fees to that wallet.

A search hit is a candidate, not proof of ownership. Anyone can create a platform that names any wallet. The account does not store its administrator, so only a recorded administrator key can prove whose platform it is.

**The repository records no Bark platform today**, so the command cannot pass yet. `platform-identity` stays `unknown` even for a perfect zero-fee platform. Two owner steps are missing:

1. Charlie names the platform administrator, three wallets and the platform texts.
2. A reviewed pull request puts them in `RECORDED_BARK_PROFILE`. Creating the platform on devnet is a separate signed step that Charlie approves.

## What was seen on 30 Dec 2026

These are public, keyless devnet reads from the time of writing. They are not a run of the command.

- The PDA of the rehearsal wallet holds no PlatformConfig, and none names that wallet.
- GlobalConfig index 0 has a minimum raise of 1 lamport, so a 0.3 SOL target is allowed.
- The keeper was active. 13 of its 25 newest migrations had targets of 0.3 SOL or less.
- Those 13 cost the keeper between 0.1649 and 0.1798 SOL each.
- No curve on GlobalConfig index 0 was waiting for migration.

## Limits

- The proposed supply and base sold are assumed values from the launch builder's tests. Only the 0.3 SOL target is a Bark proposal.
- LaunchLab's rounding is not published. An amount that passes a rate rule only after rounding down is `unknown`.
- The history covers 25 transactions at most. `keeper.history` states the slots it covers.
- The public endpoint limits request rates. The command waits and asks again up to five times, then reports `unknown`.
- The reviews behind this command are AI reviews. They are not an audit and clear nothing for real funds.

## Use from code

`preflightLaunchLabVenue({ rpc, platformConfig })` in the same file returns the report as plain JSON. Importing the file runs nothing. `rpc(method, params)` is wrapped. A method outside the read list is refused before the transport sees it.

Tests: `packages/frontier-solana/test/devnet-launchlab-venue-preflight.synthetic.test.ts`. They are offline and use made-up data.
