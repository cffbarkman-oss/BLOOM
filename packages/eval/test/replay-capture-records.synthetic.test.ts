/**
 * Capture replay after an interruption (synthetic, offline).
 *
 * Every mint, event and price is a fixture built here. The dataset tests make the same calls as
 * `label export`.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { test } from "node:test";
import { replayLaunchCapture, structuredLabel, type LaunchObservation } from "../src/capture.js";
import { auditJoinedDataset, joinDataset, readStoredMints, renderAudit, renderJoin } from "../src/dataset.js";
import * as evaluation from "../src/index.js";
import type { LabelFile } from "../src/labelling.js";
import { createCaptureWriter, replayCaptureRecords } from "../src/replay-capture-records.js";

const START = "{\"kind\":\"capture-start\",\"version\":1}\n";

const jsonl = (...records: unknown[]): string => records.map((record) => JSON.stringify(record) + "\n").join("");

/** The documented format written by hand, so these tests do not trust the writer they check. */
function framed(body: string, end: Record<string, unknown> = {}): string {
  const text = START + body;
  const sha256 = crypto.createHash("sha256").update(text, "utf8").digest("hex");
  const records = body.split("\n").filter((line) => line !== "").length;
  return text + JSON.stringify({ kind: "capture-end", version: 1, records, sha256, ...end }) + "\n";
}

const event = (kind: string, mint: string, at: number, extra: Record<string, unknown> = {}) => ({
  id: "sig" + at + ":pumpfun:" + kind + ":0", kind, source: "pumpfun", slot: at, index: 0, blockTime: at,
  signature: "sig" + at, mint, payload: { price: 1, baseSize: "10", quoteSize: "20" }, ...extra,
});
const trade = (mint: string, at: number, extra: Record<string, unknown> = {}) => event("trade", mint, at, extra);

const labelFile = (...mints: string[]): LabelFile => ({
  records: mints.map((mint, at) => ({
    mint, verdict: at % 2 === 0 ? "rug" as const : "survivor" as const,
    verifier: "synthetic", labelledAt: "2026-12-30T00:00:00Z", notes: "synthetic", evidence: [],
  })),
  problems: [],
});

const all = (): null => null;
const status = (text: string): string => replayCaptureRecords(text, all).status;

/** What an evaluation may use from a store, and its blockers. */
function evaluate(text: string, mints: string[]) {
  const stored = readStoredMints(text);
  const join = joinDataset(stored, labelFile(...mints));
  return { stored, join, audit: auditJoinedDataset(join, 0), report: renderJoin(join, "events", "labels") };
}

const EVENTS = [
  event("launch", "A", 1, { payload: { name: "h\u00e9llo \u{1f436}" } }), trade("A", 2), trade("B", 3), trade("A", 4), trade("B", 5),
];
const BODY = jsonl(...EVENTS);
const CAPTURE = framed(BODY);

test("a complete capture evaluates like the plain store it frames", () => {
  const plain = evaluate(BODY, ["A", "B"]);
  const complete = evaluate(CAPTURE, ["A", "B"]);
  assert.deepEqual(plain.join.rows, [
    { mint: "A", label: "rug", trades: 2, lastTradeAt: 4 },
    { mint: "B", label: "survivor", trades: 2, lastTradeAt: 5 },
  ]);
  const verdict = { status: "complete", framed: true, records: 5, refused: 0, reason: null };
  assert.deepEqual(complete.stored, { ...plain.stored, capture: verdict });
  assert.deepEqual(complete.join, { ...plain.join, capture: verdict });
  assert.equal(complete.audit.capture, "complete");
  assert.match(complete.report, /\n {2}store capture {3}complete, 5 record\(s\)\n {2}malformed store 0 /);
  assert.doesNotMatch(complete.report, /partial data/);
});

test("the same capture gives the same result every time", () => {
  const other = framed(jsonl(trade("A", 2, { mint: "C" })));
  const first = evaluate(CAPTURE, ["A", "B"]);
  assert.deepEqual(evaluate(other, ["C"]).join.rows, [{ mint: "C", label: "rug", trades: 1, lastTradeAt: 2 }]);
  assert.deepEqual(evaluate(CAPTURE, ["A", "B"]), first);
  assert.deepEqual(first.stored.capture, replayCaptureRecords(CAPTURE, all));
});

