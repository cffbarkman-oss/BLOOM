import { OwnerDecisionPending } from "./errors.js";
export { OwnerDecisionPending } from "./errors.js";
import { readFileSync } from "node:fs";
import type { FrontierQuestion } from "@bark/frontier";
import { profile } from "./profile.js";

const directory = new URL("../../../../docs/frontier/", import.meta.url);
function register(name: string) {
  return JSON.parse(readFileSync(new URL(name, directory), "utf8"));
}
const decisions = register("decisions.json").decisions as readonly {
  question: FrontierQuestion; status: string; source: unknown; answeredOn: unknown; fenceRelease: unknown;
}[];
// Owner pick D2 (8 Dec 2026 19:10): an assumption keeps resolving while its register row says
// `fenceRelease: false`, answered (source and date) or unanswered (null source and date). Recording
// an answer releases nothing; the item that implements the answer retires the assumption. Any other
// shape, `fenceRelease` missing or not exactly `false` included, refuses the assumption.
function unreleased(record: typeof decisions[number]) {
  if (record.fenceRelease !== false) return false;
  if (record.status === "answered") {
    return typeof record.source === "string" && !!record.source.trim()
      && typeof record.answeredOn === "string" && !!record.answeredOn.trim();
  }
  return record.status === "unanswered" && record.source === null && record.answeredOn === null;
}
const ownerAnswers = register("owner/decisions.json").decisions as readonly {
  id: string; qid?: string; status: string; source: string; date: string; note?: unknown;
}[];
// A working assumption does not depend on the answer: it resolves while its owner row is recorded
// as answered (source and date) or as unanswered with a note. Neither state releases a fence.
function recorded(answer: typeof ownerAnswers[number]) {
  if (answer.status === "answered") return answer.source === "Charlie via T3" && !!answer.date;
  return answer.status === "unanswered" && typeof answer.note === "string" && !!answer.note.trim();
}
interface Assumption {
  decision: string;
  id: string;
  question: FrontierQuestion;
  profiles: string[];
  source: string;
  assumed: string;
  restriction: string;
}
const assumptions: readonly Assumption[] = register("assumptions.json");

export function requireDecision(question: FrontierQuestion): never {
  // G6 is open. Editing a status cannot authorize a production export.
  throw new OwnerDecisionPending("Owner decision and independent review required for " + question);
}
export function requireAssumption(id: string) {
  const matches = assumptions.filter(row => row.id === id);
  const row = matches[0];
  const records = decisions.filter(record => record.question === row?.question);
  const answers = ownerAnswers.filter(answer => answer.id === row?.decision && answer.qid === row.question);
  if (matches.length !== 1 || !row.source.trim() || !row.assumed.trim() || !Array.isArray(row.profiles) || !row.profiles.includes(profile)
      || records.length !== 1 || !unreleased(records[0]) || answers.length !== 1 || !recorded(answers[0])
      || !(id.startsWith("ASSUME-" + row.question + "-") || id.startsWith("DECISION-" + row.question + "-")
        || id === "ASSUME-SETTLEMENT-OPTION-3" && row.question === "Q01")) {
    throw new OwnerDecisionPending("Assumption unavailable");
  }
  return Object.freeze({ id, question: row.question, status: "assumed" as const, value: row.assumed,
    restriction: row.restriction, source: row.source, profile });
}
