import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createConcentrationAlerts,
  type ConcentrationAlerts,
  type ConcentrationObservation,
  type ConcentrationOutcome,
  type ConcentrationRule,
} from "../src/concentration-alert.js";
import { createDevSellAlerts, type DevSellAlerts, type DevSellOutcome, type DevSellRule, type DevSellTrade } from "../src/dev-sell-alert.js";
import * as alertsIndex from "../src/index.js";
import {
  correlateTokenRiskOutcomes,
  TOKEN_RISK_CORRELATION_RULE_ID,
  type TaggedConcentrationOutcome,
  type TaggedDevSellOutcome,
  type TokenRiskAlert,
  type TokenRiskAlertBatch,
} from "../src/risk-correlation.js";

// Synthetic fixtures only: base58 of 32 repeated bytes, not real wallets or mints. No network, no files.
const MINT = "F83muwL8bL5M9vH5ASB2oxJS2By4mHVNnHJ9BSND9dQk";
const OTHER_MINT = "7DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3";
const CREATOR = "FBy54Eo9BdNaJ1XabjVx6q5CGMBGSMBCLgxoEpQotxjT";
const STRANGER = "CHTMuHmhkobqJ7mkqtUSbBtPmX8cUcewK9JajUV3mds4";
const SUPPLY = 1_000_000n;
/** Fixture clock origin, Unix seconds; helpers take offsets from it. */
const T = 1_800_000_000;
const UNATTRIBUTED = "an outcome in the batch has no mint and could hide a risk or a gap";

const concRule = (mint: string, over: Partial<ConcentrationRule> = {}): ConcentrationRule => ({
  id: "top10-20pct",
  source: { kind: "token", mint },
  channels: ["app"],
  topN: 10,
  thresholdBps: 2_000,
  ...over,
});

const devRule = (mint: string, over: Partial<DevSellRule> = {}): DevSellRule => ({
  id: "dev-sell",
  source: { kind: "token", mint },
  channels: ["webhook", "app"],
  devWallets: [{ address: CREATOR, role: "creator", attribution: "synthetic create event" }],
  minSoldBps: 5_000,
  windowSeconds: 600,
  ...over,
});

const obs = (mint: string, at: number, topAmount: bigint | null, over: Partial<ConcentrationObservation> = {}): ConcentrationObservation => ({
  mint, at: T + at, topN: 10, topAmount, supply: SUPPLY, source: "synthetic-fixture", identity: "owner", ...over,
});

const trade = (mint: string, at: number, amount: bigint | null, balanceAfter: bigint | null, over: Partial<DevSellTrade> = {}): DevSellTrade => ({
  mint, wallet: CREATOR, side: "sell", amount, balanceAfter, at: T + at, source: "synthetic trade feed", ...over,
});

/** The way a host tags an outcome: the observation's own mint, next to the alerter's result. */
const seeConc = (alerts: ConcentrationAlerts, observation: ConcentrationObservation, key: string): TaggedConcentrationOutcome =>
  ({ ...alerts.observe(observation, key), mint: observation.mint });
const seeDev = (alerts: DevSellAlerts, sell: DevSellTrade, key: string): TaggedDevSellOutcome =>
  ({ ...alerts.observe(sell, key), mint: sell.mint });

const only = (batch: TokenRiskAlertBatch): TokenRiskAlert => {
  assert.equal(batch.tokens.length, 1);
  return batch.tokens[0]!;
};

/** A dev wallet that sold one tenth of its tokens: an explicit, valid reading below the 50% threshold. */
const devBelow = (mint: string, key = "d-below"): TaggedDevSellOutcome =>
  seeDev(createDevSellAlerts({ rules: [devRule(mint)] }), trade(mint, 150, 100n, 900n), key);

/** A concentration rule seeded below its threshold, then observed below again. */
const concBelow = (mint: string): TaggedConcentrationOutcome[] => {
  const alerts = createConcentrationAlerts({ rules: [concRule(mint)] });
  return [seeConc(alerts, obs(mint, 100, 150_000n), mint + "-c1"), seeConc(alerts, obs(mint, 200, 180_000n), mint + "-c2")];
};

