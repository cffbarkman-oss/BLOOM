import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { encodeJSON, LifecycleLogError, timestamp } from "../src/codec.js";
import { EVIDENCE_PURPOSES, LAUNCH_STAGES, LIFECYCLE_EVENT_TYPES, REVIEW_ACTIONS } from "../src/index.js";

// Compiled tests run from dist/test; schemas are package-root files.
const directory = new URL("../../schemas/", import.meta.url);
function schema(file: string) {
  return JSON.parse(readFileSync(new URL(file, directory), "utf8"));
}

test("each event discriminant has a draft-2020-12 schema and is included in the log envelope", () => {
  const expectedFiles = [
    "event-common.schema.json", "logged-event.schema.json",
    ...LIFECYCLE_EVENT_TYPES.map(kind => kind + ".schema.json"),
  ].sort();
  assert.deepEqual(readdirSync(directory).sort(), expectedFiles);
  for (const kind of LIFECYCLE_EVENT_TYPES) {
    const definition = schema(kind + ".schema.json");
    assert.equal(definition.$schema, "https://json-schema.org/draft/2020-12/schema");
    assert.equal(definition.properties.type.const, kind);
    assert.deepEqual(definition.required, ["type", "launchId", "idempotencyKey", "evidenceRefs", "step"]);
    assert.equal(definition.additionalProperties, false);
  }
  assert.deepEqual(schema("logged-event.schema.json").properties.event.oneOf.map(
    (entry: { $ref: string }) => entry.$ref,
  ), LIFECYCLE_EVENT_TYPES.map(kind => kind + ".schema.json"));
});

test("wire contract uses explicit evidence alternatives, separate receipts and string base units", () => {
  const defs = schema("event-common.schema.json").$defs;
  assert.deepEqual(defs.stage.enum, LAUNCH_STAGES);
  assert.deepEqual(defs.reviewAction.enum, REVIEW_ACTIONS);
  assert.deepEqual(defs.lifecycleEvidenceReference.properties.purpose.enum, EVIDENCE_PURPOSES);
  assert.deepEqual(defs.step.required, [
    "stepId", "actualStage", "confirmation", "finality", "ownership",
    "amountsSpent", "unusedReserves", "receipts", "permittedNextActions",
  ]);
  assert.deepEqual(defs.transferReceipts.required, ["sourceDebit", "inTransit", "destinationSpendability"]);
  for (const name of [
    "stageEvidence", "confirmationEvidence", "finalityEvidence", "ownershipEvidence",
    "amountsEvidence", "receiptEvidence", "actionsEvidence",
  ]) {
    assert.deepEqual(defs[name].oneOf.map((entry: { properties: { status: { const: string } } }) =>
      entry.properties.status.const), ["unknown", "unavailable", "observed"]);
    assert.deepEqual(defs[name].oneOf[2].required, ["status", "value", "evidence"]);
  }
  assert.equal(defs.confirmationEvidence.oneOf[2].properties.value.const, "confirmed");
  assert.equal(defs.finalityEvidence.oneOf[2].properties.value.const, "finalized");
  assert.equal(defs.units.type, "string");
  const units = new RegExp(defs.units.pattern);
  for (const valid of ["0", "900719925474099300000", "-1"]) assert.match(valid, units);
  for (const invalid of ["0.1", "01", "-0", "0\n", "unknown", ""]) assert.doesNotMatch(invalid, units);
});

test("all event schema references resolve locally", () => {
  for (const file of readdirSync(directory)) {
    const visit = (value: unknown): void => {
      if (!value || typeof value !== "object") return;
      for (const [key, member] of Object.entries(value)) {
        if (key === "$ref") {
          assert.equal(typeof member, "string");
          const [target, pointer] = (member as string).split("#");
          let resolved: unknown = schema(target || file);
          if (pointer) {
            for (const part of pointer.slice(1).split("/")) {
              assert.ok(resolved && typeof resolved === "object" && Object.hasOwn(resolved, part));
              resolved = (resolved as Record<string, unknown>)[part];
            }
          }
          assert.ok(resolved);
        } else visit(member);
      }
    };
    visit(schema(file));
  }
});