test("a capture cut at any byte never supplies a row", () => {
  const bytes = Buffer.from(CAPTURE, "utf8");
  assert.ok(bytes.length > CAPTURE.length, "the fixture needs multi-byte characters");
  let atLineBreaks = 0;
  for (let length = 1; length < bytes.length - 1; length += 1) {
    const { stored, join, audit, report } = evaluate(bytes.subarray(0, length).toString("utf8"), ["A", "B"]);
    assert.equal(stored.capture?.status, "truncated", "cut at " + length);
    assert.deepEqual([stored.mints, join.rows], [[], []], "cut at " + length);
    // The export command stops on this count alone.
    assert.equal(join.malformedStoreLines, 1, "cut at " + length);
    assert.match(audit.blockers[0]!, /^store capture truncated: /, "cut at " + length);
    assert.match(report, /\n {2}store capture {3}truncated, /, "cut at " + length);
    if (bytes[length - 1] === 0x0a) {
      atLineBreaks += 1;
      assert.equal(stored.capture?.reason, "no capture end after " + (atLineBreaks - 1) + " record(s)");
    }
  }
  assert.equal(atLineBreaks, 6);
  // Only the last line break is missing here. The end line proves the rest.
  assert.deepEqual(evaluate(CAPTURE.slice(0, -1), ["A", "B"]), evaluate(CAPTURE, ["A", "B"]));
});

test("a capture with any byte changed never supplies a row", () => {
  const bytes = Buffer.from(CAPTURE, "utf8");
  for (let at = 0; at < bytes.length; at += 1) {
    const changed = Buffer.from(bytes);
    changed[at]! ^= 1;
    const { stored, join } = evaluate(changed.toString("utf8"), ["A", "B"]);
    assert.notEqual(stored.capture?.status, "complete", "byte " + at);
    assert.deepEqual([stored.mints, join.rows], [[], []], "byte " + at);
    assert.ok(join.malformedStoreLines > 0, "byte " + at);
  }
});

test("a missing, moved, repeated or added line corrupts a capture", () => {
  const lines = CAPTURE.split("\n").slice(0, -1);
  const [start, first, second] = lines as [string, string, string];
  const end = lines.at(-1)!;
  const body = lines.slice(1, -1);
  const text = (...parts: string[]): string => parts.join("\n") + "\n";
  const cases: Array<[string, string, string]> = [
    ["a record is missing", text(start, ...body.slice(1), end), "line 6: the capture end counts a different number of records"],
    ["a record is repeated", text(start, first, ...body, end), "line 8: the capture end counts a different number of records"],
    ["two records are swapped", text(start, second, first, ...body.slice(2), end), "line 7: the capture end has a different digest"],
    ["a blank line is added", text(start, "", ...body, end), "line 8: the capture end has a different digest"],
    ["line endings are changed", CAPTURE.replaceAll("\n", "\r\n"), "line 7: the capture end has a different digest"],
    ["the start is missing", text(...body, end), "line 6: a capture end without a capture start"],
    ["the start is late", text(first, start, ...body.slice(1), end), "line 2: a capture start that is not the first line"],
    ["the writer started again", text(start, first, ...lines), "line 3: a capture start that is not the first line"],
    ["a cut record was written over", text(start, first.slice(0, 20) + second, ...body.slice(2), end), "line 2: not JSON"],
    ["a record follows the end", CAPTURE + first + "\n", "line 8: content after the capture end"],
    ["a cut record follows the end", CAPTURE + first.slice(0, 20), "line 8: content after the capture end"],
    ["the end is repeated", CAPTURE + end + "\n", "line 8: content after the capture end"],
    ["another capture follows", CAPTURE + CAPTURE, "line 8: content after the capture end"],
    ["a value is not an object", text(start, "[]", end), "line 2: not a JSON object"],
  ];
  for (const [name, damaged, reason] of cases) {
    assert.deepEqual([status(damaged), replayCaptureRecords(damaged, all).reason], ["corrupt", reason], name);
    const { stored, join, audit } = evaluate(damaged, ["A", "B"]);
    assert.deepEqual([stored.capture?.status, stored.capture?.reason, join.rows], ["corrupt", reason, []], name);
    assert.equal(audit.blockers[0], "store capture corrupt: " + reason, name);
    assert.ok(join.malformedStoreLines > 0, name);
  }
});

