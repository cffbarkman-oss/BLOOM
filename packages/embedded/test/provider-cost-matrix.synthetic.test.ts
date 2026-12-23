import assert from "node:assert/strict";
import { test } from "node:test";
import { assess, describeFit, type ProviderProfile } from "../src/providers.js";
import {
  MAX_MATRIX_CENTS,
  summarizeEmbeddedProviderMatrix,
  type EmbeddedPlanCandidate,
  type EmbeddedProviderMatrixInput,
  type EmbeddedTierSummary,
  type EmbeddedUsageTier,
} from "../src/provider-cost-matrix.js";

/*
 * Synthetic profiles: these shapes exercise the matrix; they are not readings of vendor documents.
 * Scores follow providers.ts: ten per custody point, five for a policy engine and two for export.
 * Each expected cent value below is worked out by hand from the COST_TERMS readings.
 */
const CHAIN = "solana:devnet";

const TURNKEY: ProviderProfile = { name: "Turnkey", custody: "enclave", exportable: true, policyEngine: true, chains: [CHAIN], recovery: "passkey" };
const PRIVY: ProviderProfile = { name: "Privy", custody: "enclave", exportable: true, policyEngine: false, chains: [CHAIN], recovery: "email" };
const PARA: ProviderProfile = { name: "Para", custody: "mpc", exportable: true, policyEngine: true, chains: [CHAIN], recovery: "passkey" };

const IDLE: EmbeddedUsageTier = { label: "idle", usage: { maus: 0, signaturesPerUserPerDay: 0 } };
// 1,000 traders, 20 signatures a day, 30 days: 600,000 signatures
const TRADING: EmbeddedUsageTier = { label: "trading", usage: { maus: 1_000, signaturesPerUserPerDay: 20 } };
// 50,000 traders, 50 signatures a day, 30 days: 75,000,000 signatures
const SCALE: EmbeddedUsageTier = { label: "scale", usage: { maus: 50_000, signaturesPerUserPerDay: 50 } };

function plansFor(para: ProviderProfile = PARA, privy: ProviderProfile = PRIVY, turnkey: ProviderProfile = TURNKEY): EmbeddedPlanCandidate[] {
  return [
    { plan: "privy", provider: privy },
    { plan: "turnkeyPayg", provider: turnkey },
    { plan: "turnkeyPro", provider: turnkey },
    { plan: "paraFree", provider: para },
    { plan: "paraStarter", provider: para },
  ];
}

function input(overrides: Partial<EmbeddedProviderMatrixInput> = {}): EmbeddedProviderMatrixInput {
  return { chain: CHAIN, plans: plansFor(), tiers: [IDLE, TRADING, SCALE], ...overrides };
}

function tierOf(tiers: EmbeddedTierSummary[], label: string): EmbeddedTierSummary {
  const tier = tiers.find((candidate) => candidate.label === label);
  assert.ok(tier !== undefined, "tier " + label + " is missing");
  return tier;
}

/** A compact view of a tier ranking: plan, cents and delta to the pick. */
function priceLine(tier: EmbeddedTierSummary): Array<[string, number, number | null]> {
  return tier.ranking.map((entry) => [entry.plan, entry.cents, entry.deltaCents]);
}

test("verdicts, floors and the fit choice come from providers.ts and cost.ts", () => {
  const matrix = summarizeEmbeddedProviderMatrix(input());
  assert.equal(matrix.chain, CHAIN);
  assert.equal(matrix.fitChoice, "Turnkey", "enclave plus policy engine scores 27, the highest");
  assert.deepEqual(matrix.providers, [
    {
      provider: "Para",
      plans: [{ plan: "paraFree", floorCents: 0 }, { plan: "paraStarter", floorCents: 20_000 }],
      eligible: true,
      failures: [],
      warnings: [],
      score: 17,
      verdict: "Para: acceptable (mpc, score 17)",
    },
    {
      provider: "Privy",
      plans: [{ plan: "privy", floorCents: 29_900 }],
      eligible: true,
      failures: [],
      // assess's own warning texts, carried through in assess's order
      warnings: assess(PRIVY, CHAIN).warnings,
      score: 22,
      verdict: describeFit(PRIVY, CHAIN),
    },
    {
      provider: "Turnkey",
      plans: [{ plan: "turnkeyPayg", floorCents: 0 }, { plan: "turnkeyPro", floorCents: 9_900 }],
      eligible: true,
      failures: [],
      warnings: [],
      score: 27,
      verdict: "Turnkey: acceptable (enclave, score 27)",
    },
  ]);
  assert.match(matrix.providers[1]!.verdict, /^Privy: acceptable \(enclave, score 22\) - no policy engine: /);
  assert.equal(matrix.providers[1]!.warnings.length, 2);
  assert.deepEqual(matrix.tiers.map((tier) => tier.label), ["idle", "trading", "scale"], "tiers keep the caller's order");
});

