import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { fromHex, NATIVE_SOL_MINT, PublicKey, quoteDenomination, SPL_TOKEN_PROGRAM, TOKEN_ACCOUNT_MIN_LENGTH } from "@bark/solana";
import { DEFAULT_AMM_FEES, DISCRIMINATORS, POOL_OBSERVED_LENGTH, PUMPSWAP_PROGRAM_ID, type Pool, type PoolReserves } from "@bark/pumpswap";
import { renderPool } from "../src/pool.js";
import { invokeCli } from "./cli-invoke.js";

// Every account below is SYNTHETIC: built from the documented field offsets, never read from a network.
const key = (seed: number) => new PublicKey(new Uint8Array(32).fill(seed));
const TARGET = key(5).toBase58();
const BASE_MINT = key(6);
const SOL_MINT = new PublicKey(NATIVE_SOL_MINT);
const BASE_VAULT = key(8);
const QUOTE_VAULT = key(9);

const NORMAL: PoolReserves = { base: 1_000_000_000_000n, quote: 50_000_000_000n, virtualQuote: 17_600_000_000n };
const EMPTY_BASE: PoolReserves = { ...NORMAL, base: 0n };
/** 0.01 SOL in the vault, priced on a 43 SOL virtual reserve. */
const THIN: PoolReserves = { base: 1_000_000_000_000n, quote: 10_000_000n, virtualQuote: 43_000_000_000n };

const UNITS = "base units of " + BASE_MINT.toBase58() + " (precision unknown)";
const RATES = "venue fees lp 20 bps / protocol 5 bps / creator 75 bps (assumed, not read from the chain)";
const NO_DEPTH = "unavailable: Pool has no priceable depth";
const NO_PAYOUT = "unavailable: Sell would pay out more quote than the pool holds";
const BUY = "quote: buy for 1.000000 SOL";
const BUY_FEES = "  fees     lp 0.001980 SOL / protocol 0.000495 SOL / creator 0.007425 SOL";
const SELL = "quote: sell 1% of the pool's base";
const HEADER = [
  "pool       " + TARGET,
  "base mint  " + BASE_MINT.toBase58(),
  "quote mint " + NATIVE_SOL_MINT,
  "creator    CktRuQ...8oEzy8",
];
const text = (lines: string[]) => lines.join("\n") + "\n";

interface Account { owner: string; bytes: Uint8Array }

function poolAccount(virtualQuote: bigint): Account {
  const bytes = Buffer.alloc(POOL_OBSERVED_LENGTH);
  bytes.set(fromHex(DISCRIMINATORS.pool));
  bytes.set(key(3).toBytes(), 11); // creator
  bytes.set(BASE_MINT.toBytes(), 43);
  bytes.set(SOL_MINT.toBytes(), 75); // quote mint
  bytes.set(key(4).toBytes(), 107); // LP mint
  bytes.set(BASE_VAULT.toBytes(), 139);
  bytes.set(QUOTE_VAULT.toBytes(), 171);
  bytes.writeBigUInt64LE(4_193_388_306_228n, 203); // LP supply
  bytes.writeBigUInt64LE(BigInt.asUintN(64, virtualQuote), 245); // signed 128-bit virtual quote reserve, low half
  bytes.writeBigInt64LE(virtualQuote >> 64n, 253); // and its sign-extended high half
  return { owner: PUMPSWAP_PROGRAM_ID.toBase58(), bytes };
}

function vault(mint: PublicKey, amount: bigint): Account {
  const bytes = Buffer.alloc(TOKEN_ACCOUNT_MIN_LENGTH);
  bytes.set(mint.toBytes());
  bytes.writeBigUInt64LE(amount, 64);
  bytes[108] = 1; // initialized
  return { owner: SPL_TOKEN_PROGRAM.toBase58(), bytes };
}

const accountsOf = (reserves: PoolReserves): Record<string, Account> => ({
  [TARGET]: poolAccount(reserves.virtualQuote),
  [BASE_VAULT.toBase58()]: vault(BASE_MINT, reserves.base),
  [QUOTE_VAULT.toBase58()]: vault(SOL_MINT, reserves.quote),
});

