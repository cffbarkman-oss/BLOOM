import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryRepository } from "@bark/project";
import {
  LISTING_ANOMALY_CODES, ListingService,
  type AdmissionPolicy, type AdmissionSubject, type DelistReason, type ListingAnomalyCode, type ListingHistory, type ListingRecord,
} from "../src/index.js";
import {
  LISTING_ADMISSION_BLOCKERS, LISTING_BLOCKER_KINDS, summarizeMarketListingHealth,
  type ListingAdmissionBlocker, type MarketListingHealthInput,
} from "../src/listing-health-audit.js";

// Synthetic, offline fixtures only: no network, no keys, no funds.
const reference = { id: "origin-ref", source: "synthetic-origin", observedAt: "2026-12-05T00:00:00.000Z" } as const;
const at = (second: number) => `2026-12-05T00:00:${String(second).padStart(2, "0")}.000Z`;
const origins = {
  bark: { status: "observed", value: "bark-launched", evidence: reference },
  external: { status: "observed", value: "external", evidence: reference },
  unknown: { status: "unknown" },
  unavailable: { status: "unavailable", reason: "synthetic outage" },
} as const satisfies Record<string, AdmissionSubject["origin"]>;

interface Entry { readonly record: ListingRecord; readonly history: ListingHistory; readonly subject: AdmissionSubject }

/** One project taken through the real listing service, so clean fixtures are what the service writes. */
function entry(projectId: string, origin: AdmissionSubject["origin"], delist?: DelistReason, policy?: AdmissionPolicy): Entry {
  const service = new ListingService(new InMemoryRepository<ListingRecord>(() => at(0)), policy);
  const subject = { projectId, origin };
  let history = service.review(subject, "reviewer-synthetic", at(1));
  if (delist !== undefined) history = service.delist(projectId, delist, "remover-synthetic", at(2))!;
  return { record: history.record, history, subject };
}
function inputOf(...entries: readonly Entry[]): MarketListingHealthInput {
  return { records: entries.map(e => e.record), histories: entries.map(e => e.history), subjects: entries.map(e => e.subject) };
}
/** The same change applied to the current record and to its last retained revision. */
function rewritten(base: Entry, change: object): Entry {
  const record = { ...base.record, ...change } as ListingRecord;
  return { ...base, record, history: { record, history: [...base.history.history.slice(0, -1), record] } };
}
function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}
const nonZero = (tally: Readonly<Record<string, number>>) => Object.fromEntries(Object.entries(tally).filter(([, count]) => count !== 0));
const loose = (value: unknown) => value as never;

test("an empty registry is empty, never admitted, and every tally is an explicit zero", () => {
  const report = summarizeMarketListingHealth({ records: [], histories: [], subjects: [] });
  assert.equal(report.status, "empty");
  assert.deepEqual([report.total, report.admissible, report.blocked], [0, 0, 0]);
  assert.deepEqual(report.records.byStatus, { listed: 0, pending: 0, refused: 0, delisted: 0 });
  assert.deepEqual(report.histories, { total: 0, malformed: 0, revisions: 0, admissions: 0, delists: 0, originChanges: 0, anomalies: [] });
  assert.deepEqual(report.byPolicyState, { admitted: 0, pending: 0, refused: 0, unevaluated: 0 });
  assert.deepEqual(Object.keys(report.anomaliesByCode.records), [...LISTING_ANOMALY_CODES]);
  assert.deepEqual(Object.keys(report.anomaliesByCode.histories), [...LISTING_ANOMALY_CODES]);
  assert.deepEqual(Object.keys(report.blockersByCode), [...LISTING_ADMISSION_BLOCKERS]);
  for (const tally of [report.anomaliesByCode.records, report.anomaliesByCode.histories, report.blockersByCode])
    assert.deepEqual(nonZero(tally), {});
  assert.deepEqual(report.listings, []);
  assert.deepEqual(report.unmatched, []);
});

