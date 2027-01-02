import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import fc from "fast-check";
import { isFrontierPending } from "@bark/frontier";
import {
  accrue, canClaim, claimStatus, createClaimStatusQuery, FileLedgerStore, holderWeights,
  InMemoryLedgerStore, LedgerConfigError, loadLedgerConfig, NO_FUNDING_SOURCE, parseLedgerConfig,
  RecordConflictError, settle, splitCreatorShare,
} from "@bark/ledger";
import type {
  AssetIdentity, ClaimRequest, ClaimStatus, Evidence, EvidenceReference, FundClass, LedgerRecord,
  LedgerStore, RecordEvidence,
} from "@bark/ledger";
import { decodeRecord, encodeRecord, parseRecord } from "../src/codec.js";
import { parseIntegerJson } from "../src/integer-json.js";
import {
  syntheticClaimRequest, syntheticEntitlement, syntheticJournal, syntheticPeriod, syntheticReceipt,
} from "./fixtures/records.synthetic.js";

// All observations are fabricated, with no financial computation or provider access.
// Fast-check reports the seed, shrink path and counterexample on failure.
const runs = { numRuns: 200, seed: 20261249 };
const text = fc.array(fc.constantFrom("a", "Z", "0", "_", "-", " ", "é", "e\u0301", "α", "а", "🌱", '"', "\\"),
  { minLength: 1, maxLength: 20 }).map(chars => "synthetic-" + chars.join(""));
const quantity = fc.bigInt({ min: 0n, max: 2n ** 96n });
// Shapes that no store holds reach only the closed operations, which refuse either sign.
const units = fc.bigInt({ min: -(2n ** 96n), max: 2n ** 96n });
const at = fc.integer({ min: -100000, max: 100000 }).map(days => new Date(Date.UTC(2026, 0, 1) + days * 86400000).toISOString());
const reference: fc.Arbitrary<EvidenceReference> = fc.record({ id: text, source: text, observedAt: at }, { noNullPrototype: true });
const recordEvidence: fc.Arbitrary<RecordEvidence> = fc.oneof(
  fc.constant({ status: "unknown" as const }),
  text.map(reason => ({ status: "unavailable" as const, reason })),
  reference.map(ref => ({ status: "observed" as const, reference: ref })),
);
const beneficiary: fc.Arbitrary<Evidence<string>> = fc.oneof(
  fc.constant({ status: "unknown" as const }),
  text.map(reason => ({ status: "unavailable" as const, reason })),
  fc.tuple(text, reference).map(([value, evidence]) => ({ status: "observed" as const, value, evidence })),
);
const asset: fc.Arbitrary<AssetIdentity> = fc.tuple(fc.boolean(), text, fc.nat({ max: 255 })).map(([project, id, decimals]) => project ?
  { kind: "projectToken", projectId: id, chain: "localnet", decimals } :
  { kind: "chainAsset", assetId: id, chain: "localnet", decimals });
const fundClass = fc.constantFrom<FundClass>("user-funds", "restricted-programme-funds", "beneficiary-liabilities", "bark-operating-money");
const account = fc.record({ id: text, fundClass }, { noNullPrototype: true });
const common = fc.record({ projectId: text, id: text, recordedAt: at, evidence: recordEvidence }, { noNullPrototype: true });
const journal = fc.tuple(common, asset, quantity, account, account, beneficiary, text).map(
  ([base, asset, amount, debitAccount, creditAccount, beneficiary, idempotencyKey]) =>
    syntheticJournal({ ...base, asset, amount, debitAccount, creditAccount, beneficiary, idempotencyKey }),
);
const entitlement = fc.tuple(common, asset, quantity, quantity, text, text).map(
  ([base, asset, amount, fraction, beneficiaryId, accrualPeriodId]) => syntheticEntitlement({
    ...base, asset, amount, carriedFraction: { millionthsOfBaseUnit: fraction }, beneficiaryId, accrualPeriodId,
  }),
);
const period = fc.tuple(common, at, at).map(([base, startsAt, endsAt]) => syntheticPeriod({ ...base, startsAt, endsAt }));
const receipt = fc.tuple(common, asset, quantity, text, text, text).map(
  ([base, asset, amount, beneficiaryId, claimRequestId, idempotencyKey]) =>
    syntheticReceipt({ ...base, asset, amount, beneficiaryId, claimRequestId, idempotencyKey }),
);
const recordSet = fc.tuple(journal, entitlement, period, receipt);

