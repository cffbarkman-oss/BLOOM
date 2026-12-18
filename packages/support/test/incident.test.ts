import assert from "node:assert/strict";
import test from "node:test";
import {
  INCIDENT_PUBLICATION,
  IncidentRecordError,
  affectedNotice,
  appendIncidentEntry,
  identifierKinds,
  redactedSummary,
  replayIncident,
} from "../src/incident.js";
import type { IncidentActor, IncidentEntry } from "../src/incident.js";

// Synthetic ids only. Address-shaped values are built at run time.
// The repository secret scan then sees no key-shaped literal here.
const LEAD: IncidentActor = { kind: "human", id: "staff-lead-one" };
const WATCHER: IncidentActor = { kind: "agent", id: "agent-watch-two" };
const AMBER = "person-amber-0001";
const BIRCH = "person-birch-0002";
const CEDAR = "person-cedar-0003";
const INCIDENT = "incident-phishing-a";
const SOLANA_SHAPED = "So1" + "1".repeat(41);
const EVM_SHAPED = "0x" + "ab".repeat(20);

function at(minute: number): string {
  return new Date(Date.UTC(2026, 11, 18, 10, minute)).toISOString();
}

let serial = 0;
function base(minute: number, by: IncidentActor = LEAD) {
  serial += 1;
  return { id: "entry-" + serial, incidentId: INCIDENT, at: at(minute), by };
}

const open = (minute = 0, level: "S1" | "S2" | "S3" | "S4" = "S2", reason = "Reported link may drain wallets."): IncidentEntry =>
  ({ ...base(minute), type: "opened", level, reason });
const level = (minute: number, to: "S1" | "S2" | "S3" | "S4", reason: string): IncidentEntry =>
  ({ ...base(minute), type: "level-changed", level: to, reason });
const milestone = (minute: number, name: "started" | "found" | "contained" | "fixed", occurred = minute): IncidentEntry =>
  ({ ...base(minute), type: "milestone", milestone: name, occurredAt: at(occurred) });
const decision = (minute: number, kind: "pause" | "unpause" | "notify-affected" | "share-summary" | "other",
  by: IncidentActor = LEAD, why = "Stop the harm first."): IncidentEntry =>
  ({ ...base(minute, by), type: "decision", decision: kind, what: "Hide the reported link.", why });
const affected = (minute: number, ...personIds: string[]): IncidentEntry =>
  ({ ...base(minute), type: "affected", personIds });

/** A contained S1: opened at S2, raised to S1, paused by the watcher agent, then fixed. */
function fullHistory(): IncidentEntry[] {
  return [
    open(0),
    milestone(1, "found", 0),
    decision(2, "pause", WATCHER, "Gate G10: verified wallet-draining link."),
    level(3, "S1", "Two participants signed the draining transaction."),
    affected(4, AMBER, BIRCH),
    milestone(5, "started", 0),
    milestone(6, "contained"),
    decision(7, "notify-affected"),
    milestone(20, "fixed", 19),
    decision(21, "unpause", LEAD, "Fresh review checked the fix."),
  ];
}

const WORDING = { whatHappened: "A project chat showed a wallet-draining link for nine minutes." };
const NOTICE_WORDING = { ...WORDING, whatYouCanDo: "Move funds to a new wallet and revoke the token approval." };

function rejects(fn: () => unknown, pattern: RegExp): void {
  assert.throws(fn, (error: unknown) => error instanceof IncidentRecordError && pattern.test(error.message));
}

/** Independent check written for the tests, not shared with the module under test. */
function leaksAnId(text: string, ids: readonly string[]): boolean {
  const squeeze = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return ids.some(id => squeeze(text).includes(squeeze(id))) ||
    /[1-9A-HJ-NP-Za-km-z]{32,}|0x[0-9a-f]{8,}|@/iu.test(text);
}

