import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import {
  ASTRA_SOL_CAPABILITIES, ASTRA_SOL_STATUSES, astraSolV1Schemas,
  parseAstraSolRequest, parseAstraSolResponse, type AstraSolRequest,
} from "../src/astrasol-contract.js";
import { astraSolFixture, syntheticAstraSolResponse } from "./fixtures/astrasol-contract.synthetic.js";

const request: AstraSolRequest = { version: "v1", capability: "discovery", subject: astraSolFixture.subject };
const response = syntheticAstraSolResponse(request, "ok");

// Test-only evaluation of the subset used by these specific draft 2020-12 schema assets.
// Unknown keywords fail the test; there is no general-purpose schema engine or external resolver.
interface Schema {
  readonly $schema?: string;
  readonly $id?: string;
  readonly $ref?: string;
  readonly $defs?: Record<string, Schema>;
  readonly title?: string;
  readonly description?: string;
  readonly const?: unknown;
  readonly enum?: readonly unknown[];
  readonly type?: "object" | "array" | "string" | "integer" | "number" | "null";
  readonly properties?: Record<string, Schema>;
  readonly required?: readonly string[];
  readonly additionalProperties?: false;
  readonly pattern?: string;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly minItems?: number;
  readonly items?: Schema;
  readonly anyOf?: readonly Schema[];
  readonly oneOf?: readonly Schema[];
  readonly allOf?: readonly Schema[];
  readonly if?: Schema;
  readonly then?: Schema;
  readonly else?: Schema;
}
const keys = new Set(["$schema", "$id", "$ref", "$defs", "title", "description", "const", "enum", "type", "properties", "required", "additionalProperties", "pattern", "minimum", "maximum", "minItems", "items", "anyOf", "oneOf", "allOf", "if", "then", "else"]);
function readSchemas(): Record<string, Schema> {
  const directory = new URL("../../schemas/v1/", import.meta.url);
  return Object.fromEntries(readdirSync(directory).map(name => [name, JSON.parse(readFileSync(new URL(name, directory), "utf8")) as Schema]));
}
function matches(value: unknown, schema: Schema, document: Schema, all: Record<string, Schema>): boolean {
  for (const key of Object.keys(schema)) assert.ok(keys.has(key), "Unexpected schema keyword: " + key);
  const match = (part: Schema) => matches(value, part, document, all);
  if (schema.$ref !== undefined) {
    const [filename, pointer] = schema.$ref.split("#");
    const target = filename === "" ? document : all[filename];
    assert.ok(target && pointer.startsWith("/$defs/"));
    const definition = target.$defs?.[pointer.slice("/$defs/".length)];
    assert.ok(definition);
    if (!matches(value, definition, target, all)) return false;
  }
  if (Object.hasOwn(schema, "const") && value !== schema.const) return false;
  if (schema.enum && !schema.enum.includes(value)) return false;
  const object = value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  switch (schema.type) {
    case "object": if (object === null) return false; break;
    case "array": if (!Array.isArray(value)) return false; break;
    case "string": if (typeof value !== "string") return false; break;
    case "integer": if (typeof value !== "number" || !Number.isInteger(value)) return false; break;
    case "number": if (typeof value !== "number" || !Number.isFinite(value)) return false; break;
    case "null": if (value !== null) return false; break;
    case undefined: break;
  }
  if (object !== null) {
    if (schema.required?.some(key => !Object.hasOwn(object, key))) return false;
    if (schema.additionalProperties === false && Object.keys(object).some(key => !Object.hasOwn(schema.properties ?? {}, key))) return false;
    for (const [key, part] of Object.entries(schema.properties ?? {})) {
      if (Object.hasOwn(object, key) && !matches(object[key], part, document, all)) return false;
    }
  }
  if (typeof value === "string" && schema.pattern !== undefined && !new RegExp(schema.pattern, "u").test(value)) return false;
  if (typeof value === "number" && ((schema.minimum !== undefined && value < schema.minimum) || (schema.maximum !== undefined && value > schema.maximum))) return false;
  if (Array.isArray(value) && ((schema.minItems !== undefined && value.length < schema.minItems) ||
      (schema.items !== undefined && !value.every(item => matches(item, schema.items!, document, all))))) return false;
  if (schema.anyOf && !schema.anyOf.some(match)) return false;
  if (schema.oneOf && schema.oneOf.filter(match).length !== 1) return false;
  if (schema.allOf && !schema.allOf.every(match)) return false;
  if (schema.if) {
    const result = match(schema.if) ? schema.then : schema.else;
    if (result && !match(result)) return false;
  }
  return true;
}
function schemaAccepts(value: unknown, name: string, all: Record<string, Schema>): boolean {
  return matches(value, all[name], all[name], all);
}

test("AstraSol v1 provides a checked local JSON schema pair per capability", () => {
  const all = readSchemas();
  assert.equal(Object.keys(all).length, 1 + 2 * ASTRA_SOL_CAPABILITIES.length);
  assert.deepEqual(all, astraSolV1Schemas());
  for (const capability of ASTRA_SOL_CAPABILITIES) {
    const r = { ...request, capability };
    for (const status of ASTRA_SOL_STATUSES) {
      const requestFile = `${capability}-request.schema.json`;
      const responseFile = `${capability}-response.schema.json`;
      const body = syntheticAstraSolResponse(r, status);
      assert.equal(schemaAccepts(r, requestFile, all), true);
      assert.equal(schemaAccepts(body, responseFile, all), true);
      assert.deepEqual(parseAstraSolResponse(body, r), body);
      for (const other of ASTRA_SOL_CAPABILITIES.filter(c => c !== capability)) {
        assert.equal(schemaAccepts(r, `${other}-request.schema.json`, all), false);
        assert.equal(schemaAccepts(body, `${other}-response.schema.json`, all), false);
      }
    }
  }
});