test("both signals firing make the token elevated with one correlated delivery and exact evidence", () => {
  const conc = createConcentrationAlerts({ rules: [concRule(MINT)] });
  const c1 = seeConc(conc, obs(MINT, 100, 150_000n), "c1");
  const c2 = seeConc(conc, obs(MINT, 200, 250_000n), "c2");
  const d1 = seeDev(createDevSellAlerts({ rules: [devRule(MINT)] }), trade(MINT, 150, 600n, 400n), "d1");
  assert.equal(c2.deliveries.length, 1);
  assert.equal(d1.deliveries.length, 1);

  const batch = correlateTokenRiskOutcomes({ concentration: [c1, c2], devSell: [d1] });
  const token = only(batch);
  assert.equal(token.mint, MINT);
  assert.equal(token.status, "elevated");
  assert.deepEqual(token.concentration, { status: "fired", reasons: [] });
  assert.deepEqual(token.devSell, { status: "fired", reasons: [] });
  assert.deepEqual(token.gaps, []);
  // Oldest first, and the very same records the alerters returned.
  assert.equal(token.deliveries.length, 2);
  assert.equal(token.deliveries[0], d1.deliveries[0]);
  assert.equal(token.deliveries[1], c2.deliveries[0]);
  assert.deepEqual(token.suppressed, [
    { signal: "concentration", key: "c1", ruleId: "top10-20pct", reason: "baseline seeded below the threshold", reading: "below" },
  ]);
  assert.deepEqual(token.correlated, {
    kind: "token-risk-correlated",
    ruleId: TOKEN_RISK_CORRELATION_RULE_ID,
    mint: MINT,
    channels: ["app", "webhook"],
    message: MINT + " correlated risk: top 10 holders crossed above 20.00% (now 25.00%) and a creator wallet sold 60.00%"
      + " of its tokens within 600 s; 1 concentration and 1 dev-sell deliveries seen between 2027-01-15T08:02:30.000Z and"
      + " 2027-01-15T08:03:20.000Z. Two observations together, not proof of coordination or intent.",
    at: T + 200,
    evidence: {
      state: "observed",
      concentration: [{ ruleId: "top10-20pct", at: T + 200, topN: 10, shareBps: 2_500, thresholdBps: 2_000, source: "synthetic-fixture" }],
      devSell: [{ ruleId: "dev-sell", at: T + 150, wallet: CREATOR, role: "creator", soldBps: 6_000, minSoldBps: 5_000, windowSeconds: 600 }],
      firstAt: T + 150,
      lastAt: T + 200,
    },
  });
  assert.equal(TOKEN_RISK_CORRELATION_RULE_ID, "token-risk-correlation");
  assert.deepEqual(batch.counts, { elevated: 1, "single-signal": 0, "suppressed-unknown": 0, quiet: 0 });
  assert.deepEqual(batch.unattributed, []);
  assert.equal(batch.duplicates, 0);
});

test("an upward concentration crossing beside a dev sell below its threshold is single-signal", () => {
  const conc = createConcentrationAlerts({ rules: [concRule(MINT)] });
  const c1 = seeConc(conc, obs(MINT, 100, 150_000n), "c1");
  const c2 = seeConc(conc, obs(MINT, 200, 200_000n), "c2"); // Exactly at the inclusive threshold.
  const token = only(correlateTokenRiskOutcomes({ concentration: [c1, c2], devSell: [devBelow(MINT)] }));
  assert.equal(token.status, "single-signal");
  assert.equal(token.concentration.status, "fired");
  assert.deepEqual(token.devSell, { status: "below", reasons: [] });
  assert.equal(token.correlated, null);
  assert.deepEqual(token.gaps, []);
  assert.deepEqual(token.deliveries.map(delivery => delivery.kind), ["holder-concentration"]);
  assert.deepEqual(token.suppressed.at(-1), {
    signal: "dev-sell", key: "d-below", ruleId: "dev-sell", reason: "below the sell threshold", reading: "below",
  });
});

