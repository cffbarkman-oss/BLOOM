import assert from "node:assert/strict";
import { test } from "node:test";
import { GoPlusVenue, securityFactors } from "@bark/venues";
import {
  formatPercent,
  formatSol,
  formatTokens,
  formatUsd,
  shortKey,
} from "../src/format.js";
import { renderRisk } from "../src/providers.js";

test("formats lamports as SOL with fixed precision", () => {
  assert.equal(formatSol(1_500_000_000n), "1.500000");
  assert.equal(formatSol(1_559_679_685n), "1.559679");
  assert.equal(formatSol(0n), "0.000000");
  assert.equal(formatSol(-1_000_000_000n), "-1.000000");
  assert.equal(formatSol(1_500_000_000n, 2), "1.50");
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

test("shortens addresses for display", () => {
  assert.equal(shortKey("DGfgKzvaiBnU3nfPywB952u3QAeCBAsDySXtPDgMn5GB", 4), "DGfg...n5GB");
  assert.equal(shortKey("short"), "short");
});

test("renders unknown GoPlus authority evidence without a benign percentage", async () => {
  const venue = new GoPlusVenue({ fetch: async () => Response.json({ result: { m: {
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
});