test("every response metadata field is required by both schema and parser", () => {
  const all = readSchemas();
  for (const field of Object.keys(response)) {
    const incomplete = Object.fromEntries(Object.entries(response).filter(([key]) => key !== field));
    assert.equal(schemaAccepts(incomplete, "discovery-response.schema.json", all), false, field);
    assert.throws(() => parseAstraSolResponse(incomplete, request), TypeError);
  }
  const invalid = [
    { ...response, synthetic: false }, { ...response, version: "v2" }, { ...response, status: "unknown" },
    { ...response, provenance: { ...response.provenance, observedAt: -1 } },
    { ...response, provenance: { ...response.provenance, observedAt: 1.5 } },
    { ...response, provenance: { ...response.provenance, extra: true } },
    { ...response, provenance: { ...response.provenance, source: null } },
    { ...response, modelVersion: " " }, { ...response, confidence: { basis: "source-reported", score: 1.01 } },
    { ...response, coverage: { examined: null, total: null } }, { ...response, coverage: { total: 4 } },
    { ...response, limitations: [] }, { ...response, output: { kind: "fact", value: null } },
    { ...response, output: { kind: "fact", value: "\nabc" } },
    { ...response, status: "error" }, { ...response, arbitrary: true },
  ];
  for (const item of invalid) {
    assert.equal(schemaAccepts(item, "discovery-response.schema.json", all), false);
    assert.throws(() => parseAstraSolResponse(item, request), TypeError);
  }
});

test("runtime parser rejects inconsistent coverage, undeclared wording and wrong request identity", () => {
  const invalid = [
    { ...response, coverage: { examined: 5, total: 4 } }, { ...response, coverage: { examined: 2, total: 4 } },
    { ...response, status: "partial" }, { ...response, confidence: { basis: "source-reported", score: NaN } },
    { ...response, provenance: { ...response.provenance, method: "ｓａｆｅ" } },
    { ...response, limitations: ["guaranteed clean"] }, { ...response, output: { kind: "fact", value: "trusted" } },
    { ...response, limitations: new Array(1) }, { ...response, capability: "social" },
    { ...response, subject: { kind: "token", mint: "another-synthetic-token" } },
    { ...response, subject: { kind: "developer", wallet: astraSolFixture.subject.mint } },
  ];
  for (const item of invalid) assert.throws(() => parseAstraSolResponse(item, request), TypeError);
  const partial = { ...response, status: "partial", coverage: { examined: 1, total: null }, confidence: null };
  assert.deepEqual(parseAstraSolResponse(partial, request), partial);
});

test("v1 requests require a known capability and exactly one explicit subject identity", () => {
  const all = readSchemas();
  for (const invalid of [
    { version: "v1", capability: "discovery" }, { ...request, version: "v2" }, { ...request, capability: "unknown" },
    { ...request, subject: { kind: "developer" } }, { ...request, subject: { kind: "developer", mint: "synthetic-token" } },
    { ...request, subject: { kind: "developer", wallet: " " } }, { ...request, synthetic: false },
  ]) {
    assert.equal(schemaAccepts(invalid, "discovery-request.schema.json", all), false);
    assert.throws(() => parseAstraSolRequest(invalid), TypeError);
  }
  const devRequest: AstraSolRequest = { ...request, subject: { kind: "developer", wallet: "synthetic-wallet" } };
  const devResponse = syntheticAstraSolResponse(devRequest, "ok");
  assert.deepEqual(parseAstraSolRequest(devRequest), devRequest);
  assert.deepEqual(parseAstraSolResponse(devResponse, devRequest), devResponse);
  assert.throws(() => parseAstraSolResponse({ ...devResponse, subject: { kind: "developer", wallet: "different-wallet" } }, devRequest), TypeError);
});

test("validated AstraSol contracts are detached immutable snapshots", () => {
  const input = structuredClone(response);
  const parsedRequest = parseAstraSolRequest(request);
  const parsedResponse = parseAstraSolResponse(input, parsedRequest);
  assert.notEqual(parsedRequest, request);
  assert.notEqual(parsedRequest.subject, request.subject);
  assert.notEqual(parsedResponse, input);
  for (const key of ["subject", "provenance", "coverage", "confidence", "limitations", "output"] as const) {
    assert.notEqual(parsedResponse[key], input[key]);
    assert.ok(Object.isFrozen(parsedResponse[key]));
  }
  assert.ok(Object.isFrozen(parsedRequest.subject));
  assert.ok(Object.isFrozen(parsedRequest));
  assert.ok(Object.isFrozen(parsedResponse));
  const accessor = Object.defineProperty({ ...request }, "subject", { enumerable: true, get: () => assert.fail("Do not read accessor") });
  assert.throws(() => parseAstraSolRequest(accessor), TypeError);
});
