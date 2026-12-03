import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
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
