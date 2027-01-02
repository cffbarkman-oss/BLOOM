/**
 * The devnet transport view: one status for one transaction of a launch step.
 *
 * Offline and synthetic. Expected statuses and texts are written by hand from the invariants, not derived from the
 * module: confirmed and failed need a finalized receipt and every earlier record, and anything less is unknown.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { inspect } from "node:util";
import { DEVNET_TRANSPORT_MAX_AGE_MS, FileEventLog, REVIEW_ACTIONS, viewDevnetTransport } from "../src/index.js";
import type {
  DevnetTransportReason, DevnetTransportRecord, DevnetTransportRequest, DevnetTransportStatus, DevnetTransportView,
} from "../src/index.js";
import { syntheticEvent } from "./fixtures/event.synthetic.js";

const STATUSES = ["prepared", "submitted", "unknown", "confirmed", "failed"] as const;
const EVENT = syntheticEvent("migration-started");
const DIGEST = "a1".repeat(32);
const SENT_AS = "S".repeat(88);
const SLOT = 417_000_123;
const NOW = Date.UTC(2026, 11, 31, 12, 0, 0);
const at = (seconds: number): string => new Date(NOW + seconds * 1000).toISOString();
/** How many seconds before the view each fact was seen. */
const AGE = { prepared: 20, submitted: 15, unknown: 10, confirmed: 5, failed: 5 } as const;

const COMMON = {
  launchId: "synthetic-launch", stepId: "synthetic-step", network: "devnet", messageDigest: DIGEST,
  source: "synthetic-reader", synthetic: true,
} as const;
const receipt = (status: "confirmed" | "failed") =>
  ({ ...COMMON, status, signature: SENT_AS, slot: SLOT, commitment: "finalized", observedAt: at(-AGE[status]) }) as const;
const RECORDS = {
  prepared: { ...COMMON, status: "prepared", observedAt: at(-AGE.prepared) },
  submitted: { ...COMMON, status: "submitted", signature: SENT_AS, observedAt: at(-AGE.submitted) },
  unknown: { ...COMMON, status: "unknown", signature: SENT_AS, observedAt: at(-AGE.unknown) },
  confirmed: receipt("confirmed"),
  failed: receipt("failed"),
} as const satisfies Readonly<Record<DevnetTransportStatus, DevnetTransportRecord>>;
const { prepared: PREPARED, submitted: SUBMITTED, unknown: UNANSWERED, confirmed: CONFIRMED, failed: FAILED } = RECORDS;

/** Untyped on purpose: most inputs below break the contract. */
const show = (records: unknown, change: Partial<Record<keyof DevnetTransportRequest, unknown>> = {}): DevnetTransportView =>
  viewDevnetTransport({ event: EVENT, messageDigest: DIGEST, records, atMs: NOW, ...change } as DevnetTransportRequest);
const outcome = ({ status, reason }: DevnetTransportView) => [status, reason];

/** Unknown with nothing that could pass for progress, and with the text that every unknown outcome needs. */
function assertUnknown(view: DevnetTransportView, reason: DevnetTransportReason, label: string): void {
  assert.deepEqual(outcome(view), ["unknown", reason], label);
  assert.ok(view.message.startsWith("Synthetic example. Outcome unknown. Don't retry. "), label);
  assert.equal(view.slot, null, label);
  assert.deepEqual(view.nextActions, ["inspect-evidence", "request-reconciliation"], label);
}
function assertNoDetail(view: DevnetTransportView, label: string): void {
  assert.deepEqual([view.signature, view.slot, view.evidence], [null, null, null], label);
}

function permutations<T>(list: readonly T[]): T[][] {
  return list.length < 2 ? [[...list]]
    : list.flatMap((head, index) => permutations(list.filter((_, other) => other !== index)).map(rest => [head, ...rest]));
}
function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