test("all event variants and the log envelope require their complete wire contract", () => {
  const common = (name: string) => ({ $ref: "event-common.schema.json#/$defs/" + name });
  for (const kind of LIFECYCLE_EVENT_TYPES) {
    const event = schema(kind + ".schema.json");
    assert.equal(event.type, "object", kind);
    assert.deepEqual(event.properties, {
      type: { const: kind },
      launchId: common("id"),
      idempotencyKey: common("id"),
      evidenceRefs: { type: "array", items: common("lifecycleEvidenceReference") },
      step: common("step"),
      synthetic: { const: true },
    }, kind);
  }
  const envelope = schema("logged-event.schema.json");
  assert.equal(envelope.type, "object");
  assert.equal(envelope.additionalProperties, false);
  assert.deepEqual(envelope.required, ["id", "recordedAt", "event"]);
  assert.deepEqual(Object.keys(envelope.properties).sort(), ["event", "id", "recordedAt"]);
  assert.deepEqual(envelope.properties.recordedAt, common("timestamp"));
  const id = envelope.properties.id;
  assert.equal(id.type, "string");
  const pattern = new RegExp(id.pattern);
  for (const valid of ["0".repeat(64), "0123456789abcdef".repeat(4)]) {
    assert.match(valid, pattern);
  }
  for (const invalid of ["", "0".repeat(63), "0".repeat(65), "F".repeat(64),
    "a".repeat(63) + "g", "a".repeat(64) + "\n", "a".repeat(64) + "\u2028"]) {
    assert.doesNotMatch(invalid, pattern);
  }
});

test("every evidence schema keeps unknown, unavailable and observed as disjoint complete records", () => {
  const defs = schema("event-common.schema.json").$defs;
  const ref = (name: string) => ({ $ref: "#/$defs/" + name });
  const valueSchemas = {
    stageEvidence: ref("stage"),
    confirmationEvidence: { const: "confirmed" },
    finalityEvidence: { const: "finalized" },
    controlEvidence: { type: "string", minLength: 1 },
    ownershipEvidence: { type: "array", items: ref("ownershipRecord") },
    amountsEvidence: { type: "array", items: ref("amount") },
    receiptEvidence: ref("amountReceipt"),
    actionsEvidence: { type: "array", items: ref("reviewAction") },
  };
  for (const [name, valueSchema] of Object.entries(valueSchemas)) {
    const [unknown, unavailable, observed] = defs[name].oneOf;
    assert.equal(defs[name].oneOf.length, 3, name);
    assert.deepEqual(unknown, {
      type: "object", properties: { status: { const: "unknown" } },
      required: ["status"], additionalProperties: false,
    }, name);
    assert.deepEqual(unavailable, {
      type: "object",
      properties: { status: { const: "unavailable" }, reason: { type: "string", minLength: 1 } },
      required: ["status", "reason"], additionalProperties: false,
    }, name);
    assert.deepEqual(observed, {
      type: "object", properties: {
        status: { const: "observed" }, value: valueSchema, evidence: ref("evidenceReference"),
      },
      required: ["status", "value", "evidence"], additionalProperties: false,
    }, name);
  }
  assert.deepEqual(defs.step.properties, {
    stepId: ref("id"),
    actualStage: ref("stageEvidence"),
    confirmation: ref("confirmationEvidence"),
    finality: ref("finalityEvidence"),
    ownership: ref("ownershipEvidence"),
    amountsSpent: ref("amountsEvidence"),
    unusedReserves: ref("amountsEvidence"),
    receipts: ref("transferReceipts"),
    permittedNextActions: ref("actionsEvidence"),
  });
  assert.deepEqual(defs.transferReceipts.properties, {
    sourceDebit: ref("receiptEvidence"), inTransit: ref("receiptEvidence"),
    destinationSpendability: ref("receiptEvidence"),
  });
});

