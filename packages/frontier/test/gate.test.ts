import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isAnswered } from "../src/index.js";
import type { FrontierGate, FrontierQuestion, OwnerDecision, OwnerQuestionN } from "../src/index.js";

test("owner decision register matches the reviewed answers and releases no fence", () => {
  // Owner picks D1–D8 (8 Dec 2026 19:10) and the 10 Dec 2026 answers to Q11 and Q16. Each row: question,
  // owner row of 5–6 Dec 2026, day of the latest answer, day of the first answer.
  // Q03 (pick D3, under review) and Q17 (pick D4, unmatched) both stay unanswered.
  const reviewed: readonly [FrontierQuestion | OwnerQuestionN, string, number, number][] = [
    ["Q01", "#1, #2, #13", 7, 6], ["Q02", "#16", 6, 6], ["Q03", "", 0, 0], ["Q04", "#18", 6, 6],
    ["Q05", "#10", 6, 6], ["Q06", "#9", 7, 6], ["Q07", "#12", 6, 6], ["Q08", "#15", 7, 6],
    ["Q09", "#19", 7, 6], ["Q10", "#20", 7, 6], ["Q11", "#21", 10, 10], ["Q12", "#22", 6, 6],
    ["Q13", "#23", 7, 6], ["Q14", "#14", 6, 6], ["Q15", "#24", 6, 6], ["Q16", "#25", 10, 10],
    ["Q17", "", 0, 0], ["N1", "#7", 6, 6], ["N2", "#6", 6, 6], ["N3", "#11", 6, 6], ["N4", "#2", 6, 6],
    ["N5", "#8", 7, 6], ["N6", "#4", 7, 6], ["N7", "#17", 8, 6], ["N8", "N8", 5, 5], ["N9", "N9", 5, 5],
  ];
  const day = (value: number) => "2026-12-" + String(value).padStart(2, "0");
  const text = readFileSync(new URL("../../../../docs/frontier/decisions.json", import.meta.url), "utf8");
  const actual: FrontierGate = JSON.parse(text);
  assert.equal(text, JSON.stringify(actual, null, 2) + "\n");
  assert.deepEqual(actual.decisions.map(decision => decision.question), reviewed.map(([question]) => question));
  for (const [index, [question, row, latest, first]] of reviewed.entries()) {
    const decision = actual.decisions[index]!;
    // Recording an answer never releases a fence (owner pick D2).
    assert.equal(decision.fenceRelease, false, question);
    assert.equal(isAnswered(decision), row !== "", question);
    if (!isAnswered(decision)) {
      assert.deepEqual([decision.source, decision.answeredOn, typeof decision.note], [null, null, "string"], question);
      continue;
    }
    assert.ok(decision.source.startsWith("BLOOM docs/bark/context/DECISIONS.md: Owner decisions 5–6 Dec 2026 "
      + row + " (Charlie, "), question);
    assert.deepEqual([decision.answeredOn, decision.decisionId], [day(latest), "owner-" + day(first) + "-" + question]);
  }
  const notes = Object.fromEntries(actual.decisions.map(decision => [decision.question, decision.note ?? ""]));
  assert.deepEqual(Object.keys(notes).filter(question => notes[question]),
    ["Q03", "Q05", "Q07", "Q11", "Q12", "Q15", "Q16", "Q17"]);
  // D3: Q03 waits for an approved fee sheet that fits the zero-fee goal. D4: Q17 lists related rows only.
  assert.match(notes.Q03!, /zero-fee goal of 7 Dec 2026 17:22 H17.*approved fee sheet/);
  assert.match(notes.Q17!, /6 Dec #26.*H09.*H10/);
  // D7: a partial answer is recorded as answered and keeps its open part. O6: no metric targets yet.
  for (const question of ["Q05", "Q07", "Q12", "Q15", "Q16"]) {
    assert.match(notes[question]!, /^Answered in part \(owner pick D7, 8 Dec 2026 19:10\): .+ Open[,:] /, question);
  }
  assert.match(notes.Q11!, /'no target set'/);
});

test("isAnswered reports the recorded status rather than a gate verdict", () => {
  const decisions: readonly OwnerDecision[] = [
    { question: "Q01", status: "unanswered", source: null, answeredOn: null, fenceRelease: false },
    {
      question: "Q02", status: "answered",
      source: "synthetic owner-answer record", answeredOn: "2000-01-01", fenceRelease: false,
    },
  ];
  const answered = decisions.filter(isAnswered);
  assert.deepEqual(answered.map(decision => [decision.question, decision.source, decision.answeredOn]), [
    ["Q02", "synthetic owner-answer record", "2000-01-01"],
  ]);
  // Filtering is also a type guard: answered records have explicit source/date strings.
  assert.equal(answered[0]!.source.length, "synthetic owner-answer record".length);
});