test("zero usage: two free plans tie; the higher fit score wins", () => {
  const idle = tierOf(summarizeEmbeddedProviderMatrix(input()).tiers, "idle");
  assert.equal(idle.signatures, 0);
  assert.deepEqual(idle.ranking, [
    { position: 1, plan: "turnkeyPayg", provider: "Turnkey", cents: 0, withinFreeTier: true, eligible: true, deltaCents: 0, tied: true },
    { position: 2, plan: "paraFree", provider: "Para", cents: 0, withinFreeTier: true, eligible: true, deltaCents: 0, tied: true },
    { position: 3, plan: "turnkeyPro", provider: "Turnkey", cents: 9_900, withinFreeTier: false, eligible: true, deltaCents: 9_900, tied: false },
    { position: 4, plan: "paraStarter", provider: "Para", cents: 20_000, withinFreeTier: false, eligible: true, deltaCents: 20_000, tied: false },
    { position: 5, plan: "privy", provider: "Privy", cents: 29_900, withinFreeTier: false, eligible: true, deltaCents: 29_900, tied: false },
  ]);
  assert.deepEqual(idle.pick, { plan: "turnkeyPayg", provider: "Turnkey", cents: 0 });
  assert.deepEqual(idle.tieBreak, { plans: ["turnkeyPayg", "paraFree"], decidedBy: "fit-score" });
  assert.deepEqual(idle.rejectedCheaper, []);
  assert.deepEqual(idle.fitChoice, { provider: "Turnkey", plan: "turnkeyPayg", cents: 0, premiumCents: 0 });
});

test("equal price and equal score fall back to the plan name", () => {
  const paraEnclave = { ...PARA, custody: "enclave" as const };
  const matrix = summarizeEmbeddedProviderMatrix(input({ plans: plansFor(paraEnclave), tiers: [IDLE] }));
  const idle = tierOf(matrix.tiers, "idle");
  assert.deepEqual(idle.tieBreak, { plans: ["paraFree", "turnkeyPayg"], decidedBy: "plan-name" });
  assert.deepEqual(idle.pick, { plan: "paraFree", provider: "Para", cents: 0 });
  assert.equal(matrix.fitChoice, "Para", "chooseProvider breaks its own score tie by name");
  assert.deepEqual(idle.fitChoice, { provider: "Para", plan: "paraFree", cents: 0, premiumCents: 0 });
});

test("trading intensity: exact cent deltas and the fit choice premium", () => {
  const trading = tierOf(summarizeEmbeddedProviderMatrix(input()).tiers, "trading");
  assert.equal(trading.signatures, 600_000);
  // privy 299 + 550,000 x 0.001; turnkeyPro 99 + 599,975 x 0.05; turnkeyPayg 599,975 x 0.1
  assert.deepEqual(priceLine(trading), [
    ["paraFree", 0, 0],
    ["paraStarter", 20_000, 20_000],
    ["privy", 84_900, 84_900],
    ["turnkeyPro", 3_009_775, 3_009_775],
    ["turnkeyPayg", 5_999_750, 5_999_750],
  ]);
  assert.deepEqual(trading.ranking.map((entry) => entry.withinFreeTier), [true, false, false, false, false]);
  assert.ok(trading.ranking.every((entry) => !entry.tied), "no two plans share a price here");
  assert.deepEqual(trading.pick, { plan: "paraFree", provider: "Para", cents: 0 });
  assert.equal(trading.tieBreak, null);
  // the best fit's cheapest plan flips from pay-as-you-go to Pro once signatures pile up
  assert.deepEqual(trading.fitChoice, { provider: "Turnkey", plan: "turnkeyPro", cents: 3_009_775, premiumCents: 3_009_775 });
});

