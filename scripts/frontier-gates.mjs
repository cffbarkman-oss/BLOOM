// Check literal assumption use and restrict frontier environment access at the AST boundary.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { checkFrontierSource } from "./frontier-source-policy.mjs";
import { trackedPaths, readTreePath } from "./security-scan-io.mjs";

// Reviewer wording dropped on 7 Dec 2026 16:14 (cross-family reviewer requirement).
export const droppedWording = /non-GPT|model famil|cross-family/i;
// Throws naming each file, location and text when a string under a `required` key matches
// droppedWording. `entries` is a list of [file name, parsed JSON]. Returns how many required strings it read.
export function checkQualificationWording(entries) {
  const found = [];
  let checked = 0;
  const walk = (value, at, file, inRequired) => {
    if (typeof value === "string") { if (inRequired && ++checked && droppedWording.test(value)) found.push(file + " " + at + ": " + JSON.stringify(value)); }
    else if (Array.isArray(value)) value.forEach((item, i) => walk(item, at + "[" + i + "]", file, inRequired));
    else if (value && typeof value === "object") for (const [key, item] of Object.entries(value))
      walk(item, at ? at + "." + key : key, file, inRequired || key === "required");
  };
  for (const [file, data] of entries) walk(data, "", file, false);
  if (found.length) throw Error("Dropped reviewer wording in qualification requirements:\n" + found.join("\n"));
  return checked;
}

// Importing this module (the selftest does) runs the whole gate in the current directory.
const dir = "docs/frontier/";
const json = file => JSON.parse(readFileSync(dir + file, "utf8"));
const rows = json("assumptions.json");
const decisions = json("decisions.json").decisions;
const profiles = ["test", "localnet", "devnet"];
const ids = new Set();
const questions = Array.from({length: 17}, (_, i) => "Q" + String(i + 1).padStart(2, "0"));
const ownerQuestions = [...questions, ...Array.from({length: 9}, (_, i) => "N" + (i + 1))];
// The register records owner answers (picks D1-D8 of 8 Dec 2026 19:10 and the 10 Dec 2026 answers
// to Q11 and Q16), one row per question in order. `answered` names the dated owner rows in `source`;
// `unanswered` keeps a null source and date and says why in `note`. Every row has
// `fenceRelease: false`: recording an answer releases no fence, and a release is never a register edit.
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const calendar = value => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(value + "T00:00:00Z");
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
};
// The dates that a source cites with a time, the way each dated owner row is cited, in ISO or spoken
// form (2026-12-06 22:26, 7 Dec 2026 23:15). A section name such as "5–6 Dec 2026" carries no time of day.
const timed = text => [...text.matchAll(/(?<![0-9])(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4})) \d{2}:\d{2}/g)]
  .map(m => m[1] ? m[1] + "-" + m[2] + "-" + m[3]
    : m[6] + "-" + String(months.indexOf(m[5]) + 1).padStart(2, "0") + "-" + m[4].padStart(2, "0"));
const oneLine = value => typeof value === "string" && value.length > 0 && value === value.trim() && !/[|\r\n]/.test(value);
function decisionProblem(d, question) {
  if (!d || typeof d !== "object" || Array.isArray(d)) return "not an object";
  if (d.question !== question) return "found " + JSON.stringify(d.question) + " where " + question + " belongs";
  const noted = Object.hasOwn(d, "note");
  const keys = ["question", "status", "source", "answeredOn", ...(d.status === "answered" ? ["decisionId"] : []),
    "fenceRelease", ...(noted ? ["note"] : [])];
  if (Object.keys(d).length !== keys.length || !keys.every(key => Object.hasOwn(d, key))) return "keys must be exactly " + keys.join(", ");
  if (d.fenceRelease !== false) return "fenceRelease must be false: recording an answer releases no fence";
  if (noted && !oneLine(d.note)) return "note must be one trimmed line without |";
  if (d.status === "unanswered") {
    if (d.source !== null || d.answeredOn !== null) return "an unanswered row keeps a null source and answeredOn";
    return noted ? "" : "an unanswered row needs a note that says why";
  }
  if (d.status !== "answered") return "status must be answered or unanswered";
  if (!oneLine(d.source) || !/\bDECISIONS\.md\b/.test(d.source)) return "source must be one line that names DECISIONS.md and the dated owner rows";
  if (!calendar(d.answeredOn)) return "answeredOn must be a calendar date";
  const first = typeof d.decisionId === "string" ? d.decisionId.slice(6, 16) : "";
  if (d.decisionId !== "owner-" + first + "-" + question || !calendar(first) || first > d.answeredOn) {
    return "decisionId must be owner-<first answer date>-" + question + ", dated no later than answeredOn";
  }
  const cited = timed(d.source);
  if (!cited.includes(d.answeredOn) || cited.some(date => date > d.answeredOn)) return "answeredOn must be the latest dated row the source cites";
  return cited.includes(first) ? "" : "source must cite the first answer's dated row";
}
const decisionProblems = Array.isArray(decisions) && decisions.length === ownerQuestions.length
  ? ownerQuestions.map((q, i) => [q, decisionProblem(decisions[i], q)]).filter(([, problem]) => problem).map(([q, problem]) => q + ": " + problem)
  : ["expected " + ownerQuestions.length + " rows, Q01-Q17 then N1-N9"];
