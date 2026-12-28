import { OwnerDecisionPending } from "./errors.js";
export { OwnerDecisionPending } from "./errors.js";
import { readFileSync } from "node:fs";
import type { FrontierQuestion } from "@bark/frontier";
import { profile } from "./profile.js";

const directory = new URL("../../../../docs/frontier/", import.meta.url);
function register(name: string) {
  return JSON.parse(readFileSync(new URL(name, directory), "utf8"));
}
type Row = Readonly<Record<string, unknown>>;
// The rows of one register: a JSON array of objects. Any other shape, even one odd row, counts as no rows.
// Every register must supply exactly one match, so requireAssumption then refuses each id. A missing file
// or broken JSON still stops the load.
function rows(value: unknown): readonly Row[] {
  return Array.isArray(value) && value.every(row => typeof row === "object" && row !== null && !Array.isArray(row)) ? value : [];
}
function filled(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}
const decisions = rows(register("decisions.json")?.decisions);
// Owner pick D2 (8 Dec 2026 19:10): an assumption keeps resolving while its register row says
// `fenceRelease: false`, answered (source and date) or unanswered (null source and date). Recording
// an answer releases nothing; the item that implements the answer retires the assumption. Any other
// shape, `fenceRelease` missing or not exactly `false` included, refuses the assumption.
function unreleased(record: Row) {
  if (record.fenceRelease !== false) return false;
  if (record.status === "answered") return filled(record.source) && filled(record.answeredOn);
  return record.status === "unanswered" && record.source === null && record.answeredOn === null;
}
const ownerAnswers = rows(register("owner/decisions.json")?.decisions);
// A working assumption does not depend on the answer: it resolves while its owner row is recorded
// as answered (source and date) or as unanswered with a note. Neither state releases a fence.
function recorded(answer: Row) {
  if (answer.status === "answered") return answer.source === "Charlie via T3" && filled(answer.date);
  return answer.status === "unanswered" && filled(answer.note);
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
const assumptions = rows(register("assumptions.json"));
const QUESTION = /^Q(?:0[1-9]|1[0-7])$/;
const PROFILES: readonly unknown[] = ["test", "localnet", "devnet"];
// The field rules that scripts/frontier-gates.mjs applies to the reviewed catalogue. A row must also name
// its owner decision. Otherwise the missing name would match an owner row that has no id.
function complete(row: Row): row is Row & Assumption {
  return [row.id, row.decision, row.source, row.assumed, row.restriction].every(filled)
    && typeof row.question === "string" && QUESTION.test(row.question)
    && Array.isArray(row.profiles) && row.profiles.every(name => PROFILES.includes(name));
}
// Exactly one unreleased decision row and one recorded owner answer, both for the row's own question.
function evidenced(row: Assumption) {
  const records = decisions.filter(record => record.question === row.question);
  const answers = ownerAnswers.filter(answer => answer.id === row.decision && answer.qid === row.question);
  return records.length === 1 && unreleased(records[0]) && answers.length === 1 && recorded(answers[0]);
}

export function requireDecision(question: FrontierQuestion): never {
  // G6 is open. Editing a status cannot authorize a production export.
  throw new OwnerDecisionPending("Owner decision and independent review required for " + question);
}
export function requireAssumption(id: string) {
  const matches = assumptions.filter(row => row.id === id);
  const row = matches[0];
  if (matches.length !== 1 || !complete(row) || !row.profiles.includes(profile) || !evidenced(row)
      || !(id.startsWith("ASSUME-" + row.question + "-") || id.startsWith("DECISION-" + row.question + "-")
        || id === "ASSUME-SETTLEMENT-OPTION-3" && row.question === "Q01")) {
    throw new OwnerDecisionPending("Assumption unavailable");
  }
  return Object.freeze({ id, question: row.question, status: "assumed" as const, value: row.assumed,
    restriction: row.restriction, source: row.source, profile });
}
