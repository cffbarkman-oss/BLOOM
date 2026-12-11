import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PUMP_PROGRAM_ID } from "@bark/pumpfun";

const CLI = fileURLToPath(new URL("../src/main.js", import.meta.url));
const LARGE_AMOUNT = "9007199254740993";

function runJson(args: string[], responses: Record<string, unknown>) {
  // Mock every fetch in the child before the real CLI loads; never contact a provider.
  const mock = `
    const responses = ${JSON.stringify(responses)};
    globalThis.fetch = async (input) => {
      const url = new URL(input);
      const endpoint = url.origin + url.pathname;
      if (!Object.hasOwn(responses, endpoint)) throw new Error("unexpected fetch: " + endpoint);
      return Response.json(responses[endpoint]);
    };
  `;
  const preload = "data:text/javascript;base64," + Buffer.from(mock).toString("base64");
  const result = spawnSync(process.execPath, [
    "--import", preload, CLI, ...args, "--json",
  ], { encoding: "utf8", timeout: 10_000, env: {} });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test("capture JSON preserves exact trade and nested settlement amounts", async () => {
  // Reuse the recorded sell event with a synthetic token amount above 2^53.
  const { TRADE_CAPTURE } = await import(new URL("../../../pumpfun/dist/test/fixtures.js", import.meta.url).href) as {
    TRADE_CAPTURE: { signature: string; slot: number; blockTime: number; tradeEventHex: string };
  };
  const event = Buffer.from(TRADE_CAPTURE.tradeEventHex, "hex");
  event.writeBigUInt64LE(BigInt(LARGE_AMOUNT), 8 + 32 + 8); // discriminator, mint, SOL amount
  const user = "HMjMJZsQp6ykQyNSk8ZdmcJnNg5w9tRdU3q1DG3sW4ag";
  const recipient = "62qc2CNXwrYqQScmEdiZFFAnJR262PxWEuNQtxfafNgV";
  const transaction = {
    slot: TRADE_CAPTURE.slot,
    blockTime: TRADE_CAPTURE.blockTime,
    meta: {
      err: null,
      fee: 5_000,
      preBalances: [1_000_000_000, 10_000_000],
      postBalances: [2_523_511_448, 17_408_479],
      logMessages: [`Program ${PUMP_PROGRAM_ID} invoke [1]`, "Program data: " + event.toString("base64"), `Program ${PUMP_PROGRAM_ID} success`],
    },
    transaction: {
      message: { accountKeys: [{ pubkey: user }, { pubkey: recipient }], instructions: [] },
      signatures: [TRADE_CAPTURE.signature],
    },
  };
  const output = runJson(["capture", TRADE_CAPTURE.signature, "--rpc", "https://rpc.invalid"], {
    "https://rpc.invalid/": { jsonrpc: "2.0", id: 1, result: transaction },
  });

  assert.equal(output.parsed.slot, TRADE_CAPTURE.slot);
  assert.equal(output.parsed.failed, false);
  assert.equal(output.parsed.computeUnits, null);
  assert.equal(output.parsed.trades.length, 1);
  assert.equal(output.parsed.trades[0].tokenAmount, LARGE_AMOUNT);
  assert.equal(output.parsed.trades[0].solAmount, "1559679685");
  assert.equal(output.parsed.trades[0].cashback, "0");
  assert.equal(output.parsed.trades[0].user, user);
  // This decoded capture does not attest to token precision. Do not supply a
  // guessed quote mint or precision to make the raw amount appear usable.
  const trade = output.parsed.trades[0];
  assert.deepEqual(trade.tokenDenomination, { mint: trade.mint, decimals: null });
  assert.deepEqual(trade.quoteDenomination, { mint: trade.quoteMint ?? "unknown",
    decimals: trade.quoteMint === "So11111111111111111111111111111111111111112" ? 9 : null });
  assert.deepEqual(output.settlements, [{
    signature: TRADE_CAPTURE.signature,
    grossQuote: "1559679685",
    userDelta: "1523511448",
    totalCosts: "36168237",
    credits: [{ address: recipient, delta: "7408479" }],
    networkFee: "5000",
  }]);
});

test("chain basis JSON preserves exact quote amounts", () => {
  const output = runJson(["basis", "SOL/USDC", "--chain"], {
    "https://api.backpack.exchange/api/v1/ticker": { symbol: "SOL_USDC", lastPrice: "75.5" },
    "https://lite-api.jup.ag/swap/v1/quote": { inAmount: "1000000000", outAmount: LARGE_AMOUNT },
  });

  assert.deepEqual(output.quote, { inAmount: "1000000000", outAmount: LARGE_AMOUNT, slippageBps: 50 });
  assert.equal(output.venueSymbol, "SOL_USDC");
  assert.equal(output.venuePrice, 75.5);
  assert.equal(output.reason, null);
});

test("GoPlus risk JSON preserves exact total supply and unknown supply", () => {
  const endpoint = "https://api.gopluslabs.io/api/v1/solana/token_security";
  const uiAmount = "87994357732509.84075";
  for (const [totalSupply, expected] of [[LARGE_AMOUNT, LARGE_AMOUNT], [uiAmount, uiAmount], [undefined, null]] as const) {
    const output = runJson(["risk", "sample"], {
      [endpoint]: { result: { sample: { total_supply: totalSupply } } },
    });
    assert.equal(output.security.totalSupply, expected);
    assert.equal(output.security.raw.total_supply, totalSupply);
    assert.ok(Array.isArray(output.factors));
  }
});

test("AUD-033: every unprotected CLI JSON output path uses the shared serializer", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const source = new URL("../../src/", import.meta.url);
  const commands = readdirSync(new URL("commands/", source), { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith(".ts"))
    .map(entry => "commands/" + entry.name);
  const files = [...commands, "project-cmd.ts", "read-cmd.ts", "replay-cmd.ts"];
  const direct = files.filter(file => /process\.stdout\.write\(\s*JSON\.stringify\(/.test(readFileSync(new URL(file, source), "utf8")));
  assert.deepEqual(direct, []);
  const shared = await import("../src/commands/shared.js");
  const serialize = Reflect.get(shared, "serializeJson");
  assert.equal(typeof serialize, "function");
  const payload = {
    synthetic: true, amount: { units: BigInt(LARGE_AMOUNT), mint: "synthetic-quote", decimals: null },
    nested: [{ amountLamports: -BigInt(LARGE_AMOUNT) }, { amount: null }, { amount: 0n }],
  };
  assert.deepEqual(JSON.parse(serialize(payload)), {
    synthetic: true, amount: { units: LARGE_AMOUNT, mint: "synthetic-quote", decimals: null },
    nested: [{ amountLamports: "-" + LARGE_AMOUNT }, { amount: null }, { amount: "0" }],
  });
  assert.equal(serialize(payload, 0).split("\n").length, 2);
});

test("AUD-033: chain basis JSON discloses amount asset evidence and never infers an absent response mint", () => {
  const inputMint = "So11111111111111111111111111111111111111112";
  const outputMint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const read = (mints: object) => runJson(["basis", "SOL/USDC", "--chain"], {
    "https://api.backpack.exchange/api/v1/ticker": { symbol: "SOL_USDC", lastPrice: "75.5" },
    "https://lite-api.jup.ag/swap/v1/quote": { inAmount: "1000000000", outAmount: LARGE_AMOUNT, ...mints },
  });
  assert.deepEqual(read({ inputMint, outputMint }).quoteDenominations, {
    inAmount: { mint: inputMint, decimals: 9 }, outAmount: { mint: outputMint, decimals: 6 },
  });
  assert.deepEqual(read({}).quoteDenominations, {
    inAmount: { mint: "unknown", decimals: null }, outAmount: { mint: "unknown", decimals: null },
  });
});
