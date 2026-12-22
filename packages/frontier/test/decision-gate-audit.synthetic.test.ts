import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseDecisionRegister } from "../src/decision.js";
import { summarizeFrontierDecisionGates } from "../src/decision-gate-audit.js";
import type { FrontierDecisionGateRow } from "../src/decision-gate-audit.js";
import { isAnswered } from "../src/gate.js";

// Every synthetic record below is test-only metadata: no keys, no signing, no network.
const questions = [
  "Q01", "Q02", "Q03", "Q04", "Q05", "Q06", "Q07", "Q08", "Q09",
  "Q10", "Q11", "Q12", "Q13", "Q14", "Q15", "Q16", "Q17",
  "N1", "N2", "N3", "N4", "N5", "N6", "N7", "N8", "N9",
] as const;
// Code-unit order: every N-question sorts before every Q-question.
const sortedQuestions = [...questions.slice(17), ...questions.slice(0, 17)];

const INVALID = "invalid decision register";
const UNANSWERED = "unanswered or unknown question";
const MISMATCH = "expected decision ID missing or mismatched";
const REVIEW = "independent review (G6) and implementation authorization required";

function idOf(question: string): string {
  return "synthetic-" + question.toLowerCase();
}
function answeredRow(question: string) {
  return {
    question, status: "answered", source: "synthetic owner row",
    answeredOn: "2000-02-29", decisionId: idOf(question), fenceRelease: false,
  };
}
function unansweredRow(question: string) {
  return { question, status: "unanswered", source: null, answeredOn: null, fenceRelease: false };
}
/** A complete, schema-valid synthetic register with the given questions answered. */
function registerWith(answered: readonly string[]) {
  return { decisions: questions.map(question => answered.includes(question) ? answeredRow(question) : unansweredRow(question)) };
}
function pinsFor(gateIds: readonly string[]): Record<string, string> {
  return Object.fromEntries(gateIds.map(gateId => [gateId, idOf(gateId)]));
}
function gateRow(gateId: string, status: FrontierDecisionGateRow["status"], reason: string,
  expectedDecisionId: string | null, answered = false): FrontierDecisionGateRow {
  return {
    gateId, status, blocking: reason !== REVIEW, reason, expectedDecisionId,
    recordedDecisionId: answered ? idOf(gateId) : null, answeredOn: answered ? "2000-02-29" : null,
  };
}

test("empty, absent or malformed registers leave every gate unavailable", () => {
  for (const input of [{ decisions: [] }, {}, null, undefined, [], "{}", { decisions: null }]) {
    assert.deepEqual(summarizeFrontierDecisionGates(input, ["Q01", "N1"], { Q01: idOf("Q01") }), {
      register: "invalid",
      gates: [gateRow("N1", "unavailable", INVALID, null), gateRow("Q01", "unavailable", INVALID, idOf("Q01"))],
      answered: [], pending: [], missing: [], unavailable: ["N1", "Q01"], blocking: ["N1", "Q01"],
      readyForReview: false, fenceRelease: false,
    });
  }
});

test("a register with no answers keeps every required gate pending", () => {
  const summary = summarizeFrontierDecisionGates(registerWith([]), questions, pinsFor(questions));
  assert.equal(summary.register, "valid");
  assert.deepEqual(summary.gates, sortedQuestions.map(gateId => gateRow(gateId, "pending", UNANSWERED, idOf(gateId))));
  assert.deepEqual(summary.pending, sortedQuestions);
  assert.deepEqual(summary.blocking, sortedQuestions);
  assert.deepEqual([summary.answered, summary.missing, summary.unavailable], [[], [], []]);
  assert.equal(summary.readyForReview, false);
});

test("partial approvals split answered, pending and blocking gates exactly", () => {
  const summary = summarizeFrontierDecisionGates(registerWith(["Q01", "Q02", "N4"]), ["Q03", "Q02", "N4", "Q01"],
    { Q01: idOf("Q01"), N4: idOf("N4") });
  assert.deepEqual(summary, {
    register: "valid",
    gates: [
      gateRow("N4", "answered", REVIEW, idOf("N4"), true),
      gateRow("Q01", "answered", REVIEW, idOf("Q01"), true),
      gateRow("Q02", "answered", MISMATCH, null, true),
      gateRow("Q03", "pending", UNANSWERED, null),
    ],
    answered: ["N4", "Q01", "Q02"], pending: ["Q03"], missing: [], unavailable: [], blocking: ["Q02", "Q03"],
    readyForReview: false, fenceRelease: false,
  });
});

test("unknown gate IDs are missing, never pending or answered", () => {
  const unknown = ["Q18", "N10", "q01", " Q01", "Q01 ", "", "Q1", "__proto__", "constructor", "toString"];
  const summary = summarizeFrontierDecisionGates(registerWith(questions), unknown, pinsFor(unknown));
  const expected = [...unknown].sort();
  assert.equal(summary.register, "valid");
  assert.deepEqual(summary.gates, expected.map(gateId => gateRow(gateId, "missing", UNANSWERED, idOf(gateId))));
  assert.deepEqual(summary.missing, expected);
  assert.deepEqual(summary.blocking, expected);
  assert.deepEqual([summary.answered, summary.pending, summary.unavailable], [[], [], []]);
  assert.equal(summary.readyForReview, false);
});

