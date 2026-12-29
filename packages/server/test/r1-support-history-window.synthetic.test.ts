import assert from "node:assert/strict";
import { test } from "node:test";
import type { AccountContext } from "../src/routes/launchpad/ports.js";
import { readPeripheral, type R1SupportBinding } from "../src/routes/r1/peripheral.js";

// The view has no next page, so its window must hold the newest entries of a case.
type Repository = R1SupportBinding["repository"];
type CaseRecord = NonNullable<ReturnType<Repository["get"]>>;
type Entry = ReturnType<Repository["history"]>[number];

const limit = 50;
const caseId = "synthetic-case";
const principal = "synthetic-requester";
const context: AccountContext = { account: { id: "synthetic-account", mode: "event", eventId: "synthetic-event" },
  beneficiaryId: "synthetic-beneficiary" };
const observedAt = "2026-12-04T12:00:00.000Z";

const at = (index: number) => new Date(Date.UTC(2026, 11, 4) + index * 1000).toISOString();
const entryId = (index: number, id = caseId) => `${id}-entry-${index}`;
/** Ids of the entries from `first` up to, not including, `end`. */
const ids = (first: number, end: number, id = caseId) =>
  Array.from({ length: end - first }, (_, offset) => entryId(first + offset, id));

/** Entry 0 opens the case. Every later one is a reply with distinct text. */
function journal(length: number, id = caseId): Entry[] {
  return Array.from({ length }, (_, index): Entry => index === 0
    ? { id: entryId(0, id), caseId: id, actorId: principal, role: "requester", at: at(0), type: "opened", synthetic: true,
      summary: "synthetic issue", financialImpact: "unknown" }
    : { id: entryId(index, id), caseId: id, actorId: "private-agent", role: "support-agent", at: at(index),
      type: "response-recorded", synthetic: true, text: `synthetic reply ${index}` });
}
function caseRecord(history: readonly Entry[], id = caseId): CaseRecord {
  return { id, category: "account", summary: "synthetic issue", openedAt: at(0), updatedAt: at(history.length - 1),
    status: "open", financialImpact: "unknown", references: [], reconciliations: [], corrections: [], compensations: [],
    paymentInstructions: [], flags: [], intendedNotifications: [], version: history.length };
}
/** A frozen journal, so a read that reorders or edits its source fails. */
function bindingFor(history: readonly Entry[], record: CaseRecord = caseRecord(history)): R1SupportBinding {
  const frozen = Object.freeze(history.map(entry => Object.freeze({ ...entry })));
  return { ...context, synthetic: true, principalId: principal, observedAt, caseIds: [caseId],
    repository: {
      get: id => { assert.equal(id, caseId); return record; },
      history: id => { assert.equal(id, caseId); return frozen; },
    } };
}
async function read(binding: R1SupportBinding) {
  const view = await readPeripheral({ support: () => binding }, context, principal, "R1-10");
  if (view.screen !== "R1-10" || !view.data) assert.fail("wrong view");
  return { view, evidence: view.data.snapshot.evidence, wire: JSON.stringify(view) };
}
async function shown(binding: R1SupportBinding) {
  const result = await read(binding);
  if (result.evidence.state !== "observed") assert.fail("missing observed evidence");
  return { ...result, coverage: result.evidence.coverage, items: result.evidence.value.items };
}
async function assertSuppressed(binding: R1SupportBinding, label: string) {
  const { view, evidence, wire } = await read(binding);
  assert.equal(evidence.state, "unavailable", label);
  assert.equal(evidence.value, null, label);
  assert.equal(evidence.coverage, "unknown", label);
  assert.equal(view.state, "partial", label);
  assert.ok(!wire.includes("synthetic reply"), label);
  assert.ok(!wire.includes(caseId), label);
}
/** Replaces one entry of a full journal and keeps its length, so the version still agrees. */
function altered(length: number, index: number, change: Partial<Entry>): Entry[] {
  return journal(length).map((entry, position) => position === index ? { ...entry, ...change } : entry);
}

for (const [length, first, coverage] of [
  [1, 0, "observed"], [49, 0, "observed"], [50, 0, "observed"], [51, 1, "truncated"], [120, 70, "truncated"],
] as const) {
  test(`a journal of length ${length} shows its newest window in order`, async () => {
    const history = journal(length);
    const result = await shown(bindingFor(history));
    assert.equal(result.items.length, 1);
    const row = result.items[0]!;
    assert.deepEqual(row.history.map(entry => entry.id), ids(first, length));
    assert.equal(row.history.length, Math.min(length, limit));
    // The whole entry is compared, so a wrong time or text also fails.
    assert.deepEqual(row.history, history.slice(first).map(entry => entry.type === "opened"
      ? { id: entry.id, role: "requester", at: entry.at, type: "opened", summary: "synthetic issue", financialImpact: "unknown" }
      : { id: entry.id, role: "support-agent", at: entry.at, type: "response-recorded", summary: entry.text }));
    assert.equal(row.history.at(-1)!.at, row.updatedAt);
    assert.equal(row.historyCoverage, coverage);
    assert.equal(result.coverage, coverage);
    // The version still counts the full journal, not the window.
    assert.equal(row.version, length);
    assert.equal(result.view.state, "partial");
  });
}