test("high volume: per-user metering beats per-signature metering by cents", () => {
  const scale = tierOf(summarizeEmbeddedProviderMatrix(input()).tiers, "scale");
  assert.equal(scale.signatures, 75_000_000);
  // paraFree 48,800 x 0.06; paraStarter 200 + 47,500 x 0.06; privy 299 + 74,950,000 x 0.001
  assert.deepEqual(priceLine(scale), [
    ["paraFree", 292_800, 0],
    ["paraStarter", 305_000, 12_200],
    ["privy", 7_524_900, 7_232_100],
    ["turnkeyPro", 375_009_775, 374_716_975],
    ["turnkeyPayg", 749_999_750, 749_706_950],
  ]);
  assert.deepEqual(scale.fitChoice, { provider: "Turnkey", plan: "turnkeyPro", cents: 375_009_775, premiumCents: 374_716_975 });
});

test("a cheaper rejected provider is never picked; its saving is shown", () => {
  // self custody scores 37, above every eligible profile, yet offers no way back in
  const paraNoRecovery = { ...PARA, custody: "self" as const, recovery: "none" as const };
  const matrix = summarizeEmbeddedProviderMatrix(input({ plans: plansFor(paraNoRecovery) }));
  assert.equal(matrix.fitChoice, "Turnkey");
  const para = matrix.providers.find((entry) => entry.provider === "Para");
  assert.deepEqual(para && [para.eligible, para.failures, para.score, para.verdict], [false, ["no-recovery"], 37, "Para: rejected (no-recovery)"]);

  const trading = tierOf(matrix.tiers, "trading");
  assert.deepEqual(trading.pick, { plan: "privy", provider: "Privy", cents: 84_900 });
  assert.deepEqual(priceLine(trading).slice(0, 3), [["paraFree", 0, -84_900], ["paraStarter", 20_000, -64_900], ["privy", 84_900, 0]]);
  assert.deepEqual(trading.ranking.map((entry) => entry.eligible), [false, false, true, true, true]);
  assert.deepEqual(trading.rejectedCheaper, [
    { plan: "paraFree", provider: "Para", failures: ["no-recovery"], savingCents: 84_900 },
    { plan: "paraStarter", provider: "Para", failures: ["no-recovery"], savingCents: 64_900 },
  ]);
  assert.deepEqual(trading.fitChoice, { provider: "Turnkey", plan: "turnkeyPro", cents: 3_009_775, premiumCents: 2_924_875 });
});

test("at one price, eligible plans rank above higher-scoring rejected ones", () => {
  const paraNoRecovery = { ...PARA, custody: "self" as const, recovery: "none" as const };
  const idle = tierOf(summarizeEmbeddedProviderMatrix(input({ plans: plansFor(paraNoRecovery), tiers: [IDLE] })).tiers, "idle");
  assert.deepEqual(idle.ranking.slice(0, 2).map((entry) => [entry.plan, entry.eligible, entry.tied, entry.deltaCents]), [
    ["turnkeyPayg", true, true, 0],
    ["paraFree", false, true, 0],
  ]);
  assert.deepEqual(idle.pick, { plan: "turnkeyPayg", provider: "Turnkey", cents: 0 });
  assert.equal(idle.tieBreak, null, "only one eligible plan sits at the lowest price");
  assert.deepEqual(idle.rejectedCheaper, [], "a plan at the same price is not cheaper");
});

test("a JSON record with unknown custody is rejected, not picked", () => {
  const loaded = JSON.parse('{"name":"Para","exportable":true,"policyEngine":true,"chains":["solana:devnet"],"recovery":"passkey"}') as ProviderProfile;
  const trading = tierOf(summarizeEmbeddedProviderMatrix(input({ plans: plansFor(loaded), tiers: [TRADING] })).tiers, "trading");
  assert.deepEqual(trading.pick, { plan: "privy", provider: "Privy", cents: 84_900 });
  assert.deepEqual(trading.rejectedCheaper.map((entry) => [entry.plan, entry.failures]), [
    ["paraFree", ["unknown-custody"]],
    ["paraStarter", ["unknown-custody"]],
  ]);
});

