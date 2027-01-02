import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { concatBytes, fromHex, PublicKey, quoteDenomination, SolanaRpc, SPL_TOKEN_PROGRAM,
  TOKEN_ACCOUNT_MIN_LENGTH } from "@bark/solana";
import { BONDING_CURVE_CURRENT_LENGTH, decodeBondingCurve, deriveBondingCurveAddress,
  DISCRIMINATORS as pumpDiscriminators, PUMP_PROGRAM_ID } from "@bark/pumpfun";
import { decodePool, DISCRIMINATORS as swapDiscriminators, POOL_DECODED_LENGTH, POOL_OBSERVED_LENGTH,
  PUMPSWAP_PROGRAM_ID } from "@bark/pumpswap";
import { commandCurve } from "../src/commands/curve.js";
import { commandPool } from "../src/commands/pool.js";
import type { Args } from "../src/commands/shared.js";
import { renderPool } from "../src/pool.js";
import { renderCurve } from "../src/render.js";
import { invokeCli } from "./cli-invoke.js";

// Every account below is SYNTHETIC: built from the documented field offsets, never read from a network.
// The global fetch is replaced, so an endpoint name only decides how the CLI labels the read.
const key = (seed: number) => new PublicKey(new Uint8Array(32).fill(seed));
const TARGET = key(5).toBase58();
const DEVNET = "https://api.devnet.solana.com";
const MAINNET = "https://api.mainnet-beta.solana.com";
const TAIL = Uint8Array.of(0xde, 0xad, 0x00, 0xbe, 0xef);
const WARNING = "unknown layout: the venue program may have changed, so values may be wrong";
const PUMPFUN_REFUSAL = "pump.fun unavailable: venue program changed\n";
const PUMPSWAP_REFUSAL = "PumpSwap unavailable: venue program changed\n";

function curveBytes(): Uint8Array {
  const bytes = Buffer.alloc(BONDING_CURVE_CURRENT_LENGTH);
  bytes.set(fromHex(pumpDiscriminators.bondingCurveAccount));
  bytes.writeBigUInt64LE(800_000_000_000_000n, 8); // virtual token reserves
  bytes.writeBigUInt64LE(40_000_000_000n, 16); // virtual quote reserves
  bytes.writeBigUInt64LE(500_000_000_000_000n, 24); // real token reserves
  bytes.writeBigUInt64LE(10_000_000_000n, 32); // real quote reserves
  bytes.writeBigUInt64LE(1_000_000_000_000_000n, 40); // total supply
  bytes.set(key(3).toBytes(), 49); // creator; the zeroed quote mint at 83 means native SOL
  return Uint8Array.from(bytes);
}

function poolBytes(): Uint8Array {
  const bytes = new Uint8Array(POOL_OBSERVED_LENGTH);
  bytes.set(fromHex(swapDiscriminators.pool));
  bytes.set(key(3).toBytes(), 11); // creator
  bytes.set(key(6).toBytes(), 43); // base mint
  bytes.set(key(7).toBytes(), 75); // quote mint
  bytes.set(key(4).toBytes(), 107); // LP mint
  bytes.set(key(8).toBytes(), 139); // base vault
  bytes.set(key(9).toBytes(), 171); // quote vault
  return bytes;
}

const CURVE = curveBytes();
const CHANGED_CURVE = concatBytes(CURVE, TAIL);
const POOL = poolBytes();
const CHANGED_POOL = concatBytes(POOL, TAIL);
// The recorded length with one non-zero unmapped byte.
const WRITTEN_POOL = Uint8Array.from(POOL, (byte, at) => at === POOL_OBSERVED_LENGTH - 1 ? 1 : byte);
const RESERVES = { base: 1_000_000_000_000n, quote: 50_000_000_000n };

interface Account { owner: string; bytes: Uint8Array }

function vault(mint: PublicKey, amount: bigint): Account {
  const bytes = Buffer.alloc(TOKEN_ACCOUNT_MIN_LENGTH);
  bytes.set(mint.toBytes());
  bytes.writeBigUInt64LE(amount, 64);
  bytes[108] = 1; // initialized
  return { owner: SPL_TOKEN_PROGRAM.toBase58(), bytes: Uint8Array.from(bytes) };
}

const curveAt = (address: string, bytes: Uint8Array): Record<string, Account> =>
  ({ [address]: { owner: PUMP_PROGRAM_ID.toBase58(), bytes } });
const poolAt = (bytes: Uint8Array): Record<string, Account> => ({
  [TARGET]: { owner: PUMPSWAP_PROGRAM_ID.toBase58(), bytes },
  [key(8).toBase58()]: vault(key(6), RESERVES.base),
  [key(9).toBase58()]: vault(key(7), RESERVES.quote),
});

