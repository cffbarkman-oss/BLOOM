import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { evaluate, loadEligibilityMatrix, reviewRetention } from "../src/index.js";
import type { RetentionRule } from "../src/index.js";

// All identifiers, approvals, rows and clock values are fictitious. The digest
// is SHA-256 of "Synthetic fixture only, not legal advice and not an approval."
interface WireRow {
  service: string;
  country: string;
  ageTier: string;
  verificationLevel: string;
  disposition: string;
}

interface WireMatrix {
  schemaVersion: number;
  id: string;
  synthetic: boolean;
  generation: string;
  effectiveAt: string;
  expiresAt: string;
  sourceDocumentHash: string;
  approval: {
    approvedBy: string;
    documentHash: string;
    ownerApprovalRef: string;
  };
  rows: WireRow[];
}

function wire(): WireMatrix {
  return JSON.parse(readFileSync(
    new URL("../../test/fixtures/eligibility-matrix.synthetic.json", import.meta.url),
    "utf8",
  )) as WireMatrix;
}

const context = {
  synthetic: true,
  deployment: "synthetic",
  service: "synthetic-service-a",
  country: "synthetic-territory-a",
  ageTier: "synthetic-tier-a",
  verificationLevel: "synthetic-verification-a",
};

test("loads a fictional matrix with exact bigint wire integers and permits only its stated match", () => {
  const matrix = loadEligibilityMatrix(wire());
  assert.equal(matrix.generation, 4n);
  assert.equal(matrix.effectiveAt, 100n);
  assert.equal(matrix.expiresAt, 200n);
  const expected = {
    state: "allow",
    reason: "synthetic-match",
    synthetic: true,
    matrixId: matrix.id,
    generation: 4n,
    validUntil: 200n,
  };
  assert.deepEqual(evaluate(matrix, context, 100n), expected);
  assert.deepEqual(evaluate(matrix, context, 199n), expected);
});

test("an empty approved synthetic matrix supplies no eligibility coverage", () => {
  const matrix = loadEligibilityMatrix({ ...wire(), rows: [] });
  assert.deepEqual(evaluate(matrix, context, 150n), {
    state: "deny", reason: "unknown-service",
  });
});

test("unloaded or unapproved matrix never permits", () => {
  const approved = loadEligibilityMatrix(wire());
  const { approval: _unused, ...noApproval } = wire();
  for (const matrix of [undefined, null, {}, noApproval, wire(), structuredClone(approved)]) {
    assert.deepEqual(evaluate(matrix, context, 150n), {
      state: "deny", reason: "matrix-unapproved",
    });
  }
});

test("the loaded matrix owns a detached deeply frozen snapshot", () => {
  const input = wire();
  const matrix = loadEligibilityMatrix(input);
  input.rows[0].disposition = "deny";
  input.rows.length = 0;
  input.approval.documentHash = "";
  assert.ok(Object.isFrozen(matrix));
  assert.ok(Object.isFrozen(matrix.rows));
  assert.ok(Object.isFrozen(matrix.rows[0]));
  assert.ok(Object.isFrozen(matrix.approval));
  assert.equal(matrix.rows.length, 3);
  assert.equal(matrix.rows[0].disposition, "permit");
  assert.equal(evaluate(matrix, context, 150n).state, "allow");
});

test("matrix activation time is inclusive and expiry is exclusive", () => {
  const matrix = loadEligibilityMatrix(wire());
  assert.deepEqual(evaluate(matrix, context, 99n), {
    state: "deny", reason: "matrix-not-effective",
  });
  for (const now of [100n, 199n]) {
    assert.equal(evaluate(matrix, context, now).state, "allow");
  }
  for (const now of [200n, 201n]) {
    assert.deepEqual(evaluate(matrix, context, now), {
      state: "deny", reason: "matrix-expired",
    });
  }
});

test("unknown, malformed or non-bigint clock is unavailable, not zero", () => {
  const matrix = loadEligibilityMatrix(wire());
  for (const now of [undefined, null, "unknown", "150", 150, -1n, NaN, Infinity, {}]) {
    assert.deepEqual(evaluate(matrix, context, now), {
      state: "deny", reason: "clock-unavailable",
    });
  }
  assert.equal(evaluate(matrix, context, 150n).state, "allow");
});