// The four table shapes must all round-trip on each run, including wide quantities,
// distinct evidence states, Unicode IDs and timestamps.
test("ledger codecs preserve all four generated record shapes and own their decoded objects", () => {
  fc.assert(fc.property(recordSet, records => {
    for (const input of records) {
      assert.equal(input.synthetic, true);
      const parsed = parseRecord(input, false);
      assert.deepEqual(parsed, input);
      assert.notEqual(parsed, input);
      assert.notEqual(parsed.evidence, input.evidence);
      assert.deepEqual(parseRecord(JSON.parse(encodeRecord(input)), true), input);
      const decoded = decodeRecord(encodeRecord(input));
      assert.deepEqual(decoded, input);
      assert.equal(encodeRecord(decoded), encodeRecord(parsed));
      // JSON object field order carries no meaning.
      const reversed = Object.fromEntries(Object.entries(input).reverse());
      assert.deepEqual(parseRecord(reversed, false), input);
      assert.deepEqual(parseRecord(Object.assign(Object.create(null), input), false), input);
    }
  }), runs);
});

test("ledger validators reject generated missing, mistyped and invalid closed-shape fields", () => {
  fc.assert(fc.property(recordSet, text, (records, invalidText) => {
    for (const record of records) {
      for (const key of Object.keys(record).filter(key => key !== "synthetic")) {
        const { [key]: _, ...withoutField } = record as unknown as Record<string, unknown>;
        assert.throws(() => parseRecord(withoutField, false));
      }
      for (const input of [
        { ...record, kind: invalidText }, { ...record, id: "" },
        { ...record, evidence: { status: invalidText } },
        { ...record, recordedAt: invalidText }, { ...record, synthetic: false },
      ]) assert.throws(() => parseRecord(input, false));
      if (record.kind !== "accrualPeriod") {
        for (const input of [
          { ...record, amount: 1 }, { ...record, amount: -record.amount - 1n },
          { ...record, asset: { ...record.asset, kind: invalidText } },
          { ...record, asset: { ...record.asset, decimals: -1 } },
        ]) assert.throws(() => parseRecord(input, false));
        assert.throws(() => parseRecord({ ...JSON.parse(encodeRecord(record)), amount: invalidText }, true));
      }
    }
    const [entry, accrual] = records;
    assert.throws(() => parseRecord({ ...entry, beneficiary: { status: invalidText } }, false));
    assert.throws(() => parseRecord({ ...entry, debitAccount: { ...entry.debitAccount, fundClass: invalidText } }, false));
    assert.throws(() => parseRecord({ ...accrual, carriedFraction: { millionthsOfBaseUnit: "invalid" } }, false));
    const belowZero = -accrual.carriedFraction.millionthsOfBaseUnit - 1n;
    assert.throws(() => parseRecord({ ...accrual, carriedFraction: { millionthsOfBaseUnit: belowZero } }, false));
    assert.throws(() => parseRecord({ ...accrual, carriedFraction: [] }, false));
  }), { ...runs, seed: runs.seed + 1 });
});

test("ledger integer JSON parser preserves integral metadata and ordinary string content, rejects incomplete objects", () => {
  fc.assert(fc.property(fc.maxSafeInteger(), text, fc.nat(), (value, label, pos) => {
    const sample = { synthetic: true, value, label };
    const raw = JSON.stringify(sample);
    assert.deepEqual(parseIntegerJson(raw), sample);
    assert.deepEqual(parseIntegerJson(JSON.stringify(sample, null, 2)), sample);
    assert.throws(() => parseIntegerJson(raw.slice(0, pos % raw.length)));
  }), { ...runs, seed: runs.seed + 2 });
});

