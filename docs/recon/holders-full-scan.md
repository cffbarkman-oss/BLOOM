# Holders: full holder sets instead of the top twenty

**Confidence:** OBSERVED (one live full scan) / VERIFIED (account layout) / INFERRED (cost per mint).

## What it does

`getTokenLargestAccounts` returns at most 20 accounts on every public RPC, so any concentration metric
built on it describes the top twenty, not the distribution. `bark-recon holders <mint> --full` scans
every token account of a mint through `getProgramAccounts`, aggregates by owner and computes
concentration over the full set.

## How it works

1. For both token programs (SPL `Tokenkeg...` and Token-2022 `Tokenz...`), call `getProgramAccounts`
   with `dataSize: 165` and `memcmp` on the mint at offset 0.
2. Decode each account's 165-byte header: mint, owner, amount.
3. Sum amounts by owner, because one holder can own many accounts; drop zero balances and accounts of
   other mints (counted as skipped, never as holders).
4. Compute the same concentration report as the capped path, with `truncated: false` and the number of
   accounts scanned.

## Live result (2026-11-21)

Mint `GoADAwux19tGxb3W4ykPzZz8p5JCSYaxBRpuW7s9pump`, public mainnet RPC:

    covered 19 holders, accountsScanned 63, truncated false
    top1 0.103%, top5 0.151%, hhi 0.0000012, gini 0.910

The 63-to-19 ratio is the aggregation working: most accounts belong to the same few owners, and 44
were zero-balance or closed.

## Bark's implementation

`packages/market-intel/src/full-holders.ts`: `aggregateTokenAccounts` (pure) and `fetchFullHolders`
(RPC). `packages/solana/src/rpc.ts` gained `getProgramAccounts`. `holders --full` wires it and reports
`full` and `accountsScanned` in JSON.

## Tests

Three unit tests on the pure aggregation (multi-account owners summed, other mints and zero balances
skipped, empty scan is empty not an error), plus the live scan above.

## Cost and limitations

- One scan per mint, per token program: `getProgramAccounts` is the most expensive public RPC call.
  A large mint (millions of accounts) will be slow and may be throttled or refused; the command
  surfaces the error rather than returning an empty holder list.
- The scan is a snapshot at one slot, not a stream. Between scan and report, balances move.
- Token-2022 accounts with extensions still decode, because only the 165-byte prefix is read.
- The default path remains the 20-account cap and says `truncated: true`; `--full` is opt-in because
  of the cost.
## Token-2022 was being filtered out, silently

The full scan filtered both token programs with `dataSize: 165`, the base token-account length. While
scoring the holder detector, a labelled pump mint returned **zero** SPL accounts - the mint is owned by the
Token-2022 program, and the same scan there returned three accounts. That exposed the flaw: **Token-2022
accounts carrying extensions are longer than 165 bytes**, so a size filter drops them without an error.

For any Token-2022 launch - which, per docs/recon/origin-fresh-launch.md, is what pump.fun creates - the
holder set could omit exactly the accounts that had extensions. The scan now filters by **mint only**;
decodeTokenAccount already accepts longer buffers and reads the base fields, and aggregation skips anything
whose mint does not match.

A regression test builds a 200-byte Token-2022 account with 35 extension bytes and asserts it is scanned,
decoded, and counted - so the filter cannot quietly come back.
## End-to-end spot check after the fix

The same Token-2022 mint that exposed the filter now scans cleanly:

```
bark-recon holders AbCYsiWBRxk4JpU1mveQ231pUjE2YgTrqGxaRE5cpump --full --json

covered          78 holders
accountsScanned  371
top 1 holder     67.8%
top 10           95.2%
HHI              0.484
gini             0.946
```

Before the change the SPL side of this scan returned **zero** accounts, measured while scoring the holder
detector; any extended Token-2022 account would also have been invisible. Now 371 accounts aggregate into 78
owners, and the concentration numbers are computed from all of them.

The distribution is itself a sanity check: a single account holding 67.8% of supply would trigger the
top-10 detector on its own, which matches the label this mint carries (rug). A holder scan that returned
nothing here would have quietly agreed with the label for the wrong reason.
