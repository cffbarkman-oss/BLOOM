import { test } from "node:test";
import assert from "node:assert/strict";
import { createDisclosure, DisclosureValidationError, validateDisclosure } from "../src/index.js";
import { syntheticQuote } from "./fixtures/quote.synthetic.js";

type Dict = Record<string, unknown>;
function candidate(): Dict {
  return syntheticQuote() as unknown as Dict;
}

/** Enumerate each present object field, including required fields inside arrays. */
function fields(value: unknown, prefix = ""): string[] {
  if (value === null || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap((item, index) => fields(item, prefix + "." + index));
  return Object.entries(value).flatMap(([key, item]) => {
    const path = prefix ? prefix + "." + key : key;
    return [path, ...fields(item, path)];
  });
}

function location(object: Dict, path: string): { parent: Dict; key: string } {
  const parts = path.split(".");
  const key = parts.pop()!;
  const parent = parts.reduce((node, part) => node[part] as Dict, object);
  return { parent, key };
}

function assertMissing(paths: readonly string[]): void {
  assert.ok(paths.length > 0);
  for (const path of paths) {
    const data = candidate();
    const { parent, key } = location(data, path);
    delete parent[key];
    assert.ok(validateDisclosure(data).some(issue => issue.path === path && issue.message === "required field"), path);
    assert.throws(() => createDisclosure(data), DisclosureValidationError, path);
  }
}

function requiredPaths(): string[] {
  // Preview itself may be omitted; if supplied, all its component fields are required.
  return fields(candidate()).filter(path => path !== "orderEntryPreview");
}

test("complete creation disclosure constructs a detached immutable snapshot", () => {
  const data = candidate();
  assert.deepEqual(validateDisclosure(data), []);
  const reviewed = createDisclosure(data);
  assert.deepEqual(reviewed, data);
  assert.notEqual(reviewed, data);
  assert.ok(Object.isFrozen(reviewed));
  assert.ok(Object.isFrozen(reviewed.asset));
  assert.ok(Object.isFrozen(reviewed.totalPotentialDebit));
  assert.ok(Object.isFrozen(reviewed.totalPotentialDebit[0].asset));
  data.recipient = "different-synthetic-recipient";
  assert.equal(reviewed.recipient, "synthetic-recipient");
});

test("every required top-level creation field is independently missing-tested", () => {
  assertMissing(requiredPaths().filter(path => !path.includes(".")));
});

test("every asset, route, expiry, receipt and debit nested field is independently missing-tested", () => {
  assertMissing(requiredPaths().filter(path => /^(asset|route|expiry|minimumReceipt|totalPotentialDebit)\./.test(path)));
});

test("every waterfall category, nested amount and exact fraction is independently missing-tested", () => {
  assertMissing(requiredPaths().filter(path => path.startsWith("waterfall.")));
});

test("every cost split and nested cost amount is independently missing-tested", () => {
  assertMissing(requiredPaths().filter(path => path.startsWith("costs.")));
});

test("every creation-specific gas, reserve, minimum and aggregate retry subfield is independently missing-tested", () => {
  assertMissing(requiredPaths().filter(path => /^(gas|reserve|minimums|aggregateRetryBound)\./.test(path)));
});

test("every supplied order-entry preview subfield is independently missing-tested", () => {
  assertMissing(requiredPaths().filter(path => path.startsWith("orderEntryPreview.")));
});

test("null in every required field is malformed and prevents construction", () => {
  for (const path of requiredPaths()) {
    const data = candidate();
    const { parent, key } = location(data, path);
    parent[key] = null;
    assert.ok(validateDisclosure(data).some(issue => issue.path === path), path);
    assert.throws(() => createDisclosure(data), DisclosureValidationError, path);
  }
});

test("reports all missing fields together instead of stopping at the first", () => {
  const data = candidate();
  delete data.recipient;
  delete data.costs;
  delete data.cancellationConditions;
  assert.deepEqual(validateDisclosure(data).map(issue => issue.path).sort(),
    ["cancellationConditions", "costs", "recipient"]);
});

test("non-creation disclosure need not supply creation-only fields", () => {
  const data = candidate();
  data.action = "buy";
  for (const field of ["payer", "gas", "reserve", "minimums", "aggregateRetryBound", "orderEntryPreview"]) {
    delete data[field];
  }
  assert.deepEqual(validateDisclosure(data), []);
  assert.equal(createDisclosure(data).action, "buy");
  data.gas = null;
  assert.deepEqual(validateDisclosure(data).map(issue => issue.path), ["gas"]);
});

test("explicit unknown fee, cost and freshness values are not silently replaced with zero", () => {
  const data = candidate();
  const waterfall = data.waterfall as Dict;
  for (const key of Object.keys(waterfall)) waterfall[key] = "unknown";
  data.costs = { actualCost: "unknown", potentialCost: "unknown", recoverableReserve: "unknown" };
  data.gas = "unknown";
  data.orderEntryPreview = "unknown";
  (data.expiry as Dict).freshness = "unknown";
  assert.deepEqual(validateDisclosure(data), []);
  assert.deepEqual(createDisclosure(data), data);
});

test("curve creation describes graduation funding as buyer-funded over time", () => {
  const data = candidate();
  const reserve = data.reserve as Dict;
  reserve.graduationFunding = "unknown";
  assert.deepEqual(validateDisclosure(data).map(issue => issue.path), ["reserve.graduationFunding"]);
  reserve.graduationFunding = "creator-upfront";
  assert.throws(() => createDisclosure(data), DisclosureValidationError);
  (data.route as Dict).kind = "directPool";
  reserve.graduationFunding = "not-applicable";
  assert.deepEqual(validateDisclosure(data), []);
});

test("structural validator never compares monetary amounts, expiry or attempt limits", () => {
  const data = candidate();
  (data.minimumReceipt as Dict).units = -1n;
  (data.expiry as Dict).expiresAt = 0;
  (data.aggregateRetryBound as Dict).maxAttempts = 0;
  const fee = (data.waterfall as Dict).service as Dict;
  (fee.exactUnits as Dict).denominator = 0n;
  assert.deepEqual(validateDisclosure(data), []);
});

test("malformed scalars, blank text, invalid actions and empty debit arrays fail structurally", () => {
  const cases: readonly [string, unknown][] = [
    ["recipient", "   "], ["action", "bad-action"], ["asset.decimals", 1.5],
    ["asset.decimals", -1], ["asset.decimals", Number.MAX_SAFE_INTEGER + 1],
    ["minimumReceipt.units", "101"], ["minimumReceipt.units", 101],
    ["totalPotentialDebit", []], ["aggregateRetryBound.totalPotentialDebit", []],
    ["expiry.expiresAt", NaN], ["aggregateRetryBound.maxAttempts", 1.5],
    ["waterfall.service", undefined], ["costs.actualCost", false],
    ["route.kind", ""], ["cancellationConditions", ""], ["recoveryConditions", "  "],
  ];
  for (const [path, value] of cases) {
    const data = candidate();
    const { parent, key } = location(data, path);
    parent[key] = value;
    assert.ok(validateDisclosure(data).some(issue => issue.path === path), path);
  }
});

test("no inherited fields, accessors, sparse arrays, or unexpected fields satisfy completeness", () => {
  assert.deepEqual(validateDisclosure(null).map(issue => issue.path), ["$"]);
  assert.deepEqual(validateDisclosure(Object.create(candidate())).map(issue => issue.path), ["$"]);
  const data = candidate();
  Object.defineProperty(data, "recipient", { get() { throw new Error("must not invoke getter"); }, enumerable: true });
  assert.deepEqual(validateDisclosure(data).map(issue => issue.path), ["recipient"]);
  const sparse = candidate();
  delete (sparse.totalPotentialDebit as unknown[])[0];
  assert.ok(validateDisclosure(sparse).some(issue => issue.path === "totalPotentialDebit.0"));
  const extra = candidate();
  extra.unreviewed = true;
  assert.ok(validateDisclosure(extra).some(issue => issue.path === "unreviewed"));
});

test("every action and route requires the whole waterfall, with creation-only requirements conditional on action", () => {
  const creationFields = ["payer", "gas", "reserve", "minimums", "aggregateRetryBound"];
  for (const action of ["create", "buy", "sell", "swap", "transfer", "claim", "bridge"]) {
    for (const kind of ["curve", "directPool", "venue", "bridge", "other"]) {
      const data = candidate();
      const label = `${action}/${kind}`;
      data.action = action;
      (data.route as Dict).kind = kind;
      (data.reserve as Dict).graduationFunding = action === "create" && kind === "curve"
        ? "buyers-over-time" : "not-applicable";
      assert.deepEqual(validateDisclosure(data), [], label);

      const waterfall = data.waterfall as Dict;
      delete waterfall.financing;
      for (const field of creationFields) delete data[field];
      const expected = ["waterfall.financing", ...(action === "create" ? creationFields : [])].sort();
      assert.deepEqual(validateDisclosure(data).map(issue => issue.path).sort(), expected, label);
      assert.throws(() => createDisclosure(data), DisclosureValidationError, label);
    }
  }
});

test("known zero, empty lists and unknown fractional witnesses remain distinct from missing evidence", () => {
  const data = candidate();
  const fee = (data.waterfall as Dict).service as Dict;
  (fee.amount as Dict).units = 0n;
  fee.exactUnits = "unknown";
  data.costs = { actualCost: [], potentialCost: "unknown", recoverableReserve: [] };
  data.gas = [];
  data.minimums = [];
  (data.reserve as Dict).recoverable = "unknown";
  assert.deepEqual(validateDisclosure(data), []);
  const reviewed = createDisclosure(data);
  assert.deepEqual(reviewed, data);
  assert.deepEqual(reviewed.costs, { actualCost: [], potentialCost: "unknown", recoverableReserve: [] });
  assert.deepEqual(reviewed.gas, []);
  assert.deepEqual(reviewed.minimums, []);
  assert.deepEqual(reviewed.waterfall.service, fee);

  delete fee.exactUnits;
  delete (data.costs as Dict).actualCost;
  assert.deepEqual(validateDisclosure(data).map(issue => issue.path),
    ["waterfall.service.exactUnits", "costs.actualCost"]);
  assert.throws(() => createDisclosure(data), DisclosureValidationError);
});

function scalarPaths(type: "number" | "bigint"): string[] {
  const data = candidate();
  return requiredPaths().filter(path => {
    const { parent, key } = location(data, path);
    return typeof parent[key] === type;
  });
}

test("all numeric shape fields admit safe integer boundaries and reject non-integer or coerced values", () => {
  const paths = scalarPaths("number");
  for (const expected of ["asset.decimals", "expiry.expiresAt", "expiry.freshness.quotedAt",
    "orderEntryPreview.slippageBps", "aggregateRetryBound.maxAttempts"]) {
    assert.ok(paths.includes(expected), expected);
  }
  for (const path of paths) {
    const data = candidate();
    const { parent, key } = location(data, path);
    for (const value of [0, 1, Number.MAX_SAFE_INTEGER]) {
      parent[key] = value;
      assert.deepEqual(validateDisclosure(data), [], `${path}: ${value}`);
      const snapshot = location(createDisclosure(data) as unknown as Dict, path);
      assert.equal(snapshot.parent[snapshot.key], value);
    }
    for (const value of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Infinity, -Infinity, NaN, "1", 1n, true]) {
      parent[key] = value;
      assert.deepEqual(validateDisclosure(data).map(issue => issue.path), [path], `${path}: ${value}`);
    }
  }
});

