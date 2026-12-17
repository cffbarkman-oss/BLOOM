import { readFileSync } from "node:fs";
import { FrontierPendingError } from "./index.js";
import type { FrontierQuestion, OwnerQuestionN } from "./index.js";
import type { FrontierGate, OwnerDecision } from "./gate.js";

const allQuestions: readonly (FrontierQuestion | OwnerQuestionN)[] = [
  "Q01", "Q02", "Q03", "Q04", "Q05", "Q06", "Q07", "Q08", "Q09",
  "Q10", "Q11", "Q12", "Q13", "Q14", "Q15", "Q16", "Q17",
  "N1", "N2", "N3", "N4", "N5", "N6", "N7", "N8", "N9",
];
const questions = new Set<string>(allQuestions);

function plainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function calendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Package-internal schema check; tests may exercise this with synthetic records.
 * Reject an incomplete, ambiguous or malformed register as a whole. Every row must carry
 * `fenceRelease: false`; any other value, or a missing one, rejects the register. */
export function parseDecisionRegister(input: unknown): FrontierGate {
  const invalid = (): never => { throw new Error("Invalid owner decision register"); };
  if (!plainRecord(input) || !exactKeys(input, ["decisions"]) ||
      !Array.isArray(input.decisions) || input.decisions.length !== allQuestions.length) return invalid();
  const seen = new Set<string>();
  const identifiers = new Set<string>();
  const decisions: OwnerDecision[] = [];
  for (const row of input.decisions) {
    if (!plainRecord(row) || typeof row.question !== "string" ||
        !questions.has(row.question) || seen.has(row.question) || row.fenceRelease !== false) return invalid();
    const question = row.question as FrontierQuestion | OwnerQuestionN;
    seen.add(question);
    const noted = Object.hasOwn(row, "note");
    if (noted && (!nonempty(row.note) || row.note !== row.note.trim())) return invalid();
    const note = noted ? { note: row.note as string } : {};
    const common = ["question", "status", "source", "answeredOn", "fenceRelease", ...(noted ? ["note"] : [])];
    if (row.status === "unanswered") {
      if (!exactKeys(row, common) || row.source !== null || row.answeredOn !== null) return invalid();
      decisions.push({ question, status: "unanswered", source: null, answeredOn: null, fenceRelease: false, ...note });
    } else if (row.status === "answered") {
      if (!exactKeys(row, [...common, "decisionId"]) ||
          !nonempty(row.source) || !calendarDate(row.answeredOn) || !nonempty(row.decisionId) ||
          row.decisionId !== row.decisionId.trim() || identifiers.has(row.decisionId)) return invalid();
      identifiers.add(row.decisionId);
      decisions.push({ question, status: "answered", source: row.source, answeredOn: row.answeredOn,
        decisionId: row.decisionId, fenceRelease: false, ...note });
    } else {
      return invalid();
    }
  }
  return { decisions };
}

/** Internal evaluator for the built register (also tested on synthetic records).
 * A matching ID is necessary, never sufficient: recorded metadata is not G6
 * approval, and recon must not implement the content of an owner decision. */
export function evaluateOwnerDecision(input: unknown, question: FrontierQuestion | OwnerQuestionN, site: string, expectedDecisionId?: string): never {
  const deny = (reason: string): never => { throw new FrontierPendingError(undefined, site, question, reason); };
  let register: FrontierGate;
  try {
    register = parseDecisionRegister(input);
  } catch {
    return deny("invalid decision register");
  }
  const record = register.decisions.find(row => row.question === question);
  if (!record || record.status === "unanswered") return deny("unanswered or unknown question");
  if (typeof expectedDecisionId !== "string" || expectedDecisionId !== record.decisionId) {
    return deny("expected decision ID missing or mismatched");
  }
  return deny("independent review (G6) and implementation authorization required");
}

/** Public recon fence. The build copies the checked-in register next to this
 * module; there is no cwd lookup, profile, environment or injected override.
 * Missing/unreadable/invalid evidence denies rather than selecting a default. */
export function requireOwnerDecision(question: FrontierQuestion | OwnerQuestionN, site: string, expectedDecisionId?: string): void {
  let input: unknown;
  try {
    input = JSON.parse(readFileSync(new URL("./decisions.json", import.meta.url), "utf8"));
  } catch {
    throw new FrontierPendingError(undefined, site, question, "decision register unavailable or invalid");
  }
  evaluateOwnerDecision(input, question, site, expectedDecisionId);
}