test("full readiness needs every gate answered with its pinned ID", () => {
  const summary = summarizeFrontierDecisionGates(registerWith(questions), questions, pinsFor(questions));
  assert.deepEqual(summary, {
    register: "valid",
    gates: sortedQuestions.map(gateId => gateRow(gateId, "answered", REVIEW, idOf(gateId), true)),
    answered: sortedQuestions, pending: [], missing: [], unavailable: [], blocking: [],
    readyForReview: true, fenceRelease: false,
  });
  // One unpinned gate is enough to take readiness away again.
  const { Q17: _dropped, ...almost } = pinsFor(questions);
  const partial = summarizeFrontierDecisionGates(registerWith(questions), questions, almost);
  assert.deepEqual([partial.blocking, partial.readyForReview], [["Q17"], false]);
});

test("readiness covers only the required gates, not the whole register", () => {
  const summary = summarizeFrontierDecisionGates(registerWith(["Q14", "N3"]), ["Q14", "N3"], pinsFor(["Q14", "N3"]));
  assert.deepEqual(summary.answered, ["N3", "Q14"]);
  assert.deepEqual(summary.blocking, []);
  assert.equal(summary.readyForReview, true);
  const wider = summarizeFrontierDecisionGates(registerWith(["Q14", "N3"]), ["Q14", "N3", "Q15"], pinsFor(["Q14", "N3", "Q15"]));
  assert.deepEqual([wider.pending, wider.blocking, wider.readyForReview], [["Q15"], ["Q15"], false]);
});

test("missing, empty, foreign or padded pins keep an answered gate blocking", () => {
  const register = registerWith(["Q05", "Q06"]);
  const cases: readonly [Record<string, string>, string | null][] = [
    [{}, null],
    [{ Q05: "" }, ""],
    [{ Q05: idOf("Q06") }, idOf("Q06")],
    [{ Q05: idOf("Q05") + " " }, idOf("Q05") + " "],
    [{ Q05: idOf("Q05").toUpperCase() }, idOf("Q05").toUpperCase()],
    [{ q05: idOf("Q05") }, null],
  ];
  for (const [pins, expected] of cases) {
    const summary = summarizeFrontierDecisionGates(register, ["Q05"], pins);
    assert.deepEqual(summary.gates, [gateRow("Q05", "answered", MISMATCH, expected, true)], JSON.stringify(pins));
    assert.deepEqual([summary.answered, summary.blocking, summary.readyForReview], [["Q05"], ["Q05"], false]);
  }
});

test("non-string and inherited pins count as no pin at all", () => {
  const register = registerWith(["Q07"]);
  const inherited = Object.create({ Q07: idOf("Q07") }) as Record<string, string>;
  const odd = [1, null, true, [idOf("Q07")], { id: idOf("Q07") }].map(pin => ({ Q07: pin }) as unknown as Record<string, string>);
  for (const pins of [inherited, ...odd]) {
    assert.deepEqual(summarizeFrontierDecisionGates(register, ["Q07"], pins).gates,
      [gateRow("Q07", "answered", MISMATCH, null, true)]);
  }
  // The same register is ready once the pin is an own string property.
  assert.equal(summarizeFrontierDecisionGates(register, ["Q07"], pinsFor(["Q07"])).readyForReview, true);
});

test("no required gates means nothing was audited, so never ready", () => {
  for (const register of [registerWith(questions), registerWith([]), null]) {
    const summary = summarizeFrontierDecisionGates(register, [], pinsFor(questions));
    assert.deepEqual(summary.gates, []);
    assert.deepEqual(summary.blocking, []);
    assert.equal(summary.readyForReview, false);
    assert.equal(summary.fenceRelease, false);
  }
});

test("output order ignores input order and repeated gate IDs", () => {
  const register = registerWith(["Q02", "N9"]);
  const pins = pinsFor(["Q02", "N9"]);
  const canonical = summarizeFrontierDecisionGates(register, ["N9", "Q02", "Q09", "Z1"], pins);
  for (const required of [["Z1", "Q09", "Q02", "N9"], ["Q02", "Z1", "N9", "Q09", "Q02", "N9", "Z1"]]) {
    assert.deepEqual(summarizeFrontierDecisionGates(register, required, pins), canonical);
  }
  assert.deepEqual(canonical.gates.map(gate => gate.gateId), ["N9", "Q02", "Q09", "Z1"]);
  assert.deepEqual([canonical.pending, canonical.missing, canonical.blocking], [["Q09"], ["Z1"], ["Q09", "Z1"]]);
});

test("the audit is pure: inputs stay unchanged and calls repeat exactly", () => {
  const register = registerWith(["Q01", "Q03"]);
  const required = ["Q03", "Q01", "Q02", "Q01"];
  const pins = pinsFor(["Q01"]);
  const before = structuredClone({ register, required, pins });
  const first = summarizeFrontierDecisionGates(register, required, pins);
  assert.deepEqual({ register, required, pins }, before);
  assert.deepEqual(summarizeFrontierDecisionGates(register, required, pins), first);
  assert.notEqual(summarizeFrontierDecisionGates(register, required, pins).gates, first.gates);
});

