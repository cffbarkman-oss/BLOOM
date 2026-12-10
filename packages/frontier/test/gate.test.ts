import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isAnswered } from "../src/index.js";
import type { FrontierGate, FrontierQuestion, OwnerDecision, OwnerQuestionN } from "../src/index.js";

test("owner decision registry contains all seventeen unresolved Q questions and nine owner N questions with unknown provenance", () => {
  const questions: readonly FrontierQuestion[] = [
    "Q01", "Q02", "Q03", "Q04", "Q05", "Q06", "Q07", "Q08", "Q09",
    "Q10", "Q11", "Q12", "Q13", "Q14", "Q15", "Q16", "Q17",
  ];
  const ownerQuestions: readonly OwnerQuestionN[] = [
    "N1", "N2", "N3", "N4", "N5", "N6", "N7", "N8", "N9",
  ];
  const expected: FrontierGate = {
    decisions: [...questions, ...ownerQuestions].map(question => ({
      question, status: "unanswered", source: null, date: null,
    })),
  };
  const actual: unknown = JSON.parse(readFileSync(
    new URL("../../../../docs/frontier/decisions.json", import.meta.url),
    "utf8",
  ));
  assert.deepEqual(actual, expected);
  assert.ok(expected.decisions.every(decision => !isAnswered(decision)));
});

test("isAnswered reports the recorded status rather than a gate verdict", () => {
  const decisions: readonly OwnerDecision[] = [
    { question: "Q01", status: "unanswered", source: null, date: null },
    {
      question: "Q02", status: "answered",
      source: "synthetic owner-answer record", date: "2000-01-01",
    },
  ];
  const answered = decisions.filter(isAnswered);
  assert.deepEqual(answered.map(decision => [decision.question, decision.source, decision.date]), [
    ["Q02", "synthetic owner-answer record", "2000-01-01"],
  ]);
  // Filtering is also a type guard: answered records have explicit source/date strings.
  assert.equal(answered[0]!.source.length, "synthetic owner-answer record".length);
});