test("an end line is checked field by field", () => {
  const upper = crypto.createHash("sha256").update(START + BODY).digest("hex").toUpperCase();
  const wrong: Array<[Record<string, unknown>, RegExp]> = [
    [{ version: 2 }, /unsupported capture version/], [{ version: "1" }, /unsupported capture version/],
    [{ version: undefined }, /unsupported capture version/],
    [{ records: 4 }, /number of records/], [{ records: "5" }, /number of records/], [{ records: null }, /number of records/],
    [{ sha256: undefined }, /different digest/], [{ sha256: "" }, /different digest/], [{ sha256: upper }, /different digest/],
  ];
  for (const [end, reason] of wrong) {
    const replay = replayCaptureRecords(framed(BODY, end), all);
    assert.equal(replay.status, "corrupt", JSON.stringify(end));
    assert.match(replay.reason!, reason, JSON.stringify(end));
  }
  const later = CAPTURE.replace("\"version\":1", "\"version\":2");
  assert.equal(replayCaptureRecords(later, all).reason, "line 1: an unsupported capture version");
  // A start line counts only as the first line, even after a line that was refused.
  assert.deepEqual(replayCaptureRecords("oops\n" + CAPTURE, all), {
    status: "corrupt", framed: true, records: 5, refused: 3, reason: "line 1: not JSON",
  });
});

test("a plain store stays readable and says its completeness is unknown", () => {
  const mints = [{ mint: "A", trades: 2, lastTradeAt: 4 }, { mint: "B", trades: 2, lastTradeAt: 5 }];
  // No capture key at all: callers written before the frame see the same result as before.
  for (const text of [BODY, BODY.trimEnd(), "\n" + BODY + "\n \n", BODY.replaceAll("\n", "\r\n")]) {
    assert.deepEqual(readStoredMints(text), { mints, malformed: 0, conflictingTrades: 0 });
  }
  assert.deepEqual(readStoredMints(""), { mints: [], malformed: 0, conflictingTrades: 0 });
  assert.deepEqual(replayCaptureRecords(BODY, all), {
    status: "unframed", framed: false, records: 5, refused: 0, reason: "no capture frame, completeness unknown",
  });
  const { audit, report } = evaluate(BODY, ["A", "B"]);
  assert.equal(Object.hasOwn(audit, "capture"), false);
  assert.match(report, /\n {2}store capture {3}not framed, completeness unknown\n/);
  assert.match(renderAudit(audit, "events"), /\n {2}capture {4}completeness unknown\n/);
});

test("a cut plain store is truncated but a damaged one is corrupt, and both say why", () => {
  const cut = BODY.slice(0, -10);
  const { stored, join, audit, report } = evaluate(cut, ["A", "B"]);
  assert.deepEqual(stored.capture, {
    status: "truncated", framed: false, records: 4, refused: 1, reason: "line 5: the last record is cut off",
  });
  // A plain store keeps the trades of its good lines for diagnosis, as it always did.
  assert.deepEqual(join.rows.map((row) => row.trades), [2, 1]);
  assert.equal(join.malformedStoreLines, 1);
  assert.deepEqual(audit.blockers.slice(0, 2), ["store capture truncated: line 5: the last record is cut off", "1 rejected store row(s)"]);
  assert.match(report, /store capture {3}truncated, line 5: the last record is cut off\n[^]*partial data/);
  assert.match(renderAudit(audit, "events"), /\n {2}capture {4}truncated\n/);

  // It is damage, not a cut, once anything follows the text or it never was a record.
  for (const damaged of [cut + "\n", cut + "\n" + BODY, BODY + "not JSON", BODY + "\0\0\0"]) {
    assert.equal(status(damaged), "corrupt", JSON.stringify(damaged.slice(-20)));
    assert.equal(readStoredMints(damaged).malformed, 1);
  }
  assert.equal(replayCaptureRecords("oops\n" + cut, all).reason, "line 1: not JSON");
});