const positive = fc.integer({ min: 1, max: Number.MAX_SAFE_INTEGER });
const nonnegative = fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER });
const bps = fc.integer({ min: 0, max: 10000 });
const planningConfig = fc.record({
  status: fc.constant("PREFERRED planning values, not final" as const),
  holderPeriodHours: positive, splitChangeNoticeDays: positive, charityReplacementDays: positive,
  claimThresholdUsdCents: nonnegative, claimChargeCapBps: bps,
  boostCap: fc.record({ kind: fc.constant("lesser-of" as const), scope: fc.constant("per-project" as const),
    usdCents: nonnegative, eligibleProgrammeFundsBps: bps, windowDays: positive }, { noNullPrototype: true }),
}, { noNullPrototype: true });

test("ledger planning config parser and raw loader preserve generated metadata, without applying policy", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-ledger-planning-properties-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // The existing closed config shape deliberately has no synthetic marker field.
  const path = join(dir, "planning.synthetic.json");
  fc.assert(fc.property(planningConfig, config => {
    const output = parseLedgerConfig(config);
    assert.deepEqual(output, config);
    assert.notEqual(output, config);
    assert.notEqual(output.boostCap, config.boostCap);
    assert.ok(Object.isFrozen(output));
    assert.ok(Object.isFrozen(output.boostCap));
    const raw = JSON.stringify(config);
    writeFileSync(path, raw);
    assert.deepEqual(loadLedgerConfig(path), config);
    writeFileSync(path, raw.slice(0, -1));
    assert.throws(() => loadLedgerConfig(path), LedgerConfigError);
    for (const changed of [
      { ...config, claimChargeCapBps: 10001 }, { ...config, holderPeriodHours: 0 },
      { ...config, claimThresholdUsdCents: -1 }, { ...config, boostCap: { ...config.boostCap, windowDays: 0 } },
      { ...config, boostCap: { ...config.boostCap, eligibleProgrammeFundsBps: 10001 } },
    ]) assert.throws(() => parseLedgerConfig(changed), LedgerConfigError);
  }), { ...runs, seed: runs.seed + 3 });
});

// A row's timestamp is supplied evidence, not an ordering or authorization rule.
// The independent model records only first occurrences in order of append.
const replayOrder = fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 4, maxLength: 10 });
function appendHistory(store: LedgerStore, records: readonly LedgerRecord[], order: readonly number[]): LedgerRecord[] {
  const expected: LedgerRecord[] = [];
  const seen = new Set<number>();
  for (const index of [...order, 3, 0, 1, 2]) {
    const input = structuredClone(records[index]);
    if (seen.has(index)) {
      assert.equal(store.append(input), "duplicate");
    } else {
      assert.equal(store.append(input), "appended");
      seen.add(index);
      expected.push(records[index]);
    }
    Reflect.set(input, "id", "synthetic-edited-input");
    assert.deepEqual(store.records(), expected);
    Reflect.set(store.records()[0], "recordedAt", "synthetic-edited-read");
    assert.deepEqual(store.records(), expected);
  }
  for (const row of records) {
    const changed = { ...row, recordedAt: row.recordedAt === "1900-01-01T00:00:00.000Z" ?
      "1900-01-02T00:00:00.000Z" : "1900-01-01T00:00:00.000Z" };
    assert.throws(() => store.append(changed), RecordConflictError);
    if (row.kind === "journalEntry" || row.kind === "claimReceipt") {
      assert.throws(() => store.append({ ...row, id: row.id + "-other" }), RecordConflictError);
    }
  }
  assert.deepEqual(store.records(), expected);
  return expected;
}

test("in-memory ledger append-state properties match the independent first-occurrence history", () => {
  fc.assert(fc.property(recordSet, replayOrder, (records, order) => {
    appendHistory(new InMemoryLedgerStore(), records, order);
  }), { ...runs, seed: runs.seed + 4 });
});

