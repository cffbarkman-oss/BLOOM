import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { NATIVE_SOL_MINT, PublicKey, SolanaRpc, SPL_TOKEN_PROGRAM, TOKEN_2022_PROGRAM, type RpcAccountInfo } from "@bark/solana";
import * as venues from "../src/index.js";
import {
  decodeOrcaWhirlpool, decodeRaydiumAmmV4, METEORA_DLMM_PROGRAM_ID, ORCA_WHIRLPOOL_PROGRAM_ID, RAYDIUM_AMM_V4_PROGRAM_ID,
  RAYDIUM_CLMM_PROGRAM_ID, readSolUsdcChainQuotes, SOL_USDC_VENUES,
} from "../src/index.js";

/**
 * Offline. The Raydium AMM, Raydium CLMM and Meteora bytes are the recorded SOL/USDC pools. The recorded
 * Whirlpool pairs another token with USDC, so its SOL mint and its price are written in here. The vaults,
 * the slots and every node reply are synthetic.
 */
function recorded(name: string): Buffer {
  return Buffer.from(JSON.parse(readFileSync(join(process.cwd(), "packages/venues/test/fixtures", name), "utf8")).dataBase64, "base64");
}

function patched(bytes: Uint8Array, edit: (copy: Buffer) => void): Buffer {
  const copy = Buffer.from(bytes);
  edit(copy);
  return copy;
}

const key = (address: string): Uint8Array => new PublicKey(address).toBytes();

const ammBytes = recorded("raydium-amm-v4-solusdc.json");
const clmmBytes = recorded("raydium-clmm-pool.json");
const dlmmBytes = recorded("meteora-dlmm-lbpair.json");
const otherOrcaBytes = recorded("orca-whirlpool.json");
const { coinVault, pcVault, coinMint: SOL, pcMint: USDC } = decodeRaydiumAmmV4(ammBytes);
const { tokenMintA: otherMint, tokenVaultA: orcaVaultA } = decodeOrcaWhirlpool(otherOrcaBytes);

/** Whirlpool layout: sqrt price (u128) at 65, mint A at 101, mint B at 181. */
function whirlpool(mintA: string, mintB: string, sqrtPrice: bigint): Buffer {
  return patched(otherOrcaBytes, (copy) => {
    copy.writeBigUInt64LE(sqrtPrice, 65);
    copy.writeBigUInt64LE(0n, 73);
    copy.set(key(mintA), 101);
    copy.set(key(mintB), 181);
  });
}

type SyntheticAccount = RpcAccountInfo & { synthetic: true };
type Bank = Readonly<Record<string, SyntheticAccount | null>>;

function account(owner: string, bytes: Uint8Array): SyntheticAccount {
  return {
    synthetic: true, owner, executable: false, lamports: 2_039_280, rentEpoch: 0, space: bytes.length,
    data: [Buffer.from(bytes).toString("base64"), "base64"],
  };
}

/** SPL Token layout: mint at 0, owner at 32, amount (u64) at 64, state at 108. */
function vault(mint: string, amount: bigint): SyntheticAccount {
  const bytes = Buffer.alloc(165);
  bytes.set(key(mint), 0);
  bytes.fill(7, 32, 64);
  bytes.writeBigUInt64LE(amount, 64);
  bytes[108] = 1;
  return account(SPL_TOKEN_PROGRAM.toBase58(), bytes);
}

const [AMM, CLMM, ORCA, DLMM] = SOL_USDC_VENUES.map((entry) => entry.pool) as [string, string, string, string];

/** 1,500 SOL against 225,000 USDC; an Orca sqrt price of one quarter; the other two pools as recorded. */
const BANK: Bank = {
  [AMM]: account(RAYDIUM_AMM_V4_PROGRAM_ID, ammBytes),
  [CLMM]: account(RAYDIUM_CLMM_PROGRAM_ID, clmmBytes),
  [ORCA]: account(ORCA_WHIRLPOOL_PROGRAM_ID, whirlpool(SOL, USDC, 2n ** 62n)),
  [DLMM]: account(METEORA_DLMM_PROGRAM_ID, dlmmBytes),
  [coinVault]: vault(SOL, 1_500_000_000_000n),
  [pcVault]: vault(USDC, 225_000_000_000n),
};

