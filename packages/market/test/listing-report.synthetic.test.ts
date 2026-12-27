import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryRepository } from "@bark/project";
import {
  DELIST_REASONS, LISTING_ANOMALY_CODES, LISTING_ORIGINS, LISTING_STATUSES, ListingService,
  summarizeListingHistory, summarizeListingRecords,
  type AdmissionSubject, type DelistReason, type ListingHistory, type ListingRecord,
} from "../src/index.js";

// Synthetic, offline fixtures only: no network, no keys, no funds.
const reference = { id: "origin-ref", source: "synthetic-origin", observedAt: "2026-12-05T00:00:00.000Z" } as const;
const at = (second: number) => `2026-12-05T00:00:${String(second).padStart(2, "0")}.000Z`;
const origins = {
  bark: { status: "observed", value: "bark-launched", evidence: reference },
  external: { status: "observed", value: "external", evidence: reference },
  unknown: { status: "unknown" },
  unavailable: { status: "unavailable", reason: "synthetic outage" },
} as const satisfies Record<string, AdmissionSubject["origin"]>;

function service(): ListingService {
  return new ListingService(new InMemoryRepository<ListingRecord>(() => at(0)));
}
function reviewed(projectId: string, origin: AdmissionSubject["origin"], svc = service()): ListingHistory {
  return svc.review({ projectId, origin }, "reviewer-synthetic", at(1));
}
function delisted(projectId: string, reason: DelistReason, origin: AdmissionSubject["origin"] = origins.bark): ListingHistory {
  const svc = service();
  reviewed(projectId, origin, svc);
  return svc.delist(projectId, reason, "remover-synthetic", at(2))!;
}
const zero = <T extends string>(keys: readonly T[]) => Object.fromEntries(keys.map(key => [key, 0])) as Record<T, number>;
function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}
const codes = (anomalies: readonly { code: string; position: number | null }[]) =>
  anomalies.map(a => `${a.position}:${a.code}`);

test("empty record list gives zero counts and no anomalies", () => {
  const summary = summarizeListingRecords([]);
  assert.equal(summary.total, 0);
  assert.deepEqual(summary.byStatus, zero(LISTING_STATUSES));
  assert.deepEqual(summary.byDelistReason, zero(DELIST_REASONS));
  assert.deepEqual(summary.byOrigin, zero(LISTING_ORIGINS));
  assert.deepEqual(summary.statusByOrigin, { unknown: zero(LISTING_STATUSES), unavailable: zero(LISTING_STATUSES), observed: zero(LISTING_STATUSES) });
  assert.deepEqual(summary.unrecognized, { status: 0, origin: 0, admissionReason: 0, delistReason: 0 });
  assert.deepEqual(summary.anomalies, []);
});

test("each of the four listing statuses is counted exactly", () => {
  const records = [
    reviewed("p-listed", origins.bark).record,
    reviewed("p-refused", origins.external).record,
    reviewed("p-pending", origins.unknown).record,
    delisted("p-delisted", "owner-request").record,
  ];
  assert.deepEqual(records.map(r => r.status), ["listed", "refused", "pending", "delisted"]);
  const summary = summarizeListingRecords(records);
  assert.equal(summary.total, 4);
  assert.deepEqual(summary.byStatus, { listed: 1, pending: 1, refused: 1, delisted: 1 });
  assert.deepEqual(summary.byAdmissionReason, {
    "bark-origin-observed": 2, "external-origin-observed": 1, "origin-not-established": 1, "configured-policy": 0,
  });
  assert.deepEqual(summary.anomalies, []);
});

test("each delist reason has its own bucket", () => {
  const records = DELIST_REASONS.map((reason, i) => delisted(`p-${i}`, reason).record);
  const summary = summarizeListingRecords([...records, delisted("p-extra", "administrative").record]);
  assert.deepEqual(summary.byDelistReason, {
    "owner-request": 1, "listing-policy": 1, "source-unavailable": 1, administrative: 2,
  });
  assert.equal(summary.byStatus.delisted, 5);
  assert.equal(summary.unrecognized.delistReason, 0);
  assert.deepEqual(summary.anomalies, []);
});

test("unavailable origin is a fact, never counted as a delist", () => {
  const pendingUnavailable = reviewed("p-unavailable", origins.unavailable).record;
  const summary = summarizeListingRecords([pendingUnavailable]);
  assert.equal(pendingUnavailable.status, "pending");
  assert.equal(summary.byOrigin.unavailable, 1);
  assert.equal(summary.byStatus.delisted, 0);
  assert.deepEqual(summary.byDelistReason, zero(DELIST_REASONS));
  assert.equal(summary.byAdmissionReason["origin-not-established"], 1);
  assert.equal(summary.statusByOrigin.unavailable.pending, 1);
});

