import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { baseSymbolOf, looksLikeMint, renderVenueSpread } from "../src/venues-cmd.js";

const CLI = fileURLToPath(new URL("../src/main.js", import.meta.url));
const MINT = "A".repeat(32);
const OTHER = "B".repeat(32);
const THIRD = "C".repeat(32);

const mixedPairs = [
  { chainId: "solana", dexId: "orca", pairAddress: "p1", baseToken: { address: MINT }, quoteToken: { address: OTHER }, priceUsd: "0.1", liquidity: { usd: 100 } },
  { chainId: "solana", dexId: "raydium", pairAddress: "p2", baseToken: { address: MINT }, quoteToken: { address: THIRD }, priceUsd: "0.2", liquidity: { usd: 200 } },
  { chainId: "solana", dexId: "meteora", pairAddress: "p3", baseToken: { address: OTHER }, quoteToken: { address: MINT }, priceUsd: "5", liquidity: { usd: 300 } },
  { chainId: "solana", dexId: "unrelated", pairAddress: "p4", baseToken: { address: OTHER }, quoteToken: { address: THIRD }, priceUsd: "10" },
  { chainId: "ethereum", dexId: "wrong-chain", pairAddress: "p5", baseToken: { address: MINT }, quoteToken: { address: OTHER }, priceUsd: "20" },
];

const venues = [
  { venue: "orca", pairs: 10, liquidityUsd: 392_847, volume24hUsd: 311_355 },
  { venue: "raydium", pairs: 9, liquidityUsd: 63_848, volume24hUsd: 18_477 },
];

test("the spread names both venues and is not averaged", () => {
  const text = renderVenueSpread({
    mint: "BONK", venues, pairs: 19, unpriced: 1,
    spread: { low: 0.000002056, high: 0.000002719, lowVenue: "orca", highVenue: "raydium", ratio: 1.32247 },
    capturedAt: "2026-11-20T16:00:00Z",
  });
  assert.match(text, /spread {4}32\.25% between orca \(low 0\.000002056\) and raydium \(high 0\.000002719\)/);
  assert.match(text, /the spread is reported, not averaged/);
  assert.match(text, /coverage {2}19 pair\(s\), 1 without a price/);
});

test("a single venue says the spread is not measurable rather than zero", () => {
  const text = renderVenueSpread({ mint: "X", venues: [venues[0]], pairs: 1, unpriced: 0, spread: null, capturedAt: "2026-11-20T16:00:00Z" });
  assert.match(text, /not measurable: fewer than two venues quoted a price/);
});

test("a pair is split to its base symbol and a mint is recognised as one", () => {
  assert.equal(baseSymbolOf("SOL/USDC"), "SOL");
  assert.equal(baseSymbolOf("BONK"), "BONK");
  assert.equal(looksLikeMint("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"), true);
  assert.equal(looksLikeMint("SOL"), false);
});

test("basis --venues-file compares prices only for the requested Solana mint", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-venues-basis-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fixture = join(dir, "pairs.json");
  writeFileSync(fixture, JSON.stringify({ pairs: mixedPairs }));
  const result = spawnSync(process.execPath, [CLI, "basis", MINT, "--venues-file", fixture], {
    encoding: "utf8", timeout: 10_000, env: {},
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /spread {4}100\.00% between orca \(low 0\.1\) and raydium \(high 0\.2\)/);
  assert.match(result.stdout, /coverage {2}3 pair\(s\), 1 without a price/);
  assert.match(result.stdout, /meteora\s+1\s+300/);
  assert.match(result.stderr, /rejected pair rows 2.*incomplete/);
  assert.doesNotMatch(result.stdout, /unrelated|wrong-chain/);
});

test("page --venues-file does not attribute another token's price to the page mint", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bark-venues-page-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fixture = join(dir, "pairs.json");
  const store = join(dir, "events.jsonl");
  const html = join(dir, "page.html");
  writeFileSync(fixture, JSON.stringify({ pairs: mixedPairs }));
  writeFileSync(store, "");
  const result = spawnSync(process.execPath, [CLI, "page", MINT, "--store", store, "--venues-file", fixture, "--html", html], {
    encoding: "utf8", timeout: 10_000, env: {},
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const page = readFileSync(html, "utf8");
  assert.match(result.stderr, /rejected venue pairs: 2/);
  assert.match(page, /Spread 100\.00% between orca \(low 0\.1\) and raydium \(high 0\.2\)/);
  assert.match(page, /<th>meteora<\/th><td>1 pair\(s\), 300 USD liquidity/);
  assert.doesNotMatch(page, /<th>unrelated<\/th>|<th>wrong-chain<\/th>/);
  const json = spawnSync(process.execPath, [CLI, "page", MINT, "--store", store, "--venues-file", fixture, "--json"], {
    encoding: "utf8", timeout: 10_000, env: {},
  });
  assert.ifError(json.error);
  assert.equal(json.status, 0, json.stderr);
  assert.equal(JSON.parse(json.stdout).rejectedVenuePairs, 2);
});

test("AUD-136: a missing finite spread is not always missing price coverage", () => {
  const capturedAt = "2026-11-20T16:00:00Z";
  const input = { mint: "X", venues: venues.map((venue) => ({ ...venue, pairs: 1 })), pairs: 2, unpriced: 0, capturedAt };
  assert.match(renderVenueSpread({ ...input, spread: null }), /not measurable: no comparable finite spread/);
  assert.match(renderVenueSpread({ ...input, spread: { low: 10, high: 10, lowVenue: "orca", highVenue: "raydium", ratio: 1 } }), /spread {4}0\.00% between orca \(low 10\) and raydium/);
});
