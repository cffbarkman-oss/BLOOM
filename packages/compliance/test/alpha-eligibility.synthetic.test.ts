import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  ALPHA_ADULT_AGE_TIER, ALPHA_ADULT_SELF_CONFIRMED, ALPHA_SERVICE, alphaEligibility,
} from "../src/alpha-eligibility.js";
import { evaluate } from "../src/evaluate.js";
import { loadEligibilityMatrix } from "../src/policy.js";

// All identifiers, approvals, rows and clock values are fictitious. The header
// fields come from the shared synthetic fixture. Each test supplies its own rows.
interface WireRow {
  service: string;
  country: string;
  ageTier: string;
  verificationLevel: string;
  disposition: string;
}

const TERRITORY_A = "synthetic-territory-a";
const TERRITORY_B = "synthetic-territory-b";
const MINOR_TIER = "synthetic-age-tier-minor";
const DOCUMENT_CHECK = "synthetic-verification-document-check";

function wire(entries: WireRow[]): Record<string, unknown> {
  const header = JSON.parse(readFileSync(
    new URL("../../test/fixtures/eligibility-matrix.synthetic.json", import.meta.url),
    "utf8",
  )) as Record<string, unknown>;
  return { ...header, rows: entries };
}

function alphaRow(country: string, disposition: string, overrides: Partial<WireRow> = {}): WireRow {
  return {
    service: ALPHA_SERVICE, country, ageTier: ALPHA_ADULT_AGE_TIER,
    verificationLevel: ALPHA_ADULT_SELF_CONFIRMED, disposition, ...overrides,
  };
}

function loaded(...entries: WireRow[]) {
  return loadEligibilityMatrix(wire(entries));
}

function person(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    synthetic: true, deployment: "synthetic", country: TERRITORY_A,
    ageTier: ALPHA_ADULT_AGE_TIER, adultConfirmed: true, ...overrides,
  };
}

function refused(reason: string) {
  return { state: "not-eligible-yet", reason };
}

test("T-W10 permit: only a permit row for the alpha scope admits", () => {
  const matrix = loaded(alphaRow(TERRITORY_A, "permit"));
  const expected = {
    state: "permit", reason: "synthetic-match", synthetic: true,
    matrixId: "synthetic-matrix-not-legal-advice", generation: 4n, validUntil: 200n,
  };
  for (const now of [100n, 150n, 199n]) {
    const decision = alphaEligibility(matrix, person(), now);
    assert.deepEqual(decision, expected);
    assert.ok(Object.isFrozen(decision));
  }
});

test("T-W10 deny and review-required rows both give not-eligible-yet", () => {
  const matrix = loaded(alphaRow(TERRITORY_A, "deny"), alphaRow(TERRITORY_B, "review-required"));
  assert.deepEqual(alphaEligibility(matrix, person(), 150n), refused("row-refused"));
  assert.deepEqual(alphaEligibility(matrix, person({ country: TERRITORY_B }), 150n), refused("review-required"));
});

test("T-W10 missing matrix: absent, unloaded, copied or unapproved input never permits", () => {
  const approved = loaded(alphaRow(TERRITORY_A, "permit"));
  const { approval: _unused, ...unapproved } = wire([alphaRow(TERRITORY_A, "permit")]);
  for (const matrix of [undefined, null, {}, unapproved, wire([alphaRow(TERRITORY_A, "permit")]),
    structuredClone(approved), { ...approved }]) {
    assert.deepEqual(alphaEligibility(matrix, person(), 150n), refused("matrix-unapproved"));
  }
});

test("a loaded matrix without an alpha row gives no coverage", () => {
  assert.deepEqual(alphaEligibility(loaded(), person(), 150n), refused("unknown-service"));
  const otherService = loaded(alphaRow(TERRITORY_A, "permit", { service: "synthetic-service-other" }));
  assert.deepEqual(alphaEligibility(otherService, person(), 150n), refused("unknown-service"));
});

