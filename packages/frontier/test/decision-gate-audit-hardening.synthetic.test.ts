import assert from "node:assert/strict";
import test from "node:test";
import { summarizeFrontierDecisionGates } from "../src/decision-gate-audit.js";
import type { FrontierDecisionGateAudit } from "../src/decision-gate-audit.js";

// Every record below is synthetic metadata: no keys, no signing, no files, no network.
const questions = [
  "Q01", "Q02", "Q03", "Q04", "Q05", "Q06", "Q07", "Q08", "Q09",
  "Q10", "Q11", "Q12", "Q13", "Q14", "Q15", "Q16", "Q17",
  "N1", "N2", "N3", "N4", "N5", "N6", "N7", "N8", "N9",
] as const;
const prototypeNames = ["__proto__", "constructor", "hasOwnProperty", "prototype", "toString", "valueOf"];

const INVALID = "invalid decision register";
const UNANSWERED = "unanswered or unknown question";
const MISMATCH = "expected decision ID missing or mismatched";
const REVIEW = "independent review (G6) and implementation authorization required";
const BAD_IDS = { name: "TypeError", message: "Required decision gate IDs must be an array of strings" };

type Row = Record<string, unknown>;
const idOf = (question: string) => "synthetic-" + question.toLowerCase();
const answeredRow = (question: string): Row => ({
  question, status: "answered", source: "synthetic owner row", answeredOn: "2000-02-29",
  decisionId: idOf(question), fenceRelease: false,
});
const pendingRow = (question: string): Row => ({
  question, status: "unanswered", source: null, answeredOn: null, fenceRelease: false,
});
const rowsWith = (answered: readonly string[]) =>
  questions.map(question => answered.includes(question) ? answeredRow(question) : pendingRow(question));
// JSON.parse keeps "__proto__" as an own key, as a register or pin file would.
const pinsFor = (ids: readonly string[]) =>
  JSON.parse("{" + ids.map(id => JSON.stringify(id) + ":" + JSON.stringify(idOf(id))).join() + "}") as Record<string, string>;
const replaceRow = (rows: readonly Row[], question: string, row: unknown) =>
  rows.map(current => current.question === question ? row : current);

/** What any audit must satisfy, whatever the input: one status per gate and no contradictions. */
function assertHonest(audit: FrontierDecisionGateAudit, label: string) {
  const ids = audit.gates.map(gate => gate.gateId);
  assert.ok(ids.every((id, at) => typeof id === "string" && (at === 0 || ids[at - 1]! < id)), label + ": ID order");
  for (const status of ["answered", "pending", "missing", "unavailable"] as const) {
    assert.deepEqual(audit[status], audit.gates.filter(gate => gate.status === status).map(gate => gate.gateId), label);
  }
  for (const gate of audit.gates) {
    const reasons = { answered: [MISMATCH, REVIEW], pending: [UNANSWERED], missing: [UNANSWERED], unavailable: [INVALID] };
    assert.ok(reasons[gate.status].includes(gate.reason), `${label}: ${gate.status} with "${gate.reason}"`);
    assert.equal(gate.blocking, gate.reason !== REVIEW, label);
    assert.equal(gate.status === "unavailable", audit.register === "invalid", label);
    if (gate.status === "answered") {
      assert.equal(gate.recordedDecisionId, idOf(gate.gateId), label);
      assert.equal(gate.answeredOn, "2000-02-29", label);
    } else {
      assert.deepEqual([gate.recordedDecisionId, gate.answeredOn], [null, null], label);
    }
  }
  assert.deepEqual(audit.blocking, audit.gates.filter(gate => gate.blocking).map(gate => gate.gateId), label);
  assert.equal(audit.readyForReview, ids.length > 0 && audit.blocking.length === 0, label);
  assert.equal(audit.fenceRelease, false, label);
}

/** The whole register is refused, so no required gate keeps any other status. */
function assertRefused(decisions: unknown, required: readonly string[], label: string) {
  const audit = summarizeFrontierDecisionGates({ decisions }, required, pinsFor(required));
  assertHonest(audit, label);
  assert.equal(audit.register, "invalid", label);
  assert.deepEqual(audit.unavailable, [...required].sort(), label);
  assert.deepEqual(audit.blocking, audit.unavailable, label);
  assert.equal(audit.readyForReview, false, label);
}