test("clean Bark listings are admitted, whatever order the inputs arrive in", () => {
  const a = entry("p-a", origins.bark);
  const b = entry("p-b", origins.bark);
  const report = summarizeMarketListingHealth({
    records: [a.record, b.record], histories: [b.history, a.history], subjects: [b.subject, a.subject],
  });
  const policy = { state: "admitted", reason: "bark-origin-observed", origin: "observed" };
  assert.equal(report.status, "admitted");
  assert.deepEqual([report.total, report.admissible, report.blocked], [2, 2, 0]);
  assert.deepEqual(report.listings, [
    { position: 0, id: "p-a", status: "listed", policy, admissible: true, blockers: [] },
    { position: 1, id: "p-b", status: "listed", policy, admissible: true, blockers: [] },
  ]);
  assert.deepEqual(report.byPolicyState, { admitted: 2, pending: 0, refused: 0, unevaluated: 0 });
  assert.deepEqual([report.histories.revisions, report.histories.admissions, report.histories.delists], [2, 2, 0]);
  assert.deepEqual(nonZero(report.blockersByCode), {});
});

test("an external origin is refused by policy, which is no anomaly", () => {
  const report = summarizeMarketListingHealth(inputOf(entry("p-ok", origins.bark), entry("p-ext", origins.external)));
  assert.equal(report.status, "blocked");
  assert.deepEqual(report.listings[1], {
    position: 1, id: "p-ext", status: "refused",
    policy: { state: "refused", reason: "external-origin-observed", origin: "observed" },
    admissible: false, blockers: ["not-listed", "policy-refused"],
  });
  assert.deepEqual(report.byPolicyState, { admitted: 1, pending: 0, refused: 1, unevaluated: 0 });
  assert.deepEqual(nonZero(report.blockersByCode), { "not-listed": 1, "policy-refused": 1 });
  assert.deepEqual(report.records.anomalies, []);
  assert.deepEqual([report.admissible, report.blocked], [1, 1]);
});

test("an external listing recorded as admitted is caught by the policy", () => {
  const listed = entry("p-forged", origins.bark);
  const report = summarizeMarketListingHealth(inputOf({ ...listed, subject: { projectId: "p-forged", origin: origins.external } }));
  assert.equal(report.status, "flagged");
  assert.equal(report.listings[0].status, "listed");
  assert.deepEqual(report.listings[0].blockers, ["policy-refused", "policy-decision-mismatch"]);
  // The record and history look clean on their own; only the policy join exposes it.
  assert.deepEqual(report.records.anomalies, []);
  assert.deepEqual(report.histories.anomalies, []);
});

test("unknown and unavailable origins both block a listing and stay distinct", () => {
  const report = summarizeMarketListingHealth(inputOf(entry("p-unk", origins.unknown), entry("p-una", origins.unavailable)));
  assert.equal(report.status, "blocked");
  assert.deepEqual(report.listings.map(row => row.policy), [
    { state: "pending", reason: "origin-not-established", origin: "unknown" },
    { state: "pending", reason: "origin-not-established", origin: "unavailable" },
  ]);
  for (const row of report.listings) assert.deepEqual(row.blockers, ["not-listed", "policy-pending"]);
  assert.deepEqual(report.records.byOrigin, { unknown: 1, unavailable: 1, observed: 0 });
  // The policy decision is the same for both, so only the origin fact can tell them apart.
  const pending = entry("p-unk", origins.unknown);
  const moved = summarizeMarketListingHealth(inputOf({ ...pending, subject: { projectId: "p-unk", origin: origins.unavailable } }));
  assert.equal(moved.status, "flagged");
  assert.deepEqual(moved.listings[0].blockers, ["not-listed", "origin-state-mismatch", "policy-pending"]);
});

test("a delisted Bark listing stays blocked although the policy still admits its origin", () => {
  const report = summarizeMarketListingHealth(inputOf(entry("p-gone", origins.bark, "owner-request")));
  assert.equal(report.status, "blocked");
  assert.equal(report.listings[0].status, "delisted");
  assert.equal(report.listings[0].policy?.state, "admitted");
  assert.deepEqual(report.listings[0].blockers, ["not-listed"]);
  assert.equal(report.admissible, 0);
  assert.equal(report.records.byDelistReason["owner-request"], 1);
  assert.deepEqual([report.histories.revisions, report.histories.admissions, report.histories.delists], [2, 1, 1]);
});