test("prepared, submitted, confirmed and failed are shown distinctly", () => {
  const story = [
    [[PREPARED], "prepared", "prepared", null, null,
      "Prepared for Solana devnet. There is no record that it was sent."],
    [[PREPARED, SUBMITTED], "submitted", "submitted", SENT_AS, null,
      "Submitted to Solana devnet. No result is recorded yet. Don't send it again."],
    [[PREPARED, SUBMITTED, CONFIRMED], "confirmed", "finalized-success", SENT_AS, SLOT,
      "Confirmed. The transaction succeeded on Solana devnet and is final. Its amounts are not checked here."],
    [[PREPARED, SUBMITTED, FAILED], "failed", "finalized-error", SENT_AS, SLOT,
      "Failed. The transaction reported an error on Solana devnet and is final. A fee may still have been charged."],
  ] as const;
  for (const [records, status, reason, signature, slot, message] of story) {
    const { nextActions, ...view } = show(records);
    assert.deepEqual(view, {
      launchId: "synthetic-launch", stepId: "synthetic-step", eventType: "migration-started", network: "devnet",
      messageDigest: DIGEST, status, reason, message: "Synthetic example. " + message, signature, slot,
      evidence: {
        id: "solana:devnet:transport:" + status + ":" + (signature ?? DIGEST),
        source: "synthetic-reader", observedAt: at(-AGE[status]),
      },
      missing: [], reconciliation: "unresolved", retry: false, synthetic: true,
    });
    assert.ok(nextActions.length > 0 && nextActions.every(action => REVIEW_ACTIONS.includes(action)));
  }
  const shown = story.map(([records]) => show(records));
  assert.equal(new Set(shown.map(view => view.status)).size, 4);
  assert.equal(new Set(shown.map(view => view.message)).size, 4);
});

test("an unknown confirmation stays unknown", () => {
  // The event itself reports a confirmation. It names no transaction, so it settles nothing.
  assert.deepEqual(EVENT.step.confirmation.status, "observed");
  const later = { ...UNANSWERED, observedAt: at(-1) };
  for (const records of [
    [PREPARED, SUBMITTED, UNANSWERED],
    [PREPARED, SUBMITTED, UNANSWERED, UNANSWERED, later],
    // A submission that is delivered late does not bring "submitted" back.
    [PREPARED, UNANSWERED, SUBMITTED, { ...SUBMITTED, observedAt: at(0) }],
  ]) {
    const view = show(records);
    assertUnknown(view, "check-unanswered", inspect(records));
    assert.equal(view.signature, SENT_AS, "the signature stays, so that a person can look it up");
    assert.equal(view.evidence?.observedAt, at(-AGE.unknown), "the first check without an answer");
  }
  assertUnknown(show([PREPARED, SUBMITTED, UNANSWERED], { atMs: NOW + 86_400_000 }), "check-unanswered", "a day later");

  // Only a finalized receipt settles it. A later check without an answer takes nothing back.
  assert.deepEqual(outcome(show([PREPARED, SUBMITTED, UNANSWERED, CONFIRMED])), ["confirmed", "finalized-success"]);
  assert.deepEqual(outcome(show([PREPARED, SUBMITTED, FAILED, later])), ["failed", "finalized-error"]);
});

test("a receipt that is not finalized is never shown as confirmed or failed", () => {
  for (const settled of [CONFIRMED, FAILED]) {
    for (const commitment of ["processed", "confirmed", "recent", null, undefined]) {
      const view = show([PREPARED, SUBMITTED, { ...settled, commitment }]);
      assertUnknown(view, "record-unreadable", settled.status + " at " + String(commitment));
      assertNoDetail(view, String(commitment));
    }
    const { commitment: _level, ...silent } = settled;
    assertUnknown(show([PREPARED, SUBMITTED, silent]), "record-unreadable", settled.status + " without a level");
  }
});

test("a mainnet transport state is refused", () => {
  // @ts-expect-error A record of another network does not compile either.
  const typed: DevnetTransportRecord = { ...CONFIRMED, network: "mainnet-beta" };
  assertUnknown(show([PREPARED, SUBMITTED, typed]), "network-refused", "typed");

  for (const network of ["mainnet-beta", "mainnet", "solana:mainnet", "testnet", "localnet", "solana:devnet", "Devnet", ""]) {
    for (const status of STATUSES) {
      const label = status + " on " + network;
      const alone = show([{ ...RECORDS[status], network }]);
      assertUnknown(alone, "network-refused", label);
      assertNoDetail(alone, label);
      // Next to a complete devnet history it is not skipped either: one of the two records is wrong.
      const mixed = show([PREPARED, SUBMITTED, CONFIRMED, { ...RECORDS[status], network }]);
      assertUnknown(mixed, "network-refused", "mixed: " + label);
      assertNoDetail(mixed, "mixed: " + label);
    }
    assertUnknown(show(STATUSES.slice(0, 4).map(status => ({ ...RECORDS[status], network }))), "network-refused", network);
  }
});

