import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FLAG_REASON_TEXT,
  type AddressSlot,
  type AuthorityFacts,
  type Fact,
  type FactSource,
  type SourcedAuthorityFacts,
} from "../src/authority-flags.js";
import type { WalletBuy } from "../src/bundles.js";
import {
  INTEL_REASON_TEXT,
  MAX_BELIEF_VOTES,
  summarizeTokenIntelSignals,
  type BeliefVotes,
  type TokenIntelSignalInput,
  type TokenIntelSignalSummary,
} from "../src/intel-signal-summary.js";

// Synthetic base58 addresses (44 characters). No real mint, wallet, funder or holder.
const MINT = "Mint" + "1".repeat(40);
const OTHER_MINT = "Mint" + "9".repeat(40);
const HOLDER = "HoLdA" + "2".repeat(39);
const BUYER_A = "BuyerA" + "1".repeat(38);
const BUYER_B = "BuyerB" + "1".repeat(38);
const BUYER_C = "BuyerC" + "1".repeat(38);
const BUYER_D = "BuyerD" + "1".repeat(38);
const BUYER_E = "BuyerE" + "1".repeat(38);
const FUNDER_X = "FunderX" + "5".repeat(37);
const FUNDER_Y = "FunderY" + "5".repeat(37);
const FUNDER_Z = "FunderZ" + "5".repeat(37);
const U64_MAX = 18_446_744_073_709_551_615n;

const AT = 1_797_206_400; // 2026-12-14T00:00:00.000Z
const BARK: FactSource = { kind: "bark-read", source: "bark-rpc", observedAt: AT, slot: 380_000_000, commitment: "finalized" };
const GOPLUS: FactSource = { kind: "provider", source: "GoPlus", observedAt: AT + 60 };

function seen<T>(value: T): Fact<T> {
  return { status: "observed", value };
}
const revoked: AddressSlot = { present: false };

/** A classic SPL mint: every authority revoked, no Token-2022 extensions. */
function facts(overrides: Partial<AuthorityFacts> = {}): AuthorityFacts {
  return {
    mintAuthority: seen(revoked),
    freezeAuthority: seen(revoked),
    metadataUpdateAuthority: seen(revoked),
    permanentDelegate: seen(revoked),
    transferFee: seen({ extension: false }),
    transferHook: seen({ extension: false }),
    ...overrides,
  };
}
function from(source: FactSource, sourceFacts: AuthorityFacts, mint = MINT): SourcedAuthorityFacts {
  return { mint, source, facts: sourceFacts };
}
function buy(wallet: string, slot: number, txIndex: number, tokens: bigint, funder?: string): WalletBuy {
  const base = { wallet, slot, txIndex, tokens, sol: 1_000_000n };
  return funder === undefined ? base : { ...base, funder };
}
function votes(believers: number, doubters: number): Fact<BeliefVotes> {
  return seen({ believers, doubters });
}
/** Every authority flag answered "revoked" or "no extension" by Bark's read, two unbundled buys, no votes. */
function summarize(overrides: Partial<TokenIntelSignalInput> = {}): TokenIntelSignalSummary {
  return summarizeTokenIntelSignals({
    mint: MINT,
    authoritySources: [from(BARK, facts())],
    earlyBuys: seen([buy(BUYER_A, 100, 0, 10n, FUNDER_X), buy(BUYER_B, 200, 0, 10n, FUNDER_Y)]),
    belief: votes(0, 0),
    ...overrides,
  });
}
function texts(summary: TokenIntelSignalSummary): string[] {
  return [
    summary.headlineText,
    ...summary.concerns.map((line) => line.text),
    ...summary.gaps.map((line) => line.text),
    summary.bundledEntry.text,
    summary.belief.text,
  ];
}

