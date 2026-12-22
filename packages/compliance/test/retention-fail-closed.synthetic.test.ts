import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluate, loadEligibilityMatrix, reviewRetention } from "../src/index.js";
import type { DenialReason, EligibilityContext } from "../src/index.js";
import type { DataClass, RetentionRule } from "../src/retention.js";

// Fail-closed pins for retention review and eligibility. All data is fictitious.
const HASH = "ab".repeat(32);
const NOW = 150n;

const CONTEXT: EligibilityContext = {
  synthetic: true, deployment: "synthetic", service: "synthetic-service-a",
  country: "synthetic-territory-a", ageTier: "synthetic-tier-a",
  verificationLevel: "synthetic-verification-a",
};

function wire(disposition = "permit"): Record<string, unknown> {
  const { synthetic: _synthetic, deployment: _deployment, ...scope } = CONTEXT;
  return {
    schemaVersion: 1, id: "synthetic-matrix-pins", synthetic: true, generation: "1",
    effectiveAt: "100", expiresAt: "200", sourceDocumentHash: HASH,
    approval: { approvedBy: "counsel", documentHash: HASH, ownerApprovalRef: "synthetic-owner-ref" },
    rows: [{ ...scope, disposition }],
  };
}

const MATRIX = loadEligibilityMatrix(wire());
const ALLOW = {
  state: "allow", reason: "synthetic-match", synthetic: true,
  matrixId: "synthetic-matrix-pins", generation: 1n, validUntil: 200n,
} as const;

function denied(reason: DenialReason) {
  return { state: "deny", reason } as const;
}

// The Record types make a new data class or clock start fail compilation here.
const DATA_CLASSES = Object.keys({
  "policy-copy": true, decision: true, "screen-attestation": true, "identity-evidence": true,
  "geo-signal": true, "quote-review": true, "financial-reference": true, "public-evidence": true,
  "case-material": true, "access-log": true, backup: true,
} satisfies Record<DataClass, true>) as DataClass[];
const CLOCK_STARTS = Object.keys({
  collected: true, "case-closed": true, "relationship-ended": true,
  "settlement-finalized": true, "approved-trigger": true,
} satisfies Record<RetentionRule["clockStart"], true>) as RetentionRule["clockStart"][];

function rule(overrides: Partial<RetentionRule> = {}): RetentionRule {
  return {
    dataClass: "decision", purposeRef: "synthetic-purpose", jurisdictionPolicyRef: "synthetic-jurisdiction",
    lawfulBasisRef: "synthetic-basis", clockStart: "collected", durationSeconds: 1n,
    holdPolicyRef: "synthetic-hold", deletionMethodRef: "synthetic-deletion", ...overrides,
  };
}

/** A proxy that records and rejects every trap, so any inspection is visible. */
function trapped(target: object, touched: string[]): unknown {
  return new Proxy(target, new Proxy({}, {
    get: (_handler, trap) => () => {
      touched.push(String(trap));
      throw new Error("synthetic trap must not run");
    },
  }));
}

/** Every listed field is an enumerable accessor which throws when read. */
function throwingGetters(source: object, touched: string[]): object {
  const hostile = {};
  for (const key of Object.keys(source)) {
    Object.defineProperty(hostile, key, {
      enumerable: true,
      get: () => {
        touched.push(key);
        throw new Error("synthetic getter must not run");
      },
    });
  }
  return hostile;
}

function revoked(target: object): unknown {
  const { proxy, revoke } = Proxy.revocable(target, {});
  revoke();
  return proxy;
}

test("retention: missing and empty rules require review", () => {
  assert.equal(reviewRetention(), "review-required");
  assert.equal(reviewRetention(undefined), "review-required");
  assert.equal(reviewRetention(null), "review-required");
  for (const empty of [{}, [], Object.create(null), "", 0, false]) {
    assert.equal(reviewRetention(empty as unknown as RetentionRule), "review-required");
  }
});

