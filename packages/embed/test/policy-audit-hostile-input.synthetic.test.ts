import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EMBED_DEFAULT_MAX_LIFETIME_SECONDS,
  auditEmbedPolicy,
  signEmbed,
  verifyEmbed,
  type EmbedPolicyAudit,
} from "../src/index.js";

// Synthetic and offline: hostile and boundary policies for auditEmbedPolicy.
// Test-only placeholder, exactly 32 bytes of UTF-8; never a real credential.
const SECRET = "policy-hostile-test-secret-".padEnd(32, "x");
const NOW = 1_900_000_000;
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

// Untyped view: hostile configuration is exactly what the TypeScript signature would refuse.
const audit = auditEmbedPolicy as unknown as (policy: unknown, cap: unknown) => EmbedPolicyAudit;

const on = () => ({ enabled: true, origins: [] as string[] });
const off = () => ({ enabled: false, origins: [] as string[] });

/** A partners record in which every entry, whatever its name, is an ordinary own key. */
function partnersOf(entries: ReadonlyArray<readonly [string, unknown]>): Record<string, unknown> {
  return Object.fromEntries(entries);
}

/** A policy whose partners are all enabled. */
function policyOf(ids: readonly string[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { secret: SECRET, partners: partnersOf(ids.map((id) => [id, on()])), ...extra };
}

/** Verifies a correctly signed request that expires in `lifetime` seconds. */
function verifyLifetime(policy: unknown, partnerId: string, lifetime: number) {
  const request = { partnerId, mint: MINT, theme: "dark" as const, expiresAt: NOW + lifetime };
  return verifyEmbed({ ...request, signature: signEmbed(request, SECRET) }, policy, NOW);
}

/** Defines an own getter that records each run, and returns the reader of that count. */
function trap(target: object, key: string, result: unknown): () => number {
  let runs = 0;
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    get() {
      runs += 1;
      return result;
    },
  });
  return () => runs;
}

class PartnerClass {
  enabled = true;
  origins: string[] = [];
}

const MALFORMED_PARTNERS: ReadonlyArray<readonly [string, unknown]> = [
  ["undefined", undefined],
  ["null", null],
  ["true", true],
  ["string", "enabled"],
  ["number", 1],
  ["bigint", 1n],
  ["symbol", Symbol("enabled")],
  ["function", Object.assign(() => true, on())],
  ["array", [true]],
  ["array carrying the fields", Object.assign([], { enabled: true, origins: [] })],
  ["array under Object.prototype", Object.setPrototypeOf(Object.assign([], on()), Object.prototype)],
  ["map", new Map([["enabled", true]])],
  ["date carrying the fields", Object.assign(new Date(0), on())],
  ["class instance", new PartnerClass()],
  ["inherited fields", Object.create(on())],
  ["own fields under a custom prototype", Object.assign(Object.create({}), on())],
  ["empty record", {}],
  ["missing enabled", { origins: [] }],
  ["wrong-case key", { Enabled: true, origins: [] }],
  ["enabled undefined", { enabled: undefined, origins: [] }],
  ["enabled null", { enabled: null, origins: [] }],
  ["enabled 1", { enabled: 1, origins: [] }],
  ["enabled 0", { enabled: 0, origins: [] }],
  ["enabled string true", { enabled: "true", origins: [] }],
  ["enabled string false", { enabled: "false", origins: [] }],
  ["enabled boxed", { enabled: Object(true), origins: [] }],
  ["enabled array", { enabled: [true], origins: [] }],
];

test("each malformed partner shape is listed apart and fails the audit", () => {
  for (const [label, partner] of MALFORMED_PARTNERS) {
    const policy = { secret: SECRET, partners: { live: on(), contained: off(), hostile: partner } };
    assert.deepEqual(audit(policy, 3600), {
      totalPartners: 3,
      enabledPartnerIds: ["live"],
      disabledPartnerIds: ["contained"],
      malformedPartnerIds: ["hostile"],
      duplicatePartnerIds: [],
      effectiveTtlSeconds: 3600,
      maxAllowedTtlSeconds: 3600,
      ttlExceedsCap: false,
      verifierAcceptsPolicy: false,
      ok: false,
    }, label);
  }
});