test("replay keeps the level history, timeline, decisions and personIds", () => {
  const record = replayIncident(fullHistory());
  assert.equal(record.incidentId, INCIDENT);
  assert.equal(record.version, 10);
  assert.equal(record.level, "S1");
  assert.equal(record.highestLevel, "S1");
  assert.deepEqual(record.levelChanges.map(change => [change.from, change.to, change.reason]), [
    [undefined, "S2", "Reported link may drain wallets."],
    ["S2", "S1", "Two participants signed the draining transaction."],
  ]);
  assert.deepEqual(record.levelChanges[1]!.by, LEAD);
  assert.deepEqual(Object.fromEntries(Object.entries(record.timeline).map(([name, mark]) => [name, mark!.occurredAt])), {
    found: at(0), started: at(0), contained: at(6), fixed: at(19),
  });
  assert.equal(record.timeline.fixed!.recordedAt, at(20));
  assert.deepEqual(record.decisionMarks.map(mark => [mark.decision, mark.by.id, mark.at, mark.why]), [
    ["pause", WATCHER.id, at(2), "Gate G10: verified wallet-draining link."],
    ["notify-affected", LEAD.id, at(7), "Stop the harm first."],
    ["unpause", LEAD.id, at(21), "Fresh review checked the fix."],
  ]);
  assert.deepEqual(record.affected, [AMBER, BIRCH]);
  assert.equal(record.publication, INCIDENT_PUBLICATION);
  assert.ok(Object.isFrozen(record) && Object.isFrozen(record.levelChanges) && Object.isFrozen(record.timeline.found));
});

test("a level change without a reason is refused", () => {
  const start = [open(0)];
  for (const reason of ["", "   ", null, 7]) {
    const entry = { ...level(1, "S1", "placeholder"), reason } as unknown as IncidentEntry;
    rejects(() => appendIncidentEntry(start, entry), /level reason/);
    rejects(() => replayIncident([...start, entry]), /level reason/);
  }
  const { reason: _dropped, ...noReason } = level(1, "S1", "placeholder") as Extract<IncidentEntry, { type: "level-changed" }>;
  rejects(() => replayIncident([...start, noReason as unknown as IncidentEntry]), /level reason/);
  rejects(() => replayIncident([{ ...open(0), reason: " " } as IncidentEntry]), /level reason/);
  rejects(() => replayIncident([...start, level(1, "S2", "Same level again.")]), /must change the level/);
  rejects(() => replayIncident([...start, { ...level(1, "S1", "Raised."), level: "S5" } as unknown as IncidentEntry]), /level/);
});

test("a downgrade keeps the highest level reached", () => {
  const record = replayIncident([open(0, "S1"), level(1, "S3", "Link was a harmless redirect.")]);
  assert.equal(record.level, "S3");
  assert.equal(record.highestLevel, "S1");
});

test("append returns a new frozen history and leaves its input alone", () => {
  const history = fullHistory();
  let stored: readonly IncidentEntry[] = [];
  for (const [i, entry] of history.entries()) {
    const before = stored;
    const result = appendIncidentEntry(stored, entry);
    assert.equal(before.length, i, "the earlier list is not mutated");
    assert.equal(result.entries.length, i + 1);
    assert.deepEqual(result.record, replayIncident(history.slice(0, i + 1)));
    assert.deepEqual(replayIncident(result.entries), result.record);
    stored = result.entries;
  }
  assert.ok(Object.isFrozen(stored) && Object.isFrozen(stored[0]) && Object.isFrozen(stored[0]!.by));
  assert.throws(() => (stored as IncidentEntry[]).push(open(30)), TypeError);
  // Changing the caller's object afterwards does not reach the stored copy.
  const callerCopy = level(40, "S2", "Contained, harm stopped.");
  const next = appendIncidentEntry(stored, callerCopy);
  (callerCopy as { reason: string }).reason = "Rewritten later.";
  assert.equal(next.record.levelChanges.at(-1)!.reason, "Contained, harm stopped.");
  assert.equal(replayIncident(next.entries).levelChanges.at(-1)!.reason, "Contained, harm stopped.");
  // A refused entry leaves no trace in the returned or the given history.
  rejects(() => appendIncidentEntry(next.entries, level(41, "S2", "No change.")), /must change the level/);
  assert.equal(next.entries.length, history.length + 1);
});

test("replay refuses an edited, reordered or mixed history", () => {
  const history = fullHistory();
  rejects(() => replayIncident([]), /empty/);
  rejects(() => replayIncident(history.slice(1)), /opening entry/);
  rejects(() => replayIncident([...history, open(30)]), /already opened/);
  rejects(() => replayIncident([...history, { ...history[3]!, at: at(30) }]), /Duplicate incident entry id/);
  rejects(() => replayIncident([...history, { ...level(30, "S2", "Down."), incidentId: "incident-other-b" }]), /another incident/);
  const swapped = [...history];
  [swapped[3], swapped[4]] = [swapped[4]!, swapped[3]!];
  rejects(() => replayIncident(swapped), /moved backwards/);
  // Dropping the "found" entry breaks the containment rule further on.
  rejects(() => replayIncident(history.filter((_, i) => i !== 1)), /found before contained/);
  rejects(() => replayIncident([...history, { ...decision(30, "other"), extra: true } as unknown as IncidentEntry]), /fields/);
  rejects(() => replayIncident([...history, { ...decision(30, "other"), at: "2026-12-18 10:30" } as IncidentEntry]), /entry time/);
});