test("no eligible provider: every pick, delta and saving is empty", () => {
  // the profiles list mainnet only; a devnet pilot never inherits a mainnet chain
  const mainnetOnly = (profile: ProviderProfile): ProviderProfile => ({ ...profile, chains: ["solana:mainnet"] });
  const matrix = summarizeEmbeddedProviderMatrix(input({ plans: plansFor(mainnetOnly(PARA), mainnetOnly(PRIVY), mainnetOnly(TURNKEY)) }));
  assert.equal(matrix.fitChoice, null);
  assert.deepEqual(matrix.providers.map((entry) => [entry.eligible, entry.verdict]), [
    [false, "Para: rejected (no-solana)"],
    [false, "Privy: rejected (no-solana)"],
    [false, "Turnkey: rejected (no-solana)"],
  ]);
  for (const tier of matrix.tiers) {
    assert.equal(tier.pick, null, tier.label);
    assert.equal(tier.tieBreak, null, tier.label);
    assert.equal(tier.fitChoice, null, tier.label);
    assert.deepEqual(tier.rejectedCheaper, [], tier.label);
    assert.ok(tier.ranking.every((entry) => !entry.eligible && entry.deltaCents === null), tier.label);
  }
  assert.deepEqual(priceLine(tierOf(matrix.tiers, "trading")).map(([plan, cents]) => [plan, cents]), [
    ["paraFree", 0], ["paraStarter", 20_000], ["privy", 84_900], ["turnkeyPro", 3_009_775], ["turnkeyPayg", 5_999_750],
  ]);
});

test("a non-Solana chain rejects every provider as no-solana", () => {
  const matrix = summarizeEmbeddedProviderMatrix(input({ chain: "eip155:8453", tiers: [IDLE] }));
  assert.equal(matrix.chain, "eip155:8453");
  assert.equal(matrix.fitChoice, null);
  assert.ok(matrix.providers.every((entry) => entry.failures.join() === "no-solana"));
  assert.equal(tierOf(matrix.tiers, "idle").pick, null);
});

test("plan order and object identity do not change the matrix", () => {
  const forward = summarizeEmbeddedProviderMatrix(input());
  const reversed = summarizeEmbeddedProviderMatrix(input({ plans: plansFor().reverse() }));
  // equal records under one name are one provider, even with an extra chain listed
  const copies = plansFor().map((entry) => ({
    plan: entry.plan,
    provider: { ...entry.provider, chains: [...entry.provider.chains, "solana:mainnet"] },
  }));
  const rotated = [...copies.slice(2), ...copies.slice(0, 2)];
  assert.deepEqual(reversed, forward);
  assert.deepEqual(summarizeEmbeddedProviderMatrix(input({ plans: rotated })), forward);
});

test("deeply frozen input is read, not written", () => {
  const freezeProfile = (profile: ProviderProfile): ProviderProfile =>
    Object.freeze({ ...profile, chains: Object.freeze([...profile.chains]) }) as unknown as ProviderProfile;
  const plans = plansFor().map((entry) => Object.freeze({ plan: entry.plan, provider: freezeProfile(entry.provider) }));
  const tiers = [IDLE, TRADING].map((tier) => Object.freeze({ label: tier.label, usage: Object.freeze({ ...tier.usage }) }));
  const frozen = Object.freeze({ chain: CHAIN, plans: Object.freeze(plans), tiers: Object.freeze(tiers) }) as unknown as EmbeddedProviderMatrixInput;
  const before = structuredClone(frozen);
  const matrix = summarizeEmbeddedProviderMatrix(frozen);
  assert.deepEqual(frozen, before);
  assert.deepEqual(matrix.tiers.map((tier) => tier.pick?.plan), ["turnkeyPayg", "paraFree"]);
});

test("costs are exact cents up to 2^50 and refused beyond", () => {
  assert.equal(MAX_MATRIX_CENTS, 1_125_899_906_842_624);
  // 1e9 users, 1,000 signatures a day: 3e13 signatures, all plans below the bound
  const huge = { label: "huge", usage: { maus: 1e9, signaturesPerUserPerDay: 1_000 } };
  const accepted = tierOf(summarizeEmbeddedProviderMatrix(input({ tiers: [huge] })).tiers, "huge");
  assert.deepEqual(priceLine(accepted).at(-1), ["turnkeyPayg", 299_999_999_999_750, 299_999_999_999_750 - 5_999_992_800]);
  assert.equal(accepted.pick?.cents, 5_999_992_800, "paraFree: (1e9 - 1,200) x 0.06 USD");

  // ten times that puts both Turnkey plans past the exact range; the cheaper one is read first
  const beyond = { label: "beyond", usage: { maus: 1e10, signaturesPerUserPerDay: 1_000 } };
  assert.throws(() => summarizeEmbeddedProviderMatrix(input({ tiers: [beyond] })), (error: unknown) =>
    error instanceof RangeError && /monthly cost of turnkeyPro is not a whole number of cents/.test(error.message));
  const proOnly = input({ plans: [{ plan: "turnkeyPro", provider: TURNKEY }], tiers: [huge] });
  assert.equal(tierOf(summarizeEmbeddedProviderMatrix(proOnly).tiers, "huge").pick?.cents, 150_000_000_009_775);
  const perUserOnly = input({ plans: plansFor().filter((entry) => entry.provider === PARA), tiers: [beyond] });
  assert.equal(tierOf(summarizeEmbeddedProviderMatrix(perUserOnly).tiers, "beyond").pick?.cents, 59_999_992_800);
});