test("a dev sell beside concentration that stays below the threshold is a single-signal token", () => {
  const sold = seeDev(createDevSellAlerts({ rules: [devRule(MINT)] }), trade(MINT, 300, 500n, 500n), "d1");
  const token = only(correlateTokenRiskOutcomes({ concentration: concBelow(MINT), devSell: [sold] }));
  assert.equal(token.status, "single-signal");
  assert.deepEqual(token.concentration, { status: "below", reasons: [] });
  assert.equal(token.devSell.status, "fired");
  assert.equal(token.correlated, null);
  // "no crossing" is read as below only because the baseline earlier in the batch said so.
  assert.deepEqual(token.suppressed.map(entry => entry.reading), ["below", "below"]);
});

test("quiet needs explicit valid readings below threshold for both signals", () => {
  const dev = createDevSellAlerts({ rules: [devRule(MINT)] });
  const bought = seeDev(dev, trade(MINT, 100, 50n, 1_050n, { side: "buy" }), "d-buy");
  const small = seeDev(dev, trade(MINT, 160, 100n, 950n), "d-small");
  const batch = correlateTokenRiskOutcomes({ concentration: concBelow(MINT), devSell: [bought, small] });
  const token = only(batch);
  assert.equal(token.status, "quiet");
  assert.deepEqual(token.concentration, { status: "below", reasons: [] });
  assert.deepEqual(token.devSell, { status: "below", reasons: [] });
  assert.deepEqual(token.suppressed.filter(entry => entry.signal === "dev-sell").map(entry => entry.reason), [
    "not a sell", "below the sell threshold",
  ]);
  assert.deepEqual(batch.counts, { elevated: 0, "single-signal": 0, "suppressed-unknown": 0, quiet: 1 });
});

test("unavailable concentration data is suppressed-unknown and never quiet, even beside valid below readings", () => {
  const conc = createConcentrationAlerts({ rules: [concRule(MINT)] });
  const seeded = seeConc(conc, obs(MINT, 100, 150_000n), "c1");
  const outage = seeConc(conc, obs(MINT, 200, null, { missing: "unavailable" }), "c2");
  const zero = seeConc(conc, obs(MINT, 300, 0n, { supply: 0n }), "c3");
  const token = only(correlateTokenRiskOutcomes({ concentration: [seeded, outage, zero], devSell: [devBelow(MINT)] }));
  assert.equal(token.status, "suppressed-unknown");
  assert.deepEqual(token.concentration, {
    status: "unknown",
    reasons: [
      "top10-20pct: concentration unavailable: top holder amount not observed",
      "top10-20pct: concentration unavailable: supply is zero",
    ],
  });
  assert.deepEqual(token.gaps, [
    "concentration top10-20pct: concentration unavailable: top holder amount not observed",
    "concentration top10-20pct: concentration unavailable: supply is zero",
  ]);
  assert.equal(token.devSell.status, "below");
});

test("an unobserved dev balance leaves dev-sell unknown, so the token is not quiet", () => {
  const blind = seeDev(createDevSellAlerts({ rules: [devRule(MINT)] }), trade(MINT, 150, 900n, null), "d-blind");
  assert.deepEqual(blind.deliveries, []);
  const token = only(correlateTokenRiskOutcomes({ concentration: concBelow(MINT), devSell: [blind] }));
  assert.equal(token.status, "suppressed-unknown");
  assert.deepEqual(token.devSell, {
    status: "unknown", reasons: ["dev-sell: dev sell unknown: the balance at the window start was not observed"],
  });
  assert.deepEqual(token.gaps, ["dev-sell dev-sell: dev sell unknown: the balance at the window start was not observed"]);
});