test("source-unavailable delist is policy and keeps the observed origin", () => {
  const record = delisted("p-src", "source-unavailable", origins.bark).record;
  const summary = summarizeListingRecords([record]);
  assert.equal(record.originState, "observed");
  assert.equal(summary.byDelistReason["source-unavailable"], 1);
  assert.deepEqual(summary.byOrigin, { unknown: 0, unavailable: 0, observed: 1 });
  assert.deepEqual(summary.statusByOrigin.observed, { listed: 0, pending: 0, refused: 0, delisted: 1 });
  assert.deepEqual(summary.statusByOrigin.unavailable, zero(LISTING_STATUSES));
  // The admission reason on the delisted record is still the original policy reason.
  assert.equal(summary.byAdmissionReason["bark-origin-observed"], 1);
});

test("delisted record with a null reason is flagged, not hidden", () => {
  const good = delisted("p-a", "listing-policy").record;
  const broken = { ...good, id: "p-b", delistReason: null } as ListingRecord;
  const summary = summarizeListingRecords([good, broken]);
  assert.equal(summary.byStatus.delisted, 2);
  assert.equal(summary.byDelistReason["listing-policy"], 1);
  assert.deepEqual(summary.anomalies, [
    { position: 1, id: "p-b", code: "delisted-without-reason" },
    { position: 1, id: "p-b", code: "audit-reason-mismatch" },
  ]);
});

test("non-delisted record carrying a delist reason is flagged", () => {
  const listed = reviewed("p-l", origins.bark).record;
  const broken = { ...listed, delistReason: "administrative" } as ListingRecord;
  const summary = summarizeListingRecords([broken]);
  assert.deepEqual(codes(summary.anomalies), ["0:reason-without-delist"]);
  // Counted where it claims to be, so the anomaly and the count agree.
  assert.equal(summary.byDelistReason.administrative, 1);
  assert.equal(summary.byStatus.listed, 1);
});

test("unknown vocabulary is counted as unrecognized, never as safe", () => {
  const base = reviewed("p-x", origins.bark).record;
  const weird = {
    ...base, id: "p-weird", status: "archived", originState: "safe", delistReason: "bogus",
    admission: { ...base.admission, state: "maybe", reason: "trusted" },
    audit: { ...base.audit, status: "archived", reason: "trusted" },
  } as unknown as ListingRecord;
  const summary = summarizeListingRecords([weird, base]);
  assert.deepEqual(summary.unrecognized, { status: 1, origin: 1, admissionReason: 1, delistReason: 1 });
  assert.deepEqual(summary.byOrigin, { unknown: 0, unavailable: 0, observed: 1 });
  assert.deepEqual(summary.byStatus, { listed: 1, pending: 0, refused: 0, delisted: 0 });
  assert.ok(!("safe" in summary.byOrigin));
  assert.deepEqual(codes(summary.anomalies), [
    "0:unknown-status", "0:unknown-origin", "0:unknown-admission-state", "0:unknown-admission-reason",
    "0:unknown-delist-reason", "0:reason-without-delist",
  ]);
  const statusSum = Object.values(summary.byStatus).reduce((a, b) => a + b, 0);
  assert.equal(statusSum + summary.unrecognized.status, summary.total);
});

test("malformed entries are flagged and non-array input throws", () => {
  const summary = summarizeListingRecords([null, 7, { id: "" }] as unknown as ListingRecord[]);
  assert.equal(summary.total, 3);
  assert.deepEqual(summary.unrecognized, { status: 3, origin: 3, admissionReason: 3, delistReason: 3 });
  assert.deepEqual(summary.anomalies.filter(a => a.code === "malformed-record").map(a => a.position), [0, 1, 2]);
  assert.deepEqual(summary.anomalies.slice(0, 2), [
    { position: 0, id: null, code: "malformed-record" }, { position: 1, id: null, code: "malformed-record" },
  ]);
  assert.throws(() => summarizeListingRecords("nope" as unknown as ListingRecord[]), TypeError);
  assert.throws(() => summarizeListingRecords(null as unknown as ListingRecord[]), TypeError);
});

test("a repeated project id is flagged at its later position", () => {
  const first = reviewed("p-dup", origins.bark).record;
  const other = reviewed("p-other", origins.unknown).record;
  const summary = summarizeListingRecords([first, other, first]);
  assert.deepEqual(summary.anomalies, [{ position: 2, id: "p-dup", code: "duplicate-id" }]);
  assert.equal(summary.total, 3);
});