test("rows claiming a release or legacy fields invalidate the register", () => {
  const pins = pinsFor(["Q04"]);
  const tampered = [
    { ...answeredRow("Q04"), fenceRelease: true },
    { ...answeredRow("Q04"), approved: true },
    (({ answeredOn, ...rest }) => ({ ...rest, date: answeredOn }))(answeredRow("Q04")),
    { ...answeredRow("Q04"), decisionId: idOf("Q05") },
  ];
  for (const row of tampered) {
    const decisions = registerWith(["Q04", "Q05"]).decisions.map(record => record.question === "Q04" ? row : record);
    const summary = summarizeFrontierDecisionGates({ decisions }, ["Q04"], pins);
    assert.deepEqual(summary.gates, [gateRow("Q04", "unavailable", INVALID, idOf("Q04"))], JSON.stringify(row));
    assert.deepEqual([summary.register, summary.blocking, summary.readyForReview], ["invalid", ["Q04"], false]);
  }
});

test("a register that changes between reads never counts as ready", () => {
  const answered = registerWith(["Q10"]).decisions;
  const unanswered = registerWith([]).decisions;
  // Count how often one schema check reads `decisions`, so the switch lands between the two checks.
  const readsPerCheck = (rows: unknown) => {
    let reads = 0;
    parseDecisionRegister({ get decisions() { reads += 1; return rows; } });
    return reads;
  };
  // Either order puts the parsed row and the fence on opposite sides, and both must block.
  for (const [first, then] of [[unanswered, answered], [answered, unanswered]]) {
    const after = readsPerCheck(first);
    assert.ok(after > 0);
    let reads = 0;
    const shifting = { get decisions() { reads += 1; return reads <= after ? first : then; } };
    const summary = summarizeFrontierDecisionGates(shifting, ["Q10"], pinsFor(["Q10"]));
    assert.equal(reads, after + readsPerCheck(then), "one schema check, then one fence evaluation");
    assert.deepEqual([summary.blocking, summary.readyForReview], [["Q10"], false]);
  }
});

test("a parsed register audits the same as its raw source", () => {
  const raw = registerWith(["Q08", "N2"]);
  const required = ["Q08", "N2", "Q09", "Q99"];
  const pins = pinsFor(["Q08"]);
  assert.deepEqual(summarizeFrontierDecisionGates(parseDecisionRegister(raw), required, pins),
    summarizeFrontierDecisionGates(raw, required, pins));
});

test("malformed gate lists or pin maps throw instead of summarizing", () => {
  const register = registerWith(questions);
  const badLists = [undefined, null, "Q01", { 0: "Q01", length: 1 }, ["Q01", 1], ["Q01", null], [["Q01"]]];
  for (const required of badLists) {
    assert.throws(() => summarizeFrontierDecisionGates(register, required as unknown as string[]),
      { name: "TypeError", message: "Required decision gate IDs must be an array of strings" });
  }
  for (const pins of [null, "Q01", 1, [idOf("Q01")]]) {
    assert.throws(() => summarizeFrontierDecisionGates(register, ["Q01"], pins as unknown as Record<string, string>),
      { name: "TypeError", message: "Pinned decision IDs must be an object keyed by gate ID" });
  }
});

test("the checked-in register is review-ready only where every pin matches", () => {
  const source = readFileSync(new URL("../../../../docs/frontier/decisions.json", import.meta.url), "utf8");
  const recorded = parseDecisionRegister(JSON.parse(source)).decisions;
  const answeredIds = recorded.filter(record => isAnswered(record)).map(record => record.question).sort();
  const unansweredIds = recorded.filter(record => !isAnswered(record)).map(record => record.question).sort();
  assert.ok(answeredIds.length > 0, "the reviewed register records at least one answer");
  const pins = Object.fromEntries(recorded.flatMap(record => isAnswered(record) && record.decisionId !== undefined
    ? [[record.question, record.decisionId]] : []));
  // Without pins every recorded answer still blocks on the decision ID.
  const unpinned = summarizeFrontierDecisionGates(JSON.parse(source), questions);
  assert.deepEqual(unpinned.answered, answeredIds);
  assert.deepEqual(unpinned.blocking, sortedQuestions);
  assert.ok(unpinned.gates.every(gate => gate.reason === (gate.status === "answered" ? MISMATCH : UNANSWERED)));
  // With the recorded IDs pinned only the unanswered rows block, and only G6 review remains elsewhere.
  const pinned = summarizeFrontierDecisionGates(JSON.parse(source), questions, pins);
  assert.deepEqual(pinned.blocking, unansweredIds);
  assert.deepEqual(pinned.pending, unansweredIds);
  assert.equal(pinned.readyForReview, unansweredIds.length === 0);
  assert.ok(pinned.gates.every(gate => gate.status !== "answered" || gate.reason === REVIEW));
  assert.equal(pinned.fenceRelease, false);
});