test("single-writer file ledger append-state properties preserve complete rows and replay after restart", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-ledger-history-properties-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "ledger.synthetic.jsonl");
  fc.assert(fc.property(recordSet, replayOrder, fc.nat(), (records, order, cut) => {
    try {
      const expected = appendHistory(new FileLedgerStore(path), records, order);
      const before = readFileSync(path);
      const reopened = new FileLedgerStore(path);
      assert.deepEqual(reopened.records(), expected);
      for (const row of records) assert.equal(reopened.append(row), "duplicate");
      assert.deepEqual(readFileSync(path), before);
      // Interrupt the final line at an arbitrary position, not a whole-row deletion.
      const finalRecord = before.lastIndexOf(0x0a, before.length - 2) + 1;
      const torn = before.subarray(0, finalRecord + 1 + cut % (before.length - finalRecord - 1));
      writeFileSync(path, torn);
      assert.throws(() => new FileLedgerStore(path));
      assert.deepEqual(readFileSync(path), torn);
    } finally {
      rmSync(path, { force: true });
    }
  }), { ...runs, seed: runs.seed + 5 });
});

test("one file-store owner handles queued append callers without losing valid records or adding duplicate rows", async t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-ledger-queued-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "ledger.synthetic.jsonl");
  const owner = new FileLedgerStore(path);
  const rows = [syntheticReceipt(), syntheticPeriod(), syntheticJournal(), syntheticEntitlement()];
  const outcomes = await Promise.all([...rows, ...rows].map(async row => {
    await Promise.resolve();
    return owner.append(structuredClone(row));
  }));
  assert.deepEqual(outcomes, [...rows.map(() => "appended"), ...rows.map(() => "duplicate")]);
  assert.deepEqual(new FileLedgerStore(path).records(), rows);
});

test("claimStatus: exact scope, insertion order, no eligibility inference", () => {
  fc.assert(fc.property(recordSet, text, text, fc.boolean(), fc.boolean(), fc.boolean(), beneficiary, (rows, projectId, beneficiaryId, journalProjectMatches, journalBeneficiaryMatches, receiptMatches, suppliedBeneficiary) => {
    const [entry, accrued, interval, paid] = rows;
    const nearbyProject = projectId + "-other";
    const scopedEntry = { ...entry, projectId: journalProjectMatches ? projectId : nearbyProject,
      beneficiary: suppliedBeneficiary.status === "observed" ? { ...suppliedBeneficiary, value: journalBeneficiaryMatches ? beneficiaryId : beneficiaryId + "-other" } : suppliedBeneficiary };
    const scopedReceipt = { ...paid, projectId, beneficiaryId: receiptMatches ? beneficiaryId : beneficiaryId + "-other" };
    const supplied = [scopedReceipt, { ...accrued, projectId, beneficiaryId }, scopedEntry, { ...interval, projectId }];
    const store = new InMemoryLedgerStore();
    for (const row of supplied) store.append(row);
    const journalMatches = journalProjectMatches && scopedEntry.beneficiary.status === "observed" && scopedEntry.beneficiary.value === beneficiaryId;
    const expected = [ ...(receiptMatches ? [scopedReceipt] : []), ...(journalMatches ? [scopedEntry] : []) ];
    const status: ClaimStatus = expected.length ? { status: "observed", facts: expected } : { status: "unknown" };
    assert.deepEqual(claimStatus(store, projectId, beneficiaryId), status);
    assert.deepEqual(createClaimStatusQuery(store).claimStatus(projectId, beneficiaryId), status);
    assert.equal(canClaim(syntheticClaimRequest({ projectId, beneficiaryId }), status), false);
  }), { ...runs, seed: runs.seed + 6 });
});