test("inherited and unknown plan names are refused by name", () => {
  // COST_TERMS is a plain object, so only its own keys are published plans
  for (const plan of ["toString", "constructor", "__proto__", "hasOwnProperty", "dynamic", "PRIVY", ""]) {
    assert.throws(
      () => summarizeEmbeddedProviderMatrix(input({ plans: [{ plan, provider: TURNKEY }] })),
      (error: unknown) => error instanceof RangeError && error.message === "no published terms for " + plan,
      plan,
    );
  }
  assert.throws(() => summarizeEmbeddedProviderMatrix(input({ plans: [{ plan: 7, provider: TURNKEY }] as unknown as EmbeddedPlanCandidate[] })), TypeError);
});

test("malformed plan lists and provider records fail closed", () => {
  const cases: Array<[string, Partial<EmbeddedProviderMatrixInput>, RegExp]> = [
    ["no plans", { plans: [] }, /at least one plan/],
    ["plans not an array", { plans: "privy" as unknown as EmbeddedPlanCandidate[] }, /at least one plan/],
    ["plan twice", { plans: [{ plan: "privy", provider: PRIVY }, { plan: "privy", provider: PRIVY }] }, /plan listed twice: privy/],
    ["null candidate", { plans: [null as unknown as EmbeddedPlanCandidate] }, /plan candidate object/],
    ["nameless provider", { plans: [{ plan: "privy", provider: { ...PRIVY, name: "" } }] }, /needs a provider profile with a name/],
    ["missing provider", { plans: [{ plan: "privy" } as unknown as EmbeddedPlanCandidate] }, /needs a provider profile with a name/],
    ["chain not a string", { chain: undefined as unknown as string }, /chain must be named/],
  ];
  for (const [name, overrides, pattern] of cases) {
    assert.throws(() => summarizeEmbeddedProviderMatrix(input(overrides)), pattern, name);
  }
  assert.throws(() => summarizeEmbeddedProviderMatrix(null as unknown as EmbeddedProviderMatrixInput), TypeError);
});

test("two records of one provider that assess differently are refused", () => {
  const custodialCopy = { ...TURNKEY, custody: "custodial" as const };
  const plans = [{ plan: "turnkeyPayg", provider: TURNKEY }, { plan: "turnkeyPro", provider: custodialCopy }];
  assert.throws(() => summarizeEmbeddedProviderMatrix(input({ plans })), /conflicting profiles for provider Turnkey/);
  const quieterCopy = { ...TURNKEY, policyEngine: false };
  const second = [{ plan: "turnkeyPayg", provider: TURNKEY }, { plan: "turnkeyPro", provider: quieterCopy }];
  assert.throws(() => summarizeEmbeddedProviderMatrix(input({ plans: second })), /conflicting profiles for provider Turnkey/);
});

test("malformed tiers and refused usage fail closed", () => {
  const usage = { maus: 10, signaturesPerUserPerDay: 1 };
  const cases: Array<[string, unknown, RegExp]> = [
    ["no tiers", [], /at least one usage tier/],
    ["empty label", [{ label: "", usage }], /non-empty label/],
    ["label twice", [{ label: "a", usage }, { label: "a", usage }], /usage tier listed twice: a/],
    ["null usage", [{ label: "a", usage: null }], /needs a usage object/],
    ["negative users", [{ label: "a", usage: { maus: -1, signaturesPerUserPerDay: 1 } }], /usage cannot be negative/],
    ["NaN rate", [{ label: "a", usage: { maus: 1, signaturesPerUserPerDay: Number.NaN } }], /expected finite usage/],
    ["zero days", [{ label: "a", usage: { ...usage, days: 0 } }], /positive observation duration/],
  ];
  for (const [name, tiers, pattern] of cases) {
    assert.throws(() => summarizeEmbeddedProviderMatrix(input({ tiers: tiers as EmbeddedUsageTier[] })), pattern, name);
  }
});