test("replaying the same recorded state does not advance it", () => {
  const histories = [
    [PREPARED], [PREPARED, SUBMITTED], [PREPARED, SUBMITTED, UNANSWERED], [PREPARED, SUBMITTED, CONFIRMED],
    [PREPARED, SUBMITTED, FAILED],
  ];
  for (const history of histories) {
    const once = show(history);
    const label = once.status;
    assert.deepEqual(show(history.flatMap(entry => [entry, entry, { ...entry }])), once, label);
    assert.deepEqual(show([...history, ...history]), once, label);
    assert.deepEqual(show(JSON.parse(JSON.stringify(history))), once, "after a restart: " + label);
    // The same fact with a newer time neither moves the status nor makes it look recent.
    const restamped = history.map(entry => ({ ...entry, observedAt: at(0) }));
    assert.deepEqual(show([...restamped, ...history]), once, label);
  }
  const late = { atMs: Date.parse(SUBMITTED.observedAt) + DEVNET_TRANSPORT_MAX_AGE_MS + 1 };
  const again = { ...SUBMITTED, observedAt: new Date(late.atMs).toISOString() };
  assertUnknown(show([PREPARED, SUBMITTED, again], late), "not-current", "sent again to the log after a minute");
});

test("every set of records has one status, whatever its order", () => {
  let labelled = 0;
  for (let set = 0; set < 2 ** STATUSES.length; set++) {
    const names = STATUSES.filter((_, bit) => (set & (1 << bit)) !== 0);
    const has = (status: DevnetTransportStatus) => names.includes(status);
    const complete = has("prepared") && has("submitted");
    // Written from the invariants: a label other than unknown needs its own record and every earlier one.
    const expected = !has("prepared") || (names.length > 1 && !complete) || (has("confirmed") && has("failed")) ? "unknown"
      : has("confirmed") ? "confirmed" : has("failed") ? "failed" : has("unknown") ? "unknown"
        : complete ? "submitted" : "prepared";
    if (expected !== "unknown") labelled++;
    const views = permutations(names.map(name => RECORDS[name])).map(records => show(records));
    assert.equal(views[0]!.status, expected, names.join("+"));
    for (const view of views) assert.deepEqual(view, views[0], names.join("+"));
  }
  assert.equal(labelled, 6, "one prepared, one submitted, two confirmed and two failed");
});

test("a missing earlier record is named and never filled in", () => {
  const cases = [
    [[], ["prepared"]],
    [[SUBMITTED], ["prepared"]],
    [[CONFIRMED], ["prepared", "submitted"]],
    [[SUBMITTED, CONFIRMED], ["prepared"]],
    [[PREPARED, CONFIRMED], ["submitted"]],
    [[PREPARED, FAILED], ["submitted"]],
    [[PREPARED, UNANSWERED], ["submitted"]],
  ] as const;
  for (const [records, missing] of cases) {
    const view = show(records);
    assertUnknown(view, "record-missing", inspect(records));
    assertNoDetail(view, inspect(records));
    assert.deepEqual(view.missing, missing);
  }
});

test("records of another launch, step or transaction never change the view", () => {
  for (const change of [
    { launchId: "synthetic-launch-2" }, { stepId: "synthetic-step-2" }, { messageDigest: "b2".repeat(32) },
  ]) {
    const others = STATUSES.map(status => ({ ...RECORDS[status], ...change }));
    for (const own of [[PREPARED], [PREPARED, SUBMITTED], [PREPARED, SUBMITTED, FAILED]]) {
      assert.deepEqual(show([...others, ...own]), show(own), inspect(change));
    }
    assertUnknown(show(others), "record-missing", "only others: " + inspect(change));
  }
  // Seen from the other side, each transaction keeps its own status.
  const retried = { ...COMMON, messageDigest: "b2".repeat(32), status: "prepared", observedAt: at(-2) };
  const both = [PREPARED, SUBMITTED, FAILED, retried];
  assert.equal(show(both).status, "failed");
  assert.equal(show(both, { messageDigest: retried.messageDigest }).status, "prepared");
});

