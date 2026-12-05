// No Git writes, network, real keys, or non-synthetic history.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildStatus, parseHistory, updateStatus } from "./frontier-status.mjs";

const fixture = JSON.parse(readFileSync(new URL("./frontier-status.synthetic.json", import.meta.url), "utf8"));
assert.equal(fixture.synthetic, true);
const encode = records => records.map(fields => fields.join("\0") + "\0").join("");
const synthetic = overrides => buildStatus({
  history: encode(fixture.records), handoffs: fixture.handoffs, assumptions: fixture.assumptions,
  ...overrides,
});
const row = (markdown, id) => {
  const result = markdown.split("\n").find(line => /^\|/.test(line) && line.includes(id));
  assert.ok(result, "expected row for " + id);
  return result;
};
const questionRow = (markdown, id) => {
  const result = markdown.split("\n").find(line => /^\|\s*`?Q\d+/.test(line) && line.includes(id));
  assert.ok(result, "expected reverse-map row for " + id);
  return result;
};

test("all five dispositions are visible and latest Git-order attempt wins per prompt", () => {
  const { markdown, problems } = synthetic();
  assert.deepEqual(problems, []);
  assert.match(row(markdown, "astra-A01"), /\bpass\b/i);
  assert.doesNotMatch(row(markdown, "astra-A01"), /\bstop\b/i);
  assert.ok(markdown.includes(fixture.records[0][0]));
  assert.ok(!markdown.includes(fixture.records.at(-1)[0]));
  assert.match(row(markdown, "astra-A02"), /pass-with-limitations/i);
  assert.match(row(markdown, "astra-A03"), /\bstop\b/i);
  assert.match(row(markdown, "astra-A04"), /\bblocked\b/i);
  assert.match(row(markdown, "astra-A05"), /decision-needed/i);
  assert.match(row(markdown, "astra-A02"), /G7 \+ G8 external/);
  assert.doesNotMatch(markdown, /unrelated implementation|wave3-81/);
});

test("explicit blocker and question lines are retained with a deduplicated reverse map for all 17 Q IDs", () => {
  const { markdown, problems } = synthetic();
  assert.deepEqual(problems, []);
  for (const detail of ["offline artifact unavailable", "Q03 prerequisite unavailable", "Q03 second prerequisite",
    "still pending", "Q03 choose test label", "Q17 choose test scope"]) {
    assert.ok(markdown.includes(detail), "missing " + detail);
  }
  for (let n = 1; n <= 17; n++) questionRow(markdown, "Q" + String(n).padStart(2, "0"));
  assert.match(questionRow(markdown, "Q03"), /A04/);
  assert.match(questionRow(markdown, "Q03"), /A05/);
  assert.match(questionRow(markdown, "Q17"), /A05/);
  assert.doesNotMatch(questionRow(markdown, "Q17"), /A02/);
});

test("assumptions come from the prompt mapping, not all declared assumptions or inferred question labels", () => {
  const { markdown, problems } = synthetic();
  assert.deepEqual(problems, []);
  assert.match(row(markdown, "astra-A02"), /ASSUME-Q03-SYNTHETIC-LABEL/);
  assert.doesNotMatch(markdown, /ASSUME-Q17-UNUSED/);
  assert.doesNotMatch(row(markdown, "astra-A04"), /ASSUME-Q03-SYNTHETIC-LABEL/);
});

test("a conflicting Result trailer is recorded as a parsing problem without losing later records", () => {
  const corrupt = [...fixture.records[0]];
  corrupt[4] = "pass\x1fstop";
  const history = encode([corrupt, ...fixture.records.slice(1)]);
  const parsed = parseHistory(history);
  assert.ok(parsed.problems.join("\n").includes(corrupt[0]), "diagnostic must identify the unparseable commit");
  const { markdown, problems } = synthetic({ history });
  assert.ok(problems.length > 0);
  assert.match(row(markdown, "astra-A05"), /decision-needed/i);
});

test("an unrecognized result is an error rather than a guessed pass or stop", () => {
  const corrupt = [...fixture.records[0]];
  corrupt[4] = "maybe";
  const history = encode([corrupt, ...fixture.records.slice(1)]);
  const { markdown, problems } = synthetic({ history });
  assert.ok(problems.join("\n").includes(corrupt[0]));
  assert.match(row(markdown, "astra-A02"), /pass-with-limitations/i);
});

test("unknown question IDs in explicit blocker or decision lines fail", () => {
  for (const line of ["blocked: Q18 unresolved", "- decision-needed: Q00 unavailable"]) {
    const { problems } = synthetic({ handoffs: fixture.handoffs.map((doc, i) => (
      i === 4 ? { ...doc, text: doc.text + "\n" + line + "\n" } : doc
    )) });
    assert.ok(problems.length > 0, "expected unknown-Q diagnostic for " + line);
    assert.match(problems.join("\n"), /Q(?:18|00)/);
  }
});

test("a handoff without a disposition fails even when the commit has a Result trailer", () => {
  const { problems } = synthetic({ handoffs: fixture.handoffs.map((doc, i) => (
    i === 0 ? { ...doc, text: "# Synthetic handoff\n\nVerification passed.\n" } : doc
  )) });
  assert.match(problems.join("\n"), /disposition/i);
  assert.match(problems.join("\n"), /A01/);
});

test("a pre-frontier branch is valid without history, handoffs, or an assumption register", () => {
  const { markdown, problems } = synthetic({ history: "", handoffs: [], assumptions: null });
  assert.deepEqual(problems, []);
  assert.ok(!markdown.includes("astra-A01"));
  for (let n = 1; n <= 17; n++) questionRow(markdown, "Q" + String(n).padStart(2, "0"));
});

test("write/check detect missing and stale documents, with check leaving bytes untouched", t => {
  const root = mkdtempSync(join(tmpdir(), "bark-frontier-status.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const handoffs = join(root, "docs/handoff");
  const frontier = join(root, "docs/frontier");
  mkdirSync(handoffs, { recursive: true });
  mkdirSync(frontier, { recursive: true });
  for (const { file, text } of fixture.handoffs) writeFileSync(join(handoffs, file), text);
  writeFileSync(join(frontier, "ASSUMPTIONS.md"), fixture.assumptions);
  const history = encode(fixture.records);
  const output = join(frontier, "STATUS.md");
  assert.ok(updateStatus({ root, history }).length > 0);
  assert.deepEqual(updateStatus({ root, history, write: true }), []);
  const fresh = readFileSync(output, "utf8");
  assert.deepEqual(updateStatus({ root, history }), []);
  writeFileSync(output, fresh + "\nSynthetic staleness.\n");
  assert.ok(updateStatus({ root, history }).length > 0);
  assert.equal(readFileSync(output, "utf8"), fresh + "\nSynthetic staleness.\n");
  assert.deepEqual(updateStatus({ root, history, write: true }), []);
  assert.equal(readFileSync(output, "utf8"), fresh);
  const target = join(handoffs, fixture.handoffs[4].file);
  writeFileSync(target, fixture.handoffs[4].text + "\nblocked: new synthetic blocker\n");
  assert.ok(updateStatus({ root, history }).length > 0);
  assert.equal(readFileSync(output, "utf8"), fresh);
  assert.deepEqual(updateStatus({ root, history, write: true }), []);
  assert.match(readFileSync(output, "utf8"), /new synthetic blocker/);
});

test("conflicting handoff and trailer dispositions cannot produce a clean status register", () => {
  const { problems } = synthetic({ handoffs: fixture.handoffs.map((doc, i) => (
    i === 0 ? { ...doc, text: doc.text.replace("PASS —", "STOP —") } : doc
  )) });
  assert.match(problems.join("\n"), /A01/);
  assert.ok(problems.length > 0);
});

test("orphan handoff is not silently attributed to another prompt or commit", () => {
  const { markdown, problems } = synthetic({
    handoffs: [...fixture.handoffs, { file: "astra-A06-example.md", text: "Disposition: pass\n" }],
  });
  assert.match(problems.join("\n"), /A06/);
  assert.match(row(markdown, "astra-A06"), /unknown/i);
});

test("a new worktree handoff has pending commit evidence until HEAD contains it", () => {
  const file = "astra-A06-example.md";
  const doc = { file, text: "Disposition: pass — synthetic test" };
  const handoffs = [...fixture.handoffs, doc];
  const pending = synthetic({ handoffs, headHandoffPrompts: new Set() });
  assert.deepEqual(pending.problems, []);
  assert.match(row(pending.markdown, "astra-A06"), /\| unknown \| unknown \| pending runner commit \|/);
  const orphan = synthetic({ handoffs, headHandoffPrompts: new Set(["astra-A06"]) });
  assert.match(orphan.problems.join("\n"), /astra-A06: handoff has no reachable Astra commit/);
  const invalid = synthetic({ handoffs: [{ file, text: "" }], headHandoffPrompts: new Set() });
  assert.ok(invalid.problems.some(problem => problem.includes(file + ": expected exactly one disposition")));
});

test("newest malformed result remains unknown rather than reviving earlier status", () => {
  const corrupt = [...fixture.records[0]];
  corrupt[4] = "";
  const { markdown, problems } = synthetic({ history: encode([corrupt, ...fixture.records.slice(1)]) });
  assert.match(problems.join("\n"), /missing.*Result/);
  assert.match(row(markdown, "astra-A01"), /\| unknown \| G6/);
  assert.ok(markdown.includes(corrupt[0]));
  assert.ok(!markdown.includes(fixture.records.at(-1)[0]));
});

test("invalid Prompt/Gate trailers and conflicting STOP markers identify the commit", () => {
  for (const [field, value] of [[2, ""], [2, "astra-A01\x1fastra-A01"], [3, ""], [3, "G6\x1fG9"]]) {
    const corrupt = [...fixture.records[0]];
    corrupt[field] = value;
    const { problems } = parseHistory(encode([corrupt, ...fixture.records.slice(1)]));
    assert.ok(problems.some(problem => problem.includes(corrupt[0])));
  }
  const corrupt = [...fixture.records[2]];
  corrupt[4] = "pass";
  assert.ok(parseHistory(encode([corrupt])).problems.some(problem => problem.includes(corrupt[0])));
});

test("applicable assumptions remain distinct from explicit invocation; unknown catalog references fail", () => {
  const assumptions = fixture.assumptions.replace("Invoked assumptions", "Applicable assumptions");
  const { markdown, problems } = synthetic({ assumptions });
  assert.deepEqual(problems, []);
  assert.match(row(markdown, "astra-A02"), /Applicable: ASSUME-Q03-SYNTHETIC-LABEL; Invoked: unknown/);
  const changed = fixture.handoffs.map((doc, i) => i === 1
    ? { ...doc, text: doc.text + "\nassumptions-invoked: ASSUME-Q03-SYNTHETIC-LABEL\n" } : doc);
  assert.match(row(synthetic({ assumptions, handoffs: changed }).markdown, "astra-A02"),
    /Invoked: ASSUME-Q03-SYNTHETIC-LABEL/);
  const invalid = assumptions.replace("Q17-UNUSED", "Q18-UNUSED");
  assert.match(synthetic({ assumptions: invalid }).problems.join("\n"), /Q18/);
  const invalidMapping = assumptions.replace("| ASSUME-Q03-SYNTHETIC-LABEL | Offline", "| ASSUME-NOT-REGISTERED | Offline");
  assert.match(synthetic({ assumptions: invalidMapping }).problems.join("\n"), /assumption IDs/);
});

test("fenced examples cannot satisfy disposition or introduce fake blocker lines", () => {
  const docs = fixture.handoffs.map((doc, i) => i === 0
    ? { ...doc, text: "# Example\n\n```text\nDisposition: PASS\nblocked: Q18 example\n```\n" } : doc);
  const { problems } = synthetic({ handoffs: docs });
  assert.match(problems.join("\n"), /disposition line/);
  assert.doesNotMatch(problems.join("\n"), /Q18/);
});

test("Q ranges are explicitly expanded; decision-needed requires a known question", () => {
  const docs = fixture.handoffs.map((doc, i) => i === 3
    ? { ...doc, text: doc.text + "\nblocked: Q11–Q13 synthetic policy range\n" } : doc);
  const { markdown, problems } = synthetic({ handoffs: docs });
  assert.deepEqual(problems, []);
  for (const q of ["Q11", "Q12", "Q13"]) assert.match(questionRow(markdown, q), /astra-A04/);
  const invalid = fixture.handoffs.map((doc, i) => i === 4
    ? { ...doc, text: "Disposition: decision-needed — missing choice.\n" } : doc);
  assert.match(synthetic({ handoffs: invalid }).problems.join("\n"), /requires a known Q ID/);
});

test("write mode preserves STOP diagnostics and other rows; invalid evidence still fails", t => {
  const root = mkdtempSync(join(tmpdir(), "bark-frontier-status.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "docs/handoff"), { recursive: true });
  mkdirSync(join(root, "docs/frontier"), { recursive: true });
  for (const { file, text } of fixture.handoffs) writeFileSync(join(root, "docs/handoff", file), text);
  writeFileSync(join(root, "docs/frontier/ASSUMPTIONS.md"), fixture.assumptions);
  const corrupt = [...fixture.records[0]];
  corrupt[4] = "maybe";
  const history = encode([corrupt, ...fixture.records.slice(1)]);
  assert.ok(updateStatus({ root, history, write: true }).length > 0);
  const report = readFileSync(join(root, "docs/frontier/STATUS.md"), "utf8");
  assert.ok(report.includes("- STOP: " + corrupt[0]));
  assert.match(row(report, "astra-A05"), /decision-needed/);
  assert.ok(updateStatus({ root, history }).length > 0);
});

test("legacy STOP-RECORDED reason supplies explicit blocker evidence and Q mapping", () => {
  const legacy = [...fixture.records[2]];
  legacy[1] = "astra-A03(example): STOP-RECORDED Q07 synthetic policy unresolved";
  const records = [...fixture.records];
  records[2] = legacy;
  const docs = fixture.handoffs.map((doc, i) => i === 2 ? { ...doc, text: "Disposition: STOP\n" } : doc);
  const { markdown, problems } = synthetic({ history: encode(records), handoffs: docs });
  assert.deepEqual(problems, []);
  assert.match(row(markdown, "astra-A03"), /STOP-RECORDED subject: Q07 synthetic policy unresolved/);
  assert.match(questionRow(markdown, "Q07"), /astra-A03/);
});