test("output is deterministic and frozen input is never mutated", () => {
  const records = deepFreeze([
    reviewed("p-1", origins.bark).record,
    { ...reviewed("p-2", origins.bark).record, delistReason: "owner-request" } as ListingRecord,
    { ...delisted("p-3", "administrative").record, delistReason: null } as ListingRecord,
    reviewed("p-1", origins.unknown).record,
  ]);
  const before = structuredClone(records);
  const first = summarizeListingRecords(records);
  const second = summarizeListingRecords(records);
  assert.deepEqual(first, second);
  assert.deepEqual(records, before);
  assert.deepEqual(codes(first.anomalies), [
    "1:reason-without-delist", "2:delisted-without-reason", "2:audit-reason-mismatch", "3:duplicate-id",
  ]);
  const rank = (code: string) => LISTING_ANOMALY_CODES.indexOf(code as never);
  for (let i = 1; i < first.anomalies.length; i++) {
    const [a, b] = [first.anomalies[i - 1]!, first.anomalies[i]!];
    assert.ok(a.position! < b.position! || (a.position === b.position && rank(a.code) < rank(b.code)));
  }
});

test("valid service history yields ordered transitions and no anomalies", () => {
  const svc = service();
  svc.review({ projectId: "p-h", origin: origins.unknown }, "reviewer-synthetic", at(1));
  svc.review({ projectId: "p-h", origin: origins.bark }, "reviewer-synthetic", at(2));
  const history = svc.delist("p-h", "source-unavailable", "remover-synthetic", at(3))!;
  const audit = summarizeListingHistory(history);
  assert.equal(audit.id, "p-h");
  assert.equal(audit.revisions, 3);
  assert.deepEqual(audit.current, { status: "delisted", origin: "observed", admissionReason: "bark-origin-observed", delistReason: "source-unavailable" });
  assert.equal(audit.admissions, 2);
  assert.equal(audit.delists, 1);
  assert.equal(audit.originChanges, 1);
  assert.deepEqual(audit.transitions, [
    { position: 0, action: "admission", from: null, to: "pending", at: at(1), origin: "unknown", policyReason: "origin-not-established" },
    { position: 1, action: "admission", from: "pending", to: "listed", at: at(2), origin: "observed", policyReason: "bark-origin-observed" },
    { position: 2, action: "delist", from: "listed", to: "delisted", at: at(3), origin: "observed", policyReason: "source-unavailable" },
  ]);
  assert.deepEqual(audit.revisionSummary.byStatus, { listed: 1, pending: 1, refused: 0, delisted: 1 });
  assert.deepEqual(audit.revisionSummary.byOrigin, { unknown: 1, unavailable: 0, observed: 2 });
  assert.deepEqual(audit.anomalies, []);
});

test("every history the service accepts reports zero anomalies", () => {
  for (const [name, origin] of Object.entries(origins)) {
    const plain = reviewed(`p-${name}`, origin);
    assert.deepEqual(summarizeListingHistory(plain).anomalies, [], name);
    for (const reason of DELIST_REASONS) {
      const history = delisted(`p-${name}-${reason}`, reason, origin);
      const audit = summarizeListingHistory(history);
      assert.deepEqual(audit.anomalies, [], `${name}/${reason}`);
      assert.equal(audit.current.origin, plain.record.originState);
      assert.equal(audit.current.delistReason, reason);
    }
  }
});

test("tampered history is flagged revision by revision", () => {
  const base = delisted("p-t", "listing-policy", origins.bark);
  const [admitted, removed] = base.history as [ListingRecord, ListingRecord];
  const tampered: ListingHistory = {
    record: removed,
    history: [
      admitted,
      { ...removed, originState: "unavailable", audit: { ...removed.audit, at: at(0) } },
      { ...admitted, id: "p-other" },
    ],
  };
  const audit = summarizeListingHistory(tampered);
  assert.deepEqual(codes(audit.anomalies), [
    "1:delist-changed-origin", "1:time-went-backwards",
    "2:id-mismatch", "2:revision-after-delist",
    "null:record-not-latest-revision",
  ]);
  assert.equal(audit.anomalies[2]!.id, "p-other");
});

test("delist without a prior revision or with changed admission is flagged", () => {
  const removed = delisted("p-d", "owner-request").record;
  const lone = summarizeListingHistory({ record: removed, history: [removed] });
  assert.deepEqual(codes(lone.anomalies), ["0:delist-without-prior-revision"]);
  const admitted = reviewed("p-d", origins.bark).record;
  const rewritten = { ...removed, admission: { ...removed.admission, reason: "configured-policy" } } as ListingRecord;
  const changed = summarizeListingHistory({ record: rewritten, history: [admitted, rewritten] });
  assert.deepEqual(codes(changed.anomalies), ["1:delist-changed-admission"]);
});

