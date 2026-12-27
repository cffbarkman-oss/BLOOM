import assert from "node:assert/strict";
import { test } from "node:test";
import {
  REQUIREMENTS,
  assess,
  chooseProvider,
  describeFit,
  type Custody,
  type Failure,
  type ProviderProfile,
  type Recovery,
} from "../src/providers.js";

/*
 * Synthetic fit tables for providers.ts. Every record is invented and no vendor is contacted.
 *
 * cost-provider-selection-invariants.synthetic.test.ts sweeps the field mixes against a computed
 * oracle. The tables here are written out by hand and keyed by the exported unions, so a new
 * custody, recovery, failure or requirement stops the build until someone writes its verdict.
 */

const CHAIN = "solana:devnet";
// The two warning texts that assess() emits, copied by value.
const NO_POLICY = "no policy engine: " + "limits and allowlists cannot be enforced by the provider";
const MAILBOX = "email recovery makes the account " + "as strong as the mailbox";

/** Field values to lay over a passing record; untyped, as a record loaded from JSON would be. */
type Overrides = { [field in keyof ProviderProfile]?: unknown };

/** The best record there is: score 37, no failure, no warning. */
function profile(overrides: Overrides = {}): ProviderProfile {
  return {
    name: "Synthetic",
    custody: "self",
    exportable: true,
    policyEngine: true,
    chains: [CHAIN],
    recovery: "passkey",
    ...overrides,
  } as ProviderProfile;
}

/** The weakest record that still passes: score 12 with both warnings. */
const WEAKEST_PASS: Overrides = { custody: "mpc", policyEngine: false, recovery: "email" };

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((first, at) =>
    permutations([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [first, ...rest]));
}

/** What each custody and recovery pair fails on when every other field is good. */
const PAIR_FAILURES: Record<Custody, Record<Recovery, Failure[]>> = {
  self: { passkey: [], email: [], social: [], "seed-phrase": [], none: ["no-recovery"] },
  enclave: { passkey: [], email: [], social: [], "seed-phrase": [], none: ["no-recovery"] },
  mpc: { passkey: [], email: [], social: [], "seed-phrase": [], none: ["no-recovery"] },
  custodial: {
    passkey: ["custodial"],
    email: ["custodial"],
    social: ["custodial"],
    "seed-phrase": ["custodial"],
    none: ["custodial", "no-recovery"],
  },
};

/** The same pairs with export, chain and policy engine unmet too, in the order assess() reports. */
const PAIR_FAILURES_AT_WORST: Record<Custody, Record<"recoverable" | "none", Failure[]>> = {
  self: {
    recoverable: ["not-exportable", "no-solana", "unknown-policy-engine"],
    none: ["not-exportable", "no-solana", "no-recovery", "unknown-policy-engine"],
  },
  enclave: {
    recoverable: ["not-exportable", "no-solana", "unknown-policy-engine"],
    none: ["not-exportable", "no-solana", "no-recovery", "unknown-policy-engine"],
  },
  mpc: {
    recoverable: ["not-exportable", "no-solana", "unknown-policy-engine"],
    none: ["not-exportable", "no-solana", "no-recovery", "unknown-policy-engine"],
  },
  custodial: {
    recoverable: ["custodial", "not-exportable", "no-solana", "unknown-policy-engine"],
    none: ["custodial", "not-exportable", "no-solana", "no-recovery", "unknown-policy-engine"],
  },
};

/** Score with every other field good, and with nothing but the custody points left. */
const PAIR_SCORES: Record<Custody, { best: number; worst: number }> = {
  self: { best: 37, worst: 30 },
  enclave: { best: 27, worst: 20 },
  mpc: { best: 17, worst: 10 },
  custodial: { best: 7, worst: 0 },
};