test("nested records enforce distinct asset identities, receipt fields and safe integer decimals", () => {
  const defs = schema("event-common.schema.json").$defs;
  const ref = (name: string) => ({ $ref: "#/$defs/" + name });
  const entries = [
    [defs.evidenceReference, ["id", "source", "observedAt"]],
    [defs.lifecycleEvidenceReference, ["id", "source", "observedAt", "purpose"]],
    [defs.amount, ["asset", "units"]],
    [defs.amountReceipt, ["receiptId", "accountId", "amount"]],
    [defs.ownershipRecord, ["asset", "ownerId", "control"]],
    [defs.step, ["stepId", "actualStage", "confirmation", "finality", "ownership",
      "amountsSpent", "unusedReserves", "receipts", "permittedNextActions"]],
    [defs.transferReceipts, ["sourceDebit", "inTransit", "destinationSpendability"]],
  ] as const;
  for (const [definition, fields] of entries) {
    assert.equal(definition.type, "object");
    assert.equal(definition.additionalProperties, false);
    assert.deepEqual([...definition.required].sort(), [...fields].sort());
    assert.deepEqual(Object.keys(definition.properties).sort(), [...fields].sort());
  }
  assert.deepEqual(defs.id, { type: "string", minLength: 1 });
  for (const reference of [defs.evidenceReference, defs.lifecycleEvidenceReference]) {
    assert.deepEqual(reference.properties.id, ref("id"));
    assert.deepEqual(reference.properties.source, { type: "string", minLength: 1 });
  }
  assert.deepEqual(defs.amount.properties, { asset: ref("assetIdentity"), units: ref("units") });
  assert.deepEqual(defs.amountReceipt.properties, {
    receiptId: ref("id"), accountId: ref("id"), amount: ref("amount"),
  });
  assert.deepEqual(defs.ownershipRecord.properties, {
    asset: ref("assetIdentity"), ownerId: ref("id"), control: ref("controlEvidence"),
  });
  assert.equal(defs.assetIdentity.oneOf.length, 2);
  for (const [index, [kind, identity]] of [["projectToken", "projectId"], ["chainAsset", "assetId"]].entries()) {
    assert.deepEqual(defs.assetIdentity.oneOf[index], {
      type: "object", properties: {
        kind: { const: kind },
        [identity]: ref("id"),
        chain: { type: "string", minLength: 1 },
        decimals: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
      },
      required: ["kind", identity, "chain", "decimals"], additionalProperties: false,
    }, kind);
  }
});

test("timestamp wire fields share the codec's offset-bearing ISO syntax", () => {
  const defs = schema("event-common.schema.json").$defs;
  assert.equal(defs.timestamp.type, "string");
  // draft-2020-12 treats format as annotation unless assertion is enabled;
  // the pattern narrows syntax independently. Actual calendar validation
  // still requires format assertion (the codec checks the calendar itself).
  assert.equal(defs.timestamp.format, "date-time");
  assert.equal(typeof defs.timestamp.pattern, "string");
  const pattern = new RegExp(defs.timestamp.pattern);
  for (const valid of [
    "2024-02-29T23:59:59Z", "2026-01-01T00:00:00.000Z",
    "2026-12-31T23:59:59.123456789+05:30", "2026-01-01T00:00:00-03:45",
  ]) {
    assert.match(valid, pattern);
    assert.equal(timestamp(valid), valid);
  }
  for (const invalid of [
    "", "2026-01-01", "2026-01-01T00:00:00", "2026-01-01t00:00:00z",
    "2026-01-01T00:00:00Z\n", "2026-01-01T00:00:00Z\u2028", "2026-01-01T00:00:00.Z",
    "2026-00-01T00:00:00Z", "2026-13-01T00:00:00Z", "2026-01-00T00:00:00Z",
    "2026-01-32T00:00:00Z", "2026-01-01T24:00:00Z", "2026-01-01T00:60:00Z",
    "2026-01-01T23:59:60Z", "2026-01-01T00:00:00+24:00", "2026-01-01T00:00:00-00:60",
  ]) {
    assert.doesNotMatch(invalid, pattern, JSON.stringify(invalid));
    assert.throws(() => timestamp(invalid), LifecycleLogError, JSON.stringify(invalid));
  }
  for (const reference of [defs.evidenceReference, defs.lifecycleEvidenceReference]) {
    assert.deepEqual(reference.properties.observedAt, { $ref: "#/$defs/timestamp" });
  }
});

test("wire units pattern preserves canonical bigint spellings across numeric boundaries", () => {
  const field = schema("event-common.schema.json").$defs.units;
  assert.equal(field.type, "string");
  const pattern = new RegExp(field.pattern);
  const cases = [0n, 1n, -1n, BigInt(Number.MAX_SAFE_INTEGER), -BigInt(Number.MAX_SAFE_INTEGER)];
  for (let i = 1n; i <= 32n; i++) {
    const adjacent = BigInt(Number.MAX_SAFE_INTEGER) + i;
    cases.push(adjacent, -adjacent, 10n ** i, -(10n ** i));
  }
  for (const units of cases) {
    const wire: unknown = JSON.parse(encodeJSON(units));
    assert.equal(wire, units.toString());
    assert.match(units.toString(), pattern);
  }
  for (const invalid of ["+1", "01", "-01", "-0", "1e3", "1.0", "0x1", "1_000",
    " 1", "1 ", "1\r", "1\r\n", "1\u2028", "1\u2029", "１２３"]) {
    assert.doesNotMatch(invalid, pattern, JSON.stringify(invalid));
  }
});