test("audit entry mismatches inside one revision are flagged", () => {
  const listed = reviewed("p-m", origins.bark).record;
  const broken = {
    ...listed, status: "pending",
    audit: { ...listed.audit, action: "admission", status: "listed", reason: "external-origin-observed", at: "2026-12-05" },
  } as ListingRecord;
  const audit = summarizeListingHistory({ record: broken, history: [broken] });
  assert.deepEqual(codes(audit.anomalies), [
    "0:admission-status-mismatch", "0:audit-status-mismatch", "0:audit-reason-mismatch", "0:invalid-audit-time",
  ]);
  assert.equal(audit.transitions[0]!.at, null);
  const unknownAction = { ...listed, audit: { ...listed.audit, action: "restore" } } as unknown as ListingRecord;
  const second = summarizeListingHistory({ record: unknownAction, history: [unknownAction] });
  assert.deepEqual(codes(second.anomalies), ["0:unknown-audit-action"]);
  assert.equal(second.transitions[0]!.action, null);
  assert.equal(second.admissions + second.delists, 0);
});

test("a delisting recorded as an admission action is flagged", () => {
  const [admitted, removed] = delisted("p-a", "owner-request").history as [ListingRecord, ListingRecord];
  const broken = { ...removed, audit: { ...removed.audit, action: "admission", reason: removed.admission.reason } } as ListingRecord;
  assert.deepEqual(codes(summarizeListingRecords([broken]).anomalies), ["0:audit-status-mismatch"]);
  const audit = summarizeListingHistory({ record: broken, history: [admitted, broken] });
  assert.deepEqual(codes(audit.anomalies), ["1:audit-status-mismatch"]);
  assert.equal(audit.delists, 0);
});

test("admitted listing without evidence or actor is flagged", () => {
  const listed = reviewed("p-e", origins.bark).record;
  const pending = reviewed("p-u", origins.unknown).record;
  assert.deepEqual(summarizeListingRecords([listed, pending]).anomalies, []);
  const withEvidence = (record: ListingRecord, evidenceReferences: unknown) =>
    ({ ...record, admission: { ...record.admission, evidenceReferences } }) as unknown as ListingRecord;
  const broken = [
    withEvidence(listed, []),
    withEvidence(pending, "none"),
    withEvidence(listed, [{ ...reference, id: " " }]),
    withEvidence(listed, [{ ...reference, observedAt: "2026-12-05" }]),
    { ...listed, audit: { ...listed.audit, actorId: "  " } },
    { ...listed, audit: { ...listed.audit, actorId: 7 } } as unknown as ListingRecord,
  ].map((record, index) => ({ ...record, id: `p-e${index}` }));
  assert.deepEqual(codes(summarizeListingRecords(broken).anomalies), [
    "0:invalid-admission-evidence", "1:invalid-admission-evidence", "2:invalid-admission-evidence",
    "3:invalid-admission-evidence", "4:invalid-audit-actor", "5:invalid-audit-actor",
  ]);
  const audit = summarizeListingHistory({ record: broken[0]!, history: [broken[0]!] });
  assert.deepEqual(codes(audit.anomalies), ["0:invalid-admission-evidence"]);
});

test("empty history is reported and malformed history input throws", () => {
  const audit = summarizeListingHistory({ record: null, history: [] } as unknown as ListingHistory);
  assert.equal(audit.revisions, 0);
  assert.equal(audit.id, null);
  assert.deepEqual(audit.current, { status: null, origin: null, admissionReason: null, delistReason: null });
  assert.deepEqual(audit.anomalies, [{ position: null, id: null, code: "empty-history" }]);
  assert.throws(() => summarizeListingHistory(null as unknown as ListingHistory), TypeError);
  assert.throws(() => summarizeListingHistory({ record: null, history: "x" } as unknown as ListingHistory), TypeError);
});

test("history summary leaves frozen input untouched and repeats exactly", () => {
  const history = deepFreeze(delisted("p-f", "administrative", origins.external));
  const before = structuredClone(history);
  const first = summarizeListingHistory(history);
  assert.deepEqual(summarizeListingHistory(history), first);
  assert.deepEqual(history, before);
  assert.notEqual(first.transitions, history.history);
  assert.equal(first.current.admissionReason, "external-origin-observed");
});