/** The decision line after the provider name. Only email and no recovery change it. */
const PAIR_LINES: Record<Custody, Record<"recoverable" | "email" | "none", string>> = {
  self: {
    recoverable: ": acceptable (self, score 37)",
    email: ": acceptable (self, score 37) - " + MAILBOX,
    none: ": rejected (no-recovery)",
  },
  enclave: {
    recoverable: ": acceptable (enclave, score 27)",
    email: ": acceptable (enclave, score 27) - " + MAILBOX,
    none: ": rejected (no-recovery)",
  },
  mpc: {
    recoverable: ": acceptable (mpc, score 17)",
    email: ": acceptable (mpc, score 17) - " + MAILBOX,
    none: ": rejected (no-recovery)",
  },
  custodial: {
    recoverable: ": rejected (custodial)",
    email: ": rejected (custodial)",
    none: ": rejected (custodial, no-recovery)",
  },
};

const CUSTODIES = Object.keys(PAIR_FAILURES) as Custody[];
const RECOVERIES = Object.keys(PAIR_FAILURES.self) as Recovery[];

/** One field value per failure reason that causes that reason and no other. */
const WITNESSES: Record<Failure, Overrides> = {
  custodial: { custody: "custodial" },
  "unknown-custody": { custody: "hosted" },
  "not-exportable": { exportable: false },
  "unknown-export": { exportable: "true" },
  "no-solana": { chains: ["solana:testnet", "eip155:84532"] },
  "no-recovery": { recovery: "none" },
  "unknown-recovery": { recovery: "sms" },
  "unknown-policy-engine": { policyEngine: "yes" },
  // Reserved by the type only: assess() reports this case as a warning today.
  "no-policy-engine": { policyEngine: false },
};

test("each custody and recovery pair gets its written verdict", () => {
  let accepted = 0;
  for (const custody of CUSTODIES) {
    for (const recovery of RECOVERIES) {
      const label = custody + " with " + recovery;
      const failures = PAIR_FAILURES[custody][recovery];
      const mailbox = recovery === "email" ? [MAILBOX] : [];
      const good = profile({ custody, recovery });
      assert.deepEqual(
        assess(good, CHAIN),
        { ok: failures.length === 0, failures, warnings: mailbox, score: PAIR_SCORES[custody].best },
        label,
      );
      assert.equal(chooseProvider([good], CHAIN), failures.length === 0 ? good : null, label);

      const worst = profile({ custody, recovery, exportable: false, chains: [], policyEngine: undefined });
      assert.deepEqual(
        assess(worst, CHAIN),
        {
          ok: false,
          failures: PAIR_FAILURES_AT_WORST[custody][recovery === "none" ? "none" : "recoverable"],
          warnings: mailbox,
          score: PAIR_SCORES[custody].worst,
        },
        label + " at worst",
      );
      if (failures.length === 0) accepted += 1;
    }
  }
  assert.deepEqual([CUSTODIES.length, RECOVERIES.length, accepted], [4, 5, 12]);
});

test("every failure reason is caused alone by one bad field", () => {
  for (const [reason, bad] of Object.entries(WITNESSES) as Array<[Failure, Overrides]>) {
    // The reason must hold on the best record and on the weakest passing one.
    for (const base of [{}, WEAKEST_PASS]) {
      const label = reason + " over " + JSON.stringify(base);
      assert.equal(assess(profile(base), CHAIN).ok, true, label);
      const { ok, failures, warnings } = assess(profile({ ...base, ...bad }), CHAIN);
      if (reason === "no-policy-engine") {
        assert.deepEqual([ok, failures, warnings[0]], [true, [], NO_POLICY], label);
      } else {
        assert.deepEqual([ok, failures], [false, [reason]], label);
      }
    }
  }
});

test("each requirement has a written value and a profile it judges", () => {
  type Flag = keyof typeof REQUIREMENTS;
  const rules: Record<Flag, { value: boolean; unmet: Failure }> = {
    allowCustodial: { value: false, unmet: "custodial" },
    requireExport: { value: true, unmet: "not-exportable" },
    requireSolana: { value: true, unmet: "no-solana" },
    requireRecovery: { value: true, unmet: "no-recovery" },
    preferPolicyEngine: { value: true, unmet: "no-policy-engine" },
  };
  assert.deepEqual(Object.keys(REQUIREMENTS).sort(), Object.keys(rules).sort());
  for (const flag of Object.keys(rules) as Flag[]) {
    const { value, unmet } = rules[flag];
    assert.equal(REQUIREMENTS[flag], value, flag);
    const candidate = profile(WITNESSES[unmet]);
    // A requirement refuses the provider. A preference costs five points and warns.
    const refuses = flag !== "preferPolicyEngine";
    assert.equal(chooseProvider([candidate], CHAIN), refuses ? null : candidate, flag);
    assert.equal(assess(candidate, CHAIN).warnings.length, refuses ? 0 : 1, flag);
  }
  assert.equal(assess(profile(WITNESSES["no-policy-engine"]), CHAIN).score, 32);
});