test("the timeline keeps started, found, contained and fixed in order", () => {
  const start = [open(0)];
  rejects(() => replayIncident([...start, milestone(1, "contained")]), /found before contained/);
  rejects(() => replayIncident([...start, milestone(1, "found"), milestone(2, "fixed")]), /contained before fixed/);
  rejects(() => replayIncident([...start, milestone(1, "found", 5)]), /future of its entry/);
  rejects(() => replayIncident([...start, milestone(1, "found"), milestone(2, "found")]), /already recorded/);
  rejects(() => replayIncident([...start, milestone(3, "found", 2), milestone(4, "started", 3)]), /out of order/);
  rejects(() => replayIncident([...start, milestone(3, "found", 2), milestone(4, "contained", 1)]), /out of order/);
  // The start is often learned late; an earlier start time recorded later is fine.
  const late = replayIncident([...start, milestone(3, "found", 2), milestone(4, "contained"), milestone(9, "started", 0)]);
  assert.equal(late.timeline.started!.occurredAt, at(0));
  assert.equal(late.timeline.started!.recordedAt, at(9));
});

test("an agent may only record an automatic pause", () => {
  const start = [open(0)];
  assert.equal(replayIncident([...start, decision(1, "pause", WATCHER)]).decisionMarks[0]!.by.kind, "agent");
  for (const kind of ["unpause", "notify-affected", "share-summary", "other"] as const) {
    rejects(() => replayIncident([...start, decision(1, kind, WATCHER)]), /agent may only record an automatic pause/);
  }
  rejects(() => replayIncident([...start, decision(1, "unpause", LEAD, "  ")]), /decision reason/);
  rejects(() => replayIncident([...start, { ...decision(1, "pause"), what: "" } as IncidentEntry]), /decision text/);
  rejects(() => replayIncident([...start, { ...decision(1, "pause"), by: { kind: "bot", id: "x-1" } } as unknown as IncidentEntry]), /actor kind/);
});

test("affected participants are recorded as personIds only", () => {
  const start = [open(0)];
  // Address-shaped ids are already refused by the key-shape check of the whole entry.
  rejects(() => replayIncident([...start, affected(1, SOLANA_SHAPED)]), /plain data/);
  rejects(() => replayIncident([...start, affected(1, EVM_SHAPED)]), /plain data/);
  for (const id of ["someone@example.org", "+46701234567", "person 0001",
    "p-01", "person-000123456", " person-amber-0001", ""]) {
    rejects(() => replayIncident([...start, affected(1, id)]), /personId/);
  }
  rejects(() => replayIncident([...start, affected(1)]), /personIds/);
  rejects(() => replayIncident([...start, affected(1, AMBER, AMBER)]), /recorded twice/);
  rejects(() => replayIncident([...start, affected(1, AMBER), affected(2, BIRCH, AMBER)]), /recorded twice/);
  assert.deepEqual(replayIncident([...start, affected(1, AMBER), affected(2, CEDAR)]).affected, [AMBER, CEDAR]);
});

test("credential-shaped text, proxies and accessors are refused before reading fields", () => {
  const start = [open(0)];
  rejects(() => replayIncident([...start, level(1, "S1", "Leaked key " + SOLANA_SHAPED + ".")]), /plain data/);
  rejects(() => appendIncidentEntry(start, { ...decision(1, "pause"), why: "private_key=abc" } as IncidentEntry), /plain data/);
  let touched = false;
  const trap = new Proxy({ ...decision(1, "pause") }, { get(target, key) { touched = true; return Reflect.get(target, key); } });
  rejects(() => appendIncidentEntry(start, trap), /plain data/);
  rejects(() => replayIncident([...start, trap]), /plain data/);
  const accessor = Object.defineProperty({ ...decision(1, "pause") }, "why", { enumerable: true, get() { touched = true; return "x"; } });
  rejects(() => appendIncidentEntry(start, accessor), /plain data/);
  assert.equal(touched, false);
});