test("record and history anomalies are counted by code, per source", () => {
  const broken = rewritten(entry("p-bad", origins.bark), { delistReason: "administrative" });
  const report = summarizeMarketListingHealth(inputOf(entry("p-ok", origins.bark), broken));
  assert.equal(report.status, "flagged");
  assert.deepEqual(nonZero(report.anomaliesByCode.records), { "reason-without-delist": 1 });
  assert.deepEqual(nonZero(report.anomaliesByCode.histories), { "reason-without-delist": 1 });
  assert.deepEqual(report.histories.anomalies, [{ history: 1, position: 0, id: "p-bad", code: "reason-without-delist" }]);
  assert.deepEqual(report.listings.map(row => row.blockers), [[], ["record-anomaly", "history-anomaly"]]);
  assert.deepEqual([report.admissible, report.blocked], [1, 1]);
});

test("a defect in an old revision blocks a listing whose current record is clean", () => {
  const { record, subject } = entry("p-old", origins.bark);
  const early = { ...record, audit: { ...record.audit, at: at(9) } };
  const report = summarizeMarketListingHealth({ records: [record], histories: [{ record, history: [early, record] }], subjects: [subject] });
  assert.deepEqual(report.records.anomalies, []);
  assert.deepEqual(nonZero(report.anomaliesByCode.histories), { "time-went-backwards": 1 });
  assert.deepEqual(report.listings[0].blockers, ["history-anomaly"]);
  assert.equal(report.status, "flagged");
});

test("missing history and missing subject are gaps, never a pass", () => {
  const { record, history, subject } = entry("p-gap", origins.bark);
  const noHistory = summarizeMarketListingHealth({ records: [record], histories: [], subjects: [subject] });
  assert.equal(noHistory.status, "incomplete");
  assert.deepEqual(noHistory.listings[0].blockers, ["history-missing"]);
  const noSubject = summarizeMarketListingHealth({ records: [record], histories: [history], subjects: [] });
  assert.equal(noSubject.status, "incomplete");
  assert.deepEqual(noSubject.listings[0].blockers, ["subject-missing"]);
  assert.equal(noSubject.listings[0].policy, null);
  assert.deepEqual(noSubject.byPolicyState, { admitted: 0, pending: 0, refused: 0, unevaluated: 1 });
});

test("histories and subjects without a record are reported and prevent an admitted registry", () => {
  const kept = entry("p-kept", origins.bark);
  const lost = entry("p-lost", origins.bark);
  const report = summarizeMarketListingHealth({
    records: [kept.record], histories: [kept.history, lost.history], subjects: [lost.subject, kept.subject],
  });
  assert.equal(report.status, "incomplete");
  assert.deepEqual([report.total, report.admissible], [1, 1]);
  assert.deepEqual(report.unmatched, [
    { source: "history", position: 1, id: "p-lost" },
    { source: "subject", position: 0, id: "p-lost" },
  ]);
  // A registry that lost every record is not an empty one.
  const emptied = summarizeMarketListingHealth({ records: [], histories: [lost.history], subjects: [] });
  assert.equal(emptied.status, "incomplete");
  // Two unmatched subjects for one project are ambiguous, not only unaccounted.
  const twice = summarizeMarketListingHealth({ records: [], histories: [], subjects: [lost.subject, lost.subject] });
  assert.equal(twice.status, "flagged");
});

test("duplicate records, histories and subjects block every copy, first one included", () => {
  const { record, history, subject } = entry("p-dup", origins.bark);
  const report = summarizeMarketListingHealth({ records: [record, record], histories: [history, history], subjects: [subject, subject] });
  assert.equal(report.status, "flagged");
  assert.deepEqual(report.listings.map(row => row.blockers), [
    ["duplicate-record", "duplicate-history", "duplicate-subject"],
    ["record-anomaly", "duplicate-record", "duplicate-history", "duplicate-subject"],
  ]);
  assert.deepEqual(nonZero(report.anomaliesByCode.records), { "duplicate-id": 1 });
  // Which subject is right is unknown, so the policy is not applied to either.
  assert.deepEqual(report.listings.map(row => row.policy), [null, null]);
});