test("an answered row without complete metadata never counts", () => {
  // Q06 is complete and pinned. One bad row still takes its answer away.
  const required = ["Q05", "Q06", "Q07"];
  const rows = rowsWith(["Q05", "Q06"]);
  assert.deepEqual(summarizeFrontierDecisionGates({ decisions: rows }, required, pinsFor(required)).answered, ["Q05", "Q06"]);
  for (const key of ["question", "status", "source", "answeredOn", "decisionId", "fenceRelease"]) {
    const { [key]: _dropped, ...without } = answeredRow("Q05");
    assertRefused(replaceRow(rows, "Q05", without), required, `${key} absent`);
    for (const value of [undefined, null, "", " \t", 0, true, ["Q05"], {}]) {
      assertRefused(replaceRow(rows, "Q05", { ...without, [key]: value }), required, `${key} = ${JSON.stringify(value)}`);
    }
  }
  for (const answeredOn of ["2001-02-29", "2000-2-29", "2000-02-29T00:00:00Z", "yesterday"]) {
    assertRefused(replaceRow(rows, "Q05", { ...answeredRow("Q05"), answeredOn }), required, answeredOn);
  }
});

test("only the exact answered status counts as answered", () => {
  const required = ["N3", "N4", "Q18"];
  const rows = rowsWith(["N3", "N4"]);
  const statuses = ["Answered", "ANSWERED", "answered ", "answered\u0000", "approved", "released", "pending", "missing",
    "unavailable", "expired", "constructor", "__proto__", new String("answered"), ["answered"], { status: "answered" }];
  for (const status of statuses) {
    assertRefused(replaceRow(rows, "N3", { ...answeredRow("N3"), status }), required, `status ${JSON.stringify(status)}`);
  }
  // An unanswered row that still carries answer metadata is a contradiction, not a pending gate.
  assertRefused(replaceRow(rows, "N3", { ...answeredRow("N3"), status: "unanswered" }), required, "unanswered with metadata");
  assertRefused(replaceRow(rows, "N3", { ...pendingRow("N3"), status: "answered" }), required, "answered without metadata");
});

test("a duplicate question row cannot mask the row it repeats", () => {
  // Q02 is pending. A second row claims an answer under its name.
  const rows = rowsWith(["Q01"]);
  const required = ["Q01", "Q02", "Q03", "Z9"];
  const forged = answeredRow("Q02");
  const crowded = replaceRow(rows, "Q03", forged);
  const cases: readonly [string, readonly unknown[]][] = [
    ["appended", [...rows, forged]],
    ["prepended", [forged, ...rows]],
    ["in place of a later row", crowded],
    ["in place of a later row, reversed", [...crowded].reverse()],
    ["an exact copy of the pending row", replaceRow(rows, "Q03", pendingRow("Q02"))],
    ["an exact copy of the answered row", replaceRow(rows, "Q03", answeredRow("Q01"))],
  ];
  for (const [label, decisions] of cases) assertRefused(decisions, required, label);
});

test("prototype-named register rows and fields refuse the register", () => {
  const required = ["Q01", "Q02", ...prototypeNames];
  const rows = rowsWith(["Q01"]);
  for (const name of prototypeNames) {
    assertRefused(replaceRow(rows, "Q02", answeredRow(name)), required, `${name} replaces a pending row`);
    assertRefused([...rows, answeredRow(name)], required, `${name} is appended`);
  }
  // An own "__proto__" key must not smuggle in the metadata that the row itself lacks.
  const { decisionId, ...bare } = answeredRow("Q02");
  const smuggled = JSON.parse(JSON.stringify(bare).slice(0, -1) + `,"__proto__":{"decisionId":${JSON.stringify(decisionId)}}}`) as Row;
  assert.ok(Object.hasOwn(smuggled, "__proto__"));
  assertRefused(replaceRow(rows, "Q02", smuggled), required, "own __proto__ field");
  assertRefused(replaceRow(rows, "Q02", Object.assign(Object.create({ decisionId }) as Row, bare)), required, "inherited ID");
});