test("a signal with no evaluated input is unknown: absent outcomes and other wallets' trades prove nothing", () => {
  const noDev = only(correlateTokenRiskOutcomes({ concentration: concBelow(MINT), devSell: [] }));
  assert.equal(noDev.status, "suppressed-unknown");
  assert.deepEqual(noDev.devSell, { status: "unknown", reasons: ["no evaluated dev-wallet trade for this mint in the batch"] });

  const stranger = seeDev(createDevSellAlerts({ rules: [devRule(MINT)] }), trade(MINT, 150, 900n, 0n, { wallet: STRANGER }), "d-stranger");
  const strangerOnly = only(correlateTokenRiskOutcomes({ concentration: concBelow(MINT), devSell: [stranger] }));
  assert.equal(strangerOnly.status, "suppressed-unknown");
  assert.equal(strangerOnly.suppressed.at(-1)!.reading, "not-applicable");
  assert.deepEqual(strangerOnly.gaps, ["dev-sell no evaluated dev-wallet trade for this mint in the batch"]);

  const conc = createConcentrationAlerts({ rules: [concRule(MINT, { topN: 20 })] });
  const wrongTop = seeConc(conc, obs(MINT, 100, 150_000n), "c-top10");
  const noConc = only(correlateTokenRiskOutcomes({ concentration: [wrongTop], devSell: [devBelow(MINT)] }));
  assert.equal(noConc.suppressed[0]!.reading, "not-applicable");
  assert.deepEqual(noConc.concentration, {
    status: "unknown", reasons: ["no evaluated concentration observation for this mint in the batch"],
  });
});

test("withheld signals stay active: a baseline above and a throttled dev sell make elevated, but no correlated send", () => {
  const conc = createConcentrationAlerts({ rules: [concRule(MINT)] });
  const above = seeConc(conc, obs(MINT, 100, 300_000n), "c-above");
  const dev = createDevSellAlerts({ rules: [devRule(MINT, { throttleSeconds: 1_000 })] });
  const first = seeDev(dev, trade(MINT, 100, 600n, 400n), "d1");
  const again = seeDev(dev, trade(MINT, 200, 300n, 100n), "d2");
  assert.deepEqual(again.suppressed, [{ ruleId: "dev-sell", reason: "throttled" }]);

  const held = only(correlateTokenRiskOutcomes({ concentration: [above], devSell: [again] }));
  assert.equal(held.status, "elevated");
  assert.deepEqual(held.concentration, { status: "held", reasons: ["top10-20pct: baseline seeded above the threshold"] });
  assert.deepEqual(held.devSell, { status: "held", reasons: ["dev-sell: throttled"] });
  assert.equal(held.correlated, null, "a throttle must not be bypassed by a correlated record");
  assert.deepEqual(held.deliveries, []);

  const mixed = only(correlateTokenRiskOutcomes({ concentration: [above], devSell: [first, again] }));
  assert.equal(mixed.devSell.status, "fired");
  assert.equal(mixed.status, "elevated");
  assert.equal(mixed.correlated, null, "the concentration side never delivered");
});

test("a throttled concentration crossing is read from the side the batch last told, and unknown without it", () => {
  const conc = createConcentrationAlerts({ rules: [concRule(MINT, { throttleSeconds: 1_000 })] });
  const seededAbove = seeConc(conc, obs(MINT, 100, 300_000n), "c1");
  const fellBelow = seeConc(conc, obs(MINT, 200, 100_000n), "c2");
  const roseAgain = seeConc(conc, obs(MINT, 300, 300_000n), "c3");
  const stayed = seeConc(conc, obs(MINT, 400, 150_000n), "c4");
  assert.equal(fellBelow.deliveries[0]!.evidence.direction, "below");
  assert.deepEqual(roseAgain.suppressed, [{ ruleId: "top10-20pct", reason: "throttled" }]);
  assert.deepEqual(stayed.suppressed, [{ ruleId: "top10-20pct", reason: "no crossing" }]);

  // Told "below" by the delivery at 200, so the withheld crossing at 300 went back above: active.
  const full = only(correlateTokenRiskOutcomes({ concentration: [fellBelow, roseAgain], devSell: [devBelow(MINT)] }));
  assert.equal(full.status, "single-signal");
  assert.deepEqual(full.concentration, { status: "held", reasons: ["top10-20pct: throttled"] });

  // The same outcomes without the delivery that set the side: the batch cannot tell, so it is a gap.
  const cut = only(correlateTokenRiskOutcomes({ concentration: [roseAgain, stayed], devSell: [devBelow(MINT)] }));
  assert.equal(cut.status, "suppressed-unknown");
  assert.deepEqual(cut.concentration.reasons, [
    "top10-20pct: throttled (side not established in this batch)",
    "top10-20pct: no crossing (side not established in this batch)",
  ]);
  assert.deepEqual(cut.suppressed.map(entry => entry.reading), ["gap", "gap", "below"]);
  assert.equal(seededAbove.suppressed[0]!.reason, "baseline seeded above the threshold");
});

