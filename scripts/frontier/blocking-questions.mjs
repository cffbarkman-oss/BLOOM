import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const directory = new URL("../../docs/frontier/", import.meta.url);
const label = row => (row.item ? "Item " + row.item + ", " : "") + row.id + (row.qid && row.qid !== row.id ? " (" + row.qid + ")" : "");
export function blockingQuestions() {
  const { numbering, decisions, open } = JSON.parse(readFileSync(new URL("owner/decisions.json", directory), "utf8"));
  // Group by status first. Only an answered row with a source and a date is published as an answer;
  // an unanswered row needs a note and is listed under Open. Any other state stops the report.
  const answered = decisions.filter(row => row.status === "answered" && row.source === "Charlie via T3" && row.date);
  const unanswered = decisions.filter(row => row.status === "unanswered" && typeof row.note === "string" && row.note.trim());
  const unreadable = decisions.filter(row => !answered.includes(row) && !unanswered.includes(row));
  if (unreadable.length) throw Error("Owner record rows without a recognised status: " + unreadable.map(row => row.id).join(", "));
  const lines = ["# Blocking questions", "", "Generated from [Charlie’s owner record](owner/decisions.json).", "", numbering];
  for (const [heading, rows] of [
    ["Answered", answered.filter(row => !row.retainedApprovals.length)],
    ["Partly answered · separate approval required", answered.filter(row => row.retainedApprovals.length)],
  ]) {
    lines.push("", "## " + heading);
    for (const row of rows) {
      lines.push("", "### " + (row.item ? row.item + ". " : "") + row.id, "",
        row.source + " · " + row.date, "", "> " + row.verbatim, "", row.rationale);
      if (row.retainedApprovals.length) lines.push("", "Still required — " + row.retainedApprovals.join(", ") + ".");
    }
  }
  return [...lines, "", "## Open", "", ...unanswered.map(row => "- " + label(row) + ": unanswered. " + row.note.trim()),
    ...open.map(line => "- " + line), ""].join("\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = new URL("BLOCKING-QUESTIONS.md", directory);
  if (process.argv[2] === "--write") writeFileSync(target, blockingQuestions());
  else if (readFileSync(target, "utf8") !== blockingQuestions()) throw Error("Stale blocking questions");
}