interface Sent { method: string; params: unknown[] }

/**
 * A synthetic node that serves the next bank for every request; the last bank repeats. It also answers
 * getTokenAccountBalance: a reader that asks account by account gets several banks.
 */
function node(...banks: readonly Bank[]): { rpc: SolanaRpc; sent: Sent[] } {
  const sent: Sent[] = [];
  const rpc = new SolanaRpc({
    endpoint: "https://example.invalid", maxRetries: 0,
    fetch: async (_input, init) => {
      const { id, method, params } = JSON.parse(String(init?.body));
      const at = Math.min(sent.length, banks.length - 1);
      const bank = banks[at] as Bank;
      sent.push({ method, params });
      const find = (address: string): SyntheticAccount | null => {
        assert.ok(address in bank, "unexpected account " + address);
        return bank[address] as SyntheticAccount | null;
      };
      let value: unknown;
      if (method === "getAccountInfo") value = find(params[0]);
      else if (method === "getMultipleAccounts") value = params[0].map(find);
      else {
        assert.equal(method, "getTokenAccountBalance");
        const held = bank[params[0]];
        const amount = held ? Buffer.from(held.data[0], "base64").readBigUInt64LE(64) : 0n;
        const decimals = params[0] === coinVault || params[0] === orcaVaultA ? 9 : 6;
        value = { amount: String(amount), decimals, uiAmount: null, uiAmountString: "" };
      }
      return new Response(JSON.stringify({ synthetic: true, jsonrpc: "2.0", id, result: { context: { slot: 100 + at }, value } }));
    },
  });
  return { rpc, sent };
}

const priced = async (rpc: SolanaRpc): Promise<string[]> => (await readSolUsdcChainQuotes(rpc)).map((quote) => quote.price.toFixed(4));

test("the four venues take exactly two requests, and the second names all six accounts in order", async () => {
  const { rpc, sent } = node(BANK);
  await readSolUsdcChainQuotes(rpc);
  assert.equal(new Set([AMM, CLMM, ORCA, DLMM, coinVault, pcVault]).size, 6);
  assert.deepEqual(sent, [
    { method: "getAccountInfo", params: [AMM, { encoding: "base64", commitment: "confirmed" }] },
    {
      method: "getMultipleAccounts",
      params: [[AMM, CLMM, ORCA, DLMM, coinVault, pcVault], { encoding: "base64", commitment: "confirmed" }],
    },
  ]);
});

test("the recorded accounts keep their prices, in venue order", async () => {
  const quotes = await readSolUsdcChainQuotes(node(BANK).rpc);
  assert.equal(SOL, NATIVE_SOL_MINT);
  assert.deepEqual(quotes.map((quote) => ({ ...quote, price: quote.price.toFixed(4) })), [
    { venue: "raydium-amm-v4", pool: AMM, price: "150.0000" }, // 225,000 USDC / 1,500 SOL
    { venue: "raydium-clmm", pool: CLMM, price: "67.7971" },
    { venue: "orca-whirlpool", pool: ORCA, price: "62.5000" }, // (1/4)^2 * 10^(9 - 6)
    { venue: "meteora-dlmm", pool: DLMM, price: "67.7818" },
  ]);
  assert.equal(quotes[0]?.price, 150);
  assert.equal(quotes[2]?.price, 62.5);
});

/** Every venue moved: 2,000 SOL / 168,750 USDC, sqrt prices of 1/4 and 1/2, active bin zero. */
const MOVED: Bank = {
  ...BANK,
  [CLMM]: account(RAYDIUM_CLMM_PROGRAM_ID, patched(clmmBytes, (copy) => {
    copy.writeBigUInt64LE(2n ** 62n, 253);
    copy.writeBigUInt64LE(0n, 261);
  })),
  [ORCA]: account(ORCA_WHIRLPOOL_PROGRAM_ID, whirlpool(SOL, USDC, 2n ** 63n)),
  [DLMM]: account(METEORA_DLMM_PROGRAM_ID, patched(dlmmBytes, (copy) => { copy.writeInt32LE(0, 76); })),
  [coinVault]: vault(SOL, 2_000_000_000_000n),
  [pcVault]: vault(USDC, 168_750_000_000n),
};