/** Answers getAccountInfo from `accounts` and records each endpoint and address that was read. */
function serve(accounts: Record<string, Account>) {
  const urls: string[] = [];
  const reads: string[] = [];
  const fetchAccount = async (input: unknown, init?: RequestInit): Promise<Response> => {
    const request = JSON.parse(String(init?.body)) as { id: number; method: string; params: [string] };
    assert.equal(request.method, "getAccountInfo");
    urls.push(String(input));
    reads.push(request.params[0]);
    const account = accounts[request.params[0]];
    return new Response(JSON.stringify({ synthetic: true, jsonrpc: "2.0", id: request.id, result: {
      context: { slot: 1 },
      value: account === undefined ? null : {
        owner: account.owner, executable: false, lamports: 1, rentEpoch: 0, space: account.bytes.length,
        data: [Buffer.from(account.bytes).toString("base64"), "base64"],
      },
    } }));
  };
  return { urls, reads, fetchAccount };
}

/** One whole CLI run, argument parsing and endpoint choice included. `endpoint` null leaves out --rpc. */
async function run(t: TestContext, argv: string[], endpoint: string | null, accounts: Record<string, Account>, optIn = true) {
  const { urls, reads, fetchAccount } = serve(accounts);
  const mock = t.mock.method(globalThis, "fetch", fetchAccount as typeof fetch);
  try {
    const { status, stdout, stderr } = await invokeCli([...argv, ...(endpoint === null ? [] : ["--rpc", endpoint])],
      { env: optIn ? { BARK_MAINNET_READ: "1" } : {} });
    return { status, stdout, stderr, urls, reads };
  } finally {
    mock.mock.restore();
  }
}

/** What each command printed before this rule existed: the pure renderers and the JSON fields, unflagged. */
const curveText = (bytes: Uint8Array, address = TARGET) => renderCurve(decodeBondingCurve(address, bytes)) + "\n";
function poolText(bytes: Uint8Array): string {
  const pool = decodePool(TARGET, bytes);
  return renderPool(pool, { ...RESERVES, virtualQuote: pool.virtualQuoteReserves },
    { base: quoteDenomination(key(6).toBase58()), quote: quoteDenomination(key(7).toBase58()) }) + "\n";
}
const CURVE_JSON = {
  address: TARGET, layout: "v2", complete: false,
  virtualTokenReserves: "800000000000000", virtualQuoteReserves: "40000000000",
  realTokenReserves: "500000000000000", realQuoteReserves: "10000000000",
  tokenDenomination: { ...quoteDenomination(undefined) }, quoteDenomination: { ...quoteDenomination(undefined) },
  creator: key(3).toBase58(),
};
const POOL_JSON = {
  pool: TARGET, baseMint: key(6).toBase58(), quoteMint: key(7).toBase58(),
  baseReserves: "1000000000000", quoteReserves: "50000000000", virtualQuoteReserves: "0", lpSupply: "0",
  baseDecimals: null, quoteDecimals: null, lpMint: key(4).toBase58(), lpDecimals: null,
};

async function assertRefused(t: TestContext, endpoint: string): Promise<void> {
  for (const json of [[], ["--json"]]) {
    const curve = await run(t, ["curve", TARGET, ...json], endpoint, curveAt(TARGET, CHANGED_CURVE));
    assert.deepEqual([curve.status, curve.stdout, curve.stderr], [1, "", PUMPFUN_REFUSAL], endpoint);
    for (const bytes of [CHANGED_POOL, WRITTEN_POOL]) {
      const pool = await run(t, ["pool", TARGET, ...json], endpoint, poolAt(bytes));
      assert.deepEqual([pool.status, pool.stdout, pool.stderr], [1, "", PUMPSWAP_REFUSAL], endpoint);
      assert.deepEqual(pool.reads, [TARGET], "a refused pool reads no vault");
    }
  }
}

async function assertKnownShown(t: TestContext, endpoint: string | null): Promise<void> {
  const curve = await run(t, ["curve", TARGET], endpoint, curveAt(TARGET, CURVE));
  assert.deepEqual([curve.status, curve.stdout, curve.stderr], [0, curveText(CURVE), ""], String(endpoint));
  const curveJson = await run(t, ["curve", TARGET, "--json"], endpoint, curveAt(TARGET, CURVE));
  assert.deepEqual(JSON.parse(curveJson.stdout), CURVE_JSON);
  // Both known shapes: decoded fields alone, and the recorded length with a zero tail.
  for (const bytes of [POOL.slice(0, POOL_DECODED_LENGTH), POOL]) {
    const pool = await run(t, ["pool", TARGET], endpoint, poolAt(bytes));
    assert.deepEqual([pool.status, pool.stdout, pool.stderr], [0, poolText(bytes), ""], String(endpoint));
    const poolJson = await run(t, ["pool", TARGET, "--json"], endpoint, poolAt(bytes));
    assert.deepEqual(JSON.parse(poolJson.stdout), POOL_JSON);
  }
}