test("unknown country: a territory missing from the matrix is never eligible", () => {
  const matrix = loaded(alphaRow(TERRITORY_A, "permit"));
  assert.deepEqual(alphaEligibility(matrix, person({ country: "synthetic-territory-z" }), 150n),
    refused("unknown-country"));
  // Real region codes are never inputs to the synthetic evaluator.
  for (const country of ["SE", "se", "US", "", " synthetic-territory-a", "synthetic-territory-a "]) {
    assert.deepEqual(alphaEligibility(matrix, person({ country }), 150n), refused("context-invalid"));
  }
});

test("unknown age tier: every non-adult tier is refused before the matrix", () => {
  // The matrix (wrongly) permits a minor tier; adults only still holds.
  const matrix = loaded(
    alphaRow(TERRITORY_A, "permit"),
    alphaRow(TERRITORY_A, "permit", { ageTier: MINOR_TIER }),
    alphaRow(TERRITORY_A, "permit", { ageTier: "synthetic-age-tier-unlisted" }),
  );
  for (const ageTier of [MINOR_TIER, "synthetic-age-tier-unlisted", "synthetic-age-tier-adult-", "adult", "18+", ""]) {
    assert.deepEqual(alphaEligibility(matrix, person({ ageTier }), 150n), refused("age-tier-not-adult"));
  }
});

test("an adult tier the matrix does not list is unknown-age", () => {
  const matrix = loaded(alphaRow(TERRITORY_A, "permit", { ageTier: MINOR_TIER }));
  assert.deepEqual(alphaEligibility(matrix, person(), 150n), refused("unknown-age"));
});

test("without an adult confirmation nobody is eligible, whatever the matrix says", () => {
  const matrix = loaded(alphaRow(TERRITORY_A, "permit"));
  assert.deepEqual(alphaEligibility(matrix, person({ adultConfirmed: false }), 150n),
    refused("adult-not-confirmed"));
  assert.deepEqual(alphaEligibility(matrix, person({ adultConfirmed: false, ageTier: MINOR_TIER }), 150n),
    refused("adult-not-confirmed"));
});

test("QW-4 proposal: counsel must list self-confirmation for the region", () => {
  // Only a document check is listed for territory A, so self-confirmation is unknown there.
  const documentOnly = loaded(alphaRow(TERRITORY_A, "permit", { verificationLevel: DOCUMENT_CHECK }));
  assert.deepEqual(alphaEligibility(documentOnly, person(), 150n), refused("unknown-verification"));
  // Self-confirmation is accepted in territory B, but it is not listed for territory A.
  const mixed = loaded(
    alphaRow(TERRITORY_A, "permit", { verificationLevel: DOCUMENT_CHECK }),
    alphaRow(TERRITORY_B, "permit"),
  );
  assert.deepEqual(alphaEligibility(mixed, person(), 150n), refused("scope-unlisted"));
  assert.equal(alphaEligibility(mixed, person({ country: TERRITORY_B }), 150n).state, "permit");
});

test("a non-synthetic context is refused by the inherited evaluate fence", () => {
  const matrix = loaded(alphaRow(TERRITORY_A, "permit"));
  for (const overrides of [
    { synthetic: false }, { synthetic: "true" }, { synthetic: 1 }, { deployment: "production" },
    { deployment: "devnet" }, { deployment: "synthetic ", synthetic: true },
  ]) {
    assert.deepEqual(alphaEligibility(matrix, person(overrides), 150n), refused("non-synthetic-context"));
  }
});