test("null-prototype records are plain at every level", () => {
  const bare = (fields: object) => Object.assign(Object.create(null), fields);
  const policy = bare({
    secret: SECRET,
    partners: bare({ live: bare(on()), contained: bare(off()) }),
    maxLifetimeSeconds: 60,
  });
  const result = audit(policy, 60);
  assert.deepEqual(result.enabledPartnerIds, ["live"]);
  assert.deepEqual(result.disabledPartnerIds, ["contained"]);
  assert.deepEqual(result.malformedPartnerIds, []);
  assert.equal(result.effectiveTtlSeconds, 60);
  assert.equal(result.ok, true);
});

test("all four ID lists sort by code units, not locale", () => {
  // Integer-like keys enumerate numerically. An astral ID sorts below U+FB01 only by code unit.
  const sorted = ["10", "9", "Z", "_", "a", "\u00E9", "\u{1F600}", "\uFB01"];
  const scrambled = ["\uFB01", "a", "\u{1F600}", "9", "\u00E9", "_", "10", "Z"];
  assert.deepEqual([...scrambled].sort(), sorted);

  const entries = (prefix: string, value: () => unknown) =>
    scrambled.map((id) => [prefix + id, value()] as const);
  const expected = (prefix: string) => sorted.map((id) => prefix + id);
  const result = audit({
    secret: SECRET,
    partners: partnersOf([...entries("", on), ...entries("d:", off), ...entries("m:", () => null)]),
  }, 3600);
  assert.equal(result.totalPartners, 24);
  assert.deepEqual(result.enabledPartnerIds, sorted);
  assert.deepEqual(result.disabledPartnerIds, expected("d:"));
  assert.deepEqual(result.malformedPartnerIds, expected("m:"));
  assert.deepEqual(result.duplicatePartnerIds, []);

  // Fold groups interleave here, so sorting by folded form alone would give A, a, B, b.
  assert.deepEqual(audit(policyOf(["b", "a", "B", "A"]), 3600).duplicatePartnerIds, ["A", "B", "a", "b"]);
});

test("hidden entries are counted; inherited and symbol keys are not IDs", () => {
  const partners = partnersOf([["shown", on()]]);
  Object.defineProperty(partners, "hidden", { enumerable: false, value: on() });
  Object.defineProperty(partners, Symbol("ghost"), { enumerable: true, value: on() });
  const policy = { secret: SECRET, partners };
  const result = audit(policy, 3600);
  assert.equal(result.totalPartners, 2);
  assert.deepEqual(result.enabledPartnerIds, ["hidden", "shown"]);
  assert.equal(result.ok, true);
  // The hidden entry matters because the verifier really serves it.
  assert.deepEqual(verifyLifetime(policy, "hidden", 60), { ok: true });

  const inherited = audit({ secret: SECRET, partners: Object.create({ ghost: on() }) }, 3600);
  assert.equal(inherited.totalPartners, 0);
  assert.deepEqual(inherited.enabledPartnerIds, []);
  assert.equal(inherited.verifierAcceptsPolicy, false);
  assert.equal(inherited.ok, false);
});

test("polluted Object.prototype fields never stand in for own ones", () => {
  const pollution: Record<string, unknown> = { enabled: true, partners: { ghost: on() }, maxLifetimeSeconds: 1 };
  const prototype = Object.prototype as unknown as Record<string, unknown>;
  let noFlag: EmbedPolicyAudit;
  let noPartners: EmbedPolicyAudit;
  try {
    for (const key of Object.keys(pollution)) {
      Object.defineProperty(prototype, key, { configurable: true, enumerable: false, value: pollution[key] });
    }
    noFlag = audit({ secret: SECRET, partners: { p: { origins: [] } } }, 3600);
    noPartners = audit({ secret: SECRET }, 3600);
  } finally {
    for (const key of Object.keys(pollution)) delete prototype[key];
  }
  assert.equal(({} as Record<string, unknown>).enabled, undefined);
  assert.deepEqual(noFlag.enabledPartnerIds, []);
  assert.deepEqual(noFlag.malformedPartnerIds, ["p"]);
  assert.equal(noFlag.effectiveTtlSeconds, 3600);
  assert.equal(noFlag.ok, false);
  assert.equal(noPartners.totalPartners, 0);
  assert.equal(noPartners.ok, false);
});

