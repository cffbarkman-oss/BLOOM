import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const directory = new URL("../../docs/frontier/", import.meta.url);
export function blockingQuestions() {
  const { numbering, decisions, open } = JSON.parse(readFileSync(new URL("owner/decisions.json", directory), "utf8"));
  const lines = ["# Blocking questions", "", "Generated from [Charlie’s owner record](owner/decisions.json).", "", numbering];
  for (const [heading, rows] of [
    ["Answered", decisions.filter(row => !row.retainedApprovals.length)],
    ["Partly answered · separate approval required", decisions.filter(row => row.retainedApprovals.length)],
  ]) {
    lines.push("", "## " + heading);
    for (const row of rows) {
      lines.push("", "### " + (row.item ? row.item + ". " : "") + row.id, "",
        row.source + " · " + row.date, "", "> " + row.verbatim, "", row.rationale);
      if (row.retainedApprovals.length) lines.push("", "Still required — " + row.retainedApprovals.join(", ") + ".");
    }
  }
  return [...lines, "", "## Open", "", ...open.map(line => "- " + line), ""].join("\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = new URL("BLOCKING-QUESTIONS.md", directory);
  if (process.argv[2] === "--write") writeFileSync(target, blockingQuestions());
  else if (readFileSync(target, "utf8") !== blockingQuestions()) throw Error("Stale blocking questions");
}
