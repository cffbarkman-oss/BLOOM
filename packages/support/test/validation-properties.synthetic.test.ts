import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import {
  CASE_CATEGORIES, SecretInputError, assertNoSecrets, detectSecret, redactForLog,
} from "../src/index.js";
import type { CaseEntry } from "../src/index.js";
import { timestamp, validateEntry } from "../src/validate.js";
import { baseEntry, opening, receipt, reconciliation, evidence, resolution } from "./fixtures/case.synthetic.js";
import { paymentFixture } from "./fixtures/payment.synthetic.js";
import { secretCorpus } from "./fixtures/secrets.synthetic.js";

const entries = [
  opening,
  { ...baseEntry, id: "note-demo", type: "note", text: "Reviewed." },
  { ...baseEntry, id: "reply-demo", type: "response-recorded", text: "Review started." },
  { ...baseEntry, id: "impact-demo", type: "financial-impact-recorded", financialImpact: "unknown" },
  { ...baseEntry, id: "link-demo", type: "reference-linked", reference: receipt },
  { ...baseEntry, id: "observation-demo", type: "reconciliation-recorded",
    observation: { reconciliationId: reconciliation.id, state: "unavailable" } },
  { ...baseEntry, id: "observation-observed-demo", type: "reconciliation-recorded",
    observation: { reconciliationId: reconciliation.id, state: "observed", verdict: "matched" } },
  { ...baseEntry, id: "status-demo", type: "status-changed", status: "waiting-on-user" },
  resolution,
  { ...baseEntry, id: "correction-demo", type: "correction-recorded",
    correction: { id: "correct-demo", kind: "record-correction", target: receipt, evidence: [evidence], reason: "Recorded." } },
  { ...baseEntry, id: "compensation-demo", type: "compensation-recorded",
    compensation: { id: "compensate-demo", paymentInstructionId: paymentFixture.proposed.id, evidence: [evidence], reason: "Recorded." } },
  ...[paymentFixture.proposed, paymentFixture.approved, paymentFixture.executed].map((instruction, i) =>
    ({ ...baseEntry, id: "payment-" + i, type: "payment-instruction-recorded" as const, instruction })),
  { ...baseEntry, id: "project-token-snapshot", type: "payment-instruction-recorded",
    instruction: { ...paymentFixture.proposed, amount: { ...paymentFixture.proposed.amount,
      asset: { kind: "projectToken", chain: "synthetic-chain", projectId: "project-demo", decimals: 6 } } } },
  { ...baseEntry, id: "flag-demo", type: "compliance-review-required" },
  { ...baseEntry, id: "notification-demo", type: "notification-intended",
    notification: { recipientId: "account-demo", templateId: "template-demo" } },
] as const satisfies readonly CaseEntry[];

test("support timestamp parses every generated canonical UTC instant and its equivalent shortened fraction", () => {
  fc.assert(fc.property(fc.integer({ min: -62167219200000, max: 253402300799999 }), value => {
    const canonical = new Date(value).toISOString();
    assert.equal(timestamp(canonical), value);
    const shortened = canonical.replace(/\.([0-9]*?)0+Z$/, (_, digits: string) => digits ? "." + digits + "Z" : "Z");
    assert.equal(timestamp(shortened), value);
    assert.throws(() => timestamp(canonical.replace(/Z$/, "+00:00")), /Invalid support record/);
    assert.throws(() => timestamp(canonical.replace(/Z$/, "z")), /Invalid support record/);
  }), { seed: 501001, numRuns: 200 });
});

test("support timestamp rejects invalid calendar days, leap seconds and non-string values", () => {
  fc.assert(fc.property(
    fc.integer({ min: 1000, max: 9999 }).filter(year => year % 4 !== 0),
    fc.oneof(fc.integer(), fc.boolean(), fc.constant(null), fc.array(fc.integer())),
    (year, input) => {
      for (const invalid of [
        input, `${year}-02-29T00:00:00Z`, `${year}-04-31T00:00:00Z`,
        `${year}-12-31T23:59:60Z`, `${year}-01-01T24:00:00Z`,
      ]) assert.throws(() => timestamp(invalid), /Invalid support record/);
    }), { seed: 501002, numRuns: 200 });
});

test("all support entry variants retain closed shapes across generated ids, categories and UTC timestamps", () => {
  fc.assert(fc.property(fc.nat(), fc.constantFrom(...CASE_CATEGORIES),
    fc.integer({ min: 0, max: 365 * 86_400_000 }), (index, category, offset) => {
      for (const raw of entries) {
        // Payment records are supplied snapshots only; not amount/authorization computations.
        const entry: CaseEntry = { ...structuredClone(raw), id: "sample-" + index,
          at: new Date(Date.UTC(2026, 0, 1) + offset).toISOString(),
          ...(raw.type === "opened" ? { category } : {}) };
        const before = structuredClone(entry);
        assert.doesNotThrow(() => validateEntry(entry));
        assert.deepEqual(entry, before);
        assert.throws(() => validateEntry({ ...entry, extra: true } as unknown as CaseEntry), /Invalid support record/);
        assert.throws(() => validateEntry({ ...entry, id: "" } as CaseEntry), /Invalid support record/);
      }
    }), { seed: 501003, numRuns: 200 });
});

test("support validation rejects malformed fields and discriminators", () => {
  fc.assert(fc.property(fc.constantFrom(...entries), fc.jsonValue(), (entry, unknownValue) => {
    const malformed = { ...entry, id: { invalid: unknownValue } };
    assert.throws(() => validateEntry(malformed as unknown as CaseEntry), /Invalid support record/);
    assert.throws(() => validateEntry({ ...entry, type: "synthetic-unsupported" } as unknown as CaseEntry), /Invalid support record/);
    assert.throws(() => validateEntry({ ...entry, role: "synthetic-unsupported" } as unknown as CaseEntry), /Invalid support record/);
  }), { seed: 501004, numRuns: 200 });
});