test("a record that differs from its own history is a mismatch", () => {
  const delisted = entry("p-stale", origins.bark, "listing-policy");
  const report = summarizeMarketListingHealth({
    records: [delisted.history.history[0]], histories: [delisted.history], subjects: [delisted.subject],
  });
  // The registry still shows "listed" while the history already ended in a delist.
  assert.equal(report.listings[0].status, "listed");
  assert.deepEqual(report.listings[0].blockers, ["history-record-mismatch"]);
  assert.deepEqual(nonZero(report.anomaliesByCode.histories), {});
  assert.equal(report.status, "flagged");
});

test("a recorded state or reason alone is enough to disagree with the policy", () => {
  const decisions = [
    { state: "refused", reason: "bark-origin-observed" },
    { state: "admitted", reason: "configured-policy" },
  ] as const;
  const blockers = decisions.map(decision => {
    const policy: AdmissionPolicy = { evaluate: () => ({ ...decision, evidenceReferences: [reference] }) };
    return summarizeMarketListingHealth(inputOf(entry("p-host", origins.bark, undefined, policy))).listings[0].blockers;
  });
  assert.deepEqual(blockers, [["not-listed", "policy-decision-mismatch"], ["policy-decision-mismatch"]]);
});

test("defects in unmatched entries flag the registry on their own", () => {
  const kept = inputOf(entry("p-kept", origins.bark));
  const lost = rewritten(entry("p-lost", origins.bark), { delistReason: "administrative" });
  const cases: readonly MarketListingHealthInput[] = [
    { ...kept, histories: [...kept.histories, loose({})] },
    { ...kept, histories: [...kept.histories, lost.history] },
    { ...kept, subjects: [...kept.subjects, loose({ projectId: "p-lost" })] },
  ];
  for (const input of cases) {
    const report = summarizeMarketListingHealth(input);
    assert.equal(report.status, "flagged");
    assert.equal(report.unmatched.length, 1);
    assert.equal(report.listings[0].admissible, true);
  }
});

test("an origin established on a later review is a counted change, not an anomaly", () => {
  const service = new ListingService(new InMemoryRepository<ListingRecord>(() => at(0)));
  service.review({ projectId: "p-late", origin: origins.unavailable }, "reviewer-synthetic", at(1));
  const subject = { projectId: "p-late", origin: origins.bark };
  const history = service.review(subject, "reviewer-synthetic", at(2));
  const report = summarizeMarketListingHealth({ records: [history.record], histories: [history], subjects: [subject] });
  assert.equal(report.status, "admitted");
  assert.deepEqual(report.histories, { total: 1, malformed: 0, revisions: 2, admissions: 2, delists: 0, originChanges: 1, anomalies: [] });
});

test("the same decision resting on other evidence is told apart from another decision", () => {
  const base = entry("p-ev", origins.bark);
  const fresh = { ...origins.bark, evidence: { ...reference, observedAt: at(30) } };
  const evidence = summarizeMarketListingHealth(inputOf({ ...base, subject: { projectId: "p-ev", origin: fresh } }));
  assert.equal(evidence.status, "flagged");
  assert.deepEqual(evidence.listings[0].blockers, ["policy-evidence-mismatch"]);
  // A wider host policy admits an external origin; the Bark-only audit does not follow it.
  const wider: AdmissionPolicy = {
    evaluate: () => ({ state: "admitted", reason: "configured-policy", evidenceReferences: [reference] }),
  };
  const configured = summarizeMarketListingHealth(inputOf(entry("p-wide", origins.external, undefined, wider)));
  assert.equal(configured.listings[0].status, "listed");
  assert.deepEqual(configured.listings[0].blockers, ["policy-refused", "policy-decision-mismatch"]);
});

test("subjects the policy cannot judge fail closed instead of throwing", () => {
  const base = entry("p-sub", origins.bark);
  const bad: readonly unknown[] = [
    { projectId: "p-sub" },
    { projectId: "p-sub", origin: null },
    { projectId: "p-sub", origin: { status: "safe" } },
    { projectId: "p-sub", origin: { status: "observed", value: "bark-launched" } },
    { projectId: "p-sub", origin: { ...origins.bark, value: "Bark-launched" } },
    { projectId: "p-sub", origin: { ...origins.bark, evidence: { ...reference, observedAt: "2026-12-05" } } },
  ];
  for (const subject of bad) {
    const report = summarizeMarketListingHealth({ ...inputOf(base), subjects: [loose(subject)] });
    assert.equal(report.status, "flagged", JSON.stringify(subject));
    assert.deepEqual(report.listings[0].blockers, ["subject-malformed"], JSON.stringify(subject));
    assert.equal(report.listings[0].policy, null);
  }
});