test("a downward crossing is a valid below reading; the window still keeps an earlier risk", () => {
  const conc = createConcentrationAlerts({ rules: [concRule(MINT)] });
  const above = seeConc(conc, obs(MINT, 100, 300_000n), "c1");
  const down = seeConc(conc, obs(MINT, 200, 100_000n), "c2");
  assert.equal(down.deliveries[0]!.evidence.direction, "below");

  const after = only(correlateTokenRiskOutcomes({ concentration: [down], devSell: [devBelow(MINT)] }));
  assert.equal(after.status, "quiet");
  assert.deepEqual(after.concentration, { status: "below", reasons: [] });
  assert.equal(after.deliveries.length, 1, "the downward delivery still goes out");
  assert.equal(after.correlated, null);

  const window = only(correlateTokenRiskOutcomes({ concentration: [above, down], devSell: [devBelow(MINT)] }));
  assert.equal(window.status, "single-signal");
  assert.equal(window.concentration.status, "held");
});

test("multi-mint batches come out in code-unit mint order, whatever order the outcomes arrive in", () => {
  const concA = createConcentrationAlerts({ rules: [concRule(MINT)] });
  const concB = createConcentrationAlerts({ rules: [concRule(OTHER_MINT)] });
  const a1 = seeConc(concA, obs(MINT, 100, 150_000n), "a1");
  const a2 = seeConc(concA, obs(MINT, 200, 250_000n), "a2");
  const b1 = seeConc(concB, obs(OTHER_MINT, 110, 150_000n), "b1");
  const b2 = seeConc(concB, obs(OTHER_MINT, 210, 160_000n), "b2");
  const devA = seeDev(createDevSellAlerts({ rules: [devRule(MINT)] }), trade(MINT, 150, 600n, 400n), "da");
  const devB = devBelow(OTHER_MINT, "db");

  const forward = correlateTokenRiskOutcomes({ concentration: [a1, a2, b1, b2], devSell: [devA, devB] });
  const interleaved = correlateTokenRiskOutcomes({ concentration: [b1, a1, b2, a2], devSell: [devB, devA] });
  assert.deepEqual(forward.tokens.map(token => [token.mint, token.status]), [
    [OTHER_MINT, "quiet"],
    [MINT, "elevated"],
  ]);
  assert.deepEqual(interleaved, forward);
  assert.deepEqual(forward.counts, { elevated: 1, "single-signal": 0, "suppressed-unknown": 0, quiet: 1 });
  // Mint order is by code unit, not by locale: "Z" sorts before "a".
  const both = correlateTokenRiskOutcomes({ concentration: [], devSell: [devBelow("a-mint"), devBelow("Z-mint")] });
  assert.deepEqual(both.tokens.map(token => token.mint), ["Z-mint", "a-mint"]);
});

test("empty inputs give an empty batch with zero counts", () => {
  assert.deepEqual(correlateTokenRiskOutcomes({ concentration: [], devSell: [] }), {
    tokens: [],
    unattributed: [],
    duplicates: 0,
    counts: { elevated: 0, "single-signal": 0, "suppressed-unknown": 0, quiet: 0 },
  });
});