test("the redacted summary names no one and holds no address, contact or reason", () => {
  const history = fullHistory();
  const summary = redactedSummary(history, WORDING);
  assert.deepEqual(summary.lines, [
    "Internal to the Bark private alpha. Not public before the legal answers.",
    "Incident summary for all alpha participants.",
    "Level: S1, imminent user harm.",
    "What happened: " + WORDING.whatHappened,
    "Started: " + at(0) + ". Found: " + at(0) + ". Contained: " + at(6) + ". Fixed: " + at(19) + ".",
    "Participants affected: 2.",
    "What Bark did: paused at " + at(2) + "; told affected participants at " + at(7) + "; unpaused at " + at(21) + ".",
  ]);
  assert.equal(summary.audience, "all-alpha-participants");
  assert.equal(summary.publication, "alpha-internal-not-public-before-legal-answers");
  assert.equal(summary.affectedCount, 2);
  assert.ok(Object.isFrozen(summary) && Object.isFrozen(summary.lines));
  const everyId = [AMBER, BIRCH, LEAD.id, WATCHER.id, INCIDENT];
  const text = summary.lines.join("\n");
  assert.equal(leaksAnId(text, everyId), false);
  assert.deepEqual(identifierKinds(text, everyId), []);
  // Reasons and decision texts stay in the internal record only.
  for (const mark of replayIncident(history).decisionMarks) {
    assert.ok(!text.includes(mark.why) && !text.includes(mark.what));
  }
  assert.ok(!text.includes("Two participants signed"));
  assert.equal(JSON.stringify(summary).includes(INCIDENT), false);
});

test("the summary refuses a slot that carries an identifier, however written", () => {
  const history = fullHistory();
  const leaks: [string, RegExp][] = [
    ["Reported by " + AMBER + " first.", /person-id/],
    ["Reported by PERSON AMBER 0001 first.", /person-id/],
    ["Reported by person-am​ber-0001 first.", /person-id/],
    ["Reported by ｐerson-amber-0001 first.", /person-id/],
    ["Handled by staff-lead-one overnight.", /person-id/],
    ["The watcher agent-watch-two flagged it.", /person-id/],
    ["Funds left " + SOLANA_SHAPED + " quickly.", /chain-address/],
    ["Funds left " + EVM_SHAPED + " quickly.", /chain-address/],
    ["Funds left " + SOLANA_SHAPED.slice(0, 20) + "\u200D" + SOLANA_SHAPED.slice(20) + " quickly.", /chain-address/],
    ["Write to someone@example.org for help.", /email/],
    ["Reported by @amber_trades in chat.", /handle/],
    ["Call +46 70 123 45 67 for help.", /phone/],
    ["The link was www.drain-example.invalid today.", /link/],
    ["See t.me/somebody for the thread.", /link/],
    ["Profile x.com/amber_trades posted it.", /link/],
    ["See drain-example.com/claim now.", /link/],
    ["Read DRAIN.example.co.uk/a?b=1 first.", /link/],
    ["Use drain-example.com?ref=amber now.", /link/],
    ["Open drain-example.com#amber today.", /link/],
    ["Funds went to amber.sol overnight.", /chain-address/],
    ["Funds left " + SOLANA_SHAPED.slice(0, 4) + "..." + SOLANA_SHAPED.slice(-4) + " quickly.", /chain-address/],
    ["Funds left 7xKX\u2026sAsU quickly.", /chain-address/],
    ["Funds left 7xKXtg..sAsU quickly.", /chain-address/],
    ["Funds left " + EVM_SHAPED.slice(0, 6) + "..." + EVM_SHAPED.slice(-4) + " quickly.", /chain-address/],
    ["Funds left 0x1a20...ff03 quickly.", /chain-address/],
    ["Funds left 1A20\u2026FF03 quickly.", /chain-address/],
    ["Funds went to AMBER.ETH overnight.", /chain-address/],
    ["Traffic came from 192.168.10.20 overnight.", /ip-address/],
  ];
  for (const [whatHappened, kind] of leaks) {
    rejects(() => redactedSummary(history, { whatHappened }), kind);
  }
  rejects(() => redactedSummary(history, { whatHappened: "x".repeat(281) }), /whatHappened wording/);
  rejects(() => redactedSummary(history, { whatHappened: "Two lines\nof text." }), /whatHappened wording/);
  rejects(() => redactedSummary(history, { whatHappened: "Two lines of text." }), /whatHappened wording/);
  rejects(() => redactedSummary(history, { whatHappened: "  " }), /whatHappened wording/);
  rejects(() => redactedSummary(history, undefined as unknown as { whatHappened: string }), /whatHappened wording/);
});

