import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { auditDataset, joinDataset, labellingCost, parseLabels, labellingProgress, readStoredMints, renderAudit, renderCost, renderJoin, renderProgress } from "@bark/eval";
import { appendFileSync as appendLabel } from "node:fs";
import { type Args, fail, numericFlag } from "./shared.js";

async function runLabel(args: string[]): Promise<void> {
  const valueOf = (flag: string): string => {
    const index = args.indexOf(flag);
    return index >= 0 ? (args[index + 1] ?? "") : "";
  };
  const file = valueOf("--file").length > 0 ? valueOf("--file") : "labels.jsonl";
  const sub = args[1] ?? "";
  if (sub === "add") {
    const mint = args[2] ?? "";
    const verdict = valueOf("--verdict");
    const notes = valueOf("--notes");
    if (!["rug", "survivor", "unclear"].includes(verdict)) fail("--verdict must be rug, survivor or unclear", 2);
    if (notes.trim().length < 5) fail("--notes must say what you looked at", 2);
    const record = { mint, verdict, verifier: process.env.USER ?? "unknown", labelledAt: new Date().toISOString(), notes, evidence: [] };
    const line = JSON.stringify(record);
    // Use the same schema as readers, including mint, verifier and timestamp checks.
    const candidate = parseLabels(line);
    if (candidate.problems.length > 0) fail("label add: " + candidate.problems.join("\n  "), 2);
    // refuse a duplicate at write time: appending one and failing later means the file was wrong
    // between the two commands, and a labeller may not run the later one
    const text = existsSync(file) ? readFileSync(file, "utf8") : "";
    const existing = parseLabels(text);
    if (existing.problems.length > 0) fail("label add: existing label file is malformed\n  " + existing.problems.join("\n  "), 1);
    if (existing.records.some((entry) => entry.mint === mint)) {
      fail("label add: " + mint + " is already labelled in " + file, 1);
    }
    // A readable JSONL file may have no final newline. Preserve its last row when appending.
    appendLabel(file, (text.length > 0 && !text.endsWith("\n") ? "\n" : "") + line + "\n");
    process.stdout.write("labelled " + mint.slice(0, 8) + "... as " + verdict + " in " + file + String.fromCharCode(10));
    return;
  }
  if (sub === "export") {
    const store = valueOf("--store");
    const labelsFile = valueOf("--labels");
    if (store.length === 0 || labelsFile.length === 0) fail("label export needs --store and --labels", 2);
    try {
      // Both sources are required; a missing or unreadable file is not an empty dataset.
      const parsed = parseLabels(readFileSync(labelsFile, "utf8"));
      const stored = readStoredMints(readFileSync(store, "utf8"));
      for (const problem of parsed.problems) process.stderr.write("  " + problem + String.fromCharCode(10));
      const dataset = joinDataset(stored, parsed);
      const summary = renderJoin(dataset, store, labelsFile) + String.fromCharCode(10);
      if (dataset.rejectedLabelRows > 0 || dataset.malformedStoreLines > 0 || dataset.labelsWithoutTrades.length > 0) {
        process.stderr.write(summary);
        process.exitCode = 1;
        return;
      }
      const out = valueOf("--out");
      const lines = dataset.rows.map((row) => JSON.stringify(row)).join(String.fromCharCode(10));
      const content = lines.length > 0 ? lines + String.fromCharCode(10) : "";
      if (out.length > 0) {
        // A user can accidentally name a source as the output, including via
        // a symlink or hard link. Reject before staging or replacing anything.
        const outputStat = statSync(out, { bigint: true, throwIfNoEntry: false });
        for (const source of [store, labelsFile]) {
          const sourceStat = statSync(source, { bigint: true });
          if (resolve(out) === resolve(source) ||
              (outputStat !== undefined && outputStat.dev === sourceStat.dev && outputStat.ino === sourceStat.ino)) {
            throw new Error("output aliases an input");
          }
        }
        // Stage on the same filesystem so a failed write cannot truncate the old export.
        const temporary = mkdtempSync(join(dirname(out), ".label-export-"));
        try {
          const staged = join(temporary, "dataset.jsonl");
          const mode = (statSync(out, { throwIfNoEntry: false })?.mode ?? 0o666) & 0o777;
          writeFileSync(staged, content, { mode });
          renameSync(staged, out);
        } finally {
          rmSync(temporary, { recursive: true, force: true });
        }
        process.stdout.write(summary);
      } else {
        process.stdout.write(content);
        process.stderr.write(summary);
      }
    } catch (error) {
      fail("label export: " + (error instanceof Error ? error.message : String(error)), 1);
    }
    return;
  }

  if (sub === "cost") {
    const target = labelTarget(args, "label cost");
    const path = valueOf("--file").length > 0 ? valueOf("--file") : "labels.jsonl";
    const text = existsSync(path) ? readFileSync(path, "utf8") : "";
    const parsed = parseLabels(text);
    if (parsed.problems.length > 0) fail("label cost: malformed label file\n  " + parsed.problems.join("\n  "), 1);
    const cost = labellingCost(parsed.records);
    process.stdout.write(renderCost(cost, parsed.records.length, Number.isFinite(target) && target > 0 ? target : 200) + String.fromCharCode(10));
    return;
  }

  if (sub === "audit") {
    const path = valueOf("--dataset").length > 0 ? valueOf("--dataset") : "dataset.jsonl";
    if (!existsSync(path)) fail("label audit: no such file: " + path, 2);
    const rows = readFileSync(path, "utf8").split(String.fromCharCode(10)).filter((line) => line.trim().length > 0).map((line): unknown => {
      try {
        return JSON.parse(line);
      } catch {
        // Keep invalid JSON as a malformed row so it blocks readiness too.
        return null;
      }
    });
    const audit = auditDataset(rows);
    process.stdout.write(renderAudit(audit, path) + String.fromCharCode(10));
    if (audit.blockers.length > 0) process.exitCode = 1;
    return;
  }

  if (sub === "status") {
    const target = labelTarget(args, "label status");
    const text = existsSync(file) ? readFileSync(file, "utf8") : "";
    const parsed = parseLabels(text);
    for (const problem of parsed.problems) process.stderr.write("  " + problem + String.fromCharCode(10));
    process.stdout.write(renderProgress(labellingProgress(parsed.records, Number.isFinite(target) && target > 0 ? target : 200), file) + String.fromCharCode(10));
    if (parsed.problems.length > 0) process.exitCode = 1;
    return;
  }
  fail("label: use add or status", 2);
}

/** The target given with the flag, or 0 when it is absent and the caller's default applies. */
function labelTarget(args: string[], command: string): number {
  return numericFlag(args, command, "--target", "a whole number of at least 1", (labels) => Number.isSafeInteger(labels) && labels >= 1) ?? 0;
}

async function commandLabel(args: Args, argv: readonly string[] = process.argv): Promise<void> {
    await runLabel(argv.slice(2));
    return;
  }

export { commandLabel };