test("duplicate outcomes are counted and skipped, never read as evidence", () => {
  const dev = createDevSellAlerts({ rules: [devRule(MINT)] });
  const first = seeDev(dev, trade(MINT, 150, 100n, 900n), "d1");
  const repeat = seeDev(dev, trade(MINT, 150, 100n, 900n), "d1");
  assert.equal(repeat.duplicate, true);
  const batch = correlateTokenRiskOutcomes({ concentration: concBelow(MINT), devSell: [first, repeat] });
  assert.equal(batch.duplicates, 1);
  assert.equal(only(batch).status, "quiet");
  // A duplicate alone is no reading at all, and an untagged one is not an unattributed gap.
  const alone = correlateTokenRiskOutcomes({ concentration: concBelow(MINT), devSell: [repeat, { ...repeat, mint: undefined }] });
  assert.equal(only(alone).devSell.status, "unknown");
  assert.deepEqual(alone.unattributed, []);
  assert.equal(alone.duplicates, 2);
});

test("untagged outcomes: deliveries name their mint, and a blocking gap stops every quiet or single-signal", () => {
  const conc = createConcentrationAlerts({ rules: [concRule(MINT)] });
  const seeded = conc.observe(obs(MINT, 100, 150_000n), "c1");
  const crossed: ConcentrationOutcome = conc.observe(obs(MINT, 200, 250_000n), "c2");
  const dev = createDevSellAlerts({ rules: [devRule(MINT)] });
  const stranger: DevSellOutcome = dev.observe(trade(MINT, 120, 50n, 0n, { wallet: STRANGER }), "d-stranger");
  const blind: DevSellOutcome = dev.observe(trade(MINT, 130, null, 900n), "d-blind");

  // The delivery places the untagged crossing; the untagged baseline and the stranger's trade cannot be placed.
  const harmless = correlateTokenRiskOutcomes({ concentration: [seeded, crossed], devSell: [stranger, devBelow(OTHER_MINT)] });
  assert.deepEqual(harmless.tokens.map(token => [token.mint, token.status]), [
    [OTHER_MINT, "suppressed-unknown"],
    [MINT, "suppressed-unknown"],
  ]);
  assert.deepEqual(harmless.unattributed.map(entry => [entry.signal, entry.key, entry.blocking]), [
    ["concentration", "c1", false],
    ["dev-sell", "d-stranger", false],
  ]);
  assert.equal(harmless.tokens[1]!.concentration.status, "fired");
  assert.deepEqual(harmless.tokens[0]!.gaps, ["concentration no evaluated concentration observation for this mint in the batch"]);

  // A blind dev trade with no mint could be any token's: nothing in the batch may read as quiet.
  const quietMint = correlateTokenRiskOutcomes({ concentration: concBelow(OTHER_MINT), devSell: [devBelow(OTHER_MINT), blind] });
  const token = only(quietMint);
  assert.equal(token.status, "suppressed-unknown");
  assert.deepEqual(token.gaps, [UNATTRIBUTED]);
  assert.deepEqual(quietMint.unattributed, [{
    signal: "dev-sell",
    key: "d-blind",
    suppressed: [{
      signal: "dev-sell", key: "d-blind", ruleId: "dev-sell", reason: "dev sell unknown: a trade amount in the window was not observed", reading: "gap",
    }],
    blocking: true,
  }]);

  // Without the blind trade MINT would be single-signal: its concentration is held above the threshold.
  const conc2 = createConcentrationAlerts({ rules: [concRule(MINT)] });
  const up = seeConc(conc2, obs(MINT, 200, 250_000n), "x1");
  const clear = correlateTokenRiskOutcomes({ concentration: [up, ...concBelow(OTHER_MINT)], devSell: [devBelow(MINT), devBelow(OTHER_MINT)] });
  assert.deepEqual(clear.tokens.map(entry => entry.status), ["quiet", "single-signal"]);
  const single = correlateTokenRiskOutcomes({ concentration: [up, ...concBelow(OTHER_MINT)], devSell: [devBelow(MINT), devBelow(OTHER_MINT), blind] });
  assert.deepEqual(single.tokens.map(entry => entry.status), ["suppressed-unknown", "suppressed-unknown"]);
  assert.equal(single.tokens[1]!.concentration.status, "held");
  assert.deepEqual(single.tokens[1]!.gaps, [UNATTRIBUTED]);
});