test("large epoch seconds and generation remain exact through load and evaluation", () => {
  const input = wire();
  input.generation = "9007199254740993";
  input.effectiveAt = "9007199254740995";
  input.expiresAt = "9007199254740997";
  const matrix = loadEligibilityMatrix(input);
  assert.deepEqual(evaluate(matrix, context, 9007199254740996n), {
    state: "allow",
    reason: "synthetic-match",
    synthetic: true,
    matrixId: matrix.id,
    generation: 9007199254740993n,
    validUntil: 9007199254740997n,
  });
  assert.deepEqual(evaluate(matrix, context, 9007199254740997n), {
    state: "deny", reason: "matrix-expired",
  });
});

test("real deployment cannot consume a synthetic permit", () => {
  const matrix = loadEligibilityMatrix(wire());
  for (const deployment of ["mainnet", "devnet", "localnet", "litesvm"]) {
    assert.deepEqual(evaluate(matrix, { ...context, deployment }, 150n), {
      state: "deny", reason: "non-synthetic-context",
    });
  }
  assert.deepEqual(evaluate(matrix, { ...context, synthetic: false }, 150n), {
    state: "deny", reason: "non-synthetic-context",
  });
});

test("invalid context cannot fall through to any permissive row", () => {
  const matrix = loadEligibilityMatrix(wire());
  const { country: _unused, ...missingCountry } = context;
  for (const invalid of [null, [], {}, missingCountry,
    { ...context, ageTier: "" },
    { ...context, ageTier: 0 },
    { ...context, country: "unknown" },
    { ...context, service: "synthetic-service-a\n" },
    { ...context, unsupported: "synthetic-extra" },
  ]) {
    assert.deepEqual(evaluate(matrix, invalid, 150n), {
      state: "deny", reason: "context-invalid",
    });
  }
});

test("unknown service denies an otherwise matching matrix row", () => {
  assert.deepEqual(evaluate(loadEligibilityMatrix(wire()), {
    ...context, service: "synthetic-unlisted",
  }, 150n), { state: "deny", reason: "unknown-service" });
});

test("unknown country denies an otherwise matching matrix row", () => {
  assert.deepEqual(evaluate(loadEligibilityMatrix(wire()), {
    ...context, country: "synthetic-unlisted",
  }, 150n), { state: "deny", reason: "unknown-country" });
});

test("unknown ageTier denies an otherwise matching matrix row", () => {
  assert.deepEqual(evaluate(loadEligibilityMatrix(wire()), {
    ...context, ageTier: "synthetic-unlisted",
  }, 150n), { state: "deny", reason: "unknown-age" });
});

test("unknown verificationLevel denies an otherwise matching matrix row", () => {
  assert.deepEqual(evaluate(loadEligibilityMatrix(wire()), {
    ...context, verificationLevel: "synthetic-unlisted",
  }, 150n), { state: "deny", reason: "unknown-verification" });
});

test("known individual axes do not imply coverage of their combination", () => {
  assert.deepEqual(evaluate(loadEligibilityMatrix(wire()), {
    ...context, ageTier: "synthetic-tier-b",
  }, 150n), { state: "deny", reason: "scope-unlisted" });
});

test("explicit denial and unresolved manual review cannot permit", () => {
  const matrix = loadEligibilityMatrix(wire());
  assert.deepEqual(evaluate(matrix, {
    ...context, country: "synthetic-territory-b",
  }, 150n), { state: "deny", reason: "row-refused" });
  assert.deepEqual(evaluate(matrix, {
    ...context,
    service: "synthetic-service-b",
    ageTier: "synthetic-tier-b",
    verificationLevel: "synthetic-verification-b",
  }, 150n), { state: "deny", reason: "review-required" });
});

test("row order cannot change an exact-match decision", () => {
  const original = wire();
  const reordered = wire();
  reordered.rows.reverse();
  for (const sample of [context, { ...context, country: "synthetic-territory-b" }]) {
    assert.deepEqual(
      evaluate(loadEligibilityMatrix(original), sample, 150n),
      evaluate(loadEligibilityMatrix(reordered), sample, 150n),
    );
  }
});