test("requesters see note metadata and the complete reply", async () => {
  const history = journal(4);
  const staff = { ...history[1]!, type: "note", actorKind: "human", text: "synthetic-staff-only" } as const;
  const draft = { ...history[2]!, type: "note", actorKind: "ai", actorId: "private-assistant",
    text: "synthetic-unapproved-draft" } as const;
  const reply = { ...history[3]!, text: "Synthetic reply\nKeep the “second line” intact." };
  const { items, wire } = await shown(bindingFor([history[0]!, staff, draft, reply]));
  for (const forbidden of [staff.text, draft.text, draft.actorId]) assert.ok(!wire.includes(forbidden), forbidden);
  assert.deepEqual(items[0]!.history.slice(1), [
    { id: staff.id, role: staff.role, at: staff.at, type: "note" },
    { id: draft.id, role: draft.role, at: draft.at, type: "note" },
    { id: reply.id, role: reply.role, at: reply.at, type: "response-recorded", summary: reply.text },
  ]);
});

test("notes at both window edges ignore extra summary fields", async () => {
  const history = journal(limit + 1);
  for (const index of [1, limit]) {
    history[index] = { ...history[index]!, type: "note", text: "synthetic-private-body", summary: "synthetic-private-summary" };
  }
  const { items, wire, coverage } = await shown(bindingFor(history));
  assert.equal(coverage, "truncated");
  assert.deepEqual(items[0]!.history.map(entry => entry.id), ids(1, limit + 1));
  assert.deepEqual(items[0]!.history.filter(entry => entry.type === "note"),
    [1, limit].map(index => ({ id: entryId(index), role: "support-agent", at: at(index), type: "note" })));
  assert.ok(!wire.includes("synthetic-private-"));
});

test("the last entry shown for a long case is its resolution", async () => {
  const history = altered(120, 119, { type: "status-changed", role: "reviewer", status: "resolved", text: undefined,
    resolution: { summary: "synthetic resolution" } });
  const record: CaseRecord = { ...caseRecord(history), status: "resolved", resolution: { summary: "synthetic resolution" } };
  const { items } = await shown(bindingFor(history, record));
  assert.deepEqual(items[0]!.history.at(-1), { id: entryId(119), role: "reviewer", at: at(119), type: "status-changed",
    status: "resolved", summary: "synthetic resolution" });
  assert.deepEqual(items[0]!.resolution, { summary: "synthetic resolution" });
  // The opening entry is outside the window. The case itself still says what it was about.
  assert.ok(!items[0]!.history.some(entry => entry.type === "opened"));
  assert.equal(items[0]!.summary, "synthetic issue");
  assert.equal(items[0]!.openedAt, at(0));
});

test("each case keeps its own window and one long case marks the snapshot truncated", async () => {
  const journals: Readonly<Record<string, readonly Entry[]>> = { "case-short": journal(2, "case-short"),
    "case-long": journal(51, "case-long"), "case-full": journal(50, "case-full") };
  const binding = (caseIds: readonly string[]): R1SupportBinding => ({ ...bindingFor([]), caseIds, repository: {
    get: id => caseRecord(journals[id]!, id), history: id => journals[id]! } });
  const all = await shown(binding(["case-short", "case-long", "case-full"]));
  assert.deepEqual(all.items.map(row => [row.id, row.historyCoverage]),
    [["case-short", "observed"], ["case-long", "truncated"], ["case-full", "observed"]]);
  assert.deepEqual(all.items.map(row => row.history.map(entry => entry.id)),
    [ids(0, 2, "case-short"), ids(1, 51, "case-long"), ids(0, 50, "case-full")]);
  assert.equal(all.coverage, "truncated");
  assert.equal((await shown(binding(["case-short", "case-full"]))).coverage, "observed");
});

test("the case limit still keeps the first cases in host order", async () => {
  const caseIds = Array.from({ length: 51 }, (_, index) => `case-${index}`);
  const binding = (listed: readonly string[]): R1SupportBinding => ({ ...bindingFor([]), caseIds: listed, repository: {
    get: id => caseRecord(journal(1, id), id), history: id => journal(1, id) } });
  const over = await shown(binding(caseIds));
  assert.deepEqual(over.items.map(row => row.id), caseIds.slice(0, limit));
  assert.ok(over.items.every(row => row.historyCoverage === "observed"));
  assert.equal(over.coverage, "truncated");
  assert.equal((await shown(binding(caseIds.slice(0, limit)))).coverage, "observed");
});