test("a contradictory duplicate of any event kind fails closed", () => {
  for (const kind of ["trade", "launch", "graduation", "liquidity", "settlement", "fee-claim"]) {
    const first = event(kind, "A", 9);
    const contradictions: Array<Record<string, unknown>> = [
      { mint: "B" }, { slot: 10 }, { blockTime: 10 }, { payload: { price: 2, baseSize: "10", quoteSize: "20" } }, { payload: { price: null } },
    ];
    for (const change of contradictions) {
      const name = kind + " " + JSON.stringify(change);
      const body = jsonl(trade("A", 1), first, { ...first, ...change });
      const plain = readStoredMints(body);
      assert.deepEqual([plain.malformed, plain.conflictingTrades], [1, kind === "trade" ? 1 : 0], name);
      const { stored, join, audit } = evaluate(framed(body), ["A", "B"]);
      assert.deepEqual([stored.mints, join.rows], [[], []], name);
      assert.equal(stored.capture?.reason, "line 4: a conflicting duplicate event", name);
      assert.match(audit.blockers[0]!, /^store capture corrupt: /, name);
    }
  }
});

test("a repeated event counts once, and a later copy may add fields but not change them", () => {
  const bare = trade("A", 7, { id: "sig7:0", payload: { price: 1 } });
  const added = trade("A", 7, { transactionIndex: 3, blockTime: null, payload: { price: 1, trader: "T" } });
  const launch = event("launch", "A", 7, { id: "sig7:0" });
  // One legacy id can name an event of each kind. The launch does not contradict the trade.
  const body = jsonl(bare, bare, launch, added, bare, { ...launch, payload: { ...launch.payload, symbol: "S" } });
  const expected = { mints: [{ mint: "A", trades: 1, lastTradeAt: 7 }], malformed: 0, conflictingTrades: 0 };
  assert.deepEqual(readStoredMints(body), expected);
  assert.equal(readStoredMints(framed(body)).capture?.status, "complete");
  // The added fields now belong to the event. A third copy cannot change them.
  for (const change of [{ transactionIndex: 4 }, { payload: { price: 1, trader: "U" } }]) {
    const changed = body + jsonl({ ...bare, ...change });
    assert.deepEqual(readStoredMints(changed), { ...expected, malformed: 1, conflictingTrades: 1 });
    assert.equal(readStoredMints(framed(changed)).capture?.status, "corrupt");
  }
});

test("events without a shared occurrence id never contradict each other", () => {
  const nameless: Array<Record<string, unknown>> = [
    { kind: "fee-claim" }, { kind: "launch", signature: "", index: 0, source: "pumpfun" }, { kind: "launch", id: 5 }, { kind: "launch", id: "" },
    { kind: "launch", signature: "s", index: 0 }, { kind: "launch", signature: "s", index: 0, source: "elsewhere" },
    { kind: "launch", signature: "s", index: -1, source: "pumpfun" }, { kind: "launch", signature: "s", source: "pumpfun" },
  ];
  const body = jsonl(
    ...nameless.map((row) => ({ ...row, mint: "A" })), ...nameless.map((row) => ({ ...row, mint: "B" })),
    // The same bare id on two kinds names two events.
    { kind: "trade", mint: "A", id: "x:0" }, { kind: "launch", mint: "B", id: "x:0" }, { kind: "trade", mint: "A" },
  );
  assert.deepEqual(readStoredMints(body), { mints: [{ mint: "A", trades: 2, lastTradeAt: null }], malformed: 0, conflictingTrades: 0 });
});

test("a capture with one refused event supplies nothing and names every mint it held", () => {
  for (const [bad, reason] of [
    [trade("C", 6, { slot: -1 }), "a malformed trade"], [trade("C", 6, { blockTime: -1 }), "a malformed trade time"],
    [trade(" C", 6), "a trade without a usable mint"], [event("mystery", "C", 6), "an unknown event kind"],
  ] as const) {
    const { stored, join, report } = evaluate(framed(BODY + jsonl(bad)), ["A", "B", "Z"]);
    assert.equal(stored.capture?.reason, "line 7: " + reason);
    assert.deepEqual(stored.rejectedMints, reason.startsWith("a malformed") ? ["A", "B", "C"] : ["A", "B"]);
    assert.deepEqual([join.labelsWithRejectedTrades, join.labelsWithoutTrades], [["A", "B"], ["Z"]]);
    assert.match(report, /labelled mints that the store holds only in a corrupt capture:\n {4}A\n {4}B$/);
  }
});