test("authority and bundle concerns are listed in check order, with exact counts and texts", () => {
  const summary = summarize({
    authoritySources: [from(BARK, facts({ mintAuthority: seen({ present: true, address: HOLDER }) }))],
    earlyBuys: seen([
      buy(BUYER_A, 100, 1, 100n, FUNDER_X),
      buy(BUYER_B, 100, 2, 200n, FUNDER_X),
      buy(BUYER_C, 100, 3, 300n, FUNDER_X),
      buy(BUYER_D, 105, 0, 400n, FUNDER_Y),
    ]),
    belief: votes(1_209, 1_318),
  });
  assert.equal(summary.mint, MINT);
  assert.equal(summary.headline, "concerns-observed");
  assert.equal(summary.headlineText, "Concern observed in 2 of 9 checks.");
  assert.deepEqual(
    summary.concerns.map((line) => [line.id, line.status, line.reason]),
    [
      ["mint-authority", "observed-true", null],
      ["bundled-entry", "observed-true", null],
    ],
  );
  assert.deepEqual(summary.gaps, []);
  assert.deepEqual(summary.checks, { total: 9, answered: 9, answeredByProviderOnly: 0, concerns: 2, unknown: 0, unavailable: 0 });

  // The authority line is the report's own flag text, naming the holder and the Bark read.
  const mintFlag = summary.authority.flags[0];
  assert.equal(mintFlag?.id, "mint-authority");
  assert.equal(summary.concerns[0]?.text, mintFlag?.text);
  assert.ok(summary.concerns[0]?.text.startsWith("Mint authority present, held by " + HOLDER + ". Bark read via bark-rpc at slot 380000000"));

  const found = summary.bundledEntry.facts;
  assert.ok(found !== null);
  assert.deepEqual(found.bundles.map((bundle) => [bundle.wallets, bundle.confidence, bundle.tokens]), [[[BUYER_A, BUYER_B, BUYER_C], "high", 600n]]);
  assert.equal(found.buysExamined, 4);
  assert.equal(found.buysWithoutFunder, 0);
  assert.equal(found.firstSlot, 100);
  assert.equal(found.lastSlot, 105);
  assert.equal(found.bundledWallets, 3);
  assert.equal(found.largestBundle, 3);
  assert.equal(found.highestConfidence, "high");
  assert.equal(found.bundledTokens, 600n);
  assert.equal(found.examinedTokens, 1_000n);
  assert.equal(found.bundledShareBps, 6_000);
  assert.equal(
    summary.bundledEntry.text,
    "Bundled entry: 3 wallets in 1 bundle, highest confidence high. " +
      "Together they bought 60.00% of the tokens in 4 examined buys from slot 100 to slot 105.",
  );

  // 1,209 of 2,527 votes is 47.84%, and the whole percent and basis points agree.
  assert.equal(summary.belief.status, "observed");
  assert.equal(summary.belief.split?.beliefPct, 48);
  assert.equal(summary.belief.beliefBps, 4_784);
  assert.equal(
    summary.belief.text,
    "Belief 47.84% from 2,527 votes: 1,209 believers and 1,318 doubters. Community opinion, not evidence: it is not counted as a check.",
  );
});

test("nine answered checks without a concern give the scoped headline only", () => {
  const summary = summarize();
  assert.equal(summary.headline, "no-concern-observed");
  assert.equal(
    summary.headlineText,
    "No concern observed in any of the 9 checks; each holds only for its stated scope. This is not a guarantee.",
  );
  assert.deepEqual(summary.concerns, []);
  assert.deepEqual(summary.gaps, []);
  assert.deepEqual(summary.checks, { total: 9, answered: 9, answeredByProviderOnly: 0, concerns: 0, unknown: 0, unavailable: 0 });
  assert.equal(summary.bundledEntry.status, "observed-false");
  assert.equal(summary.bundledEntry.reason, null);
  assert.equal(
    summary.bundledEntry.text,
    "No bundle found in the 2 examined buys from slot 100 to slot 200, with every funder resolved, at the detector's default settings.",
  );
  assert.equal(summary.bundledEntry.facts?.bundledShareBps, 0);
  assert.equal(summary.bundledEntry.facts?.highestConfidence, null);
});