// Each row holds spellings of one partner; no two rows share a folded form.
const LOOK_ALIKES: ReadonlyArray<readonly string[]> = [
  // Case; tab, NBSP, ideographic space and BOM; full-width and mathematical letters.
  ["acme", "ACME", "aCmE", " acme", "acme\t\n", "\u00A0acme\u3000", "\uFEFFacme",
    "\uFF41\uFF43\uFF4D\uFF45", "\uFF21\uFF23\uFF2D\uFF25", "\u{1D400}\u{1D402}\u{1D40C}\u{1D404}"],
  // Ligature.
  ["finance", "\uFB01nance", "FINANCE"],
  // Composed and decomposed accents; the unaccented spelling is a different partner.
  ["caf\u00E9", "cafe\u0301", "CAF\u00C9"],
  ["cafe"],
  // Superscript, circled and full-width digits.
  ["desk2", "desk\u00B2", "desk\u2461", "desk\uFF12"],
  // Script capital H has no lower case of its own, so NFKC must run before lower-casing.
  ["h", "\u210B"],
  // A spacing diaeresis becomes space plus mark, so NFKC must run before trimming.
  ["\u0308x", "\u00A8x"],
  // Near misses that stay separate partners.
  ["ac me"],
  ["ac  me"],
  ["ac-me"],
  ["ac_me"],
  ["acme2"],
];

test("every look-alike pair collides and every distinct pair does not", () => {
  const labelled = LOOK_ALIKES.flatMap((spellings, group) => spellings.map((id) => ({ id, group })));
  let colliding = 0;
  for (let i = 0; i < labelled.length; i++) {
    for (let j = i + 1; j < labelled.length; j++) {
      const [a, b] = [labelled[i], labelled[j]];
      const same = a.group === b.group;
      if (same) colliding += 1;
      const label = JSON.stringify([a.id, b.id]);
      const result = audit(policyOf([a.id, b.id]), 3600);
      assert.deepEqual(result.duplicatePartnerIds, same ? [a.id, b.id].sort() : [], label);
      assert.equal(result.verifierAcceptsPolicy, true, label);
      assert.equal(result.ok, !same, label);
    }
  }
  // 45 + 3 + 3 + 6 + 1 + 1 pairs inside the rows above.
  assert.equal(colliding, 59);
});

test("all members of all collision groups are reported in one audit", () => {
  const ids = LOOK_ALIKES.flat();
  const expected = LOOK_ALIKES.filter((spellings) => spellings.length > 1).flat().sort();
  for (const order of [ids, [...ids].reverse()]) {
    const result = audit(policyOf(order), 3600);
    assert.equal(result.totalPartners, 30);
    assert.deepEqual(result.duplicatePartnerIds, expected);
    assert.equal(result.ok, false);
  }
});

test("collisions span enabled, disabled and malformed entries", () => {
  const result = audit({
    secret: SECRET,
    partners: { rogue: off(), "Rogue ": on(), ROGUE: null, other: on() },
  }, 3600);
  assert.deepEqual(result.enabledPartnerIds, ["Rogue ", "other"]);
  assert.deepEqual(result.disabledPartnerIds, ["rogue"]);
  assert.deepEqual(result.malformedPartnerIds, ["ROGUE"]);
  assert.deepEqual(result.duplicatePartnerIds, ["ROGUE", "Rogue ", "rogue"]);
  assert.equal(result.ok, false);
});

test("blank partner IDs fail with or without a second blank one", () => {
  const single = audit(policyOf([" "]), 3600);
  assert.equal(single.totalPartners, 1);
  assert.deepEqual(single.duplicatePartnerIds, []);
  assert.equal(single.verifierAcceptsPolicy, false);
  assert.equal(single.ok, false);
  assert.deepEqual(audit(policyOf(["", " ", "\u3000"]), 3600).duplicatePartnerIds, ["", " ", "\u3000"]);
});