test("retention: no well-formed rule yields keep, hold or erase", () => {
  let checked = 0;
  for (const dataClass of DATA_CLASSES) {
    for (const clockStart of CLOCK_STARTS) {
      for (const durationSeconds of ["unresolved", 0n, 1n, -1n, 1n << 128n] as const) {
        assert.equal(reviewRetention(rule({ dataClass, clockStart, durationSeconds })), "review-required");
        checked++;
      }
    }
  }
  assert.equal(checked, 11 * 5 * 5);
});

test("retention: hostile rules are never inspected and still require review", () => {
  const touched: string[] = [];
  const hostile: unknown[] = [
    trapped(rule(), touched), revoked(rule()), throwingGetters(rule(), touched),
    { ...rule(), approved: true, decision: "erase", state: "allow" },
    Object.create(rule()), () => "erase",
  ];
  for (const input of hostile) {
    assert.equal(reviewRetention(input as RetentionRule), "review-required");
  }
  assert.deepEqual(touched, []);
});

test("evaluate: a well-formed matrix, context and clock are the only allow control", () => {
  assert.deepEqual(evaluate(MATRIX, CONTEXT, NOW), ALLOW);
  const bare = Object.assign(Object.create(null) as object, CONTEXT);
  assert.deepEqual(evaluate(MATRIX, bare, NOW), ALLOW);
});

test("evaluate: missing, empty and hostile matrices are unapproved", () => {
  const touched: string[] = [];
  const hostile: unknown[] = [
    undefined, null, {}, [], "synthetic-matrix-pins", wire(), { ...MATRIX }, { ...MATRIX, extra: true },
    Object.create(MATRIX), structuredClone(MATRIX), new Proxy(MATRIX, {}), trapped(MATRIX, touched),
    revoked(MATRIX), throwingGetters(MATRIX, touched),
  ];
  for (const matrix of hostile) {
    assert.deepEqual(evaluate(matrix, CONTEXT, NOW), denied("matrix-unapproved"));
  }
  assert.deepEqual(touched, []);
});

test("evaluate: a loaded matrix with no rows covers nothing", () => {
  const empty = loadEligibilityMatrix({ ...wire(), rows: [] });
  assert.deepEqual(evaluate(empty, CONTEXT, NOW), denied("unknown-service"));
});

test("evaluate: hostile source input cannot become a loaded matrix", () => {
  const touched: string[] = [];
  const hostile: unknown[] = [
    undefined, null, {}, trapped(wire(), touched), revoked(wire()), throwingGetters(wire(), touched),
    { ...wire(), extra: true }, { ...wire(), rows: trapped([], touched) },
    { ...wire(), rows: [throwingGetters(CONTEXT, touched)] },
  ];
  for (const input of hostile) {
    assert.throws(() => loadEligibilityMatrix(input), { message: /^invalid synthetic matrix/ });
    assert.deepEqual(evaluate(input, CONTEXT, NOW), denied("matrix-unapproved"));
  }
  assert.deepEqual(touched, []);
});

test("evaluate: missing, empty and hostile contexts are invalid", () => {
  const touched: string[] = [];
  const hidden = Object.defineProperty({ ...CONTEXT }, "country", { enumerable: false });
  const hostile: unknown[] = [
    undefined, null, {}, [], [CONTEXT], "synthetic", 1, true, hidden,
    new Proxy({ ...CONTEXT }, {}), trapped({ ...CONTEXT }, touched), revoked({ ...CONTEXT }),
    throwingGetters(CONTEXT, touched), Object.create(CONTEXT),
    { ...CONTEXT, extra: true }, { ...CONTEXT, state: "allow" }, { ...CONTEXT, [Symbol("extra")]: true },
    Object.assign(new (class Context {})(), CONTEXT),
  ];
  for (const context of hostile) {
    assert.deepEqual(evaluate(MATRIX, context, NOW), denied("context-invalid"));
  }
  assert.deepEqual(touched, []);
});