test("empty observations give nine gaps and no invented figures", () => {
  const summary = summarize({ authoritySources: [], earlyBuys: seen([]), belief: votes(0, 0) });
  assert.equal(summary.headline, "incomplete");
  assert.equal(summary.headlineText, "None of the 9 checks answered: nothing is known yet.");
  assert.deepEqual(summary.concerns, []);
  assert.deepEqual(summary.checks, { total: 9, answered: 0, answeredByProviderOnly: 0, concerns: 0, unknown: 1, unavailable: 8 });
  assert.deepEqual(
    summary.gaps.map((line) => [line.id, line.status, line.reason, line.text]),
    [
      ...summary.authority.flags.map((flag) => [flag.id, "unavailable", "not-integrated", "Unavailable — analysis not integrated"]),
      ["bundled-entry", "unknown", "no-buys-examined", "Not known: no early buys were examined."],
    ],
  );
  assert.equal(summary.gaps.length, 9);
  assert.equal(summary.bundledEntry.facts, null);
  // No votes is "not known", never a 0% belief.
  assert.equal(summary.belief.status, "unknown");
  assert.equal(summary.belief.reason, "no-votes");
  assert.equal(summary.belief.text, "Not known: no believers or doubters yet.");
  assert.equal(summary.belief.beliefBps, null);
  assert.equal(summary.belief.split?.total, 0);
  assert.equal(summary.belief.split?.beliefPct, null);
  for (const text of texts(summary)) {
    assert.doesNotMatch(text, /\b0(?:\.00)?%|0 bps|No bundle|revoked/);
  }
});

test("an unresolved funder keeps an empty bundle result unknown", () => {
  // Buyer B, one slot after buyer A, may share funder X; nobody resolved it.
  const unresolved = summarize({ earlyBuys: seen([buy(BUYER_A, 100, 0, 10n, FUNDER_X), buy(BUYER_B, 101, 0, 10n)]) });
  assert.equal(unresolved.bundledEntry.status, "unknown");
  assert.equal(unresolved.bundledEntry.reason, "funders-unresolved");
  assert.equal(unresolved.bundledEntry.text, "Not known: no bundle found, but some funders are unresolved.");
  assert.equal(unresolved.bundledEntry.facts?.buysExamined, 2);
  assert.equal(unresolved.bundledEntry.facts?.buysWithoutFunder, 1);
  assert.deepEqual(unresolved.bundledEntry.facts?.bundles, []);
  assert.equal(unresolved.headline, "incomplete");
  assert.equal(
    unresolved.headlineText,
    "1 of 9 checks not known or unavailable; the other 8 show no concern, each for its stated scope.",
  );
  assert.deepEqual(unresolved.gaps.map((line) => line.id), ["bundled-entry"]);

  // Resolving buyer B's funder to another funder makes the same buys an answered check.
  const resolved = summarize({ earlyBuys: seen([buy(BUYER_A, 100, 0, 10n, FUNDER_X), buy(BUYER_B, 101, 0, 10n, FUNDER_Y)]) });
  assert.equal(resolved.bundledEntry.status, "observed-false");
  assert.equal(resolved.headline, "no-concern-observed");

  // Resolved to the shared funder, the detector finds the bundle the gap stood for.
  const shared = summarize({ earlyBuys: seen([buy(BUYER_A, 100, 0, 10n, FUNDER_X), buy(BUYER_B, 101, 0, 10n, FUNDER_X)]) });
  assert.equal(shared.bundledEntry.status, "observed-true");
  assert.equal(shared.bundledEntry.facts?.highestConfidence, "medium");
});

test("a same-slot bundle is a concern even while funders are unresolved", () => {
  const summary = summarize({
    earlyBuys: seen([buy(BUYER_A, 100, 0, 50n), buy(BUYER_B, 100, 1, 50n), buy(BUYER_C, 400, 0, 100n)]),
  });
  assert.equal(summary.bundledEntry.status, "observed-true");
  assert.equal(summary.bundledEntry.facts?.highestConfidence, "medium");
  assert.deepEqual(summary.bundledEntry.facts?.bundles.map((bundle) => bundle.reasons), [["same slot"]]);
  assert.equal(
    summary.bundledEntry.text,
    "Bundled entry: 2 wallets in 1 bundle, highest confidence medium. " +
      "Together they bought 50.00% of the tokens in 3 examined buys from slot 100 to slot 400. " +
      "3 of 3 buys have no resolved funder, so more shared-funder bundles may exist.",
  );
  assert.deepEqual(summary.concerns.map((line) => line.id), ["bundled-entry"]);
  assert.deepEqual(summary.gaps, []);
});