test("malformed records and histories are reported in place, holes included", () => {
  const { record, history, subject } = entry("p-ok", origins.bark);
  const records: unknown[] = [null, record];
  records.length = 3; // position 2 is a hole
  const report = summarizeMarketListingHealth({
    records: loose(records), histories: [history, loose("text"), loose({ record: { id: "p-none" } })], subjects: [subject, loose(null)],
  });
  assert.equal(report.status, "flagged");
  assert.deepEqual(report.listings.map(row => row.admissible), [false, true, false]);
  for (const position of [0, 2]) assert.deepEqual(report.listings[position], {
    position, id: null, status: null, policy: null, admissible: false,
    blockers: ["record-anomaly", "not-listed", "history-missing", "subject-missing"],
  });
  assert.equal(report.anomaliesByCode.records["malformed-record"], 2);
  assert.deepEqual([report.histories.total, report.histories.malformed, report.histories.revisions], [3, 2, 1]);
  assert.deepEqual(report.unmatched, [
    { source: "history", position: 1, id: null },
    { source: "history", position: 2, id: "p-none" },
    { source: "subject", position: 1, id: null },
  ]);
  const noList = summarizeMarketListingHealth({ records: [record], histories: [loose({ record })], subjects: [subject] });
  assert.deepEqual(noList.listings[0].blockers, ["history-malformed"]);
  const holed: unknown[] = [];
  holed[1] = record; // revision 0 is a hole
  const holedHistory = summarizeMarketListingHealth({
    records: [record], histories: [loose({ record, history: holed })], subjects: [subject],
  });
  assert.equal(holedHistory.anomaliesByCode.histories["malformed-record"], 1);
  assert.deepEqual(holedHistory.listings[0].blockers, ["history-anomaly"]);
});

test("project ids that collide with object members are ordinary ids", () => {
  const ids = ["__proto__", "constructor", "toString"];
  const report = summarizeMarketListingHealth(inputOf(...ids.map(id => entry(id, origins.bark))));
  assert.equal(report.status, "admitted");
  assert.deepEqual(report.listings.map(row => row.id), ids);
  const lone = summarizeMarketListingHealth({ records: [entry("constructor", origins.bark).record], histories: [], subjects: [] });
  assert.deepEqual(lone.listings[0].blockers, ["history-missing", "subject-missing"]);
});

test("every anomaly code raised by a record holds that record back", () => {
  const base = entry("p-each", origins.bark);
  const { admission, audit } = base.record;
  const changes: readonly (readonly [ListingAnomalyCode, object])[] = [
    ["unknown-status", { status: "archived" }],
    ["unknown-origin", { originState: "safe" }],
    ["unknown-admission-state", { admission: { ...admission, state: "maybe" } }],
    ["unknown-admission-reason", { admission: { ...admission, reason: "trusted" } }],
    ["invalid-admission-evidence", { admission: { ...admission, evidenceReferences: [] } }],
    ["unknown-delist-reason", { delistReason: "bogus" }],
    ["delisted-without-reason", { status: "delisted" }],
    ["reason-without-delist", { delistReason: "administrative" }],
    ["admission-status-mismatch", { status: "pending" }],
    ["unknown-audit-action", { audit: { ...audit, action: "edit" } }],
    ["audit-status-mismatch", { audit: { ...audit, status: "refused" } }],
    ["audit-reason-mismatch", { audit: { ...audit, reason: "configured-policy" } }],
    ["invalid-audit-actor", { audit: { ...audit, actorId: " " } }],
    ["invalid-audit-time", { audit: { ...audit, at: "yesterday" } }],
  ];
  for (const [code, change] of changes) {
    const report = summarizeMarketListingHealth(inputOf(rewritten(base, change)));
    assert.equal(report.status, "flagged", code);
    assert.equal(report.admissible, 0, code);
    assert.equal(report.anomaliesByCode.records[code], 1, code);
    assert.equal(report.anomaliesByCode.histories[code], 1, code);
    assert.ok(report.listings[0].blockers.includes("record-anomaly"), code);
  }
});

