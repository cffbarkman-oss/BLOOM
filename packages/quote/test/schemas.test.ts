import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { canonicalJson } from "../src/index.js";
import { syntheticQuote } from "./fixtures/quote.synthetic.js";
import { syntheticConsentRecord } from "./fixtures/consent.synthetic.js";

type Json = Record<string, any>;
const names = ["quote.schema.json", "disclosure.schema.json", "consent.schema.json"] as const;
function schemas(): Record<string, Json> {
  return Object.fromEntries(names.map(name => [
    name, JSON.parse(readFileSync(new URL("../../schemas/" + name, import.meta.url), "utf8")),
  ]));
}

function references(value: unknown): string[] {
  if (value === null || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap(references);
  return Object.entries(value).flatMap(([key, item]) => key === "$ref" ? [item as string] : references(item));
}

test("all three draft 2020-12 schema documents are present and all schema references resolve locally", () => {
  const all = schemas();
  for (const name of names) {
    const schema = all[name];
    assert.equal(schema.$id, name);
    assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
    for (const ref of references(schema)) {
      const [target, pointer] = ref.split("#");
      const document = all[target || name];
      assert.ok(document, ref);
      assert.ok(pointer.startsWith("/"), ref);
      const found = pointer.slice(1).split("/").reduce((node, segment) =>
        node?.[segment.replace(/~1/g, "/").replace(/~0/g, "~")], document);
      assert.ok(found, ref);
    }
  }
});

test("schema requirements cover reviewed quote terms, all fee/cost categories, and creation-specific fields", () => {
  const all = schemas();
  const quote = syntheticQuote();
  const schema = all["quote.schema.json"];
  const defs = schema.$defs;
  const creation = ["payer", "gas", "reserve", "minimums", "aggregateRetryBound"];
  assert.deepEqual([...defs.DisclosureData.required].sort(),
    Object.keys(quote).filter(key => !creation.includes(key) && key !== "orderEntryPreview").sort());
  assert.deepEqual([...defs.DisclosureData.allOf[0].then.required].sort(), [...creation].sort());
  assert.equal(defs.DisclosureData.allOf[0].if.properties.action.const, "create");
  assert.equal(defs.DisclosureData.allOf[1].then.properties.reserve.properties.graduationFunding.const, "buyers-over-time");
  assert.deepEqual(schema.allOf[1].required, ["aggregateRetryBound"]);
  assert.deepEqual([...defs.FeeWaterfall.required].sort(), Object.keys(quote.waterfall).sort());
  assert.deepEqual([...defs.CostSplit.required].sort(), Object.keys(quote.costs).sort());
  assert.equal(all["disclosure.schema.json"].$ref, "quote.schema.json#/$defs/DisclosureData");
});

test("wire schema treats monetary units and rational witnesses as canonical decimal strings", () => {
  const schema = schemas()["quote.schema.json"];
  const wire = JSON.parse(canonicalJson(syntheticQuote()));
  const unitSchema = schema.$defs.AssetAmount.properties.units;
  const unitsPattern = new RegExp(unitSchema.pattern);
  assert.equal(unitSchema.type, "string");
  assert.equal(typeof wire.minimumReceipt.units, "string");
  assert.match(wire.minimumReceipt.units, unitsPattern);
  assert.match(wire.waterfall.service.exactUnits.numerator, unitsPattern);
  // CLAUDE-money-curve-013: no wire bigint is signed, so "-5" is not an amount.
  for (const bad of ["01", "-0", "+1", "1.5", "1e3", "1\n", "", "-5", "-3", "-12345678901234567890"]) {
    assert.doesNotMatch(bad, unitsPattern);
  }
  for (const good of ["0", "5", "12345678901234567890"]) assert.match(good, unitsPattern);
  assert.deepEqual(schema.$defs.ExactFraction.properties.numerator, unitSchema);
  // A denominator is additionally nonzero: "1/0" is not a number a disclosure can show.
  const denominatorSchema = schema.$defs.ExactFraction.properties.denominator;
  const denominatorPattern = new RegExp(denominatorSchema.pattern);
  assert.deepEqual(Object.keys(denominatorSchema).sort(), ["pattern", "type"]);
  assert.equal(denominatorSchema.type, "string");
  assert.match(wire.waterfall.service.exactUnits.denominator, denominatorPattern);
  for (const bad of ["0", "-1", "-5", "01", "-0", "+1", "1.5", "1e3", "1\n", ""]) {
    assert.doesNotMatch(bad, denominatorPattern);
  }
  for (const good of ["1", "3", "12345678901234567890"]) assert.match(good, denominatorPattern);
});

test("consent schema carries the hash, explicit quote-review scope, expiry and single-use state shape", () => {
  const schema = schemas()["consent.schema.json"];
  const consent = syntheticConsentRecord().context.consent;
  assert.notEqual(consent, "unknown");
  if (consent === "unknown") assert.fail("expected synthetic consent");
  const wire = JSON.parse(canonicalJson(consent));
  assert.deepEqual([...schema.required].sort(), Object.keys(wire).sort());
  assert.deepEqual([...schema.$defs.ConsentScope.required].sort(), Object.keys(wire.scope).sort());
  assert.equal(schema.$defs.ConsentScope.properties.kind.const, "quote-review");
  assert.match(wire.quoteHash, new RegExp(schema.properties.quoteHash.pattern));
  assert.equal(schema.properties.quoteHash.minLength, 64);
  assert.equal(schema.properties.quoteHash.maxLength, 64);
  assert.equal(schema.properties.use.oneOf[0].properties.status.const, "unconsumed");
  assert.equal(schema.properties.use.oneOf[1].properties.status.const, "consumed");
  assert.deepEqual(schema.properties.use.oneOf[1].required, ["status", "consumedAt"]);
});

test("every bigint wire field accepts unsigned decimal text and rejects negative and noncanonical spellings", () => {
  const defs = schemas()["quote.schema.json"].$defs;
  const fields: readonly [string, readonly string[]][] = [
    ["AssetAmount", ["units"]],
    ["ExactFraction", ["numerator", "denominator"]],
    ["QuoteFreshness", ["lastValidBlockHeight"]],
    ["OrderCostPreview", ["expectedOut", "minOut", "totalLamports"]],
  ];
  const amounts = [1n, BigInt(Number.MAX_SAFE_INTEGER)];
  const negatives = [-1n, -5n, -BigInt(Number.MAX_SAFE_INTEGER)];
  // Include adjacent units above the safe Number boundary and large values of both signs.
  for (let i = 1n; i <= 32n; i++) {
    amounts.push(BigInt(Number.MAX_SAFE_INTEGER) + i, 10n ** i);
    negatives.push(-(10n ** i));
  }
  const invalid = [" 1", "1 ", "1\r", "1\r\n", "1\u2028", "1\u2029", "00", "-01", "-0",
    "+1", "1e+2", "1.0", "1_000", "0x10", "１２３"];
  for (const [definition, keys] of fields) {
    for (const key of keys) {
      const location = definition + "." + key;
      const schema = defs[definition].properties[key];
      assert.equal(schema.type, "string", location);
      const pattern = new RegExp(schema.pattern);
      for (const units of amounts) {
        const wire: unknown = JSON.parse(canonicalJson(units));
        assert.equal(wire, units.toString(), location);
        assert.match(units.toString(), pattern, location);
      }
      // No listed field is signed. canonicalJson still spells a negative bigint exactly (hashing
      // is unchanged); the wire contract is what refuses it.
      for (const units of negatives) {
        const wire: unknown = JSON.parse(canonicalJson(units));
        assert.equal(wire, units.toString(), location);
        assert.doesNotMatch(units.toString(), pattern, location + ": " + units);
      }
      // Zero is a known amount everywhere except a fraction denominator.
      assert.equal(pattern.test("0"), location !== "ExactFraction.denominator", location + ": 0");
      for (const bad of invalid) assert.doesNotMatch(bad, pattern, location + ": " + JSON.stringify(bad));
    }
  }
});

test("wire timestamps, decimals, slippage and attempt counts all require nonnegative safe integers", () => {
  const all = schemas();
  const defs = all["quote.schema.json"].$defs;
  const consent = all["consent.schema.json"];
  const fields = {
    decimals: defs.AssetIdentity.properties.decimals,
    quotedAt: defs.QuoteFreshness.properties.quotedAt,
    quoteExpiresAt: defs.QuoteExpiry.properties.expiresAt,
    slippageBps: defs.OrderCostPreview.properties.slippageBps,
    maxAttempts: defs.AggregateRetryBound.properties.maxAttempts,
    grantedAt: consent.properties.grantedAt,
    consentExpiresAt: consent.properties.expiresAt,
    consumedAt: consent.properties.use.oneOf[1].properties.consumedAt,
  };
  for (const [field, schema] of Object.entries(fields)) {
    assert.deepEqual(schema, { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER }, field);
  }
});

test("wire nested records require their complete shape and disallow undeclared properties", () => {
  const all = schemas();
  const defs = all["quote.schema.json"].$defs;
  const consent = all["consent.schema.json"];
  const entries: readonly [string, Json, readonly string[]][] = [
    ["asset", defs.AssetIdentity, ["chain", "assetId", "decimals"]],
    ["amount", defs.AssetAmount, ["asset", "units"]],
    ["fraction", defs.ExactFraction, ["numerator", "denominator"]],
    ["fee", defs.FeeAmount.oneOf[1], ["amount", "exactUnits"]],
    ["route", defs.QuoteRoute, ["kind", "id"]],
    ["freshness", defs.QuoteFreshness, ["quotedAt", "lastValidBlockHeight"]],
    ["expiry", defs.QuoteExpiry, ["expiresAt", "freshness"]],
    ["preview", defs.OrderCostPreview, ["expectedOut", "minOut", "slippageBps", "totalLamports", "sentence"]],
    ["retry bound", defs.AggregateRetryBound, ["maxAttempts", "totalPotentialDebit"]],
    ["creation reserve", defs.CreationReserve, ["recoverable", "graduationFunding"]],
    ["unconsumed", consent.properties.use.oneOf[0], ["status"]],
    ["consumed", consent.properties.use.oneOf[1], ["status", "consumedAt"]],
  ];
  for (const [label, schema, required] of entries) {
    assert.equal(schema.type, "object", label);
    assert.deepEqual([...schema.required].sort(), [...required].sort(), label);
    assert.deepEqual(Object.keys(schema.properties).sort(), [...required].sort(), label);
    assert.equal(schema.additionalProperties, false, label);
  }
  for (const schema of [defs.FeeWaterfall, defs.CostSplit, defs.DisclosureData, consent, consent.$defs.ConsentScope]) {
    assert.equal(schema.type, "object");
    assert.equal(schema.additionalProperties, false);
  }
});

test("wire fee and cost alternatives keep explicit unknowns distinct from known amounts and required debit lists", () => {
  const defs = schemas()["quote.schema.json"].$defs;
  const ref = (name: string): Json => ({ $ref: "#/$defs/" + name });
  const unknown = { const: "unknown" };
  const amounts = { type: "array", items: ref("AssetAmount") };
  assert.deepEqual(defs.FeeAmount.oneOf[0], unknown);
  assert.equal(defs.FeeAmount.oneOf.length, 2);
  assert.deepEqual(defs.FeeAmount.oneOf[1].properties, {
    amount: ref("AssetAmount"), exactUnits: { oneOf: [ref("ExactFraction"), unknown] },
  });
  for (const category of defs.FeeWaterfall.required) {
    assert.deepEqual(defs.FeeWaterfall.properties[category], ref("FeeAmount"), category);
  }
  assert.deepEqual(defs.CostAmounts.oneOf, [unknown, amounts]);
  assert.deepEqual(defs.CostSplit.properties, {
    actualCost: ref("CostAmounts"), potentialCost: ref("CostAmounts"), recoverableReserve: ref("CostAmounts"),
  });
  assert.deepEqual(defs.CreationReserve.properties.recoverable, ref("CostAmounts"));
  assert.deepEqual(defs.QuoteExpiry.properties.freshness.oneOf, [ref("QuoteFreshness"), unknown]);
  const disclosure = defs.DisclosureData.properties;
  assert.deepEqual(disclosure.orderEntryPreview.oneOf, [ref("OrderCostPreview"), unknown]);
  assert.deepEqual(disclosure.gas, ref("CostAmounts"));
  assert.deepEqual(disclosure.minimums, amounts);
  assert.deepEqual(disclosure.minimumReceipt, ref("AssetAmount"));
  assert.deepEqual(disclosure.totalPotentialDebit, { ...amounts, minItems: 1 });
  assert.deepEqual(defs.AggregateRetryBound.properties.totalPotentialDebit, { ...amounts, minItems: 1 });
});

test("wire curve-creation condition requires both the creation action and curve route", () => {
  const defs = schemas()["quote.schema.json"].$defs;
  const [creation, graduation] = defs.DisclosureData.allOf;
  assert.deepEqual(creation.if, { properties: { action: { const: "create" } }, required: ["action"] });
  assert.deepEqual(graduation.if, {
    properties: {
      action: { const: "create" },
      route: { properties: { kind: { const: "curve" } }, required: ["kind"] },
    },
    required: ["action", "route"],
  });
  assert.deepEqual(defs.CreationReserve.properties.graduationFunding.enum,
    ["buyers-over-time", "not-applicable", "unknown"]);
});

test("wire consent quote hash requires exactly 64 lowercase hexadecimal characters", () => {
  const field = schemas()["consent.schema.json"].properties.quoteHash;
  assert.equal(field.type, "string");
  const pattern = new RegExp(field.pattern);
  const matches = (value: string): boolean =>
    value.length >= field.minLength && value.length <= field.maxLength && pattern.test(value);
  for (const valid of ["0".repeat(64), "0123456789abcdef".repeat(4), "f".repeat(64)]) {
    assert.equal(matches(valid), true, valid);
  }
  for (const invalid of ["", "0".repeat(63), "0".repeat(65), "a".repeat(63) + "g", "F".repeat(64),
    "0".repeat(64) + "\n", "0".repeat(63) + "\n", "0".repeat(63) + " "]) {
    assert.equal(matches(invalid), false, JSON.stringify(invalid));
  }
});

test("wire identity and condition text must be nonblank and action and route labels retain their defined domains", () => {
  const all = schemas();
  const defs = all["quote.schema.json"].$defs;
  const consent = all["consent.schema.json"];
  const labels: readonly [Json, readonly string[]][] = [
    [defs.AssetIdentity, ["chain", "assetId"]],
    [defs.QuoteRoute, ["id"]],
    [defs.DisclosureData, ["id", "recipient", "idempotencyKey", "cancellationConditions", "recoveryConditions", "payer"]],
    [defs.OrderCostPreview, ["sentence"]],
    [consent, ["id"]],
    [consent.$defs.ConsentScope, ["accountId", "quoteId", "routeId", "recipient", "idempotencyKey"]],
  ];
  for (const [schema, keys] of labels) {
    for (const key of keys) {
      assert.equal(schema.properties[key].type, "string", key);
      const pattern = new RegExp(schema.properties[key].pattern);
      for (const blank of ["", " ", "\t\r\n", "\u00a0", "\uFEFF"]) {
        assert.doesNotMatch(blank, pattern, key);
      }
      assert.match("synthetic-" + key, pattern, key);
      assert.match(" synthetic label ", pattern, key);
    }
  }
  assert.deepEqual(defs.QuoteAction.enum, ["create", "buy", "sell", "swap", "transfer", "claim", "bridge"]);
  assert.deepEqual(defs.QuoteRoute.properties.kind.enum, ["curve", "directPool", "venue", "bridge", "other"]);
  assert.equal(defs.DisclosureData.properties.action.$ref, "#/$defs/QuoteAction");
  assert.equal(consent.$defs.ConsentScope.properties.action.$ref, "quote.schema.json#/$defs/QuoteAction");
});