async function assertFlagged(t: TestContext, endpoint: string | null, optIn: boolean): Promise<void> {
  const curve = await run(t, ["curve", TARGET], endpoint, curveAt(TARGET, CHANGED_CURVE), optIn);
  assert.deepEqual([curve.status, curve.stdout, curve.stderr],
    [0, "warning    " + WARNING + "\n" + curveText(CHANGED_CURVE), ""], String(endpoint));
  assert.deepEqual(curve.urls, [endpoint ?? DEVNET]);
  const curveJson = await run(t, ["curve", TARGET, "--json"], endpoint, curveAt(TARGET, CHANGED_CURVE), optIn);
  assert.deepEqual(JSON.parse(curveJson.stdout), { ...CURVE_JSON, layout: "extended-unknown", warning: WARNING });
  for (const bytes of [CHANGED_POOL, WRITTEN_POOL]) {
    const pool = await run(t, ["pool", TARGET], endpoint, poolAt(bytes), optIn);
    assert.deepEqual([pool.status, pool.stdout, pool.stderr],
      [0, "warning    " + WARNING + "\n" + poolText(bytes), ""], String(endpoint));
    const poolJson = await run(t, ["pool", TARGET, "--json"], endpoint, poolAt(bytes), optIn);
    assert.deepEqual(JSON.parse(poolJson.stdout), { ...POOL_JSON, layout: "extended-unknown", warning: WARNING });
  }
}

test("unknown layout from a possible mainnet endpoint is refused without a price by curve and pool", async (t) => {
  await assertRefused(t, MAINNET);
  await assertRefused(t, "https://rpc.example.com/devnet");
  // The curve found through its mint follows the same rule.
  const mint = key(12).toBase58();
  const derived = deriveBondingCurveAddress(mint).address.toBase58();
  const fromMint = await run(t, ["curve", mint], MAINNET, curveAt(derived, CHANGED_CURVE));
  assert.deepEqual([fromMint.status, fromMint.stdout, fromMint.stderr], [1, "", PUMPFUN_REFUSAL]);
  assert.deepEqual(fromMint.reads, [mint, derived]);
  // A completed curve gets no "complete" label from it either.
  const complete = Uint8Array.from(CHANGED_CURVE, (byte, at) => at === 48 ? 1 : byte);
  const done = await run(t, ["curve", TARGET], MAINNET, curveAt(TARGET, complete));
  assert.deepEqual([done.status, done.stdout, done.stderr], [1, "", PUMPFUN_REFUSAL]);
});

test("known layout from the endpoint that refused an unknown one is shown normally", async (t) => {
  await assertRefused(t, MAINNET);
  await assertKnownShown(t, MAINNET);
  // The price lines are pinned here, so a renderer change cannot hide behind the comparison.
  assert.match(curveText(CURVE), /^price {6}5\.0000e-5 quote base units per token base unit$/m);
  assert.match(poolText(POOL), /^price {6}5\.0000e-2 quote base units per base unit$/m);
});

test("unknown layout on devnet or localnet is shown and flagged", async (t) => {
  for (const endpoint of [null, DEVNET, "http://127.0.0.1:8899"]) {
    // The mainnet opt-in changes nothing here: the endpoint decides.
    for (const optIn of [false, true]) await assertFlagged(t, endpoint, optIn);
  }
  // A known devnet account carries no flag at all.
  await assertKnownShown(t, null);
});

test("malformed endpoint counts as mainnet", async (t) => {
  for (const endpoint of ["not a url", "api.devnet.solana.com", "localhost:8899", "http://", "https://[::1"]) {
    await assertRefused(t, endpoint);
  }
  await assertKnownShown(t, "not a url");
});