if (decisionProblems.length) throw Error("Invalid decision register: " + decisionProblems.join("; "));
const ownerRecord = json("owner/decisions.json");
// An assumption keeps resolving while its owner row is recorded either way: answered with a source
// and a date, or unanswered with a note. No status opens a fence (requireDecision always refuses).
const recorded = d => d.status === "answered" ? d.source === "Charlie via T3" && typeof d.date === "string" && !!d.date
  : d.status === "unanswered" && typeof d.note === "string" && !!d.note.trim();
if (!Array.isArray(ownerRecord.decisions) || !ownerRecord.decisions.every(recorded)) throw Error("Invalid owner record");
for (const row of rows) {
  const scopedId = row.id === "ASSUME-SETTLEMENT-OPTION-3" && row.question === "Q01" ||
    /^(?:DECISION|ASSUME)-Q\d\d-[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(row.id) && row.id.split("-")[1] === row.question;
  if (!scopedId || ids.has(row.id) || !questions.includes(row.question)
      || ownerRecord.decisions.filter(d => d.id === row.decision && d.qid === row.question).length !== 1
      || ![row.source,row.assumed,row.restriction].every(v => typeof v === "string" && v.trim())
      || !Array.isArray(row.profiles) || !row.profiles.length || !row.profiles.every(p => profiles.includes(p))) throw Error("Invalid assumption register");
  ids.add(row.id);
}
function document(file, heading, headers, data, footer = "") {
  const table = [...[headers, headers.map(() => "---")], ...data].map(cells => "| " + cells.join(" | ") + " |");
  const content = "# " + heading + "\n\nGenerated by `node scripts/frontier-gates.mjs --write`.\n\n" + table.join("\n") + "\n" + footer;
  if (process.argv.includes("--write")) writeFileSync(dir + file, content);
  else if (readFileSync(dir + file, "utf8") !== content) throw Error(file + " is stale");
}
// The decision register as a generated table. The last column keeps the open parts of a partial
// answer as open items (owner pick D7); the summary line is counted from the register.
const unansweredQuestions = decisions.filter(d => d.status === "unanswered").map(d => d.question);
const registerSection = "## Owner decision register\n\n" +
  "Generated from `docs/frontier/decisions.json`. Charlie approved its wording with owner picks D1–D8 on 8 Dec 2026 at " +
  "19:10. On 10 Dec 2026 he answered Q11, and Q16 in part. Every row has `fenceRelease: false`, so recording an answer " +
  "never releases a fence. `requireDecision` always refuses, and `requireOwnerDecision` still denies an answered row pending independent G6 " +
  "review. An assumption keeps resolving until the item that implements its answer retires it (owner pick D2). Releasing a " +
  "fence is a separate owner step: its own dated decision, the gate review that the fence names, and a reviewed change at the " +
  "call site.\n\n*Answered on* is the date of the latest owner row that changed the answer. The decision ID carries the date " +
  "of the first answer. The last column keeps the open parts of a partial answer as open items (owner pick D7).\n\n" +
  [["Question", "Status", "Answered on", "Decision ID", "Source", "Open part or note"], ["---", "---", "---", "---", "---", "---"],
    ...decisions.map(d => [d.question, d.status, d.answeredOn ?? "—", d.decisionId ?? "—", d.source ?? "—", d.note ?? "—"])]
    .map(cells => "| " + cells.join(" | ") + " |").join("\n") + "\n\n" + (decisions.length - unansweredQuestions.length) + " of " +
  decisions.length + " questions are answered. Unanswered: " + unansweredQuestions.join(", ") + ". No row releases a fence.\n\n";
document("ASSUMPTIONS.md", "Frontier assumption register", ["ID","Replacement decision","Profiles","Assumed value or scope","Source","Restriction"],
  rows.map(r => [r.id,r.decision,r.profiles.join(", "),r.assumed,r.source,r.restriction]),
  "\nProfile-scoped records grant no release authority. The [owner decision register](#owner-decision-register) below shows " +
  "which questions have a recorded owner answer. [Blocking questions](BLOCKING-QUESTIONS.md) keeps Charlie's owner record and " +
  "the approvals that are still outstanding.\n\n" + registerSection +
  "## Historical IDs\n\nThese IDs occur in earlier handoffs. Current callers use the replacement above. The ten `DECISION-` IDs listed here with an `ASSUME-` replacement were used by handoffs A41 to A71 and were withdrawn: eight in review (rev12-w-301), because the owner answers they named do not settle those assumptions, and `DECISION-Q13-DARK-FIRST` and `DECISION-SETTLEMENT-OPTION-3` under owner pick Q13 (B) of 10 Dec 2026, because no code in this change implements those answers yet. The owner answers stay recorded under each row's replacement decision. Fee rounding callers that cited `DECISION-Q03-ROUNDING` now cite `DECISION-Q03-EARNED-CLAIMS`.\n\n| ID | Replacement |\n| --- | --- |\n" +
  rows.filter(r => r.supersedes).map(r => "| " + r.supersedes + " | " + r.id + " |").join("\n") + "\n\n| Prompt | Applicable assumptions | Disposition |\n| --- | --- | --- |\n| [A02c](../handoff/astra-A02c-f1-curve-engine-rework.md) | ASSUME-Q01-CONFIG-A, ASSUME-Q01-GRAD-CROSSING, ASSUME-Q01-QUOTE-ASSET, ASSUME-Q03-ZERO-FEE-PLANNING, ASSUME-Q03-SYNTHETIC-FEE-SHEET | Test-profile F1 candidates. G2 open. |\n| [A03c](../handoff/astra-A03c-f3-consent-store-rerecord.md) | ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q05-DENY-EFFECTFUL, ASSUME-Q08-ACID-STORE | Synthetic consent store and checkpoint recovery in the test profile. G3 open. |\n| [A04](../handoff/astra-A04-f4-reconciliation.md) | ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q06-UNASSIGNED, ASSUME-Q08-ACID-STORE | STOP before runtime use. Native successor protection evidence is pending. |\n| [A04b](../handoff/astra-A04b-f4-synthetic-reconciliation.md) | ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q06-UNASSIGNED, ASSUME-Q08-ACID-STORE | Synthetic reconciliation only. G4 and native proof remain open. |\n| [A05](../handoff/astra-A05-f5-claims-ledger.md) | ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-SETTLEMENT-OPTION-3 | Offline fixture accounting only. G5 and F10 delivery qualification remain open. |\n| [A05b](../handoff/astra-A05b-f5-ledger-rerun.md) | ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-SETTLEMENT-OPTION-3 | Test-profile ledger and synthetic delivery only. G5 remains open. |\n| [A06](../handoff/astra-A06-f16a-execution-orders.md) | ASSUME-Q14-OFF | STOP at AUD-006. The evidence required to authorize a replacement order is unresolved. |\n| [A06c](../handoff/astra-A06c-f16a-per-id-rework.md) | ASSUME-Q14-OFF | Copy and sniper entry points refuse in all profiles. N1 and Q14 remain pending. |\n| [A07](../handoff/astra-A07-f16b-venues-auth-launch.md) | ASSUME-Q02-EXTERNAL-WALLET, ASSUME-Q03-SYNTHETIC-FEE-SHEET | STOP before runtime use. AUD-050 requires the Q03 recipient rate basis. |\n| [A07b](../handoff/astra-A07b-f16b-per-id.md) | ASSUME-Q02-EXTERNAL-WALLET, ASSUME-Q03-SYNTHETIC-FEE-SHEET | AUD-050 characterized pending Q03. Hard STOP at AUD-044 attribution evidence. |\n| [A07c](../handoff/astra-A07c-f16b-per-id-rework.md) | ASSUME-Q02-EXTERNAL-WALLET, ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q06-UNASSIGNED, ASSUME-Q08-ACID-STORE | Synthetic binding, fee and F4 retry checks. G8 open. |\n| [A08](../handoff/astra-A08-f6-meteora-plans.md) | ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q01-CONFIG-A, ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q02-EXTERNAL-WALLET | STOP at devnet IDL qualification. Only candidate-path selection was exercised. |\n| [A08b](../handoff/astra-A08b-f6-meteora-idl-diff-report.md) | ASSUME-Q01-CANDIDATE-PATHS | Read-only canonical devnet IDL and executable comparison. G7 binding remains open. |\n| [A09](../handoff/astra-A09-f6-raydium-plans.md) | ASSUME-Q01-CANDIDATE-PATHS | Synthetic instruction-data decoding only. The LaunchLab trade account layout is unqualified. |\n| [A09b](../handoff/astra-A09b-f6-raydium-partial.md) | ASSUME-Q01-CANDIDATE-PATHS | Disabled fixed-account descriptions and observed devnet parity. G7 remains open. |\n| [A10](../handoff/astra-A10-f2-final-fill-parity.md) | ASSUME-Q01-CONFIG-A, ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q01-GRAD-CROSSING | STOP before runtime use. Neither candidate has a qualified final-fill or migration execution corpus. |\n| [A10b](../handoff/astra-A10b-f2-synthetic-parity-plumbing.md) | ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q03-ZERO-FEE-PLANNING | Test-profile synthetic parity. G7 remains open. |\n| [A10c](../handoff/astra-A10c-f2-engine-reintegration.md) | ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q01-CONFIG-A, ASSUME-Q01-GRAD-CROSSING, ASSUME-Q01-QUOTE-ASSET, ASSUME-Q03-ZERO-FEE-PLANNING | Both F1 policies compared with synthetic venue quotes. G7 open. |\n| [A11](../handoff/astra-A11-f9-wallet-signing.md) | ASSUME-Q02-EXTERNAL-WALLET, ASSUME-Q05-DENY-EFFECTFUL | External-wallet synthetic rehearsal only. G8 and effectful use remain blocked. |\n| [A12](../handoff/astra-A12-f7-liquidity-controller.md) | ASSUME-Q01-CANDIDATE-A-PROTECTION | STOP at lifetime custody assessment. The retained controller upgrade key can change principal policy. |\n| [A12b](../handoff/astra-A12b-f7-immutable-controller-localnet.md) | ASSUME-Q01-CANDIDATE-A-PROTECTION | Sealed localnet admission and partial synthetic prefix witnesses only. Production authority and independent review remain open. |\n| [A13](../handoff/astra-A13-f8-migration.md) | ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q01-CONFIG-A, ASSUME-Q01-CANDIDATE-A-PROTECTION | STOP before runtime use. The A14 fee destination and rights contract is missing. |\n" +
  "| [A13b](../handoff/astra-A13b-f8-coordinator-deny-default.md) | ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q01-CONFIG-A, ASSUME-Q01-CANDIDATE-A-PROTECTION | Synthetic coordinator only. Native ports deny both candidates. |\n" +
  "| [A14c](../handoff/astra-A14c-f10-localnet-segregated-settlement.md) | ASSUME-SETTLEMENT-OPTION-3, ASSUME-Q03-SYNTHETIC-FEE-SHEET | Synthetic localnet settlement and F5 reconciliation only. G8 open. |\n" +
  "| [A14](../handoff/astra-A14-f10-onchain-settlement.md) | ASSUME-SETTLEMENT-OPTION-3, ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q05-DENY-EFFECTFUL, ASSUME-Q06-UNASSIGNED | STOP at funding proof. Neither candidate supplies qualified segregated backing for a creator payout. |\n" +
  "| [A15](../handoff/astra-A15-f11-conduct-mev.md) | ASSUME-Q04-NONE | Offline conduct measurement. All F6 control selections require written Q04 and G8 review. |\n" +
  "| [A16](../handoff/astra-A16-f14-compliance.md) | ASSUME-Q05-DENY-EFFECTFUL | Synthetic terms, retention review and F9 rehearsal gating. Sol 60 and complete effect coverage are outstanding. |\n" +
  "| [A16b](../handoff/astra-A16b-f14-hooks-deny-all.md) | ASSUME-Q05-DENY-EFFECTFUL | Test-profile Sol 60 effect checks. G10 and direct recon integration remain open. |\n" +
  "| [A17](../handoff/astra-A17-f15-boundary-items.md) | ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q06-UNASSIGNED, ASSUME-Q09-NO-CALIBRATION-SOURCE | STOP at pause-layout qualification. Devnet paper calibration also lacks an admitted fill corpus. |\n" +
  "| [A17b](../handoff/astra-A17b-f15-slices-synthetic.md) | ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q03-ZERO-FEE-PLANNING, ASSUME-Q06-UNASSIGNED, ASSUME-Q09-NO-CALIBRATION-SOURCE | Test-profile pause, role review and calibration mechanics. G7, G8 and G11 remain open. |\n" +
  "| [A18](../handoff/astra-A18-f12-ui-foundation.md) | ASSUME-Q13-NIGHT-ORCHARD-DARK | Synthetic dark web preview only. Q13 and independent G9 review remain open. |\n" +
  "| [A19](../handoff/astra-A19-f12-r1-screens.md) | ASSUME-Q13-NIGHT-ORCHARD-DARK, ASSUME-Q05-DENY-EFFECTFUL | Fixture screens and read-only devnet smoke. F3 review binding and atomic consumption pending. |\n" +
  "| [A19b](../handoff/astra-A19b-f12-r1-pending-pass.md) | ASSUME-Q13-NIGHT-ORCHARD-DARK, ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q05-DENY-EFFECTFUL, ASSUME-Q08-ACID-STORE, ASSUME-Q07-BARK-LAUNCHED-ONLY, ASSUME-Q14-OFF, ASSUME-Q09-NO-CALIBRATION-SOURCE | Synthetic release-one fixtures and isolated transfer rehearsal. Devnet buy and independent G9 review pending. |\n" +
  "| [A20](../handoff/astra-A20-f12-r2-screens.md) | ASSUME-Q07-BARK-LAUNCHED-ONLY, ASSUME-Q14-OFF, ASSUME-Q09-NO-CALIBRATION-SOURCE, ASSUME-Q13-NIGHT-ORCHARD-DARK | Synthetic reads only. Listing appeal dispositions require Q07. |\n" +
  "| [A20b](../handoff/astra-A20b-f12-r2-appeal-pending.md) | ASSUME-Q07-BARK-LAUNCHED-ONLY, ASSUME-Q14-OFF, ASSUME-Q09-NO-CALIBRATION-SOURCE, ASSUME-Q13-NIGHT-ORCHARD-DARK, ASSUME-Q05-DENY-EFFECTFUL | Read-only synthetic listing history. Q07 appeal policy pending. |\n" +
  "| [A21](../handoff/astra-A21-f13-independent-review.md) | None | STOP at reviewer selection. The assigned model authored code in scope. |\n" +
  "| [A22](../handoff/astra-A22-synthetic-e2e-composition.md) | ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q01-CONFIG-A, ASSUME-Q01-CANDIDATE-A-PROTECTION, ASSUME-Q03-ZERO-FEE-PLANNING, ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q05-DENY-EFFECTFUL, ASSUME-Q06-UNASSIGNED, ASSUME-Q08-ACID-STORE, ASSUME-SETTLEMENT-OPTION-3 | In-process composition in the test profile. G4 review open. |\n" +
  "| [A22c](../handoff/astra-A22c-e2e-engine-reintegration.md) | ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q01-CONFIG-A, ASSUME-Q01-GRAD-CROSSING, ASSUME-Q01-QUOTE-ASSET, ASSUME-Q01-CANDIDATE-A-PROTECTION, ASSUME-Q03-ZERO-FEE-PLANNING, ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q05-DENY-EFFECTFUL, ASSUME-Q06-UNASSIGNED, ASSUME-Q08-ACID-STORE, ASSUME-SETTLEMENT-OPTION-3 | F1 comparison and continuous balance history in the test profile. G4 review open. |\n" +
  "| [A23c](../handoff/astra-A23c-localnet-harness-rework.md) | ASSUME-Q01-CANDIDATE-A-PROTECTION | A12b controller fixture on loopback. Independent G7b infrastructure review remains open. |\n" +
  "| [A24](../handoff/astra-A24-f13-fixes-ledger.md) | ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-SETTLEMENT-OPTION-3 | Synthetic ledger recovery and provenance in the test profile. G5 open. |\n" +
  "| [A25](../handoff/astra-A25-f13-fixes-f11-measurement.md) | ASSUME-Q04-NONE | Synthetic F11 measurement only. G8 open. |\n" +
  "| [A26](../handoff/astra-A26-f13-fixes-provenance-ui-compliance.md) | ASSUME-Q07-BARK-LAUNCHED-ONLY, ASSUME-Q14-OFF, ASSUME-Q09-NO-CALIBRATION-SOURCE, ASSUME-Q13-NIGHT-ORCHARD-DARK, ASSUME-Q05-DENY-EFFECTFUL | Synthetic preview and terms receipts. G9 and G10 open. |\n" +
  "| [A28](../handoff/astra-A28-fix-r3-findings-f1-f5.md) | ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q01-CONFIG-A, ASSUME-Q01-GRAD-CROSSING, ASSUME-Q01-QUOTE-ASSET, ASSUME-Q01-CANDIDATE-A-PROTECTION, ASSUME-Q03-ZERO-FEE-PLANNING, ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q05-DENY-EFFECTFUL, ASSUME-Q06-UNASSIGNED, ASSUME-Q08-ACID-STORE, ASSUME-SETTLEMENT-OPTION-3 | Synthetic curve, fee, composition and ledger review vectors. G2–G5 open. |\n" +
  "| [A29](../handoff/astra-A29-fix-r3-findings-f2-f11.md) | ASSUME-Q01-CANDIDATE-A-PROTECTION, ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q01-CONFIG-A, ASSUME-Q01-GRAD-CROSSING, ASSUME-Q01-QUOTE-ASSET, ASSUME-Q02-EXTERNAL-WALLET, ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q03-ZERO-FEE-PLANNING, ASSUME-Q04-NONE, ASSUME-Q05-DENY-EFFECTFUL, ASSUME-Q09-NO-CALIBRATION-SOURCE | Synthetic F2 and F11 reporting and localnet controller rollback. G7 and G8 open. |\n" +
  "| [A30](../handoff/astra-A30-fix-r3-findings-ui-f14-f16.md) | ASSUME-Q05-DENY-EFFECTFUL, ASSUME-Q07-BARK-LAUNCHED-ONLY, ASSUME-Q09-NO-CALIBRATION-SOURCE, ASSUME-Q13-NIGHT-ORCHARD-DARK, ASSUME-Q14-OFF | Synthetic UI, privacy checks and F15 cohort units. G9, G10 and G11 open. |\n" +
  "| [A31](../handoff/astra-A31-f6-launchlab-observed-roles.md) | ASSUME-Q01-CANDIDATE-PATHS | Offline recorded instruction decoding. G7 binding open. |\n" +
  "| [A32](../handoff/astra-A32-f6-meteora-evidence-pack.md) | None | Offline comparison of recorded Meteora instruction prefixes and account counts. G7 binding open. |\n" +
  "| [A33](../handoff/astra-A33-recorded-corpus-lane.md) | ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q01-CONFIG-A, ASSUME-Q01-GRAD-CROSSING, ASSUME-Q01-QUOTE-ASSET, ASSUME-Q03-ZERO-FEE-PLANNING, ASSUME-Q09-NO-CALIBRATION-SOURCE | Offline third-party devnet observations. G7 qualification stays open. |\n" +
  "| [A34](../handoff/astra-A34-f7-f8-localnet-integration.md) | ASSUME-Q01-CANDIDATE-A-PROTECTION, ASSUME-Q01-CANDIDATE-PATHS, ASSUME-Q01-CONFIG-A, ASSUME-Q01-GRAD-CROSSING, ASSUME-Q01-QUOTE-ASSET, ASSUME-Q03-ZERO-FEE-PLANNING | Simulated curve and localnet SPL handoff. G7 remains open. |\n" +
  "| [A35](../handoff/astra-A35-f7-reproducible-build-authority.md) | ASSUME-Q01-CANDIDATE-A-PROTECTION | Sealed localnet deployment rehearsal. G7 and external G8 open. |\n" +
  "| [A36](../handoff/astra-A36-store-multiprocess-crash-harness.md) | ASSUME-Q03-SYNTHETIC-FEE-SHEET, ASSUME-Q05-DENY-EFFECTFUL, ASSUME-Q08-ACID-STORE, ASSUME-SETTLEMENT-OPTION-3 | Synthetic file-journal recovery. G3, G5 and database qualification remain open. |\n" +
  "| [A37](../handoff/astra-A37-f9-wallet-localnet-e2e.md) | ASSUME-Q02-EXTERNAL-WALLET, ASSUME-Q05-DENY-EFFECTFUL | Interactive localnet test wallet. G8 open. |\n" +
  "| [A38](../handoff/astra-A38-ui-api-client-a11y-tooling.md) | ASSUME-Q13-NIGHT-ORCHARD-DARK | Synthetic contract and accessibility tests. Independent G9 review pending. |\n" +
  "| [A42](../handoff/astra-A42-f1-property-floor.md) | DECISION-Q01-CURVE-R, DECISION-Q01-FINAL-TRADE, DECISION-Q01-VENUE-UNITS, DECISION-Q03-ROUNDING, ASSUME-Q03-SYNTHETIC-FEE-SHEET | Synthetic F1 property coverage. G2 pending external reviewer. |\n" +
  "| [A43](../handoff/astra-A43-f3-refusal-matrix-concurrency.md) | DECISION-Q03-EARNED-CLAIMS, DECISION-Q03-ROUNDING, ASSUME-Q03-SYNTHETIC-FEE-SHEET, DECISION-Q05-COUNSEL, DECISION-Q08-FRONTIER-PACKAGES | Synthetic fee review and file-journal contract. G3 pending external reviewer. |\n" +
  "| [A46](../handoff/astra-A46-durable-snapshot-tail-recovery.md) | DECISION-Q01-CURVE-R, DECISION-Q01-FUNDED-LAUNCH, DECISION-Q01-FINAL-TRADE, DECISION-Q01-VENUE-UNITS, DECISION-Q03-EARNED-CLAIMS, DECISION-Q03-ROUNDING, ASSUME-Q03-SYNTHETIC-FEE-SHEET, DECISION-SETTLEMENT-OPTION-3, DECISION-Q05-COUNSEL, ASSUME-Q06-UNASSIGNED, DECISION-Q08-FRONTIER-PACKAGES | Synthetic file reconstruction. G4 and G5 pending external reviewer. |\n" +
  "| [A47](../handoff/astra-A47-f5-role-matrix-scoped-reads.md) | ASSUME-Q03-SYNTHETIC-FEE-SHEET, DECISION-SETTLEMENT-OPTION-3, DECISION-Q03-EARNED-CLAIMS, DECISION-Q05-COUNSEL, ASSUME-Q06-UNASSIGNED | Synthetic project authority and fixture-funded settlement. G5 pending external reviewer. |\n" +
  "| [A48](../handoff/astra-A48-f2-ceiling-witnesses-inventory.md) | DECISION-Q01-CURVE-R, DECISION-Q01-FINAL-TRADE, DECISION-Q01-VENUE-UNITS, DECISION-Q01-VENUE-QUALIFICATION, DECISION-Q03-ROUNDING, ASSUME-Q03-SYNTHETIC-FEE-SHEET | Synthetic boundary cohorts and third-party recorded file inventory. G7 pending external reviewer. |\n" +
  "| [A64](../handoff/astra-A64-controller-immutable-per-launch.md) | DECISION-Q01-FUNDED-LAUNCH | Synthetic per-launch seal, restricted recovery and capped claims. G7 pending external reviewer. |\n" +
  "| [A65](../handoff/astra-A65-aud006-outcome-unknown.md) | None | N1 owner item 7. Synthetic recovery and fresh consent. G11 pending external reviewer. |\n" +
  "| [A66](../handoff/astra-A66-fee-residual-within-bark.md) | ASSUME-Q03-SYNTHETIC-FEE-SHEET, DECISION-Q03-EARNED-CLAIMS, DECISION-Q03-ROUNDING | Test-profile quote rounding and carry-forward. G3 pending external reviewer. |\n" +
  "| [A67](../handoff/astra-A67-conduct-list-f11.md) | DECISION-Q04-CONDUCT | Synthetic conduct previews and Q07 appeal references. G11 pending external reviewer. |\n" +
  "| [A68](../handoff/astra-A68-q14-alerts-copy-sniper.md) | DECISION-Q14-INFORMATIONAL-ALERTS | Owner-only synthetic alert events. G11 pending external reviewer. |\n" +
  "| [A69](../handoff/astra-A69-launchlab-ccby-layout.md) | DECISION-Q01-VENUE-QUALIFICATION | Read-only LaunchLab layout inspection and devnet reproduction. G7 pending external reviewer. |\n" +
  "| [A71](../handoff/astra-A71-embedded-wallet-port.md) | DECISION-Q02-WALLET-PILOT, DECISION-Q05-COUNSEL | Offline wallet port contract. G8 pending external reviewer. |\n");
// Keep the Q03 decision visible above the historical F3 planning tables.
const feeDoc = dir + "fees-and-consent.md";
const heading = "## Q03 rounding on trade notional";
const section = `

${heading}

Status: candidate rule, not approved (owner pick A2, 8 Dec 2026). The test-profile quote keeps the trunk’s rule (\`waterfall\`): each stage charges the ceiling of its basis times the stage’s summed rate, and the units are allocated by largest remainder, with an optional per-row carry. \`priceTerms\` uses it without a carry, and its reviews disclose a residual of zero. \`launch.splitFee\` keeps the trunk’s split of a collected fee at every protocol rate above 0%; at a 0% protocol rate the protocol is paid nothing (owner decision of 10 Dec 2026, below). A66 proposed the rule below (\`notionalWaterfall\`, \`launch.candidateNotionalSplit\` for a launch configuration, and the F5 creator check \`checkTradeEarning\`). Nothing selects it. It changes fee amounts and the split, so it is chosen with the zero-fee work (owner fee picks 1 to 10) and needs Charlie’s sign-off (review finding rev12-w-001). Zero fees on launchpad and trading are the product goal from day one. The 0.68% gross rate has been under review since 7 Dec 2026 17:22 and is not an approved fee sheet.

The candidate applies each basis-point rate to the original trade notional and floors each leg to whole base units. When Bark’s service allocation has a positive rate, the total charge is the floor of the notional times the summed rate. The difference between that total and the sum of the legs is at most one less than the number of positive-rate legs. The candidate adds it only to the service allocation and shows it separately as \`disclosedResidual\`, already included in the service charge. The service row can then exceed its own rate share by that difference (rev12-w-001). When the service rate is 0%, no residual is charged: the total is the sum of the floored legs, \`disclosedResidual\` is zero and no recipient is paid above its rate.

A 0% Bark service rate is valid on every amount under both rules. Under the live rule the 0% service row is never paid, and each round-up goes to a positive-rate row by largest remainder.

Owner decision (Charlie, 10 Dec 2026): “we should have a 0% fee and that also means that it’s gonna be a 0% protocol rate.” At a 0% protocol rate the protocol receives nothing, and that includes the rounding remainder. For this one case the decision overrides owner pick A2 (the trunk’s rule stays live) and the rule of 7 Dec 2026 17:22 that no fee amount changes. It is fee code, so Charlie’s merge of the pull request is the sign-off. \`launch.splitFee\` (AUD-050 legacy path; owner fee pick 7 retires it at the import) follows the decision: at a 0% protocol rate it pays the protocol 0 and does not charge the remainder. The fee charged is the returned \`gross\`, the sum of the floored creator and referral shares, so the parts still sum to the fee that is charged and nothing is collected without a recipient. A fee of 1,000 with a 30 bps creator share now charges 3 and pays the creator 3; before the decision the protocol took the other 997. Above a 0% protocol rate it is unchanged: every share is floored and the protocol takes the remainder. The creator and referral shares are the same at every rate. \`launch.splitSurplus\` needed no change, because a valid 0% protocol share of the surplus gives the creator the whole surplus.

\`launch.routePayout\` follows the same decision. A protocol route with a 0 bps share is paid nothing. What the other routes are not paid now stays unpaid where the fee is held, and each route’s \`carry\` records what that route is still owed. A payout never pays more than its own fee, so a later payout does not release that amount; with the carries passed in it stays below one unit per other route. Above a 0 bps protocol share it is unchanged: the protocol takes what the other routes are not paid.

F5 records the creator amount each earning carries, as on the trunk, and does not recompute it from the trade notional. A creator row priced by the live rule is credited as it is: 3 of a 9,999 notional at the 60/3/5/12 planning rates, where the candidate check would accept only 2. F5 preserves beneficiary shares, including exact fractional interests, across payout periods. The payout minimum applies when reserving a claim. G3 is pending external reviewer. The planning arithmetic below (an aggregate ceiling per stage, largest remainder) is the live rule.
`;
const original = readFileSync(feeDoc, "utf8");
const sectionStart = original.indexOf("\n\n" + heading + "\n");
const nextHeading = original.indexOf("\n## ", sectionStart + heading.length + 3);
if (sectionStart >= 0 && nextHeading < 0) throw Error("F3 rounding section boundary missing");
const insertion = original.indexOf("\n");
const published = sectionStart >= 0
  ? original.slice(0, sectionStart) + section + original.slice(nextHeading)
  : original.slice(0, insertion) + section + original.slice(insertion + 1);
if (process.argv.includes("--write")) writeFileSync(feeDoc, published);
else if (original !== published) throw Error("Q03 rounding note is stale");

const critical = new Set(["G2","G3","G4","G5","G7","G8","G10","G11"]);
const gates = json("gates.json");
// Every review gate stays open (owner pick G7, 8 Dec 2026); `bark status` counts that status.
// A critical gate also records its outstanding N7 reviews in reviewStatus. The cross-family
// (non-GPT, other model family) reviewer was dropped on 7 Dec 2026 16:14; 8 Dec 2026 evening
// section C replaced it with two reviewers from different Claude models for critical work.
const reviewerKinds = ["two reviewers from different Claude models", "qualified named human"];
function pendingGate(gate) {
  if (gate.reviewPolicy !== "N7-2026-12" || gate.status !== "open" || gate.disposition !== undefined) return false;
  if (!critical.has(gate.id)) return gate.reviewStatus === undefined && gate.missingReviewers === undefined;
  return gate.reviewStatus === "pending external reviewer" && Array.isArray(gate.missingReviewers) &&
    reviewerKinds.every(kind => gate.missingReviewers.includes(kind)) &&
    !gate.missingReviewers.some(kind => droppedWording.test(kind));
}
if (gates.length !== 11 || !gates.every((g,i) => g.id === "G" + (i+1) && pendingGate(g) &&
  [g.definition,g.signers,g.evidence].every(v => typeof v === "string" && v.trim()))) throw Error("Invalid review gates");
// The same dropped wording must not come back through a qualification file's `required` text
// (gates-03b review). Every string under a `required` key counts, at any depth.
const qualificationFiles = readdirSync(dir).filter(file => /-QUALIFICATION\.json$/.test(file)).sort();
if (!qualificationFiles.length) throw Error("No docs/frontier/*-QUALIFICATION.json files found");
const requiredChecked = checkQualificationWording(qualificationFiles.map(file => [dir + file, json(file)]));
if (!requiredChecked) throw Error("No required strings found in docs/frontier/*-QUALIFICATION.json");
document("GATES.md","Frontier review gates",["Gate","Status","Requirement","Who signs","Required evidence"],gates.map(
  g => [g.id,g.status,g.definition,g.signers,g.evidence]), "\nThe wave-2 T3 runbook §(e) defines the signers. The frontier README release section specifies the qualification evidence. Future handoffs under docs/handoff record the evidence for each gate.\n\n" +
  "Review policy (N7): every gate stays open. The critical gates (G2–G5, G7, G8, G10 and G11) are pending external reviewer. Each still needs two reviewers from different Claude models for critical work, and qualified named human review of fund-moving, authority and recovery boundaries. The earlier requirement for a reviewer from a different model family was dropped on 7 Dec 2026 16:14. The owner decisions of 8 Dec 2026 evening (section C) replaced it with the wording above. Claude-only review is same-model review. It is not an outside audit, and an outside security audit is still required before mainnet or real funds.\n");

for (const path of trackedPaths()) {
  if (!/^(?:packages|apps|scripts)\/.*\.(?:[cm]?[jt]sx?)$/.test(path)) continue;
  const frontier = /^packages\/frontier-[^/]+\//.test(path);
  const source = readTreePath(path).toString("utf8");
  if (!frontier && !source.includes("requireAssumption")) continue;
  checkFrontierSource(path, source, ids);
}
console.log("Frontier assumption, environment and gate registers checked; qualification wording checked in " +
  qualificationFiles.length + " files (" + requiredChecked + " required strings)");