test("all bigint fields preserve exact signed base units and fractions across bounded generated cases", () => {
  const paths = scalarPaths("bigint");
  for (const expected of ["minimumReceipt.units", "waterfall.service.exactUnits.numerator",
    "waterfall.service.exactUnits.denominator", "expiry.freshness.lastValidBlockHeight",
    "totalPotentialDebit.1.units", "orderEntryPreview.expectedOut", "aggregateRetryBound.totalPotentialDebit.0.units"]) {
    assert.ok(paths.includes(expected), expected);
  }
  // Powers of two and nearby values (including above Number.MAX_SAFE_INTEGER).
  // Use distinct amounts in neighboring fields to expose accidental field substitution.
  for (const bits of [0n, 8n, 32n, 53n, 54n, 64n, 128n, 256n]) {
    for (const sign of [-1n, 1n]) {
      const data = candidate();
      const values = paths.map((path, index) => {
        const { parent, key } = location(data, path);
        const value = sign * ((1n << bits) + BigInt(index) - 1n);
        parent[key] = value;
        return value;
      });
      assert.deepEqual(validateDisclosure(data), []);
      const reviewed = createDisclosure(data);
      for (const [index, path] of paths.entries()) {
        const { parent, key } = location(reviewed as unknown as Dict, path);
        assert.equal(parent[key], values[index], `${path}: ${values[index]}`);
      }
    }
  }
});