/** One whole `bark pool` run, argument parsing included, with every account answered from `accounts`. */
async function runPool(t: TestContext, accounts: Record<string, Account>, ...flags: string[]) {
  const mock = t.mock.method(globalThis, "fetch", (async (_input: unknown, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as { id: number; method: string; params: [string] };
    assert.equal(request.method, "getAccountInfo");
    const account = accounts[request.params[0]];
    return new Response(JSON.stringify({ synthetic: true, jsonrpc: "2.0", id: request.id, result: {
      context: { slot: 1 },
      value: account === undefined ? null : {
        owner: account.owner, executable: false, lamports: 1, rentEpoch: 0, space: account.bytes.length,
        data: [Buffer.from(account.bytes).toString("base64"), "base64"],
      },
    } }));
  }) as typeof fetch);
  try {
    const { status, stdout, stderr } = await invokeCli(
      ["pool", TARGET, ...flags, "--rpc", "https://api.devnet.solana.com"], { env: {} });
    return { status, stdout, stderr };
  } finally {
    mock.mock.restore();
  }
}

const shown = (lines: string[]) => ({ status: 0, stdout: text(lines), stderr: "" });

/** What `pool` printed for NORMAL before the rates were labelled, recorded from that version. */
const NORMAL_BEFORE = [
  ...HEADER,
  "reserves   1000000000000 " + UNITS + " base / 50.000000 SOL quote",
  "virtual    17.600000 SOL quote offset",
  "price      6.7600e-2 quote base units per base unit",
  "lp supply  4193388306228",
  "",
  BUY,
  BUY_FEES,
  "  receive  14435013541 " + UNITS + " base",
  "  impact   2.95%",
  "",
  SELL,
  "  gross    0.669306 SOL",
  "  net      0.662613 SOL",
  "  impact   -1.97%",
];

test("a normal pool prints the same numbers as before, plus one line of assumed venue rates", async (t) => {
  const report = await runPool(t, accountsOf(NORMAL));
  const supply = NORMAL_BEFORE.indexOf("lp supply  4193388306228");
  assert.deepEqual(report, shown([...NORMAL_BEFORE.slice(0, supply + 1), RATES, ...NORMAL_BEFORE.slice(supply + 1)]));
  assert.ok(report.stdout.indexOf(RATES) < report.stdout.indexOf("quote: "), "the rates come before the first quote");
  // The printed rates are the ones the quotes charge, and labelling them changed none of them.
  assert.deepEqual(DEFAULT_AMM_FEES, { lpFeeBps: 20, protocolFeeBps: 5, coinCreatorFeeBps: 75 });
});

test("an empty base vault keeps the reserves on screen and marks the price and both quotes unavailable", async (t) => {
  assert.deepEqual(await runPool(t, accountsOf(EMPTY_BASE)), shown([
    ...HEADER,
    "reserves   0 " + UNITS + " base / 50.000000 SOL quote",
    "virtual    17.600000 SOL quote offset",
    "price      unavailable: Pool has no base reserve",
    "lp supply  4193388306228",
    RATES,
    "",
    BUY,
    "  " + NO_DEPTH,
    "",
    SELL,
    "  " + NO_DEPTH,
  ]));
});

test("a thin quote vault keeps the price and the buy quote when it cannot pay the sell", async (t) => {
  // Worked by hand: 990,099,008 lamports is the largest net that fits 1 SOL with its three fees rounded up.
  const net = 990_099_008n;
  const depth = THIN.quote + THIN.virtualQuote;
  const received = THIN.base * net / (depth + net);
  assert.deepEqual(await runPool(t, accountsOf(THIN)), shown([
    ...HEADER,
    "reserves   1000000000000 " + UNITS + " base / 0.010000 SOL quote",
    "virtual    43.000000 SOL quote offset",
    "price      4.3010e-2 quote base units per base unit",
    "lp supply  4193388306228",
    RATES,
    "",
    BUY,
    BUY_FEES,
    "  receive  " + received + " " + UNITS + " base",
    "  impact   4.66%",
    "",
    SELL,
    "  " + NO_PAYOUT,
  ]));
});

test("a sell quote is shown up to the last lamport the vault can pay", async (t) => {
  // Selling 1% releases depth / 101, which is exactly 0.5 SOL at a depth of 50.5 SOL.
  const gross = 500_000_000n;
  const sellPart = async (quote: bigint) => {
    const { status, stdout } = await runPool(t, accountsOf({ base: NORMAL.base, quote, virtualQuote: 101n * gross - quote }));
    assert.equal(status, 0);
    return stdout.slice(stdout.indexOf(SELL));
  };
  assert.equal(await sellPart(gross), text([SELL, "  gross    0.500000 SOL", "  net      0.495000 SOL", "  impact   -1.97%"]));
  assert.equal(await sellPart(gross - 1n), text([SELL, "  " + NO_PAYOUT]));
});