test("a market that moves between the requests is priced from the second answer alone", async () => {
  const after = ["84.3750", "62.5000", "250.0000", "1000.0000"];
  assert.deepEqual(await priced(node(MOVED).rpc), after);
  assert.deepEqual(await priced(node(BANK, MOVED).rpc), after);
  // Later banks are never asked for, so a third state cannot reach any of the four prices.
  assert.deepEqual(await priced(node(MOVED, BANK, MOVED).rpc), ["150.0000", "67.7971", "62.5000", "67.7818"]);
});

test("the first answer gives only the vault addresses, not the decimals", async () => {
  // AMM v4 layout: coin decimals (u64) at 32.
  const otherDecimals = account(RAYDIUM_AMM_V4_PROGRAM_ID, patched(ammBytes, (copy) => { copy.writeBigUInt64LE(8n, 32); }));
  assert.equal((await priced(node({ ...BANK, [AMM]: otherDecimals }, BANK).rpc))[0], "150.0000");
  assert.equal((await priced(node(BANK, { ...BANK, [AMM]: otherDecimals }).rpc))[0], "15.0000");
});

const notAProgramAccount = "expected a program-owned non-executable account";
const SYSTEM_PROGRAM = "11111111111111111111111111111111";

const resized = (good: SyntheticAccount, change: number): SyntheticAccount => {
  const bytes = Buffer.from(good.data[0], "base64");
  return account(good.owner, Buffer.concat([bytes, Buffer.alloc(1)]).subarray(0, bytes.length + change));
};

/** Each of the six accounts must be refused for each of these defects. */
const defects: ReadonlyArray<{ name: string; defect: (good: SyntheticAccount) => SyntheticAccount; reason: string }> = [
  { name: "another program's account", defect: (good) => ({ ...good, owner: SYSTEM_PROGRAM }), reason: notAProgramAccount },
  { name: "an executable account", defect: (good) => ({ ...good, executable: true }), reason: notAProgramAccount },
  { name: "an account one byte short", defect: (good) => resized(good, -1), reason: "unsupported account size" },
  { name: "an account one byte long", defect: (good) => resized(good, 1), reason: "unsupported account size" },
];

const accounts = [
  { address: AMM, name: "Raydium AMM v4 pool", missing: "no account at " + AMM },
  { address: CLMM, name: "Raydium CLMM pool", missing: "no account at " + CLMM },
  { address: ORCA, name: "Orca Whirlpool", missing: "no account at " + ORCA },
  { address: DLMM, name: "Meteora DLMM pair", missing: "no account at " + DLMM },
  { address: coinVault, name: "Raydium AMM v4 coin vault " + coinVault, missing: "Raydium AMM v4 coin vault " + coinVault + ": no account" },
  { address: pcVault, name: "Raydium AMM v4 pc vault " + pcVault, missing: "Raydium AMM v4 pc vault " + pcVault + ": no account" },
];

for (const { address, name, missing } of accounts) {
  test("one bad account in the second answer refuses the whole set: " + name, async () => {
    const good = BANK[address] as SyntheticAccount;
    await assert.rejects(readSolUsdcChainQuotes(node(BANK, { ...BANK, [address]: null }).rpc), { message: missing });
    for (const { name: what, defect, reason } of defects) {
      await assert.rejects(readSolUsdcChainQuotes(node(BANK, { ...BANK, [address]: defect(good) }).rpc), {
        message: name + ": " + reason,
      }, what);
    }
  });
}

test("a pool with another account type's discriminator refuses the whole set", async () => {
  for (const { address, name } of accounts.slice(1, 4)) {
    const good = BANK[address] as SyntheticAccount;
    const other = account(good.owner, patched(Buffer.from(good.data[0], "base64"), (copy) => { copy[0] = (copy[0] as number) ^ 1; }));
    await assert.rejects(readSolUsdcChainQuotes(node(BANK, { ...BANK, [address]: other }).rpc), {
      message: name + ": unexpected account discriminator",
    });
  }
});