test("records that contradict each other are unknown", () => {
  const { synthetic: _label, ...observed } = CONFIRMED;
  const other = "R".repeat(88);
  const cases: Readonly<Record<string, readonly unknown[]>> = {
    "both outcomes": [PREPARED, SUBMITTED, CONFIRMED, FAILED],
    "two slots": [PREPARED, SUBMITTED, CONFIRMED, { ...CONFIRMED, slot: SLOT + 1 }],
    "a receipt of another signature": [PREPARED, SUBMITTED, { ...CONFIRMED, signature: other }],
    "a check of another signature": [PREPARED, SUBMITTED, { ...UNANSWERED, signature: other }],
    "two submissions": [PREPARED, SUBMITTED, { ...SUBMITTED, signature: other }],
    "an observed receipt in a synthetic step": [PREPARED, SUBMITTED, observed],
  };
  for (const [label, records] of Object.entries(cases)) {
    const view = show(records);
    assertUnknown(view, "records-conflicting", label);
    assertNoDetail(view, label);
  }
});

test("synthetic records cannot pass for observed ones", () => {
  const { synthetic: _event, ...event } = EVENT;
  const observed = [PREPARED, SUBMITTED, CONFIRMED].map(({ synthetic: _record, ...entry }) => entry);
  const view = show(observed, { event });
  assert.equal(view.status, "confirmed");
  assert.equal(Object.hasOwn(view, "synthetic"), false);
  assert.ok(view.message.startsWith("Confirmed. "));
  const mixed = show([PREPARED, SUBMITTED, CONFIRMED], { event });
  assert.deepEqual(outcome(mixed), ["unknown", "records-conflicting"]);
});

test("prepared and submitted hold for one minute, and a finalized result does not age", () => {
  for (const [records, own] of [[[PREPARED], PREPARED], [[PREPARED, SUBMITTED], SUBMITTED]] as const) {
    const seen = Date.parse(own.observedAt);
    for (const atMs of [seen, seen + 1, seen + DEVNET_TRANSPORT_MAX_AGE_MS]) {
      assert.equal(show(records, { atMs }).status, own.status, String(atMs - seen));
    }
    // Too old, dated after the view, or no usable time.
    for (const atMs of [seen + DEVNET_TRANSPORT_MAX_AGE_MS + 1, seen - 1, NaN, Infinity, -Infinity, undefined, null, String(seen), BigInt(seen)]) {
      const view = show(records, { atMs });
      assertUnknown(view, "not-current", own.status + " at " + String(atMs));
      assert.equal(view.evidence?.observedAt, own.observedAt);
    }
  }
  assert.equal(DEVNET_TRANSPORT_MAX_AGE_MS, 60_000);
  for (const settled of [CONFIRMED, FAILED]) {
    for (const atMs of [NOW + 365 * 86_400_000, NaN]) {
      assert.equal(show([PREPARED, SUBMITTED, settled], { atMs }).status, settled.status);
    }
  }
});