test("malformed input is refused without reading past its own data fields", () => {
  const matrix = loaded(alphaRow(TERRITORY_A, "permit"));
  const { adultConfirmed: _confirmed, ...missing } = person();
  let reads = 0;
  const accessor = person();
  Object.defineProperty(accessor, "adultConfirmed", { enumerable: true, get: () => { reads++; return true; } });
  const inherited = Object.assign(Object.create({ adultConfirmed: true }) as object, missing);
  class Person { synthetic = true; deployment = "synthetic"; country = TERRITORY_A;
    ageTier = ALPHA_ADULT_AGE_TIER; adultConfirmed = true; }
  const cases: unknown[] = [
    undefined, null, "permit", 1, [], [person()], missing, inherited, accessor, new Person(),
    new Proxy(person(), {}),
    person({ adultConfirmed: "true" }), person({ adultConfirmed: 1 }), person({ adultConfirmed: null }),
    person({ country: 7 }), person({ ageTier: undefined }),
    // A caller cannot choose the service or the verification level.
    person({ service: "synthetic-service-other" }), person({ verificationLevel: DOCUMENT_CHECK }),
  ];
  for (const input of cases) {
    assert.deepEqual(alphaEligibility(matrix, input, 150n), refused("input-invalid"));
  }
  assert.equal(reads, 0);
});

test("the matrix clock window and clock input are inherited from evaluate", () => {
  const matrix = loaded(alphaRow(TERRITORY_A, "permit"));
  assert.deepEqual(alphaEligibility(matrix, person(), 99n), refused("matrix-not-effective"));
  assert.deepEqual(alphaEligibility(matrix, person(), 200n), refused("matrix-expired"));
  for (const now of [150, -1n, "150", undefined, null]) {
    assert.deepEqual(alphaEligibility(matrix, person(), now), refused("clock-unavailable"));
  }
});

test("region outcomes come only from the matrix, never from a list in the code", () => {
  const territories = ["synthetic-territory-q", "synthetic-territory-r7", "synthetic-territory-north-1"];
  for (const country of territories) {
    const permitting = loaded(alphaRow(country, "permit"));
    const refusing = loaded(alphaRow(country, "deny"));
    assert.equal(alphaEligibility(permitting, person({ country }), 150n).state, "permit");
    assert.deepEqual(alphaEligibility(refusing, person({ country }), 150n), refused("row-refused"));
  }
  const source = readFileSync(new URL("../../src/alpha-eligibility.ts", import.meta.url), "utf8");
  assert.equal(/territory/i.test(source), false);
  // Fixed references: the three scope constants and the permit reason.
  assert.deepEqual([...source.matchAll(/"synthetic-[a-z0-9-]+"/g)].map(match => match[0]).sort(), [
    JSON.stringify(ALPHA_ADULT_AGE_TIER), JSON.stringify(ALPHA_SERVICE), JSON.stringify(ALPHA_ADULT_SELF_CONFIRMED),
    JSON.stringify("synthetic-match"),
  ].sort());
});

test("permit holds exactly when adult checks pass and evaluate allows the fixed alpha scope", () => {
  const matrices: unknown[] = [
    undefined,
    loaded(alphaRow(TERRITORY_A, "permit"), alphaRow(TERRITORY_B, "deny")),
    loaded(alphaRow(TERRITORY_A, "review-required"), alphaRow(TERRITORY_B, "permit"),
      alphaRow(TERRITORY_A, "permit", { ageTier: MINOR_TIER })),
  ];
  let permits = 0;
  for (const matrix of matrices) {
    for (const country of [TERRITORY_A, TERRITORY_B, "synthetic-territory-z"]) {
      for (const ageTier of [ALPHA_ADULT_AGE_TIER, MINOR_TIER]) {
        for (const adultConfirmed of [true, false]) {
          for (const now of [99n, 150n, 200n]) {
            const input = person({ country, ageTier, adultConfirmed });
            const before = structuredClone(input);
            const decision = alphaEligibility(matrix, input, now);
            assert.deepEqual(input, before);
            const inner = evaluate(matrix, {
              synthetic: true, deployment: "synthetic", service: ALPHA_SERVICE, country, ageTier,
              verificationLevel: ALPHA_ADULT_SELF_CONFIRMED,
            }, now);
            const expected = adultConfirmed && ageTier === ALPHA_ADULT_AGE_TIER && inner.state === "allow";
            assert.equal(decision.state, expected ? "permit" : "not-eligible-yet");
            if (expected) permits++;
          }
        }
      }
    }
  }
  // Territory A in matrix 1 and territory B in matrix 2, each at the one in-window instant.
  assert.equal(permits, 2);
});