test("a bad Raydium pool in the first answer is refused before any vault is asked for", async () => {
  const good = BANK[AMM] as SyntheticAccount;
  const refusals: Array<[SyntheticAccount | null, string]> = [
    [null, "no account at " + AMM],
    ...defects.map(({ defect, reason }): [SyntheticAccount, string] => [defect(good), "Raydium AMM v4 pool: " + reason]),
  ];
  for (const [first, message] of refusals) {
    const { rpc, sent } = node({ ...BANK, [AMM]: first }, BANK);
    await assert.rejects(readSolUsdcChainQuotes(rpc), { message });
    assert.deepEqual(sent.map(({ method }) => method), ["getAccountInfo"]);
  }
});

test("an Orca pool of another pair is refused", async () => {
  const pairs: Array<[Buffer, string, string]> = [
    [otherOrcaBytes, otherMint, USDC], // the recorded pool, as recorded
    [whirlpool(SOL, otherMint, 2n ** 62n), SOL, otherMint],
    [whirlpool(USDC, SOL, 2n ** 62n), USDC, SOL], // the right mints, the wrong way round
  ];
  for (const [bytes, mintA, mintB] of pairs) {
    await assert.rejects(readSolUsdcChainQuotes(node({ ...BANK, [ORCA]: account(ORCA_WHIRLPOOL_PROGRAM_ID, bytes) }).rpc), {
      message: "Orca Whirlpool " + ORCA + ": expected SOL/USDC, but it pairs " + mintA + " with " + mintB,
    });
  }
});

test("a Raydium vault of another mint or token program is refused", async () => {
  const coin = "Raydium AMM v4 coin vault " + coinVault + ": ";
  const pc = "Raydium AMM v4 pc vault " + pcVault + ": ";
  const refusals: Array<[Bank, string]> = [
    [{ [coinVault]: vault(USDC, 5n) }, coin + "holds mint " + USDC + ", but the pool names " + SOL],
    [{ [pcVault]: vault(SOL, 5n) }, pc + "holds mint " + SOL + ", but the pool names " + USDC],
    [{ [pcVault]: { ...vault(USDC, 5n), owner: TOKEN_2022_PROGRAM.toBase58() } }, pc + notAProgramAccount],
  ];
  for (const [change, message] of refusals) {
    await assert.rejects(readSolUsdcChainQuotes(node({ ...BANK, ...change }).rpc), { message });
  }
});

test("Raydium vault addresses that change between the two requests are refused", async () => {
  // AMM v4 layout: coin vault at 336, pc vault at 368. Every vault served is valid for its own mint.
  const pool = (coin: string, pc: string): SyntheticAccount => account(RAYDIUM_AMM_V4_PROGRAM_ID, patched(ammBytes, (copy) => {
    copy.set(key(coin), 336);
    copy.set(key(pc), 368);
  }));
  const other = new PublicKey(new Uint8Array(32).fill(9)).toBase58();
  for (const [coin, pc] of [[other, pcVault], [coinVault, other], [pcVault, coinVault]] as const) {
    const moved: Bank = { ...BANK, [AMM]: pool(coin, pc) };
    await assert.rejects(readSolUsdcChainQuotes(node(BANK, moved).rpc), {
      message: "Raydium AMM v4 pool " + AMM + ": its vaults changed between the two reads",
    });
  }
  // The same new addresses in both answers are not a change.
  const steady: Bank = { ...BANK, [AMM]: pool(other, pcVault), [other]: vault(SOL, 3_000_000_000_000n) };
  assert.equal((await priced(node(steady).rpc))[0], "75.0000");
});

test("a pool or vault without a price refuses the whole set", async () => {
  const refusals: Array<[Bank, string]> = [
    [{ [coinVault]: vault(SOL, 0n) }, "base reserve is zero: a price cannot be computed"],
    [{ [pcVault]: vault(USDC, 0n) }, "reserve ratio produced no price"],
    [{ [ORCA]: account(ORCA_WHIRLPOOL_PROGRAM_ID, whirlpool(SOL, USDC, 0n)) }, "sqrt price is zero: a price cannot be computed"],
  ];
  for (const [change, message] of refusals) {
    await assert.rejects(readSolUsdcChainQuotes(node({ ...BANK, ...change }).rpc), { message });
  }
});

test("the vault check stays internal to the package", () => {
  assert.equal("ammVaultAmount" in venues, false);
  assert.equal(typeof venues.raydiumAmmSpotPrice, "function");
  assert.equal(typeof venues.orcaWhirlpoolSpotPrice, "function");
});