test("summary and notice follow contained S1 or S2 incidents only", () => {
  const contained = [open(0, "S3", "Charts slow."), milestone(1, "found"), milestone(2, "contained")];
  rejects(() => redactedSummary(contained, WORDING), /S1 or S2 incidents only/);
  rejects(() => redactedSummary([open(0, "S4", "Wording.")], WORDING), /S1 or S2 incidents only/);
  rejects(() => redactedSummary([open(0, "S1"), milestone(1, "found")], WORDING), /containment/);
  rejects(() => affectedNotice([open(0, "S1"), affected(1, AMBER), milestone(2, "found")], AMBER, NOTICE_WORDING), /containment/);
  // A downgrade after the fact keeps the duty to tell participants.
  const downgraded = [open(0, "S2"), milestone(1, "found"), milestone(2, "contained"), level(3, "S3", "Only stale data shown.")];
  const summary = redactedSummary(downgraded, WORDING);
  assert.equal(summary.lines[2], "Level: S3, degraded. Highest level reached: S2, serious, harm not yet happening.");
  assert.equal(summary.lines[4], "Started: not known yet. Found: " + at(1) + ". Contained: " + at(2) + ". Fixed: not fixed yet.");
  assert.equal(summary.lines[6], "What Bark did: no decision recorded yet.");
  // Never hand-built: the summary replays the entries and refuses a bad history.
  rejects(() => redactedSummary([...downgraded, open(9)], WORDING), /already opened/);
});

test("the affected notice reaches affected participants and names no one", () => {
  const history = fullHistory();
  const notice = affectedNotice(history, BIRCH, NOTICE_WORDING);
  assert.equal(notice.deliverTo, BIRCH);
  assert.equal(notice.audience, "affected-participant");
  assert.equal(notice.publication, INCIDENT_PUBLICATION);
  assert.deepEqual(notice.lines, [
    "Internal to the Bark private alpha. Not public before the legal answers.",
    "You were affected by an incident. Level: S1, imminent user harm.",
    "What happened: " + NOTICE_WORDING.whatHappened,
    "What you can do: " + NOTICE_WORDING.whatYouCanDo,
    "Started: " + at(0) + ". Found: " + at(0) + ". Contained: " + at(6) + ". Fixed: " + at(19) + ".",
  ]);
  assert.equal(leaksAnId(notice.lines.join("\n"), [AMBER, BIRCH, LEAD.id, WATCHER.id, INCIDENT]), false);
  assert.ok(Object.isFrozen(notice) && Object.isFrozen(notice.lines));
  rejects(() => affectedNotice(history, CEDAR, NOTICE_WORDING), /affected participants only/);
  rejects(() => affectedNotice(history, LEAD.id, NOTICE_WORDING), /affected participants only/);
  rejects(() => affectedNotice(history, BIRCH, { ...NOTICE_WORDING, whatYouCanDo: "Reply to Birch, " + BIRCH + "." }), /person-id/);
  rejects(() => affectedNotice(history, BIRCH, { ...NOTICE_WORDING, whatYouCanDo: "Tell " + AMBER + " too." }), /person-id/);
  rejects(() => affectedNotice(history, BIRCH, { whatHappened: WORDING.whatHappened } as typeof NOTICE_WORDING), /whatYouCanDo wording/);
});

test("identifierKinds reports kinds only and leaves plain wording alone", () => {
  assert.deepEqual(identifierKinds("A wallet-draining link was live in one project chat.", [AMBER]), []);
  assert.deepEqual(identifierKinds("Found at " + at(5) + " and fixed on 2026-12-19.", []), []);
  assert.deepEqual(identifierKinds("Losses of 12,500 lamports were refunded.", []), []);
  // An ellipsis followed by a space is prose; only letters on both sides of the dots count.
  assert.deepEqual(identifierKinds("Trades paused... then resumed.", []), []);
  assert.deepEqual(identifierKinds("Sent to 7xKX...sAsU", []), ["chain-address"]);
  assert.deepEqual(identifierKinds("Ask " + AMBER + " at someone@example.org", [AMBER]), ["person-id", "email"]);
  assert.deepEqual(identifierKinds("Ask @someone", []), ["handle"]);
  assert.deepEqual(identifierKinds("ipfs://bafy", []), ["link"]);
  assert.deepEqual(identifierKinds("call 0701234567", []), ["phone"]);
  // A personId with no letters or digits left after folding never matches everything.
  assert.deepEqual(identifierKinds("Plain words.", ["--"]), []);
});