test("nested support validators reject malformed record metadata", () => {
  fc.assert(fc.property(fc.nat(), suffix => {
    const emptyReferences: unknown[] = new Array(2);
    const namedArray = Object.assign([receipt], { extra: true });
    const invalidEntries: unknown[] = [
      {}, [], null, { ...opening, references: emptyReferences }, { ...opening, references: namedArray },
      { ...opening, references: [{ ...receipt, kind: "unknown-" + suffix }] },
      { ...opening, references: [{ ...receipt, id: "" }] },
      { ...opening, synthetic: false },
      { ...opening, financialImpact: "" },
      { ...baseEntry, id: "response-" + suffix, type: "response-recorded", role: "system", text: "Review started." },
      { ...resolution, resolution: { summary: "Recorded.", evidence: [{ ...evidence, state: "invalid" }] } },
      { ...baseEntry, id: "observation-" + suffix, type: "reconciliation-recorded",
        observation: { reconciliationId: "", state: "unknown" } },
      { ...baseEntry, id: "notification-" + suffix, type: "notification-intended",
        notification: { recipientId: "account-demo", templateId: "" } },
      { ...baseEntry, id: "payment-" + suffix, type: "payment-instruction-recorded",
        instruction: { ...paymentFixture.proposed, amount: { ...paymentFixture.proposed.amount,
          asset: { kind: "unknown", chain: "synthetic-chain", assetId: "asset-demo", decimals: 6 } } } },
    ];
    for (const entry of invalidEntries) assert.throws(() => validateEntry(entry as CaseEntry), /Invalid support record/);
  }), { seed: 501007, numRuns: 200 });
});

test("synthetic reference ids remain opaque and preserve distinct Unicode identities", () => {
  fc.assert(fc.property(fc.nat(), suffix => {
    // These are distinct opaque reference IDs, not authenticated identities.
    const ids = [`ref-a-${suffix}`, `ref-ａ-${suffix}`, `ref-а-${suffix}`];
    const entry = { ...opening, references: ids.map(id => ({ kind: "evidence" as const, id })) };
    assert.doesNotThrow(() => validateEntry(entry));
    assert.equal(new Set(entry.references.map(ref => ref.id)).size, 3);
  }), { seed: 501005, numRuns: 200 });
});

test("synthetic recursive plain-data and log omission properties are deterministic", () => {
  fc.assert(fc.property(fc.array(fc.integer({ min: -1000, max: 1000 }), { maxLength: 20 }), fc.nat(),
    (numbers, suffix) => {
      const text = "Review item-" + suffix;
      const shared = { id: text, samples: numbers };
      const data = { synthetic: true, values: [shared, shared, null, false, 7n] };
      assert.doesNotThrow(() => assertNoSecrets(data));
      assert.equal(detectSecret(text), false);
      assert.equal(redactForLog(text), "[OMITTED: support text]");
      assert.throws(() => assertNoSecrets({ ...data, detail: secretCorpus.pemHeader }), SecretInputError);
      assert.equal(redactForLog(secretCorpus.pemHeader), "[REDACTED: possible credential]");
    }), { seed: 501006, numRuns: 200 });
});

test("synthetic multilingual detector samples are recognized as word-shaped text", () => {
  // Deliberately invented/repeated lexical markers, never a word list or real mnemonic.
  const markers = ["zzñzz", "жъ", "ゔゑ", "龘", "뷁", "ژژ", "ङ़", "λζ"];
  for (const word of markers) {
    const text = Array.from({ length: 12 }, () => word).join(" ");
    assert.equal(detectSecret(text), true);
    assert.throws(() => assertNoSecrets({ synthetic: true, label: text }), SecretInputError);
    assert.equal(redactForLog(text), "[REDACTED: possible credential]");
  }
});

test("synthetic fixed-width lexical and byte-array markers are rejected conservatively", () => {
  // All-zero shapes are inert diagnostic markers; no key derivation or decoding.
  for (const width of [32, 64]) {
    const hex = "0".repeat(width * 2);
    const bytes = Array.from({ length: width }, () => 0);
    for (const text of [hex, "0x" + hex, JSON.stringify(bytes)]) {
      assert.equal(detectSecret(text), true);
      assert.throws(() => assertNoSecrets({ synthetic: true, label: text }), SecretInputError);
      assert.equal(redactForLog(text), "[REDACTED: possible credential]");
    }
    assert.throws(() => assertNoSecrets({ synthetic: true, samples: bytes }), SecretInputError);
  }
});

test("generated inert base58 markers and normalized text trigger guard rejection", () => {
  fc.assert(fc.property(fc.oneof(fc.integer({ min: 32, max: 44 }), fc.integer({ min: 64, max: 88 })), length => {
    // Repeated zeros in the encoding alphabet, not key material.
    for (const text of ["1".repeat(length), "１".repeat(length)]) {
      assert.equal(detectSecret(text), true);
      assert.throws(() => assertNoSecrets({ synthetic: true, text }), SecretInputError);
      assert.equal(redactForLog(text), "[REDACTED: possible credential]");
    }
  }), { seed: 501008, numRuns: 200 });
});

test("large ordinary synthetic text is never echoed by the log helper", () => {
  const text = "review!".repeat(10_000);
  assert.equal(detectSecret(text), false);
  assert.equal(redactForLog(text), "[OMITTED: support text]");
});