test("no monetary bigint field accepts numbers, decimal wire strings or boxed bigint values", () => {
  const paths = scalarPaths("bigint");
  assert.ok(paths.length > 0);
  for (const path of paths) {
    const data = candidate();
    const { parent, key } = location(data, path);
    for (const value of [0, 1.5, Number.MAX_SAFE_INTEGER + 1, "0", "9007199254740993", Object(1n), false, undefined]) {
      parent[key] = value;
      assert.deepEqual(validateDisclosure(data).map(issue => issue.path), [path], path);
      assert.throws(() => createDisclosure(data), DisclosureValidationError, path);
    }
  }
});

test("malformed later list entries and supplied optional fields are reported together with exact paths", () => {
  const data = candidate();
  data.action = "sell";
  delete ((data.totalPotentialDebit as Dict[])[1]).units;
  (data.minimums as unknown[]).push(null);
  data.orderEntryPreview = undefined;
  data.gas = new BigUint64Array([1n]);
  const expected = [
    { path: "totalPotentialDebit.1.units", message: "required field" },
    { path: "orderEntryPreview", message: "expected a plain object" },
    { path: "gas", message: "expected an array" },
    { path: "minimums.1", message: "expected a plain object" },
  ];
  const before = structuredClone(data);
  assert.deepEqual(validateDisclosure(data), expected);
  assert.throws(() => createDisclosure(data), error => {
    assert.ok(error instanceof DisclosureValidationError);
    assert.deepEqual(error.issues, expected);
    return true;
  });
  assert.deepEqual(data, before);
  assert.deepEqual(validateDisclosure(data), expected);
});

test("snapshot construction detaches and freezes every nested data object and remains structurally repeatable", () => {
  const data = candidate();
  const reviewed = createDisclosure(data);
  const next = createDisclosure(reviewed);
  function assertDetached(source: unknown, copy: unknown, path: string): void {
    if (source === null || typeof source !== "object") {
      assert.equal(copy, source, path);
      return;
    }
    assert.ok(copy !== null && typeof copy === "object", path);
    assert.notEqual(copy, source, path);
    assert.ok(Object.isFrozen(copy), path);
    for (const [key, child] of Object.entries(source)) {
      assertDetached(child, (copy as Dict)[key], `${path}.${key}`);
    }
  }
  assert.deepEqual(reviewed, data);
  assert.deepEqual(next, reviewed);
  assertDetached(data, reviewed, "$");
  assertDetached(reviewed, next, "$");
  assert.deepEqual(validateDisclosure(reviewed), []);

  (data.totalPotentialDebit as Dict[])[0].units = 99n;
  (data.totalPotentialDebit as Dict[]).pop();
  assert.equal(reviewed.totalPotentialDebit[0].units, 701n);
  assert.equal(reviewed.totalPotentialDebit.length, 2);
});