test("accessors are never run and read as missing", () => {
  type Hostile = { policy: Record<string, unknown>; runs: () => number };
  const cases: Record<string, { build: () => Hostile; expect: Partial<EmbedPolicyAudit> }> = {
    "policy.partners": {
      build: () => {
        const policy: Record<string, unknown> = { secret: SECRET };
        return { policy, runs: trap(policy, "partners", { p: on() }) };
      },
      expect: { totalPartners: 0, enabledPartnerIds: [], effectiveTtlSeconds: 3600 },
    },
    "policy.secret": {
      build: () => {
        const policy: Record<string, unknown> = { partners: { p: on() } };
        return { policy, runs: trap(policy, "secret", SECRET) };
      },
      expect: { totalPartners: 1, enabledPartnerIds: ["p"] },
    },
    "policy.maxLifetimeSeconds": {
      build: () => {
        const policy = policyOf(["p"]);
        return { policy, runs: trap(policy, "maxLifetimeSeconds", 60) };
      },
      // Not the default: a cap that exists but cannot be read must fail closed.
      expect: { enabledPartnerIds: ["p"], effectiveTtlSeconds: null, ttlExceedsCap: true },
    },
    "policy.maxLifetimeSeconds yielding undefined": {
      build: () => {
        const policy = policyOf(["p"]);
        return { policy, runs: trap(policy, "maxLifetimeSeconds", undefined) };
      },
      expect: { effectiveTtlSeconds: null, ttlExceedsCap: true },
    },
    "partners entry": {
      build: () => {
        const partners = partnersOf([["q", on()]]);
        const runs = trap(partners, "p", on());
        return { policy: { secret: SECRET, partners }, runs };
      },
      expect: { totalPartners: 2, enabledPartnerIds: ["q"], malformedPartnerIds: ["p"] },
    },
    "partner.enabled true": {
      build: () => {
        const partner = { origins: [] };
        const runs = trap(partner, "enabled", true);
        return { policy: { secret: SECRET, partners: { p: partner } }, runs };
      },
      expect: { enabledPartnerIds: [], malformedPartnerIds: ["p"] },
    },
    "partner.enabled false": {
      build: () => {
        const partner = { origins: [] };
        const runs = trap(partner, "enabled", false);
        return { policy: { secret: SECRET, partners: { p: partner } }, runs };
      },
      expect: { disabledPartnerIds: [], malformedPartnerIds: ["p"] },
    },
    "partner.origins": {
      build: () => {
        const partner = { enabled: true };
        const runs = trap(partner, "origins", []);
        return { policy: { secret: SECRET, partners: { p: partner } }, runs };
      },
      expect: { enabledPartnerIds: ["p"], malformedPartnerIds: [] },
    },
    "partner.origins[0]": {
      build: () => {
        const partner = on();
        const runs = trap(partner.origins, "0", "https://partner.example");
        return { policy: { secret: SECRET, partners: { p: partner } }, runs };
      },
      expect: { enabledPartnerIds: ["p"], malformedPartnerIds: [] },
    },
  };
  for (const [label, { build, expect }] of Object.entries(cases)) {
    const { policy, runs } = build();
    const result = audit(policy, 3600);
    assert.equal(runs(), 0, `${label}: getter ran`);
    for (const [field, value] of Object.entries(expect)) {
      assert.deepEqual(result[field as keyof EmbedPolicyAudit], value, `${label}: ${field}`);
    }
    assert.equal(result.verifierAcceptsPolicy, false, label);
    assert.equal(result.ok, false, label);
  }
});

test("setter-only fields read as missing without throwing", () => {
  const partner = { origins: [] };
  Object.defineProperty(partner, "enabled", { enumerable: true, set() { assert.fail("setter ran"); } });
  const policy: Record<string, unknown> = { secret: SECRET, partners: { p: partner } };
  Object.defineProperty(policy, "maxLifetimeSeconds", { enumerable: true, set() { assert.fail("setter ran"); } });
  const result = audit(policy, 3600);
  assert.deepEqual(result.malformedPartnerIds, ["p"]);
  assert.equal(result.effectiveTtlSeconds, null);
  assert.equal(result.ok, false);
});

test("the effective TTL is the lifetime the verifier enforces", () => {
  const readable: ReadonlyArray<readonly [Record<string, unknown>, number]> = [
    [{}, EMBED_DEFAULT_MAX_LIFETIME_SECONDS],
    [{ maxLifetimeSeconds: undefined }, EMBED_DEFAULT_MAX_LIFETIME_SECONDS],
    [{ maxLifetimeSeconds: 1 }, 1],
    [{ maxLifetimeSeconds: 3601 }, 3601],
    [{ maxLifetimeSeconds: 86_400 }, 86_400],
  ];
  for (const [extra, ttl] of readable) {
    const policy = policyOf(["p"], extra);
    assert.equal(audit(policy, ttl).effectiveTtlSeconds, ttl);
    assert.deepEqual(verifyLifetime(policy, "p", ttl), { ok: true });
    assert.deepEqual(verifyLifetime(policy, "p", ttl + 1), { ok: false, reason: "lifetime-too-long" });
  }
});