test("loader rejects missing approval block, source binding or counsel/owner role metadata", () => {
  const input = wire();
  const { approval: _approval, ...noApproval } = input;
  const { ownerApprovalRef: _owner, ...noOwner } = input.approval;
  const { documentHash: _digest, ...noHash } = input.approval;
  const invalid = [
    noApproval,
    { ...input, approval: null },
    { ...input, approval: {} },
    { ...input, approval: noOwner },
    { ...input, approval: noHash },
    { ...input, approval: { ...input.approval, approvedBy: "operator" } },
    { ...input, approval: { ...input.approval, ownerApprovalRef: "" } },
    { ...input, approval: { ...input.approval, documentHash: "a".repeat(64) } },
    { ...input, sourceDocumentHash: "" },
    { ...input, sourceDocumentHash: "not-a-digest" },
    { ...input, sourceDocumentHash: input.sourceDocumentHash + "\n",
      approval: { ...input.approval, documentHash: input.sourceDocumentHash + "\n" } },
    { ...input, sourceDocumentHash: "0".repeat(64), approval: {
      ...input.approval, documentHash: "0".repeat(64),
    } },
  ];
  for (const candidate of invalid) assert.throws(() => loadEligibilityMatrix(candidate));
});

test("loader rejects invalid schema, scope tokens, extra fields and non-synthetic bundle", () => {
  const input = wire();
  const invalid = [
    null, [], "invalid", {},
    { ...input, schemaVersion: 2 },
    { ...input, synthetic: false },
    { ...input, synthetic: "true" },
    { ...input, id: "" },
    { ...input, extra: true },
    { ...input, rows: null },
    { ...input, rows: [null] },
    { ...input, rows: Array(1) },
    { ...input, rows: Object.assign([...input.rows], { extra: true }) },
    { ...input, rows: [{ ...input.rows[0], service: "*" }] },
    { ...input, rows: [{ ...input.rows[0], country: "" }] },
    { ...input, rows: [{ ...input.rows[0], ageTier: "unknown" }] },
    { ...input, rows: [{ ...input.rows[0], verificationLevel: 1 }] },
    { ...input, rows: [{ ...input.rows[0], disposition: "other" }] },
    { ...input, rows: [{ ...input.rows[0], extra: "synthetic-extra" }] },
  ];
  for (const candidate of invalid) assert.throws(() => loadEligibilityMatrix(candidate));
});

test("wire encoding requires canonical nonnegative decimal strings and ordered validity bounds", () => {
  const input = wire();
  for (const field of ["generation", "effectiveAt", "expiresAt"] as const) {
    for (const bad of ["", "-1", "+100", "0100", " 100", "100 ", "100\n", "1e2", "100.0", 100, 100n, null]) {
      assert.throws(() => loadEligibilityMatrix({ ...input, [field]: bad }));
    }
  }
  assert.throws(() => loadEligibilityMatrix({ ...input, expiresAt: input.effectiveAt }));
  assert.throws(() => loadEligibilityMatrix({ ...input, expiresAt: "99" }));
  assert.throws(() => loadEligibilityMatrix({ ...input, generation: "0" }));
});

test("duplicate and contradictory exact scopes are ambiguous and cannot load", () => {
  const input = wire();
  for (const disposition of ["permit", "deny", "review-required"]) {
    assert.throws(() => loadEligibilityMatrix({
      ...input, rows: [...input.rows, { ...input.rows[0], disposition }],
    }));
  }
});

test("schema accepts data records only, not inherited fields or accessors", () => {
  const input = wire();
  let accessed = false;
  const getter = () => { accessed = true; return input.approval; };
  const accessor = Object.defineProperty({ ...input }, "approval", { get: getter, enumerable: true });
  assert.throws(() => loadEligibilityMatrix(accessor));
  assert.throws(() => loadEligibilityMatrix(Object.create(input)));
  const source = Object.defineProperty({ ...context }, "service", {
    get: () => { accessed = true; return context.service; }, enumerable: true,
  });
  assert.deepEqual(evaluate(loadEligibilityMatrix(input), source, 150n), {
    state: "deny", reason: "context-invalid",
  });
  assert.equal(accessed, false);
});

test("retention review cannot authorize collection, indefinite retention or erasure", () => {
  const rule: RetentionRule = {
    dataClass: "case-material",
    purposeRef: "synthetic-purpose",
    jurisdictionPolicyRef: "synthetic-policy",
    lawfulBasisRef: "synthetic-basis",
    clockStart: "case-closed",
    durationSeconds: "unresolved",
    holdPolicyRef: "synthetic-hold",
    deletionMethodRef: "synthetic-method",
  };
  for (const supplied of [undefined, null, rule, { ...rule, durationSeconds: 123n }]) {
    assert.equal(reviewRetention(supplied), "review-required");
  }
});

// TODO(frontier: F14): Real approval provenance, monotonic generation/revocation,
// trusted time and complete independently approved scope/check coverage.
test.todo("real policy activation and independently qualified context fail closed until F14 is implemented");
test.todo("approved F14 retention basis, duration, holds, erasure and restore lifecycle");
