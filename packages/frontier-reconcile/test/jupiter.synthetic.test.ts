import assert from "node:assert/strict";
import { test } from "node:test";
import { JupiterSwapV2Venue } from "@bark/venues";
import { requireAssumption } from "@bark/frontier-gates/decisions";
import { splitFee, type LaunchConfig } from "@bark/launch";
import { TelegramBindingStore } from "@bark/auth";
import { fixture, funded, plan } from "./fixture.synthetic.js";

test("AUD-049 ambiguous provider outcome leaves the F4 exposure fenced across restart", async () => {
  process.env.BARK_FRONTIER_PROFILE = "test";
  const ctx = fixture();
  await funded(ctx);
  ctx.journal.expose(plan.id, "simulation");
  ctx.journal.expose(plan.id, "send");
  let calls = 0;
  const venue = new JupiterSwapV2Venue({ fetch: async () => { calls++; throw new Error("synthetic timeout"); } });
  const result = await venue.execute(plan.message, plan.id);
  assert.equal(result.status, "unknown");
  assert.equal(result.replaceable, false);
  // A transport result supplies no independent ledger observation to F4.
  const recovered = ctx.journal.restart(ctx.journal.checkpoint().entries);
  assert.equal(recovered.status(plan.id).outcome, "unresolved");
  assert.equal(recovered.receipt(plan.id), null);
  assert.throws(() => recovered.expose(plan.id, "send"), /fenced/);
  assert.equal(calls, 1);
});


test("AUD-050 and AUD-183 exercise provisional fee and wallet assumptions in the test profile", () => {
  requireAssumption("ASSUME-Q02-EXTERNAL-WALLET");
  requireAssumption("ASSUME-Q03-SYNTHETIC-FEE-SHEET");
  process.env.BARK_FRONTIER_PROFILE = "test";
  const config: LaunchConfig = { totalSupply: 10n, targetLamports: 1n, onCurveBps: 5000,
    protocolFeeBps: 95, creatorFeeBps: 30, referralFeeBps: 10,
    feeSchedule: { mode: "fixed", cliffBps: 135, floorBps: 135, periods: 0 }, migration: "cpmm" };
  assert.equal(splitFee(10_000n, config).creator, 30n);
  assert.equal(new TelegramBindingStore().walletFor("synthetic-chat"), null);
  for (const profile of ["devnet", "localnet", "production"]) {
    process.env.BARK_FRONTIER_PROFILE = profile;
    assert.throws(() => new TelegramBindingStore(), { question: "Q02" });
    assert.throws(() => splitFee(10_000n, config), { question: "Q03" });
  }
});