test("prototype-named required IDs stay missing beside real gates", () => {
  const real = ["N2", "Q01", "Q02"];
  const decisions = rowsWith(["N2", "Q01"]);
  const plain = summarizeFrontierDecisionGates({ decisions }, real, pinsFor(["N2"]));
  // An empty pin object still inherits "constructor" and others, so an inherited value must not become a pin.
  for (const pins of [pinsFor(["N2"]), pinsFor(["N2", ...prototypeNames])]) {
    const mixed = summarizeFrontierDecisionGates({ decisions }, [...prototypeNames, ...real], pins);
    assertHonest(mixed, "mixed");
    assert.equal(mixed.register, "valid");
    assert.deepEqual(mixed.missing, prototypeNames);
    assert.deepEqual(mixed.gates.filter(gate => real.includes(gate.gateId)), plain.gates);
    assert.deepEqual([mixed.answered, mixed.pending], [["N2", "Q01"], ["Q02"]]);
    assert.deepEqual(mixed.gates.filter(gate => gate.status === "missing").map(gate => gate.expectedDecisionId),
      prototypeNames.map(name => Object.hasOwn(pins, name) ? idOf(name) : null));
  }
});

test("row fields that change after the check never count", () => {
  // Each accessor reads as valid `after` times and then turns bad. Every switch point is tried.
  const required = ["Q01", "Q02", "Q03"];
  const turns: readonly [string, unknown][] = [
    ["decisionId", undefined], ["decisionId", ""], ["decisionId", idOf("Q01")], ["source", ""], ["source", null],
    ["answeredOn", null], ["answeredOn", "2001-02-29"], ["status", "expired"], ["fenceRelease", true],
    ["question", "Q01"], ["question", "Q03"], ["question", "__proto__"],
  ];
  const steady = summarizeFrontierDecisionGates({ decisions: rowsWith(["Q01", "Q02"]) }, required, pinsFor(required));
  assert.deepEqual([steady.answered, steady.pending], [["Q01", "Q02"], ["Q03"]]);
  for (const [key, bad] of turns) {
    let refused = 0;
    for (let after = 0; ; after += 1) {
      assert.ok(after < 100, "the audit reads each field a bounded number of times");
      let reads = 0;
      const row = Object.defineProperty(answeredRow("Q02"), key, {
        enumerable: true, get: () => (reads += 1) > after ? bad : answeredRow("Q02")[key],
      });
      const label = `${key} turns ${String(bad)} after ${after} reads`;
      const audit = summarizeFrontierDecisionGates({ decisions: replaceRow(rowsWith(["Q01"]), "Q02", row) }, required, pinsFor(required));
      assertHonest(audit, label);
      if (reads <= after) {
        // The bad value was never read, so this is the ordinary answer.
        assert.deepEqual(audit, steady, label);
        break;
      }
      assert.equal(audit.register, "invalid", label);
      refused += 1;
    }
    assert.ok(refused > 1, `${key}: a second read has to see the change`);
  }
});

test("row fields that misbehave on every read cycle never count", () => {
  // With a period equal to the reads per schema check, both reads of the register copy the same bad
  // value. The two copies then agree, so only checking the copy itself can catch it.
  const required = ["Q01", "Q02", "Q03"];
  const steady = summarizeFrontierDecisionGates({ decisions: rowsWith(["Q01", "Q02"]) }, required, pinsFor(required));
  for (const [key, bad] of [["decisionId", undefined], ["decisionId", ""], ["source", ""], ["answeredOn", ""], ["question", "Q01"]] as const) {
    let refused = 0;
    for (let period = 2; period <= 24; period += 1) {
      let reads = 0;
      const row = Object.defineProperty(answeredRow("Q02"), key, {
        enumerable: true, get: () => (reads += 1) % period === 0 ? bad : answeredRow("Q02")[key],
      });
      const label = `${key} is ${String(bad)} on every read number ${period}`;
      const audit = summarizeFrontierDecisionGates({ decisions: replaceRow(rowsWith(["Q01"]), "Q02", row) }, required, pinsFor(required));
      assertHonest(audit, label);
      if (audit.register === "invalid") refused += 1;
      else assert.deepEqual(audit, steady, label);
    }
    assert.ok(refused > 0, `${key}: at least one period reaches a copied value`);
  }
});