test("a negative virtual reserve that cancels the depth keeps both reserves on screen", async (t) => {
  for (const [virtualQuote, offset] of [[-9_398_851n, "-0.009398"], [-43_000_000_000n, "-43.000000"]] as const) {
    assert.deepEqual(await runPool(t, accountsOf({ base: NORMAL.base, quote: 9_398_851n, virtualQuote })), shown([
      ...HEADER,
      "reserves   1000000000000 " + UNITS + " base / 0.009398 SOL quote",
      "virtual    " + offset + " SOL quote offset",
      "price      " + NO_DEPTH,
      "lp supply  4193388306228",
      RATES,
      "",
      BUY,
      "  " + NO_DEPTH,
      "",
      SELL,
      "  " + NO_DEPTH,
    ]));
  }
});

test("a missing or mismatched vault still fails the command without printing a report", async (t) => {
  const accounts = accountsOf(EMPTY_BASE);
  const { [QUOTE_VAULT.toBase58()]: _quote, ...missingVault } = accounts;
  const wrongMint = { ...accounts, [BASE_VAULT.toBase58()]: vault(key(7), 1n) };
  for (const [broken, reason] of [
    [missingVault, "pool token accounts are missing\n"], [wrongMint, "pool vault: token mint mismatch\n"],
  ] as const) {
    const { status, stdout, stderr } = await runPool(t, broken);
    assert.deepEqual([status, stdout, stderr.startsWith(reason)], [1, "", true], stderr);
  }
});

test("only a refusal to price becomes unavailable, while any other error still throws", () => {
  const pool = { address: key(5), baseMint: BASE_MINT, quoteMint: SOL_MINT, creator: key(3), lpSupply: 1n } as Pool;
  const units = { base: quoteDenomination(BASE_MINT.toBase58()), quote: quoteDenomination(NATIVE_SOL_MINT) };
  assert.ok(renderPool(pool, EMPTY_BASE, units).includes("price      unavailable: "));
  // A reserve of the wrong type is a caller bug, not a pool without a price.
  const malformed = { ...NORMAL, virtualQuote: 17_600_000_000 } as unknown as PoolReserves;
  assert.throws(() => renderPool(pool, malformed, units), { name: "TypeError", message: "reserves.virtualQuote must be a bigint" });
  // This RangeError comes from sizing the buy, not from pricing it, so it is not caught either.
  const precision = { ...units, quote: { mint: NATIVE_SOL_MINT, decimals: 256 } };
  assert.throws(() => renderPool(pool, NORMAL, precision), { name: "RangeError", message: "amount: decimals must be an integer from 0 to 255" });
});

test("the JSON report stays byte-identical for all three pools", async (t) => {
  // Recorded from the version before this change; only the three reserves differ between the pools.
  const before = (base: string, quote: string, virtual: string) => `{
  "pool": "LbUiWL3xVV8hTFYBVdbTNrpDo41NKS6o3LHHuDzjfcY",
  "baseMint": "QWmroo4YnnMqYW3cnxWkFdaTxGD3P7vMSzwMHGbUzwF",
  "quoteMint": "So11111111111111111111111111111111111111112",
  "baseReserves": "${base}",
  "quoteReserves": "${quote}",
  "virtualQuoteReserves": "${virtual}",
  "lpSupply": "4193388306228",
  "baseDecimals": null,
  "quoteDecimals": 9,
  "lpMint": "GgBaCs3NCBuZN12kCJgAW63ydqohFkHEdfdEXBPzLHq",
  "lpDecimals": null
}
`;
  for (const [reserves, stdout] of [
    [NORMAL, before("1000000000000", "50000000000", "17600000000")],
    [EMPTY_BASE, before("0", "50000000000", "17600000000")],
    [THIN, before("1000000000000", "10000000", "43000000000")],
  ] as const) {
    assert.deepEqual(await runPool(t, accountsOf(reserves), "--json"), { status: 0, stdout, stderr: "" });
  }
});