test("missing buy and vote inputs keep their own reasons and exact display words", () => {
  const summary = summarize({
    earlyBuys: { status: "unavailable", reason: "source-error" },
    belief: { status: "unknown", reason: "no-provider-record" },
  });
  assert.deepEqual(summary.bundledEntry, {
    id: "bundled-entry",
    status: "unavailable",
    reason: "source-error",
    text: FLAG_REASON_TEXT["source-error"],
    facts: null,
  });
  assert.equal(summary.bundledEntry.text, "Unavailable: the source could not be reached. Try again later.");
  assert.deepEqual(summary.belief, {
    status: "unknown",
    reason: "no-provider-record",
    text: "Not known: the source has no analysis for this token.",
    split: null,
    beliefBps: null,
  });
  assert.deepEqual(summary.gaps, [
    { id: "bundled-entry", status: "unavailable", reason: "source-error", text: INTEL_REASON_TEXT["source-error"] },
  ]);
  assert.equal(summary.checks.unavailable, 1);
  assert.equal(summary.headlineText, "1 of 9 checks not known or unavailable; the other 8 show no concern, each for its stated scope.");
});

test("belief never changes the headline, the checks or the gaps", () => {
  const base: Partial<TokenIntelSignalInput> = {
    authoritySources: [from(BARK, facts({ freezeAuthority: { status: "unknown", reason: "field-missing" } }))],
  };
  const believed = summarize({ ...base, belief: votes(1_000, 0) });
  const doubted = summarize({ ...base, belief: votes(0, 1_000) });
  const unread = summarize({ ...base, belief: { status: "unavailable", reason: "not-integrated" } });
  // The belief input was really read: the three belief sections differ.
  assert.equal(believed.belief.beliefBps, 10_000);
  assert.equal(doubted.belief.beliefBps, 0);
  assert.equal(doubted.belief.text.startsWith("Belief 0.00% from 1,000 votes: 0 believers and 1,000 doubters."), true);
  assert.equal(unread.belief.status, "unavailable");
  for (const other of [doubted, unread]) {
    assert.equal(other.headline, believed.headline);
    assert.equal(other.headlineText, believed.headlineText);
    assert.deepEqual(other.concerns, believed.concerns);
    assert.deepEqual(other.gaps, believed.gaps);
    assert.deepEqual(other.checks, believed.checks);
  }
  assert.equal(believed.headline, "incomplete");
  assert.deepEqual(believed.gaps.map((line) => [line.id, line.reason]), [["freeze-authority", "field-missing"]]);
});

test("the same buys in any order give the same summary", () => {
  // Buyers A and B share one slot and one transaction index; only a canonical order fixes them.
  const buys = [
    buy(BUYER_A, 100, 4, 10n, FUNDER_X),
    buy(BUYER_B, 100, 4, 20n, FUNDER_X),
    buy(BUYER_C, 101, 0, 30n, FUNDER_Y),
    buy(BUYER_D, 101, 2, 40n),
    buy(BUYER_E, 300, 0, 5n, FUNDER_Y),
  ];
  const before = [...buys];
  const forward = summarize({ earlyBuys: seen(buys) });
  assert.deepEqual(buys, before, "the caller's array is not reordered");
  assert.deepEqual(
    forward.bundledEntry.facts?.bundles.map((bundle) => [bundle.wallets, bundle.confidence]),
    [
      [[BUYER_A, BUYER_B], "high"],
      [[BUYER_C, BUYER_D], "medium"],
    ],
  );
  const reversed = summarize({ earlyBuys: seen([...buys].reverse()) });
  const rotated = summarize({ earlyBuys: seen([...buys.slice(2), ...buys.slice(0, 2)]) });
  assert.deepEqual(reversed, forward);
  assert.deepEqual(rotated, forward);
  assert.deepEqual(summarize({ earlyBuys: seen(buys) }), forward);
});

test("token shares round up and stay exact past the u64 limit", () => {
  // Two bundled tokens out of 2^64 + 1: rounding down would print 0.00% for a real bundle.
  const tiny = summarize({
    earlyBuys: seen([buy(BUYER_A, 100, 0, 1n, FUNDER_X), buy(BUYER_B, 100, 1, 1n, FUNDER_Y), buy(BUYER_C, 200, 0, U64_MAX, FUNDER_Z)]),
  });
  assert.equal(tiny.bundledEntry.facts?.bundledTokens, 2n);
  assert.equal(tiny.bundledEntry.facts?.examinedTokens, U64_MAX + 2n);
  assert.equal(tiny.bundledEntry.facts?.bundledShareBps, 1);
  assert.match(tiny.bundledEntry.text, / Together they bought 0\.01% of the tokens in 3 examined buys from slot 100 to slot 200\.$/);

  // One third bundled is 3,333.3 bps; it rounds up, not down or to nearest.
  const third = summarize({
    earlyBuys: seen([buy(BUYER_A, 100, 0, 1n, FUNDER_X), buy(BUYER_B, 100, 1, 0n, FUNDER_Y), buy(BUYER_C, 200, 0, 2n, FUNDER_Z)]),
  });
  assert.equal(third.bundledEntry.facts?.bundledShareBps, 3_334);

  // Buys that report no tokens leave the share unknown, not 0%.
  const empty = summarize({ earlyBuys: seen([buy(BUYER_A, 100, 0, 0n, FUNDER_X), buy(BUYER_B, 100, 1, 0n, FUNDER_Y)]) });
  assert.equal(empty.bundledEntry.status, "observed-true");
  assert.equal(empty.bundledEntry.facts?.bundledShareBps, null);
  assert.equal(
    empty.bundledEntry.text,
    "Bundled entry: 2 wallets in 1 bundle, highest confidence medium. " +
      "Their token share is not known: the 2 examined buys from slot 100 to slot 100 report no token amounts.",
  );
});