test("offline fixture is unchanged for known and unknown layouts", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-layout-network-"));
  const file = join(dir, "curve.synthetic.json");
  // The exact report origin/main printed before this rule existed.
  const report = (layout: string) => [
    "curve      " + TARGET, "layout     " + layout, "complete   no",
    "virtual    40.000000 SOL / 800000000000000 base units (mint and precision unknown)",
    "real       10.000000 SOL", "price      5.0000e-5 quote base units per token base unit", "progress   13.04%",
    "creator    " + key(3).toBase58(), "accrued    creator 0.000000 SOL, protocol 0.000000 SOL",
  ].join("\n") + "\n";
  try {
    for (const [bytes, layout] of [[CURVE, "v2"], [CHANGED_CURVE, "extended-unknown"]] as const) {
      writeFileSync(file, JSON.stringify({ synthetic: true, address: TARGET, data: Buffer.from(bytes).toString("base64") }));
      for (const endpoint of [null, MAINNET]) {
        const text = await run(t, ["curve", TARGET, "--account", file], endpoint, {});
        assert.deepEqual([text.status, text.stdout, text.stderr], [0, report(layout), ""]);
        const json = await run(t, ["curve", TARGET, "--account", file, "--json"], endpoint, {});
        assert.deepEqual(JSON.parse(json.stdout), { ...CURVE_JSON, layout });
        assert.deepEqual([...text.urls, ...json.urls], [], "a fixture run reads no endpoint");
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // A possible mainnet endpoint that serves the same bytes is refused.
  const live = await run(t, ["curve", TARGET], MAINNET, curveAt(TARGET, CHANGED_CURVE));
  assert.deepEqual([live.status, live.stdout, live.stderr], [1, "", PUMPFUN_REFUSAL]);
});

test("the layout rule and the mainnet opt-in agree on which endpoints are known", async (t) => {
  const curve = curveAt(TARGET, CHANGED_CURVE);
  for (const endpoint of [DEVNET + "/", "https://API.devnet.solana.com:443", DEVNET + "/path?query=1",
    "http://localhost:8899", "https://localhost", "http://[::1]:8899"]) {
    const plain = await run(t, ["curve", TARGET], endpoint, curve, false);
    assert.deepEqual([plain.status, plain.stdout.startsWith("warning    " + WARNING)], [0, true], endpoint);
  }
  for (const endpoint of [MAINNET, "https://api.testnet.solana.com", "http://api.devnet.solana.com", DEVNET + ":8443",
    DEVNET + ".example.com", DEVNET + "@rpc.example.com", "https://devnet.example.com",
    "http://127.0.0.1.example.com", "http://localhost.example.com", "http://10.0.0.1:8899", "ws://127.0.0.1:8900"]) {
    const plain = await run(t, ["curve", TARGET], endpoint, curve, false);
    assert.deepEqual([plain.status, plain.stdout, plain.urls], [2, "", []], endpoint);
    const optedIn = await run(t, ["curve", TARGET], endpoint, curve);
    assert.deepEqual([optedIn.status, optedIn.stdout, optedIn.stderr], [1, "", PUMPFUN_REFUSAL], endpoint);
  }
  // The one difference: a reserved name is readable without the opt-in, yet it names no known network.
  const reserved = await run(t, ["curve", TARGET], "https://rpc.invalid", curve, false);
  assert.deepEqual([reserved.status, reserved.stdout, reserved.stderr], [1, "", PUMPFUN_REFUSAL]);
});

test("a client on another host than its arguments counts as mainnet", async (t) => {
  for (const [command, accounts, refusal] of [
    [commandCurve, curveAt(TARGET, CHANGED_CURVE), PUMPFUN_REFUSAL],
    [commandPool, poolAt(CHANGED_POOL), PUMPSWAP_REFUSAL],
  ] as const) {
    for (const rpcUrl of ["", DEVNET, "http://127.0.0.1:8899"]) {
      const { fetchAccount } = serve(accounts);
      const rpc = new SolanaRpc({ endpoint: "https://rpc.example.com", maxRetries: 0, fetch: fetchAccount });
      const args: Args = { command: "synthetic", target: TARGET, json: false, rpcUrl, extra: [], seconds: 0, taker: "",
        watchSeconds: 0, outPath: "" };
      await assert.rejects(command(args, rpc), { message: refusal.trimEnd() });
    }
  }
});

test("a mainnet account shorter than its decoder knows prints nothing and is not called a program change", async (t) => {
  // Older, shorter layouts exist, so a short account does not prove a changed program.
  const curve = await run(t, ["curve", TARGET], MAINNET, curveAt(TARGET, CURVE.slice(0, 190)));
  assert.deepEqual([curve.status, curve.stdout, curve.stderr], [1, "", "bonding curve: unsupported account size\n"]);
  const pool = await run(t, ["pool", TARGET], MAINNET, poolAt(POOL.slice(0, POOL_DECODED_LENGTH - 1)));
  assert.deepEqual([pool.status, pool.stdout, pool.stderr], [1, "", "PumpSwap pool: unsupported account size\n"]);
});