test("an interrupted capture cannot pass for a ready dataset", () => {
  const mints = Array.from({ length: 40 }, (_, at) => "mint" + String(at).padStart(2, "0"));
  const labels = labelFile(...mints);
  // Every mint trades twice, so half of the capture already covers every label.
  const body = jsonl(...mints.map((mint, at) => trade(mint, at + 1)), ...mints.map((mint, at) => trade(mint, at + 101)));
  const judge = (text: string) => auditJoinedDataset(joinDataset(readStoredMints(text), labels));

  const complete = judge(framed(body));
  assert.deepEqual([complete.rows, complete.blockers, complete.capture], [40, [], "complete"]);
  assert.match(renderAudit(complete, "events"), /\n {2}capture {4}complete\n\n {2}ready: nothing blocks scoring/);

  const lines = framed(body).split("\n");
  for (let kept = 41; kept < 82; kept += 1) {
    const cut = judge(lines.slice(0, kept).join("\n") + "\n");
    assert.equal(cut.rows, 0);
    assert.equal(cut.blockers[0], "store capture truncated: no capture end after " + (kept - 1) + " record(s)");
  }
  // Without a frame the same cut leaves no trace. The audit says that it cannot tell.
  const plain = judge(lines.slice(1, 41).join("\n") + "\n");
  assert.deepEqual([plain.rows, plain.blockers], [40, []]);
  assert.match(renderAudit(plain, "events"), /completeness unknown/);
});

test("the writer produces the documented format", () => {
  const writer = createCaptureWriter();
  assert.equal(writer.start, START);
  let text = writer.start;
  for (const record of EVENTS) text += writer.record(record);
  assert.equal(status(text), "truncated", "a capture without its end line is not complete");
  text += writer.end();
  assert.equal(text, CAPTURE);
  const empty = createCaptureWriter();
  assert.deepEqual(readStoredMints(empty.start + empty.end()).capture, {
    status: "complete", framed: true, records: 0, refused: 0, reason: null,
  });
});

test("the writer refuses what would not replay and stays usable", () => {
  const writer = createCaptureWriter();
  let text = writer.start + writer.record(EVENTS[1]!);
  const refused: unknown[] = [
    null, undefined, 1, "text", [], [EVENTS[1]], () => EVENTS[1], new Date(0), { toJSON: () => "text" }, { toJSON: () => undefined },
    { amount: 10n }, { kind: "capture-start" }, { kind: "capture-end" }, { toJSON: () => ({ kind: "capture-end" }) },
  ];
  for (const value of refused) assert.throws(() => writer.record(value as object), TypeError);
  const odd = { kind: "note", text: "a\nb\r\u2028\ud800\0", kindOf: "capture-end" };
  text += writer.record(odd) + writer.end();
  assert.throws(() => writer.record(EVENTS[1]!), /the capture has ended/);
  assert.throws(() => writer.end(), /the capture has ended/);
  const seen: unknown[] = [];
  const replay = replayCaptureRecords(text, (record, line) => { seen.push([line, record]); return null; });
  assert.deepEqual([replay.status, seen], ["complete", [[2, EVENTS[1]], [3, odd]]]);
});

test("bad arguments throw and a reader error reaches the caller", () => {
  for (const text of [undefined, null, 5, Buffer.from(CAPTURE)]) {
    assert.throws(() => replayCaptureRecords(text as unknown as string, all), TypeError);
    assert.throws(() => readStoredMints(text as unknown as string), TypeError);
  }
  assert.throws(() => replayCaptureRecords(CAPTURE, undefined as never), TypeError);
  assert.throws(() => replayCaptureRecords(CAPTURE, () => { throw new Error("reader failed"); }), /reader failed/);
});

test("hostile input costs one refused line and one hash", (t) => {
  const deep = "{\"kind\":\"launch\",\"id\":\"deep:0\",\"payload\":" + "[".repeat(20_000) + "]".repeat(20_000) + "}\n";
  const stored = readStoredMints(framed(jsonl(trade("A", 1)) + deep + deep));
  assert.deepEqual([stored.mints, stored.rejectedMints, stored.malformed], [[], ["A"], 1]);
  assert.equal(stored.capture?.reason, "line 4: an unreadable event");

  const real = crypto.createHash;
  let hashes = 0;
  crypto.createHash = ((...args: Parameters<typeof real>) => { hashes += 1; return real(...args); }) as typeof real;
  syncBuiltinESMExports();
  t.after(() => { crypto.createHash = real; syncBuiltinESMExports(); });
  const ends = CAPTURE + CAPTURE.split("\n").at(-2)!.concat("\n").repeat(5_000);
  const replay = replayCaptureRecords(ends, all);
  assert.deepEqual([replay.status, replay.refused, hashes], ["corrupt", 5_000, 1]);
});