test("opaque Unicode identities stay distinct and large supplied fact labels retain their exact spelling", () => {
  const store = new InMemoryLedgerStore();
  const rows = ["synthetic-café", "synthetic-cafe\u0301", "synthetic-α", "synthetic-а", "synthetic-a"].map(
    (id, index) => syntheticPeriod({ id, projectId: "synthetic-label-" + "🌱".repeat(4096), recordedAt: index % 2 ?
      "2026-01-01T00:00:00.000Z" : "2025-12-31T23:00:00.000Z" }),
  );
  for (const row of rows) assert.equal(store.append(row), "appended");
  assert.deepEqual(store.records(), rows);
  for (const row of rows) assert.deepEqual(decodeRecord(encodeRecord(row)), row);
});

const claimRequest: fc.Arbitrary<ClaimRequest> = fc.tuple(common, text, text, asset, units, text, reference, asset, fc.integer({ min: 0, max: 2 }))
  .map(([{ id, projectId }, beneficiaryId, beneficiaryInstructionId, assetOwed, amount, idempotencyKey, evidence, otherAsset, mode]) =>
    syntheticClaimRequest({ id, projectId, beneficiaryId, beneficiaryInstructionId, assetOwed, amount, idempotencyKey,
      conversionConsent: mode === 0 ? { status: "unknown" } : mode === 1 ? { status: "unavailable", reason: "synthetic absent consent" } :
        { status: "observed", value: { id: "synthetic-consent", claimRequestId: id, fromAsset: assetOwed, toAsset: otherAsset }, evidence },
    }));

test("canClaim denies supplied generated requests under every claim status, including unavailable and observed facts", () => {
  fc.assert(fc.property(claimRequest, journal, receipt, (request, entry, paid) => {
    for (const status of [
      { status: "unknown" }, { status: "unavailable", reason: "synthetic store unavailable" },
      { status: "observed", facts: [entry, paid] },
    ] satisfies ClaimStatus[]) assert.equal(canClaim(request, status), false);
    assert.deepEqual(NO_FUNDING_SOURCE.available(request.projectId, request.assetOwed), {
      status: "disabled", asset: request.assetOwed, units: 0n,
    });
  }), { ...runs, seed: runs.seed + 7 });
  // The gate remains closed at runtime even if the caller supplied no request or status.
  assert.equal(canClaim(undefined as unknown as ClaimRequest, undefined as unknown as ClaimStatus), false);
});

function assertPending(site: string, op: () => unknown): void {
  assert.throws(op, (error: unknown) => {
    assert.ok(isFrontierPending(error));
    assert.equal(error.item, "F5");
    assert.equal(error.question, "Q03");
    assert.equal(error.site, "@bark/ledger." + site);
    return true;
  });
}

test("accrue always reports the frontier boundary for generated supplied records", () => {
  fc.assert(fc.property(period, fc.array(journal, { maxLength: 4 }), (interval, rows) => {
    assertPending("accrue", () => accrue(interval, rows));
  }), { ...runs, seed: runs.seed + 8 });
});

test("settle always reports the frontier boundary for generated supplied records", () => {
  fc.assert(fc.property(claimRequest, fc.array(entitlement, { maxLength: 4 }), (request, rows) => {
    assertPending("settle", () => settle(request, rows));
  }), { ...runs, seed: runs.seed + 9 });
});

test("splitCreatorShare always reports the frontier boundary for generated supplied records", () => {
  fc.assert(fc.property(asset, units, fc.array(fc.record({
    source: fc.constant("creator-share" as const), beneficiaryInstructionId: text,
    shareMillionths: units, evidence: recordEvidence,
  }), { maxLength: 4 }), (asset, units, directions) => {
    assertPending("splitCreatorShare", () => splitCreatorShare({ asset, units }, directions));
  }), { ...runs, seed: runs.seed + 10 });
});

test("holderWeights always reports the frontier boundary for generated supplied records", () => {
  const holdings = fc.array(fc.tuple(text, asset, units, reference).map(([beneficiaryId, asset, units, evidence]) => ({
    beneficiaryId, holding: { status: "observed" as const, value: { asset, units }, evidence },
  })), { maxLength: 4 });
  fc.assert(fc.property(period, holdings, (interval, observations) => {
    assertPending("holderWeights", () => holderWeights(interval, observations));
  }), { ...runs, seed: runs.seed + 11 });
});