test("unrecognised reasons and rules that cannot deliver are gaps, never quiet", () => {
  const future: TaggedDevSellOutcome = {
    key: "d-future", duplicate: false, deliveries: [], suppressed: [{ ruleId: "dev-sell", reason: "some future reason" }], mint: MINT,
  };
  const withFuture = only(correlateTokenRiskOutcomes({ concentration: concBelow(MINT), devSell: [devBelow(MINT), future] }));
  assert.equal(withFuture.status, "suppressed-unknown");
  assert.deepEqual(withFuture.devSell.reasons, ["dev-sell: some future reason"]);

  const mute = createConcentrationAlerts({ rules: [concRule(MINT, { channels: [] })] });
  const muted = seeConc(mute, obs(MINT, 100, 150_000n), "c-mute");
  assert.deepEqual(muted.suppressed, [{ ruleId: "top10-20pct", reason: "no delivery channel configured" }]);
  const token = only(correlateTokenRiskOutcomes({ concentration: [muted], devSell: [devBelow(MINT)] }));
  assert.equal(token.status, "suppressed-unknown");
  assert.deepEqual(token.concentration.reasons, ["top10-20pct: no delivery channel configured"]);
});

test("adversarial mints and malformed outcomes: prototype keys stay data, bad input throws, input is untouched", () => {
  const proto = only(correlateTokenRiskOutcomes({ concentration: [], devSell: [{ ...devBelow("__proto__"), mint: "__proto__" }] }));
  assert.equal(proto.mint, "__proto__");
  assert.equal(proto.status, "suppressed-unknown");

  const conc = createConcentrationAlerts({ rules: [concRule(MINT)] });
  seeConc(conc, obs(MINT, 100, 150_000n), "c1");
  const crossed = seeConc(conc, obs(MINT, 200, 250_000n), "c2");
  const sold = seeDev(createDevSellAlerts({ rules: [devRule(MINT)] }), trade(MINT, 150, 600n, 400n), "d1");
  const input = { concentration: [crossed], devSell: [sold] };
  const before = structuredClone(input);
  correlateTokenRiskOutcomes(input);
  assert.deepEqual(input, before);

  const bad = (concentration: unknown[], devSell: unknown[]): void => {
    correlateTokenRiskOutcomes({ concentration, devSell } as never);
  };
  assert.throws(() => bad([{ ...crossed, mint: OTHER_MINT }], []), /outcome mint disagrees with its deliveries/);
  assert.throws(() => bad([sold], []), /not holder-concentration/);
  assert.throws(() => bad([], [crossed]), /not dev-sell/);
  assert.throws(() => bad([{ ...crossed, duplicate: true }], []), /duplicate concentration outcome cannot carry/);
  assert.throws(() => bad([{ ...crossed, mint: " " }], []), /outcome mint must be a nonempty string/);
  assert.throws(() => bad([], [{ ...sold, deliveries: [{ ...sold.deliveries[0]!, channels: ["sms"] }] }]), /known channels/);
  assert.throws(() => bad([], [{ ...sold, deliveries: [{ ...sold.deliveries[0]!, at: Number.NaN }] }]), RangeError);
  assert.throws(() => bad([{ key: "k", duplicate: false, deliveries: [], suppressed: [{ ruleId: "r", reason: "" }] }], []), /suppression reason/);
  assert.throws(() => bad([{ key: "k", duplicate: false, deliveries: [] }], []), /must carry duplicate, deliveries and suppressed/);
  assert.throws(() => correlateTokenRiskOutcomes({ concentration: [] } as never), /concentration and devSell outcome lists/);
});

test("the package entry point re-exports the correlator", () => {
  assert.equal(alertsIndex.correlateTokenRiskOutcomes, correlateTokenRiskOutcomes);
  assert.equal(alertsIndex.TOKEN_RISK_CORRELATION_RULE_ID, TOKEN_RISK_CORRELATION_RULE_ID);
});
