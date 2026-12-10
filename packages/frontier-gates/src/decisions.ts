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
  question: FrontierQuestion; status: string; source: unknown; date: unknown;
}[];
interface Assumption {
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
  if (matches.length !== 1 || !row.source.trim() || !row.assumed.trim() || !Array.isArray(row.profiles) || !row.profiles.includes(profile)
      || records.length !== 1 || records[0].status !== "unanswered" || records[0].source !== null
      || records[0].date !== null || !(id.startsWith("ASSUME-" + row.question + "-")
        || id === "ASSUME-SETTLEMENT-OPTION-3" && row.question === "Q01")) {
    throw new OwnerDecisionPending("Assumption unavailable");
  }
  return Object.freeze({ id, question: row.question, status: "assumed" as const, value: row.assumed,
    restriction: row.restriction, source: row.source, profile });
}