test("belief basis points are exact at half-way points and at the vote cap", () => {
  const bps = (believers: number, doubters: number): number | null => summarize({ belief: votes(believers, doubters) }).belief.beliefBps;
  // 29 of 200 is exactly 14.5%; beliefSplit's floating-point percent computes 14.499999999999998 for it.
  assert.equal(bps(29, 171), 1_450);
  assert.equal(summarize({ belief: votes(29, 171) }).belief.text.startsWith("Belief 14.50% from 200 votes: 29 believers"), true);
  // 57 of 800 is exactly 712.5 bps, yet Math.round on the double quotient returns 712.
  assert.equal(bps(57, 743), 713);
  assert.equal(bps(1, 2), 3_333);
  assert.equal(bps(2, 1), 6_667);
  assert.equal(bps(1, 19_999), 1); // 0.5 bps rounds half up
  assert.equal(bps(1, 1), 5_000);
  // Exactly 4,999.5 bps over a 100-billion-vote total, then one vote less.
  assert.equal(bps(49_995_000_000, 50_005_000_000), 5_000);
  assert.equal(bps(49_994_999_999, 50_005_000_001), 4_999);
  assert.equal(bps(MAX_BELIEF_VOTES, 0), 10_000);
  assert.equal(summarize({ belief: votes(1, 0) }).belief.text, "Belief 100.00% from 1 vote: 1 believer and 0 doubters. Community opinion, not evidence: it is not counted as a check.");
  assert.throws(() => summarize({ belief: votes(MAX_BELIEF_VOTES, 1) }), /input\.belief\.value must hold at most 100000000000 votes in total/);
  assert.throws(() => summarize({ belief: votes(MAX_BELIEF_VOTES + 1, 0) }), /believers must be an integer from 0 to 100000000000/);
});

test("malformed inputs are refused instead of summarized", () => {
  const good = buy(BUYER_A, 100, 0, 10n, FUNDER_X);
  const withBuy = (overrides: Record<string, unknown>): Partial<TokenIntelSignalInput> => ({
    earlyBuys: seen([{ ...good, ...overrides } as unknown as WalletBuy]),
  });
  const holey: WalletBuy[] = [];
  holey[1] = good;
  const cases: [Partial<TokenIntelSignalInput>, RegExp][] = [
    [{ earlyBuys: { status: "observed" } as unknown as Fact<WalletBuy[]> }, /input\.earlyBuys\.value must be an array/],
    [{ earlyBuys: { status: "unknown", reason: "source-error" } as unknown as Fact<WalletBuy[]> }, /unknown without an unknown reason/],
    [{ earlyBuys: { status: "unavailable" } as unknown as Fact<WalletBuy[]> }, /unavailable without an unavailable reason/],
    [{ earlyBuys: { status: "absent", reason: "field-missing" } as unknown as Fact<WalletBuy[]> }, /status must be observed, unknown or unavailable/],
    [{ earlyBuys: seen(holey) }, /input\.earlyBuys\.value\[0\] must be an object/],
    [withBuy({ tokens: -1n }), /\.tokens must be u64 base units/],
    [withBuy({ tokens: 10 }), /\.tokens must be u64 base units/],
    [withBuy({ sol: U64_MAX + 1n }), /\.sol must be u64 base units/],
    [withBuy({ slot: -1 }), /\.slot must be an integer from 0/],
    [withBuy({ slot: 1.5 }), /\.slot must be an integer from 0/],
    [withBuy({ txIndex: 2 ** 53 }), /\.txIndex must be an integer from 0/],
    [withBuy({ wallet: "not-an-address" }), /\.wallet must be a base58 address/],
    [withBuy({ funder: null }), /\.funder must be a base58 address/],
    [{ belief: votes(-1, 5) }, /believers must be an integer from 0/],
    [{ belief: votes(3, 0.5) }, /doubters must be an integer from 0/],
    [{ belief: { status: "unknown", reason: "mainnet-read-off" } as unknown as Fact<BeliefVotes> }, /unknown without an unknown reason/],
    [{ authoritySources: [from(BARK, facts(), OTHER_MINT)] }, /describes another mint/],
    [{ mint: "Mint0" }, /mint must be a base58 address/],
  ];
  for (const [overrides, error] of cases) {
    assert.throws(() => summarize(overrides), error);
  }
  assert.throws(() => summarizeTokenIntelSignals(null as unknown as TokenIntelSignalInput), /input must be an object/);
});