test("the worst blocker kind decides the status and tallies add up", () => {
  const clean = entry("p-1", origins.bark);
  const policy = entry("p-2", origins.external);
  const gap = entry("p-3", origins.bark);
  const broken = rewritten(entry("p-4", origins.bark), { delistReason: "administrative" });
  const gapInput: MarketListingHealthInput = {
    records: [clean.record, policy.record, gap.record],
    histories: [clean.history, policy.history],
    subjects: [clean.subject, policy.subject, gap.subject],
  };
  assert.equal(summarizeMarketListingHealth(inputOf(clean)).status, "admitted");
  assert.equal(summarizeMarketListingHealth(inputOf(clean, policy)).status, "blocked");
  assert.equal(summarizeMarketListingHealth(gapInput).status, "incomplete");
  const all = summarizeMarketListingHealth({
    records: [...gapInput.records, broken.record],
    histories: [...gapInput.histories, broken.history],
    subjects: [...gapInput.subjects, broken.subject],
  });
  assert.equal(all.status, "flagged");
  assert.deepEqual([all.total, all.admissible, all.blocked], [4, 1, 3]);
  assert.deepEqual(all.byPolicyState, { admitted: 3, pending: 0, refused: 1, unevaluated: 0 });
  const recount = {} as Record<ListingAdmissionBlocker, number>;
  for (const code of LISTING_ADMISSION_BLOCKERS) recount[code] = all.listings.filter(row => row.blockers.includes(code)).length;
  assert.deepEqual(all.blockersByCode, recount);
  assert.deepEqual(nonZero(recount), { "record-anomaly": 1, "not-listed": 1, "history-missing": 1, "history-anomaly": 1, "policy-refused": 1 });
});

test("the blocker vocabulary, order and kinds are pinned and frozen", () => {
  assert.deepEqual(Object.entries(LISTING_BLOCKER_KINDS), [
    ["record-anomaly", "contradiction"], ["duplicate-record", "contradiction"], ["not-listed", "policy"],
    ["history-missing", "gap"], ["duplicate-history", "contradiction"], ["history-malformed", "contradiction"],
    ["history-anomaly", "contradiction"], ["history-record-mismatch", "contradiction"],
    ["subject-missing", "gap"], ["duplicate-subject", "contradiction"], ["subject-malformed", "contradiction"],
    ["origin-state-mismatch", "contradiction"], ["policy-pending", "policy"], ["policy-refused", "policy"],
    ["policy-decision-mismatch", "contradiction"], ["policy-evidence-mismatch", "contradiction"],
  ]);
  assert.ok(Object.isFrozen(LISTING_BLOCKER_KINDS) && Object.isFrozen(LISTING_ADMISSION_BLOCKERS));
});

test("frozen input gives the same report twice and shares no state", () => {
  const input = inputOf(entry("p-a", origins.bark), entry("p-b", origins.external), entry("p-c", origins.bark, "administrative"));
  const snapshot = structuredClone(input);
  deepFreeze(input);
  const first = summarizeMarketListingHealth(input);
  const second = summarizeMarketListingHealth(input);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  // Spoiling one report must never leak into the input or a later report.
  (first.listings as unknown[]).length = 0;
  (first.blockersByCode as Record<string, number>)["not-listed"] = 99;
  assert.deepEqual(summarizeMarketListingHealth(input), second);
  assert.deepEqual(input, snapshot);
});

test("an input that is not three arrays is refused outright", () => {
  const valid = { records: [], histories: [], subjects: [] };
  assert.throws(() => summarizeMarketListingHealth(loose(null)), { name: "TypeError", message: "Listing records must be an array" });
  assert.throws(() => summarizeMarketListingHealth(loose({ ...valid, records: {} })), { name: "TypeError", message: "Listing records must be an array" });
  assert.throws(() => summarizeMarketListingHealth(loose({ ...valid, histories: undefined })), { name: "TypeError", message: "Listing histories must be an array" });
  assert.throws(() => summarizeMarketListingHealth(loose({ ...valid, subjects: "p" })), { name: "TypeError", message: "Admission subjects must be an array" });
});