test("evaluate: each absent or unusable context field denies", () => {
  const touched: string[] = [];
  for (const key of Object.keys(CONTEXT) as (keyof EligibilityContext)[]) {
    const { [key]: _removed, ...missing } = CONTEXT;
    assert.deepEqual(evaluate(MATRIX, missing, NOW), denied("context-invalid"), key);
    const reason = key === "synthetic" || key === "deployment" ? "non-synthetic-context" : "context-invalid";
    for (const value of [undefined, null, "", "*", "unknown", trapped({}, touched)]) {
      assert.deepEqual(evaluate(MATRIX, { ...CONTEXT, [key]: value }, NOW), denied(reason), key);
    }
    // Six keys again, but the required one is swapped for a stranger.
    assert.deepEqual(evaluate(MATRIX, { ...missing, extra: CONTEXT[key] }, NOW), denied("context-invalid"), key);
  }
  assert.deepEqual(touched, []);
});

test("evaluate: an inherited field cannot fill a gap in the context", () => {
  const { country, ...missing } = CONTEXT;
  Object.defineProperty(Object.prototype, "country", { configurable: true, value: country });
  try {
    assert.deepEqual(evaluate(MATRIX, missing, NOW), denied("context-invalid"));
    assert.deepEqual(evaluate(MATRIX, { ...missing, extra: true }, NOW), denied("context-invalid"));
  } finally {
    delete (Object.prototype as { country?: string }).country;
  }
});

test("evaluate: well-shaped but unknown scope values name the unknown axis", () => {
  const axes = [
    ["service", "unknown-service"], ["country", "unknown-country"],
    ["ageTier", "unknown-age"], ["verificationLevel", "unknown-verification"],
  ] as const;
  for (const [key, reason] of axes) {
    assert.deepEqual(evaluate(MATRIX, { ...CONTEXT, [key]: "synthetic-unlisted" }, NOW), denied(reason));
  }
});

test("evaluate: a missing or unknown clock is never read as a time", () => {
  const touched: string[] = [];
  const clocks: unknown[] = [
    undefined, null, "150", 150, NaN, -1n, Object(NOW), {}, [NOW],
    trapped({}, touched), { valueOf: () => { touched.push("valueOf"); return NOW; } },
  ];
  for (const now of clocks) {
    assert.deepEqual(evaluate(MATRIX, CONTEXT, now), denied("clock-unavailable"));
  }
  assert.deepEqual(touched, []);
});

test("evaluate: refused and review-required rows never allow", () => {
  for (const [disposition, reason] of [["deny", "row-refused"], ["review-required", "review-required"]] as const) {
    const matrix = loadEligibilityMatrix(wire(disposition));
    assert.deepEqual(evaluate(matrix, CONTEXT, NOW), denied(reason));
  }
});

test("evaluate: across every input mix only the full evidence allows", () => {
  const matrices = [MATRIX, undefined, null, wire(), loadEligibilityMatrix({ ...wire(), rows: [] })];
  const contexts = [CONTEXT, undefined, null, {}, { ...CONTEXT, extra: true }, new Proxy({ ...CONTEXT }, {})];
  const clocks = [NOW, undefined, null, 150, 99n, 200n];
  const allowed: [number, number, number][] = [];
  matrices.forEach((matrix, m) => contexts.forEach((context, c) => clocks.forEach((now, n) => {
    if (evaluate(matrix, context, now).state !== "deny") allowed.push([m, c, n]);
  })));
  assert.deepEqual(allowed, [[0, 0, 0]]);
});

// No input can reach the catch in evaluate, so an internal fault is injected.
test("evaluate: an internal fault denies and does not echo its message", () => {
  const original = Array.prototype.find;
  let faults = 0;
  let decision: unknown;
  Array.prototype.find = () => {
    faults++;
    throw new Error("synthetic internal fault");
  };
  try {
    decision = evaluate(MATRIX, CONTEXT, NOW);
  } finally {
    Array.prototype.find = original;
  }
  assert.equal(faults, 1);
  assert.deepEqual(decision, denied("context-invalid"));
});
