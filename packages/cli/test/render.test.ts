import assert from "node:assert/strict";
import { test } from "node:test";
import { GoPlusVenue, securityFactors } from "@bark/venues";
import { PublicKey, NATIVE_SOL_MINT, quoteDenomination } from "@bark/solana";
import type { Pool } from "@bark/pumpswap";
import {
  formatAmount,
  formatPercent,
  formatSol,
  formatTokens,
  formatUsd,
  shortKey,
  terminalText,
  withoutAssurance,
} from "../src/format.js";
import { renderPool } from "../src/pool.js";
import { renderRisk } from "../src/providers.js";

const USDC = "EPjFWdd5AufqSSqeM2qACszvjVcVrXSWAo3mNJBEnUE";

test("formats lamports as SOL with fixed precision", () => {
  assert.equal(formatSol(1_500_000_000n), "1.500000");
  assert.equal(formatSol(1_559_679_685n), "1.559679");
  assert.equal(formatSol(0n), "0.000000");
  assert.equal(formatSol(-1_000_000_000n), "-1.000000");
  assert.equal(formatSol(1_500_000_000n, 2), "1.50");

  // Amounts carry their own denomination: 9-decimal native SOL, known
  // precision with the mint, and exact base units when precision is unknown.
  assert.equal(formatAmount(1_500_000_000n, quoteDenomination(NATIVE_SOL_MINT)), "1.500000 SOL");
  assert.equal(formatAmount(150_000n, quoteDenomination(USDC, 6)), "0.150000 of " + USDC);
  assert.equal(formatAmount(150_000n, quoteDenomination(USDC)), "150000 base units of " + USDC + " (precision unknown)");
  assert.equal(formatAmount(7n, quoteDenomination(undefined)), "7 base units (mint and precision unknown)");
  assert.equal(formatAmount(42n, quoteDenomination(USDC, 0)), "42 of " + USDC);
});

test("formats token base units with grouping", () => {
  assert.equal(formatTokens(30_428_421_475_159n), "30,428,421.4751");
  assert.equal(formatTokens(1_000_000n, 6, 0), "1");
});

test("formats percentages and null-safe usd", () => {
  assert.equal(formatPercent(0.108), "10.80%");
  assert.equal(formatPercent(Number.NaN), "n/a");
  assert.equal(formatUsd(null), "n/a");
  assert.equal(formatUsd(243_652_745.93), "$243.65M");
  assert.equal(formatUsd(1_250), "$1.25K");
});

test("shortens addresses for display", async (t) => {
  assert.equal(shortKey("DGfgKzvaiBnU3nfPywB952u3QAeCBAsDySXtPDgMn5GB", 4), "DGfg...n5GB");
  assert.equal(shortKey("short"), "short");

  await t.test("neutralises terminal control characters in external text", () => {
    const hostile = "AB\u202eCD\u001b[2K\n  creator   FAKE\u0085\u007f\u2066\u200f\u061c";
    const shown = terminalText(hostile);
    assert.equal(shown, "AB\ufffdCD\ufffd[2K\ufffd  creator   FAKE\ufffd\ufffd\ufffd\ufffd\ufffd");
    assert.doesNotMatch(shown, /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/);
    assert.equal(terminalText("BARK / Bark Coin"), "BARK / Bark Coin");
  });

  await t.test("omits assurance words but keeps negated cautions", () => {
    assert.equal(withoutAssurance("unsafe"), "unsafe");
    assert.equal(withoutAssurance("unverified"), "unverified");
    assert.equal(withoutAssurance("not verified"), "not verified");
    assert.equal(withoutAssurance("not-verified"), "not-verified");
    assert.equal(withoutAssurance("safe"), "[omitted]");
    assert.equal(withoutAssurance("Verified pool"), "[omitted] pool");
    assert.equal(withoutAssurance("SAFETY first"), "[omitted] first");
    assert.equal(withoutAssurance("project_safe_1"), "project_[omitted]_1");
    assert.equal(withoutAssurance("\uff53\uff41\uff46\uff45"), "[omitted]");
  });

  await t.test("renders pool amounts in each side's denomination", () => {
    const key = (n: number) => new PublicKey(new Uint8Array(32).fill(n));
    const pool = { address: key(1), baseMint: key(2), quoteMint: new PublicKey(USDC), creator: key(3), lpSupply: 10n } as Pool;
    const reserves = { base: 1_000_000_000_000n, quote: 150_000n, virtualQuote: 0n };
    const unknown = renderPool(pool, reserves, { base: quoteDenomination(key(2).toBase58()), quote: quoteDenomination(USDC) });
    assert.match(unknown, /reserves {3}1000000000000 base units of \S+ \(precision unknown\) base \/ 150000 base units of EPjF\S+ \(precision unknown\) quote/);
    assert.match(unknown, /quote: buy for 1000000000 base units of EPjF\S+ \(precision unknown\)/);
    assert.doesNotMatch(unknown, /SOL/);
    const known = renderPool(pool, reserves, { base: quoteDenomination(key(2).toBase58(), 6), quote: quoteDenomination(USDC, 6) });
    assert.match(known, /reserves {3}1,000,000\.0000 of \S+ base \/ 0\.150000 of EPjF\S+ quote/);
    assert.match(known, /quote: buy for 1\.000000 of EPjF/);
    const sol = renderPool({ ...pool, quoteMint: new PublicKey(NATIVE_SOL_MINT) }, reserves,
      { base: quoteDenomination(key(2).toBase58()), quote: quoteDenomination(NATIVE_SOL_MINT) });
    assert.match(sol, /quote: buy for 1\.000000 SOL/);
  });
});

test("renders unknown GoPlus authority evidence without a benign percentage", async () => {
  const venue = new GoPlusVenue({ fetch: async () => Response.json({ result: { m: {
    metadata: { symbol: "\u202eKRAB\u001b[2K", name: "Bark\ninjected   line" },
    freezable: { status: "1" },
    closable: { status: "0" },
    trusted_token: 1,
  } } }) });
  const security = await venue.tokenSecurity("m");
  assert.ok(security !== null);
  const text = renderRisk(security, securityFactors(security));
  assert.match(text, /n\/a\s+Mint authority\s+Mint authority status is unknown/);
  assert.match(text, /90%\s+Freeze authority\s+Freeze authority is active \(address unknown\)/);
  assert.match(text, /0%\s+Account close authority\s+Account close authority is revoked/);
  // Provider symbol and name cannot reorder or erase the operator's view.
  assert.match(text, /^token {6}\ufffdKRAB\ufffd\[2K \/ Bark\ufffdinjected {3}line$/m);
  assert.doesNotMatch(text, /[\u001b\u202e]/);
});
