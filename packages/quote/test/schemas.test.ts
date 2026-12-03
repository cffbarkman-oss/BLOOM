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
  for (const bad of ["01", "-0", "+1", "1.5", "1e3", "1\n", ""]) assert.doesNotMatch(bad, unitsPattern);
  for (const good of ["0", "12345678901234567890", "-3"]) assert.match(good, unitsPattern);
  assert.deepEqual(schema.$defs.ExactFraction.properties.numerator, unitSchema);
  assert.deepEqual(schema.$defs.ExactFraction.properties.denominator, unitSchema);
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