test("the TTL cap is inclusive across the safe integer range", () => {
  const max = Number.MAX_SAFE_INTEGER;
  const rows: ReadonlyArray<readonly [number, number, boolean]> = [
    [1, 1, false],
    [2, 1, true],
    [1, max, false],
    [3600, 3599, true],
    [3600, 3600, false],
    [3600, 3601, false],
    [max - 1, max, false],
    [max, max, false],
    [max, max - 1, true],
  ];
  for (const [ttl, cap, exceeds] of rows) {
    const result = audit(policyOf(["p"], { maxLifetimeSeconds: ttl }), cap);
    const label = `${ttl} against ${cap}`;
    assert.equal(result.effectiveTtlSeconds, ttl, label);
    assert.equal(result.maxAllowedTtlSeconds, cap, label);
    assert.equal(result.ttlExceedsCap, exceeds, label);
    assert.equal(result.ok, !exceeds, label);
  }
});

/** Values that are not a positive safe integer; none may be coerced. */
function badSeconds(onCoerce: () => number): ReadonlyArray<readonly [string, unknown]> {
  return [
    ["zero", 0],
    ["negative zero", -0],
    ["minus one", -1],
    ["fraction", 3599.5],
    ["smallest double", Number.MIN_VALUE],
    ["NaN", Number.NaN],
    ["infinity", Number.POSITIVE_INFINITY],
    ["negative infinity", Number.NEGATIVE_INFINITY],
    ["first unsafe integer", Number.MAX_SAFE_INTEGER + 1],
    ["largest double", Number.MAX_VALUE],
    ["null", null],
    ["true", true],
    ["numeric string", "3600"],
    ["bigint", 3600n],
    ["boxed number", Object(3600)],
    ["array", [3600]],
    ["coercible object", { valueOf: onCoerce, toString: onCoerce, [Symbol.toPrimitive]: onCoerce }],
  ];
}

test("an unreadable policy lifetime exceeds even the largest cap", () => {
  let coercions = 0;
  for (const [label, value] of badSeconds(() => (coercions += 1))) {
    const result = audit(policyOf(["p"], { maxLifetimeSeconds: value }), Number.MAX_SAFE_INTEGER);
    assert.equal(result.effectiveTtlSeconds, null, label);
    assert.equal(result.ttlExceedsCap, true, label);
    assert.equal(result.verifierAcceptsPolicy, false, label);
    assert.equal(result.ok, false, label);
  }
  assert.equal(coercions, 0);
});

test("an invalid operator cap throws one fixed RangeError for any policy", () => {
  let coercions = 0;
  const caps = [...badSeconds(() => (coercions += 1)), ["undefined", undefined] as const];
  for (const policy of [policyOf(["p"]), null]) {
    for (const [label, cap] of caps) {
      assert.throws(() => audit(policy, cap), {
        name: "RangeError",
        message: "maxAllowedTtlSeconds must be a positive safe integer of seconds",
      }, label);
    }
  }
  assert.equal(coercions, 0);
});

test("ok needs an accepted policy, no collision and a capped TTL", () => {
  let passes = 0;
  for (const accepted of [true, false]) {
    for (const collides of [true, false]) {
      for (const exceeds of [true, false]) {
        const policy = policyOf(collides ? ["p", "P"] : ["p", "q"], {
          secret: accepted ? SECRET : SECRET.slice(1),
          maxLifetimeSeconds: exceeds ? 901 : 900,
        });
        const result = audit(policy, 900);
        const label = JSON.stringify({ accepted, collides, exceeds });
        assert.equal(result.verifierAcceptsPolicy, accepted, label);
        assert.deepEqual(result.duplicatePartnerIds, collides ? ["P", "p"] : [], label);
        assert.equal(result.ttlExceedsCap, exceeds, label);
        assert.equal(result.ok, accepted && !collides && !exceeds, label);
        if (result.ok) passes += 1;
      }
    }
  }
  assert.equal(passes, 1);
});