test("one foreign or non-synthetic entry suppresses the result inside or outside the window", async () => {
  // Of 120 entries the view shows 70 to 119, so only the check sees entries 0, 1 and 69.
  for (const index of [0, 1, 69, 70, 119]) {
    await assertSuppressed(bindingFor(altered(120, index, { caseId: "synthetic-foreign-case" })), `foreign entry ${index}`);
    await assertSuppressed(bindingFor(altered(120, index, { synthetic: undefined })), `non-synthetic entry ${index}`);
    await assertSuppressed(bindingFor(altered(120, index, { type: "note", synthetic: undefined })), `non-synthetic note ${index}`);
  }
  // The smallest journal with a hidden entry.
  await assertSuppressed(bindingFor(altered(51, 0, { synthetic: undefined })), "hidden opening entry");
});

test("a hidden first entry must still be the requester's own opening", async () => {
  for (const length of [1, 50, 51, 120]) {
    await assertSuppressed(bindingFor(altered(length, 0, { actorId: "synthetic-other-requester" })), `other person, ${length}`);
    await assertSuppressed(bindingFor(altered(length, 0, { role: "support-agent" })), `other role, ${length}`);
    await assertSuppressed(bindingFor(altered(length, 0, { type: "note", text: "synthetic reply 0" })), `not opened, ${length}`);
  }
  // An own opening inside the window does not replace the first entry's check.
  const moved = journal(120).map((entry, index) => index === 0 ? { ...entry, actorId: "synthetic-other-requester" } :
    index === 70 ? { ...journal(1)[0]!, id: entry.id, at: entry.at } : entry);
  await assertSuppressed(bindingFor(moved), "own opening inside the window");
});

test("the version must match the full journal and not the window", async () => {
  const history = journal(120);
  for (const version of [limit, 119, 121]) {
    await assertSuppressed(bindingFor(history, { ...caseRecord(history), version }), `version ${version}`);
  }
  await assertSuppressed(bindingFor([], { ...caseRecord(journal(1)), version: 0 }), "empty journal");
});

test("no private field of any entry reaches the JSON", async () => {
  // The real support journal carries these extra fields. The structural port type does not name them.
  const secrets = { instruction: "private-instruction", recipient: "private-recipient", approver: "private-approver",
    receipt: "private-receipt", link: "private-link", correction: "private-correction", reason: "private-reason",
    notification: "private-notification", subject: "private-subject" };
  const instruction = { id: secrets.instruction, state: "executed" as const, amount: 987654321n,
    recipientReference: secrets.recipient, approval: { actorId: secrets.approver }, execution: { receiptId: secrets.receipt } };
  const reference = { kind: "receipt" as const, id: secrets.link };
  const notification = { recipientId: secrets.notification };
  const payment = { type: "payment-instruction-recorded", instruction } as const;
  const linked = { type: "reference-linked", reference } as const;
  const corrected = { type: "correction-recorded", correction: { id: secrets.correction, reason: secrets.reason } } as const;
  const notified = { type: "notification-intended", notification } as const;
  // The window hides entries 5 and 6 and ends with 116 to 119.
  const changes: Readonly<Record<number, Partial<Entry>>> = { 5: payment, 6: linked, 116: payment, 117: linked, 118: corrected, 119: notified };
  const history = journal(120).map((entry, index) => ({ ...entry, ...changes[index] }));
  const record = { ...caseRecord(history), subjectId: secrets.subject, references: [reference],
    paymentInstructions: [instruction], intendedNotifications: [notification] };
  const { items, wire } = await shown(bindingFor(history, record));
  assert.deepEqual(items[0]!.history.map(entry => entry.id), ids(70, 120));
  // The typed view keeps only the kind and the state.
  const base = (index: number, type: string) => ({ id: entryId(index), role: "support-agent", at: at(index), type });
  assert.deepEqual(items[0]!.history.slice(-4), [
    { ...base(116, "payment-instruction-recorded"), payment: { state: "executed",
      amount: { status: "frontier-pending", item: "F15" }, settlement: { status: "frontier-pending", item: "F4" } } },
    { ...base(117, "reference-linked"), referenceKind: "receipt" },
    base(118, "correction-recorded"),
    base(119, "notification-intended"),
  ]);
  for (const forbidden of [...Object.values(secrets), "private-agent", principal, "987654321", "actorId", "subjectId",
    "recipientReference", "recipientId", "receiptId", "approval", "execution"]) assert.ok(!wire.includes(forbidden), forbidden);
});