test("a register swapped during the audit never yields a mix", () => {
  const required = ["Q08", "Q09", "Q10"];
  const pins = pinsFor(required);
  const before = rowsWith(["Q08", "Q10"]);
  const later = rowsWith(["Q08", "Q09"]);
  const audits = {
    before: summarizeFrontierDecisionGates({ decisions: before }, required, pins),
    later: summarizeFrontierDecisionGates({ decisions: later }, required, pins),
    refused: summarizeFrontierDecisionGates(null, required, pins),
  };
  assert.deepEqual([audits.before.answered, audits.later.answered, audits.refused.answered], [["Q08", "Q10"], ["Q08", "Q09"], []]);
  const seen = new Set<string>();
  for (let after = 0; ; after += 1) {
    assert.ok(after < 100, "the audit reads the register a bounded number of times");
    let reads = 0;
    const swapped = { get decisions() { reads += 1; return reads > after ? later : before; } };
    const audit = summarizeFrontierDecisionGates(swapped, required, pins);
    assertHonest(audit, `swap after ${after} reads`);
    const match = Object.entries(audits).find(([, known]) => JSON.stringify(known) === JSON.stringify(audit));
    assert.ok(match, `swap after ${after} reads: a mix of both registers`);
    seen.add(match[0]);
    if (reads <= after) break; // The swap came too late to be read at all.
  }
  assert.deepEqual([...seen].sort(), ["before", "later", "refused"]);
});

test("a register that throws while it is read is unavailable", () => {
  const required = ["Q01", "Q02"];
  const trap = () => { throw new Error("synthetic read failure"); };
  const row = Object.defineProperty(answeredRow("Q01"), "decisionId", { enumerable: true, get: trap });
  assertRefused(replaceRow(rowsWith(["Q01"]), "Q01", row), required, "row accessor throws");
  const audit = summarizeFrontierDecisionGates(Object.defineProperty({}, "decisions", { enumerable: true, get: trap }), required);
  assertHonest(audit, "envelope accessor throws");
  assert.deepEqual(audit.unavailable, required);
});

test("holes and non-string gate IDs are refused, not audited", () => {
  const register = { decisions: rowsWith(questions) };
  const forgiving = Object.assign(["Q01", 7], { every: () => true });
  const lists: readonly unknown[][] = [
    ["Q01", , "Q02"], [, "Q01"], new Array(2), Object.assign(["Q01"], { length: 2 }), forgiving,
    ["Q01", undefined], ["Q01", new String("Q02")], ["Q01", Symbol.iterator], [["Q01"]],
  ];
  for (const [at, required] of lists.entries()) {
    assert.throws(() => summarizeFrontierDecisionGates(register, required as string[], pinsFor(["Q01"])), BAD_IDS, `list ${at}`);
  }
});

test("each required gate ID is read once, as checked", () => {
  let reads = 0;
  const required = Object.defineProperty(["Q01", "Q02"], 1, {
    enumerable: true, get: () => (reads += 1) === 1 ? "Q02" : { toString: () => "Q01" },
  });
  const audit = summarizeFrontierDecisionGates({ decisions: rowsWith(["Q01"]) }, required, pinsFor(["Q01"]));
  assert.equal(reads, 1);
  assertHonest(audit, "shifting ID");
  assert.deepEqual([audit.answered, audit.pending, audit.missing], [["Q01"], ["Q02"], []]);
});

// Fisher-Yates over a fixed linear congruential sequence, so every run sees the same orders.
function shuffler(seed: number) {
  let state = seed;
  return <T>(items: readonly T[]): T[] => {
    const out = [...items];
    for (let at = out.length - 1; at > 0; at -= 1) {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0;
      const other = (state >>> 16) % (at + 1);
      [out[at], out[other]] = [out[other]!, out[at]!];
    }
    return out;
  };
}