test("a good value inside a list or box is still unknown", () => {
  // A one-item list and a boxed value read as the good value once coerced.
  // The last case looks like a list of chains but is a plain object.
  const cases: Array<[Overrides, Failure, number]> = [
    [{ custody: ["self"] }, "unknown-custody", 7],
    [{ custody: new String("self") }, "unknown-custody", 7],
    [{ exportable: [true] }, "unknown-export", 35],
    [{ exportable: new Boolean(true) }, "unknown-export", 35],
    [{ policyEngine: [true] }, "unknown-policy-engine", 32],
    [{ policyEngine: new Boolean(false) }, "unknown-policy-engine", 32],
    [{ recovery: ["passkey"] }, "unknown-recovery", 37],
    [{ recovery: new String("email") }, "unknown-recovery", 37],
    [{ chains: [[CHAIN]] }, "no-solana", 37],
    [{ chains: { 0: CHAIN, length: 1 } }, "no-solana", 37],
  ];
  for (const [wrapped, reason, score] of cases) {
    const candidate = profile(wrapped);
    const label = Object.keys(wrapped)[0] + " as " + reason;
    assert.deepEqual(assess(candidate, CHAIN), { ok: false, failures: [reason], warnings: [], score }, label);
    assert.equal(describeFit(candidate, CHAIN), "Synthetic: rejected (" + reason + ")", label);
    assert.equal(chooseProvider([candidate], CHAIN), null, label);
  }
  // The named chain must be plain text too, even when the record lists that very object.
  for (const named of [[CHAIN], new String(CHAIN)]) {
    const listing = profile({ chains: [named, CHAIN] });
    assert.deepEqual(assess(listing, named as string).failures, ["no-solana"]);
    assert.equal(chooseProvider([listing], named as string), null);
  }
});

test("editing one assessment never reaches the next one", () => {
  for (const candidate of [profile(WEAKEST_PASS), profile({ custody: "custodial", recovery: "none" })]) {
    const before = structuredClone(assess(candidate, CHAIN));
    const edited = assess(candidate, CHAIN);
    const other = assess(candidate, CHAIN);
    assert.notEqual(edited.failures, other.failures);
    assert.notEqual(edited.warnings, other.warnings);
    edited.ok = !edited.ok;
    edited.score = 1_000;
    edited.failures.push("custodial");
    edited.warnings.length = 0;
    assert.deepEqual(other, before);
    assert.deepEqual(assess(candidate, CHAIN), before);
  }
});

test("a pool of rejected providers yields nothing until one passes", () => {
  const rejected = (Object.keys(WITNESSES) as Failure[])
    .filter((reason) => reason !== "no-policy-engine")
    .map((reason) => profile({ name: "A-" + reason, ...WITNESSES[reason] }));
  assert.equal(rejected.length, 8);
  const passing = profile({ name: "Z-passing", ...WEAKEST_PASS });
  const passingScore = assess(passing, CHAIN).score;
  assert.equal(passingScore, 12);
  // Six of the eight outscore the passing record, and all eight sort before it by name.
  assert.equal(rejected.filter((entry) => assess(entry, CHAIN).score > passingScore).length, 6);

  // All 256 pools, from the empty one to the full one.
  for (let mask = 0; mask < 2 ** rejected.length; mask += 1) {
    const pool = rejected.filter((_, bit) => (mask & (1 << bit)) !== 0);
    assert.equal(chooseProvider(pool, CHAIN), null, "pool " + mask);
    for (let at = 0; at <= pool.length; at += 1) {
      const joined = [...pool.slice(0, at), passing, ...pool.slice(at)];
      assert.equal(chooseProvider(joined, CHAIN), passing, "pool " + mask + " with a pass at " + at);
    }
  }
});