test("a record that cannot be read makes the outcome unknown and is never quoted", () => {
  const PLANTED = "planted-private-text";
  let ran = 0;
  const accessor = Object.defineProperty({ ...CONFIRMED }, "status", { enumerable: true, get: () => { ran++; return "confirmed"; } });
  const { signature: _signature, ...unsigned } = CONFIRMED;
  const { launchId: _launch, ...nameless } = CONFIRMED;
  const { proxy, revoke } = Proxy.revocable({}, {});
  revoke();
  const bad: Readonly<Record<string, unknown>> = {
    "null": null, "text": PLANTED, "a list": [CONFIRMED], "revoked proxy": proxy,
    "throwing proxy": new Proxy({ ...CONFIRMED }, { getOwnPropertyDescriptor: () => { throw new Error(PLANTED); } }),
    "accessor": accessor, "inherited fields": Object.create(CONFIRMED) as unknown,
    "no signature": unsigned, "no launch": nameless, "empty step": { ...CONFIRMED, stepId: "" },
    "no network name": { ...CONFIRMED, network: undefined },
    "unlisted status": { ...CONFIRMED, status: "landed" }, "status from a prototype": { ...CONFIRMED, status: "toString" },
    "extra field": { ...CONFIRMED, note: PLANTED }, "signature on prepared": { ...PREPARED, signature: SENT_AS },
    "slot on submitted": { ...SUBMITTED, slot: SLOT },
    "short signature": { ...CONFIRMED, signature: "S".repeat(63) }, "empty signature": { ...CONFIRMED, signature: "1".repeat(88) },
    "signature with a line break": { ...CONFIRMED, signature: SENT_AS.slice(1) + "\n" },
    "negative slot": { ...CONFIRMED, slot: -1 }, "fractional slot": { ...CONFIRMED, slot: 1.5 },
    "rounded slot": { ...CONFIRMED, slot: 2 ** 53 }, "slot as text": { ...CONFIRMED, slot: "1" }, "bigint slot": { ...CONFIRMED, slot: 1n },
    "URL as source": { ...CONFIRMED, source: "https://" + PLANTED }, "control character": { ...CONFIRMED, source: "a\u001b[2J" },
    "no time zone": { ...CONFIRMED, observedAt: "2026-12-31T12:00:00" }, "no such day": { ...CONFIRMED, observedAt: "2026-02-30T12:00:00Z" },
    "synthetic: false": { ...CONFIRMED, synthetic: false },
  };
  for (const [label, entry] of Object.entries(bad)) {
    const view = show([PREPARED, SUBMITTED, entry]);
    assertUnknown(view, "record-unreadable", label);
    assertNoDetail(view, label);
    assert.ok(!inspect(view).includes(PLANTED), label);
  }
  assert.equal(ran, 0, "no accessor ran");

  const sparse = [PREPARED, SUBMITTED, CONFIRMED];
  delete (sparse as unknown[])[1];
  const iterated = Object.assign([PREPARED], { [Symbol.iterator]: () => [PREPARED, SUBMITTED, CONFIRMED].values() });
  for (const list of [undefined, null, PREPARED, { length: 1, 0: PREPARED }, new Set([PREPARED]), sparse, Object.assign([PREPARED], { extra: 1 })]) {
    assertUnknown(show(list), "record-unreadable", inspect(list));
  }
  const gone = Proxy.revocable([PREPARED], {});
  gone.revoke();
  assertUnknown(show(gone.proxy), "record-unreadable", "a list that throws");
  assert.equal(show(iterated).status, "prepared", "the iterator of the caller is not used");
});

test("a bad event or digest is a caller error without quotes", () => {
  const PLANTED = "planted-private-text";
  const events = [undefined, null, {}, { ...EVENT, type: PLANTED }, { ...EVENT, launchId: "" }, { ...EVENT, [PLANTED]: 1 }];
  for (const event of events) {
    assert.throws(() => show([PREPARED], { event }), (error: Error) =>
      error instanceof TypeError && error.message === "invalid lifecycle event for a devnet transport view");
  }
  for (const messageDigest of [undefined, PLANTED, DIGEST.toUpperCase(), DIGEST.slice(2), DIGEST + "\n", [DIGEST]]) {
    assert.throws(() => show([PREPARED], { messageDigest }), (error: Error) =>
      error instanceof TypeError && error.message === "invalid message digest for a devnet transport view");
  }
});

test("the view works from the event log across a restart and changes nothing", () => {
  const directory = mkdtempSync(join(tmpdir(), "bark-devnet-transport-"));
  try {
    const path = join(directory, "events.jsonl");
    const records = deepFreeze([{ ...PREPARED }, { ...SUBMITTED }]);
    const view = (log: FileEventLog) => {
      const [entry] = log.replayLaunch(EVENT.launchId);
      assert.ok(entry);
      return viewDevnetTransport({ event: deepFreeze(entry.event), messageDigest: DIGEST, records, atMs: NOW });
    };
    const log = new FileEventLog(path, () => at(-30));
    log.append(EVENT);
    const before = view(log);
    assert.equal(before.status, "submitted");
    const expected = structuredClone(before);
    (before.nextActions as string[]).push("planted");
    const reopened = new FileEventLog(path, () => at(0));
    assert.deepEqual(view(reopened), expected);
    assert.equal(reopened.replay().length, 1, "a view appends nothing");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