test("shuffled rows, gates and pins give byte-identical audits", () => {
  const answered = ["N1", "N9", "Q03", "Q14", "Q17"];
  const unknown = ["Q18", "Q2", "q01", "__proto__", "constructor", "", "\uff5e", "\u{1f600}"];
  const pins = Object.entries({ ...pinsFor(["N1", "Q14", "Q05", "Q99"]), Q17: idOf("Q03") });
  const required = [...questions, ...unknown, "Q03", "Q05", "constructor", "Q18"];
  const audit = (rows: readonly Row[], ids: readonly string[], entries: readonly [string, string][]) =>
    summarizeFrontierDecisionGates({ decisions: rows }, ids, Object.fromEntries(entries));
  const canonical = audit(rowsWith(answered), required, pins);
  assertHonest(canonical, "canonical");
  assert.equal(canonical.register, "valid");
  assert.deepEqual(canonical.answered, answered);
  assert.deepEqual(canonical.pending, questions.filter(question => !answered.includes(question)).sort());
  // UTF-16 code-unit order puts an astral character before a high BMP one. A locale order would not.
  assert.deepEqual(canonical.missing, ["", "Q18", "Q2", "__proto__", "constructor", "q01", "\u{1f600}", "\uff5e"]);
  assert.deepEqual(canonical.gates.filter(gate => !gate.blocking).map(gate => gate.gateId), ["N1", "Q14"]);
  assert.equal(canonical.gates.length, questions.length + unknown.length);
  const shuffle = shuffler(20261224);
  const orders = new Set<string>();
  for (let round = 0; round < 60; round += 1) {
    const ids = shuffle(required);
    orders.add(ids.join("|"));
    const shuffled = audit(shuffle(rowsWith(answered)), ids, shuffle(pins));
    assert.deepEqual(shuffled, canonical, `round ${round}`);
    assert.equal(JSON.stringify(shuffled), JSON.stringify(canonical), `round ${round}`);
  }
  assert.equal(orders.size, 60, "every round used its own order");
});

test("frozen inputs are audited and left exactly as they were", () => {
  const decisions = rowsWith(["Q02", "Q01"]).reverse();
  const required = ["Q03", "Q02", "Q01", "Q02", "N9"];
  const pins = pinsFor(["Q02", "Q01"]);
  const register = { decisions };
  const copy = structuredClone({ register, required, pins });
  // In-place sorting of a frozen array throws, so a pass here means no write was tried.
  for (const input of [...decisions, decisions, register, required, pins]) Object.freeze(input);
  const audit = summarizeFrontierDecisionGates(register, required, pins);
  assert.deepEqual([audit.answered, audit.blocking], [["Q01", "Q02"], ["N9", "Q03"]]);
  assert.deepEqual({ register, required, pins }, copy);
});

test("a finished audit cannot be edited into a release", () => {
  const input = { decisions: rowsWith(["Q01"]) };
  const required = ["Q02", "Q01"];
  const audit = summarizeFrontierDecisionGates(input, required, pinsFor(["Q01"]));
  const kept = structuredClone(audit);
  for (const [key, value] of [["fenceRelease", true], ["readyForReview", true], ["register", "valid"], ["blocking", []]] as const) {
    assert.throws(() => Object.assign(audit, { [key]: value }), TypeError, key);
  }
  for (const gate of audit.gates) assert.throws(() => Object.assign(gate, { blocking: false }), TypeError, gate.gateId);
  const lists = [audit.gates, audit.answered, audit.pending, audit.missing, audit.unavailable, audit.blocking] as unknown[][];
  for (const [at, list] of lists.entries()) assert.throws(() => list.push("Q01"), TypeError, `list ${at}`);
  assert.deepEqual(audit, kept);
  assert.equal(audit.fenceRelease, false);
  // Later input edits do not reach the finished audit either.
  input.decisions.length = 0;
  required.length = 0;
  assert.deepEqual(audit, kept);
});