test("the named chain decides the winner, whatever the list order", () => {
  const atlas = profile({ name: "Atlas", chains: ["solana:testnet"] });
  const birch = profile({ name: "Birch", custody: "enclave", chains: ["eip155:84532", CHAIN, "solana:testnet"] });
  const cedar = profile({
    name: "Cedar",
    custody: "enclave",
    policyEngine: false,
    // Listing a chain twice earns nothing extra.
    chains: ["solana:localnet", CHAIN, CHAIN],
  });
  const ember = profile({
    name: "Ember",
    custody: "mpc",
    chains: ["solana:localnet", CHAIN, "solana:testnet", "eip155:84532"],
  });
  // These two list every chain. One is custodial and one has no way back in.
  const everywhere = [CHAIN, "solana:testnet", "solana:localnet", "solana:private", "eip155:84532"];
  const dune = profile({ name: "Dune", custody: "custodial", chains: everywhere });
  const fjord = profile({ name: "Fjord", recovery: "none", chains: everywhere });

  const verdicts: Array<[chain: string, winner: ProviderProfile | null, passing: string[]]> = [
    [CHAIN, birch, ["Birch", "Cedar", "Ember"]],
    ["solana:testnet", atlas, ["Atlas", "Birch", "Ember"]],
    ["solana:localnet", cedar, ["Cedar", "Ember"]],
    // Only rejected providers list this cluster.
    ["solana:private", null, []],
    // Nobody lists this cluster.
    ["solana:unlisted", null, []],
    // Four providers list this one, but it is not Solana.
    ["eip155:84532", null, []],
  ];
  const records = [atlas, birch, cedar, dune, ember, fjord];
  const contents = structuredClone(records);
  for (const [chain, , passing] of verdicts) {
    const accepted = records.filter((entry) => describeFit(entry, chain).startsWith(entry.name + ": acceptable ("));
    assert.deepEqual(accepted.map((entry) => entry.name), passing, chain);
  }

  const orders = permutations(records);
  assert.equal(orders.length, 720);
  for (const order of orders) {
    // The chains alternate over one mutable list, so a remembered answer would show.
    const pool = [...order];
    for (const [chain, winner] of verdicts) assert.equal(chooseProvider(pool, chain), winner, chain);
    assert.ok(pool.length === order.length && pool.every((entry, at) => entry === order[at]), "the list was reordered");
  }
  assert.deepEqual(records, contents);
});

test("each decision line is the written one and matches the verdict", () => {
  for (const custody of CUSTODIES) {
    for (const recovery of RECOVERIES) {
      const label = custody + " with " + recovery;
      const candidate = profile({ custody, recovery });
      const line = describeFit(candidate, CHAIN);
      const written = PAIR_LINES[custody][recovery === "email" || recovery === "none" ? recovery : "recoverable"];
      assert.equal(line, "Synthetic" + written, label);
      const passes = assess(candidate, CHAIN).ok;
      assert.match(line, passes ? /^Synthetic: acceptable \(/ : /^Synthetic: rejected \(/, label);
      // The score is a ranking aid, so a rejected provider never shows one.
      assert.equal(line.includes("score"), passes, label);
      // Off its chain the same record is rejected, and that reason joins the others in order.
      const reasons = PAIR_FAILURES[custody][recovery];
      const offChain = [
        ...reasons.filter((reason) => reason === "custodial"),
        "no-solana",
        ...reasons.filter((reason) => reason === "no-recovery"),
      ];
      const rejection = "Synthetic: rejected (" + offChain.join(", ") + ")";
      assert.equal(describeFit(candidate, "solana:testnet"), rejection, label);
    }
  }
});

test("a name that imitates a verdict cannot change the verdict", () => {
  const flattering = "Vendor: acceptable (self, score 37)";
  const damning = "Vendor: rejected (custodial)";
  const bad = profile({ name: flattering, custody: "custodial" });
  const good = profile({ name: damning });
  assert.equal(describeFit(bad, CHAIN), flattering + ": rejected (custodial)");
  assert.equal(describeFit(good, CHAIN), damning + ": acceptable (self, score 37)");
  assert.equal(chooseProvider([bad, good], CHAIN), good);
  assert.equal(chooseProvider([bad], CHAIN), null);
});