test("provider-only authority answers are counted apart from Bark reads", () => {
  const summary = summarize({ authoritySources: [from(GOPLUS, facts())] });
  assert.equal(summary.headline, "no-concern-observed");
  assert.deepEqual(summary.checks, { total: 9, answered: 9, answeredByProviderOnly: 8, concerns: 0, unknown: 0, unavailable: 0 });
  assert.equal(summary.authority.checks.observedByProviderOnly, 8);
});

test("a concern never hides the checks that were not answered", () => {
  const summary = summarize({
    authoritySources: [
      from(BARK, facts({ mintAuthority: seen({ present: true, address: HOLDER }), freezeAuthority: { status: "unknown", reason: "field-missing" } })),
    ],
    earlyBuys: { status: "unavailable", reason: "mainnet-read-off" },
  });
  assert.equal(summary.headline, "concerns-observed");
  assert.equal(summary.headlineText, "Concern observed in 1 of 9 checks; 2 checks not known or unavailable.");
  assert.deepEqual(summary.concerns.map((line) => line.id), ["mint-authority"]);
  assert.deepEqual(
    summary.gaps.map((line) => [line.id, line.status, line.reason, line.text]),
    [
      ["freeze-authority", "unknown", "field-missing", "Not known: the source did not report this."],
      ["bundled-entry", "unavailable", "mainnet-read-off", "Unavailable: mainnet reads are off."],
    ],
  );
  assert.deepEqual(summary.checks, { total: 9, answered: 7, answeredByProviderOnly: 0, concerns: 1, unknown: 1, unavailable: 1 });
});

test("every scenario keeps its counts consistent and its wording neutral", () => {
  const scenarios = [
    summarize(),
    summarize({ authoritySources: [], earlyBuys: seen([]) }),
    summarize({ authoritySources: [from(BARK, facts({ mintAuthority: seen({ present: true, address: null }) }))], belief: votes(3, 4) }),
    summarize({ earlyBuys: seen([buy(BUYER_A, 100, 0, 10n), buy(BUYER_B, 100, 1, 10n)]), belief: votes(9, 0) }),
    summarize({ earlyBuys: seen([buy(BUYER_A, 100, 0, 10n, FUNDER_X), buy(BUYER_B, 101, 0, 10n)]) }),
    summarize({ earlyBuys: { status: "unknown", reason: "ambiguous" }, belief: { status: "unavailable", reason: "source-error" } }),
  ];
  assert.deepEqual(
    scenarios.map((summary) => summary.headline),
    ["no-concern-observed", "incomplete", "concerns-observed", "concerns-observed", "incomplete", "incomplete"],
  );
  for (const summary of scenarios) {
    const { checks } = summary;
    assert.equal(checks.total, 9);
    assert.equal(checks.answered + checks.unknown + checks.unavailable, checks.total);
    assert.equal(summary.concerns.length, checks.concerns);
    assert.equal(summary.gaps.length, checks.unknown + checks.unavailable);
    assert.ok(summary.gaps.every((line) => line.reason !== null && line.text === INTEL_REASON_TEXT[line.reason]));
    assert.ok(summary.concerns.every((line) => line.reason === null));
    for (const text of texts(summary)) {
      assert.doesNotMatch(text, /safe|clean|trusted|scam/i);
      assert.ok(text.length > 0);
    }
  }
});