const observation = (mint: string, capturedAt: number, liquidityUsd: number, volume24hUsd = liquidityUsd): LaunchObservation =>
  ({ mint, capturedAt, liquidityUsd, volume24hUsd, hasPair: liquidityUsd > 0 });
const LAUNCHES = [observation("dead", 100, 0), observation("alive", 100, 30_000.5), observation("alive", 200, 499.99), observation("between", 150, 3_000)];

test("a launch capture gives the labels that the live capture gave", () => {
  const live = LAUNCHES.map((launch) => structuredLabel(launch, "synthetic"));
  const expected = [live[1], live[2], live[3], live[0]];
  assert.deepEqual(expected.map((label) => label!.verdict), ["survivor", "rug", "unclear", "rug"]);
  // Raw observations, structured labels as they are on disk, repeats, and any order.
  for (const body of [LAUNCHES, live, [...LAUNCHES, ...LAUNCHES], [...LAUNCHES].reverse()]) {
    const replay = replayLaunchCapture(framed(jsonl(...body)), "synthetic");
    assert.deepEqual([replay.capture.status, replay.labels], ["complete", expected]);
    assert.deepEqual(replayLaunchCapture(jsonl(...body), "synthetic").labels, expected);
  }
  assert.equal(replayLaunchCapture(jsonl(...live), "synthetic").capture.status, "unframed");
  // The label follows the numbers, whatever verdict the record carries.
  assert.equal(replayLaunchCapture(jsonl({ ...live[0], verdict: "survivor" }), "synthetic").labels[0]?.verdict, "rug");
});

test("an unusable launch capture labels nothing", () => {
  const body = jsonl(...LAUNCHES);
  const judge = (text: string) => {
    const { capture, labels } = replayLaunchCapture(text, "synthetic");
    assert.deepEqual(labels, []);
    return [capture.status, capture.reason];
  };
  assert.deepEqual(judge(START + body), ["truncated", "no capture end after 4 record(s)"]);
  assert.deepEqual(judge(body.slice(0, -5)), ["truncated", "line 4: the last record is cut off"]);
  assert.deepEqual(judge(framed(body, { records: 3 })), ["corrupt", "line 6: the capture end counts a different number of records"]);

  const [dead, alive] = LAUNCHES as [LaunchObservation, LaunchObservation];
  for (const change of [{ liquidityUsd: 1 }, { volume24hUsd: 1 }]) {
    // The contradiction outranks the missing end line, and the first bad line is named.
    const text = body + jsonl({ ...alive, ...change }, alive, { ...dead, ...change, hasPair: true });
    for (const conflicting of [framed(text), START + text]) assert.deepEqual(judge(conflicting), ["corrupt", "line 6: a conflicting observation"]);
  }
  assert.deepEqual(judge("oops\n" + jsonl(alive, { ...alive, liquidityUsd: 1 })), ["corrupt", "line 1: not JSON"]);
  const { capture } = replayLaunchCapture(framed(jsonl(dead, { ...dead, hasPair: true }, dead)), "synthetic");
  assert.deepEqual(capture, { status: "corrupt", framed: true, records: 2, refused: 1, reason: "line 3: a conflicting observation" });

  const bad: Array<Record<string, unknown>> = [
    { mint: "" }, { mint: "a b" }, { mint: undefined }, { liquidityUsd: -1 }, { liquidityUsd: "30000" }, { liquidityUsd: null },
    { volume24hUsd: undefined }, { capturedAt: 0 }, { capturedAt: "100" }, { capturedAt: undefined }, { hasPair: "yes" }, { hasPair: null }, { hasPair: false },
  ];
  for (const change of bad) {
    assert.deepEqual(judge(jsonl(dead, { ...alive, ...change })), ["corrupt", "line 2: not a launch observation"], JSON.stringify(change));
  }
  assert.deepEqual(judge("{\"mint\":\"m\",\"liquidityUsd\":1e999,\"volume24hUsd\":0,\"capturedAt\":1}\n"), ["corrupt", "line 1: not a launch observation"]);
});

test("the package exports the replay, the writer and the launch replay", () => {
  assert.equal(evaluation.replayCaptureRecords, replayCaptureRecords);
  assert.equal(evaluation.createCaptureWriter, createCaptureWriter);
  assert.equal(evaluation.replayLaunchCapture, replayLaunchCapture);
});
