// No actual repository Git writes, network, real keys, or non-synthetic history.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildStatus, parseHistory, updateStatus } from "./frontier-status.mjs";
import { createSyntheticRepo } from "./register-git.synthetic.mjs";
import { renderSkipRecord } from "./skip-record.mjs";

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
  const result = markdown.split("\n").find(line => line.startsWith("| " + id + " |"));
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

test("N1 absence evidence is registered independently from Q decisions", () => {
  const withDecision = id => fixture.handoffs.map((doc, i) => i === 3
    ? { ...doc, text: doc.text + "\ndecision-needed: " + id + " Which absence receipt is required?\n" } : doc);
  const { markdown, problems } = synthetic({ handoffs: withDecision("N1") });
  assert.deepEqual(problems, []);
  assert.match(questionRow(markdown, "N1"), /astra-A04/);
  assert.match(synthetic({ handoffs: withDecision("N10") }).problems.join("\n"), /unknown question ID N10/);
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

test("synthetic runner commit preserves a pending STATUS without regeneration; later history requires the exact hash", t => {
  const repo = createSyntheticRepo(t);
  repo.write("docs/frontier/ASSUMPTIONS.md", "");
  const target = "docs/frontier/STATUS.md";
  const prior = "astra-A22", next = "astra-A21b-1";
  repo.write("docs/handoff/" + prior + "-example.md", "Disposition: pass — synthetic prior handoff\n");
  const priorHash = repo.commit(prior + "(example): synthetic prior", { Prompt: prior, Gate: "G6", Result: "pass" });
  repo.commit("synthetic metadata");
  repo.write("docs/handoff/" + next + "-example.md", "Disposition: pass-with-limitations — synthetic handoff\n");
  assert.deepEqual(updateStatus({ root: repo.root, write: true }), []);
  const pending = repo.read(target);
  assert.match(row(pending, next), /\| unknown \| unknown \| pending runner commit \|/);
  assert.ok(row(pending, prior).includes(priorHash));
  assert.deepEqual(updateStatus({ root: repo.root }), []);

  const hash = repo.commit(next + "(example): synthetic runner", { Prompt: next, Gate: "G7", Result: "pass-with-limitations" });
  assert.deepEqual(updateStatus({ root: repo.root }), []);
  assert.deepEqual(updateStatus({ root: repo.root, write: true }), []);
  assert.equal(repo.read(target), pending);

  // The exact committed row is also valid, but the pending exception cannot
  // mask incorrect trailer evidence or another prompt's missing hash.
  const committed = pending.replace("| unknown | unknown | pending runner commit |", "| pass-with-limitations | G7 | `" + hash + "` |");
  repo.write(target, committed);
  assert.deepEqual(updateStatus({ root: repo.root }), []);
  for (const corrupt of [
    committed.replace("G7", "G8"),
    pending.replace("unknown | unknown | pending runner commit", "pass | unknown | pending runner commit"),
    pending.replace("`" + priorHash + "`", "pending runner commit"),
    pending.replace("synthetic prior handoff", "changed prior handoff"),
  ]) {
    repo.write(target, corrupt);
    assert.match(updateStatus({ root: repo.root }).join("\n"), /stale/);
    assert.equal(repo.read(target), corrupt);
  }

  repo.write(target, pending);
  repo.commit("synthetic later commit");
  assert.match(updateStatus({ root: repo.root }).join("\n"), /stale/);
  assert.deepEqual(updateStatus({ root: repo.root, write: true }), []);
  assert.equal(repo.read(target), committed);
  assert.deepEqual(updateStatus({ root: repo.root }), []);
});

test("consecutive synthetic prompts mature the previous HEAD row before a new Astra or Sol runner commit", t => {
  const repo = createSyntheticRepo(t);
  repo.write("docs/frontier/ASSUMPTIONS.md", "");
  const target = "docs/frontier/STATUS.md";
  repo.write("docs/handoff/wave4-83-example.md", "Disposition: pass — synthetic initial\n");
  repo.commit("synthetic base");
  const first = "astra-A26", next = "astra-A27";
  repo.write("docs/handoff/" + first + "-example.md", "Disposition: pass — synthetic first\n");
  assert.deepEqual(updateStatus({ root: repo.root, write: true }), []);
  const firstHash = repo.commit(first + "(example): synthetic runner", { Prompt: first, Gate: "G6", Result: "pass" });
  repo.write("docs/handoff/" + next + "-example.md", "Disposition: pass — synthetic next\n");
  assert.deepEqual(updateStatus({ root: repo.root, write: true }), []);
  assert.ok(row(repo.read(target), first).includes(firstHash));
  assert.match(row(repo.read(target), next), /pending runner commit/);
  assert.deepEqual(updateStatus({ root: repo.root }), []);
  const nextHash = repo.commit(next + "(example): synthetic runner", { Prompt: next, Gate: "G6", Result: "pass" });
  assert.deepEqual(updateStatus({ root: repo.root }), []);

  repo.write("docs/handoff/wave4-84-example.md", "Disposition: pass — synthetic Sol runner\n");
  assert.match(updateStatus({ root: repo.root }).join("\n"), /stale/);
  assert.deepEqual(updateStatus({ root: repo.root, write: true }), []);
  assert.ok(row(repo.read(target), next).includes(nextHash));
  assert.deepEqual(updateStatus({ root: repo.root }), []);
  repo.commit("wave4-84(example): synthetic Sol runner", { Prompt: "wave4-84", Result: "pass" });
  assert.deepEqual(updateStatus({ root: repo.root }), []);
});

test("HEAD pending representation cannot conceal conflicting runner trailer or apply to a non-introducing commit", t => {
  const repo = createSyntheticRepo(t);
  repo.write("docs/frontier/ASSUMPTIONS.md", "");
  const prompt = "astra-A22", file = "docs/handoff/" + prompt + "-example.md";
  const target = "docs/frontier/STATUS.md";
  repo.write("synthetic.txt", "synthetic base\n");
  repo.commit("synthetic base");
  repo.write(file, "Disposition: pass — synthetic handoff\n");
  assert.deepEqual(updateStatus({ root: repo.root, write: true }), []);
  const pending = repo.read(target);
  repo.commit(prompt + "(example): synthetic conflicting runner", { Prompt: prompt, Gate: "G6", Result: "stop" });
  assert.match(updateStatus({ root: repo.root }).join("\n"), /Result and handoff disposition conflict/);
  const retry = repo.commit(prompt + "(example): synthetic retry", { Prompt: prompt, Gate: "G6", Result: "pass" });
  assert.match(updateStatus({ root: repo.root }).join("\n"), /stale/);
  assert.deepEqual(updateStatus({ root: repo.root, write: true }), []);
  assert.notEqual(repo.read(target), pending);
  assert.ok(row(repo.read(target), prompt).includes(retry));
});

test("optional Gate declaration remains exact in a pending row and conflicts with a different runner Gate", t => {
  const repo = createSyntheticRepo(t);
  repo.write("docs/frontier/ASSUMPTIONS.md", "");
  const prompt = "astra-A22";
  repo.write("synthetic.txt", "synthetic base\n");
  repo.commit("synthetic base");
  repo.write("docs/handoff/" + prompt + "-example.md", "Disposition: pass — synthetic handoff\nGate: G6\n");
  assert.deepEqual(updateStatus({ root: repo.root, write: true }), []);
  assert.match(row(repo.read("docs/frontier/STATUS.md"), prompt), /\| unknown \| G6 \| pending runner commit \|/);
  repo.commit(prompt + "(example): synthetic conflict", { Prompt: prompt, Gate: "G7", Result: "pass" });
  assert.match(updateStatus({ root: repo.root }).join("\n"), /Gate and handoff declaration conflict/);
});

// Skip fixtures are synthetic data, never live runner output or Git writes.
const skipHash = "0000000000000000000000000000000000000020";
const historicalSkip = {
  file: "A23.md", prompt: "astra-A23", class: "toolchain", historical: true,
  cause: "inferred", base: "unknown", check: "unknown", stop: "unknown",
  inference: "inferred, not verified — synthetic inference",
};
const runnerSkip = {
  file: "A01.md", prompt: "astra-A01", class: "process", historical: false,
  cause: "recorded", base: fixture.records[0][0], check: "npm run check",
  stop: "R3-RESULT: STOP synthetic gate failure",
};
const skipped = [skipHash, "r3-runner(skip): astra-A01 synthetic failed verify", "astra-A01", "", "skipped"];

test("runner skip trailers permit no Gate, but require matching subject and exactly one Result: skipped", () => {
  const { commits, problems } = parseHistory(encode([skipped]));
  assert.deepEqual(problems, []);
  assert.equal(commits[0].result, "skipped");
  assert.equal(commits[0].gate, "unknown");
  for (const bad of [
    [skipHash, "r3-runner(skip): astra-A02 synthetic failure", "astra-A01", "", "skipped"],
    [skipHash, skipped[1], "astra-A01", "", "pass"],
    [skipHash, skipped[1], "astra-A01", "", "skipped\x1fskipped"],
    [skipHash, "astra-A01(example): synthetic skip", "astra-A01", "G6", "skipped"],
    [skipHash, skipped[1], "astra-A01\x1fastra-A01", "", "skipped"],
  ]) {
    assert.ok(parseHistory(encode([bad])).problems.length, "expected malformed skip diagnostic");
  }
});

test("runner skip is latest evidence without a handoff, and an older pass cannot hide it", () => {
  for (const olderAttempt of [true, false]) {
    const handoffs = olderAttempt ? fixture.handoffs : fixture.handoffs.slice(1);
    const records = olderAttempt ? fixture.records : fixture.records.filter(record => record[2] !== "astra-A01");
    const { markdown, problems } = synthetic({
      history: encode([skipped, ...records]), skips: [runnerSkip], handoffs,
    });
    assert.deepEqual(problems, []);
    const latest = row(markdown, "astra-A01");
    assert.match(latest, /\.\.\/frontier\/skips\/|\(skips\//);
    assert.match(latest, /\| skipped \| unknown \|/);
    assert.match(latest, /\| process \|/);
    assert.ok(latest.includes(skipHash));
    assert.doesNotMatch(latest, /\| pass \|/);
  }
});

test("historical skip appears as inferred, not verified with no invented commit hash", () => {
  const { markdown, problems } = synthetic({ skips: [historicalSkip] });
  assert.deepEqual(problems, []);
  const latest = row(markdown, "astra-A23");
  assert.match(latest, /\| skipped \| unknown \| unknown \|/);
  assert.match(latest, /inferred, not verified/);
  assert.match(latest, /\| toolchain \|/);
  assert.ok(markdown.includes("synthetic inference"));
});

test("runner skip without a record and a recorded skip without its runner commit fail", () => {
  const missing = synthetic({ history: encode([skipped, ...fixture.records]) });
  assert.match(missing.problems.join("\n"), /skip record/);
  assert.match(row(missing.markdown, "astra-A01"), /\| skipped \|/);
  const orphan = synthetic({ skips: [runnerSkip] });
  assert.match(orphan.problems.join("\n"), /skip record.*commit|commit.*skip record/);
  const historical = { ...historicalSkip, file: runnerSkip.file, prompt: runnerSkip.prompt };
  assert.match(synthetic({
    history: encode([skipped, ...fixture.records]), skips: [historical],
  }).problems.join("\n"), /historical|inferred/);
});

test("skipped attempts stay visible in generated skip runs after a later retry", () => {
  const { markdown, problems } = synthetic({
    history: encode([fixture.records[0], skipped, ...fixture.records.slice(1)]),
    skips: [runnerSkip],
  });
  assert.deepEqual(problems, []);
  assert.match(row(markdown, "astra-A01"), /\| pass \| G6 \|/);
  const runs = markdown.split("## Skip runs")[1];
  assert.ok(runs, "expected generated skip runs table");
  assert.match(row(runs, "astra-A01"), /skipped/);
  assert.ok(row(runs, "astra-A01").includes(skipHash));
});

test("STOP class comes from explicit subject evidence, ambiguity and unclassified subjects stay unknown", () => {
  const pairs = [
    ["STOP-RECORDED frontier-status requires the runner-owned synthetic commit", "process"],
    ["STOP-RECORDED conflicts with an existing synthetic verdict test", "test-contract"],
    ["STOP-RECORDED reviewer model authored code in scope", "boundary"],
    ["STOP-RECORDED io_uring unavailable", "toolchain"],
    ["STOP-RECORDED insufficient qualified execution corpus", "evidence"],
    ["STOP-RECORDED replacement-order evidence requires an owner decision", "decision"],
    ["STOP-RECORDED verify timed out", "timeout"],
    ["STOP-RECORDED [boundary] synthetic cause", "boundary"],
    ["STOP-RECORDED unknown synthetic cause", "unknown"],
    ["STOP-RECORDED register bug and io_uring unavailable", "unknown"],
    ["STOP-RECORDED [bogus] register bug", "unknown"],
  ];
  for (const [reason, expected] of pairs) {
    const records = fixture.records.map((record, i) => i === 2 ? [record[0], "astra-A03(example): " + reason, "astra-A03", "G7", "stop"] : record);
    const { markdown, problems } = synthetic({ history: encode(records) });
    assert.deepEqual(problems, []);
    assert.ok(row(markdown, "astra-A03").endsWith("| " + expected + " |"), reason);
  }
});

test("runner skip followed by first implementation retry supports exact pending handoff", () => {
  const records = fixture.records.filter(record => record[2] !== "astra-A01");
  const handoffs = fixture.handoffs;
  const pending = synthetic({
    history: encode([skipped, ...records]), skips: [runnerSkip], handoffs,
    headHandoffPrompts: new Set(handoffs.slice(1).map(doc => /^astra-[A-Z]\d+/.exec(doc.file)[0])),
  });
  assert.deepEqual(pending.problems, []);
  assert.match(row(pending.markdown, "astra-A01"), /pending runner commit/);
  assert.ok(row(pending.markdown.split("## Skip runs")[1], "astra-A01").includes(skipHash));
  const committed = synthetic({
    history: encode([fixture.records[0], skipped, ...records]), skips: [runnerSkip], handoffs,
    headHash: fixture.records[0][0], headIntroducedHandoffs: new Set([handoffs[0].file]),
  });
  assert.deepEqual(committed.problems, []);
  assert.equal(committed.markdown, pending.markdown);
});

test("runner skip-only record leaves STATUS stale until explicitly regenerated", t => {
  const root = mkdtempSync(join(tmpdir(), "bark-frontier-status.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const frontier = join(root, "docs/frontier"), target = join(frontier, "STATUS.md");
  mkdirSync(join(root, "docs/handoff"), { recursive: true });
  mkdirSync(join(frontier, "skips"), { recursive: true });
  const initial = { root, history: "" };
  assert.deepEqual(updateStatus({ ...initial, write: true }), []);
  const before = readFileSync(target, "utf8");
  writeFileSync(join(frontier, "skips", "A01.md"), renderSkipRecord({
    ...runnerSkip, output: "Synthetic verification failed",
  }));
  const after = { root, history: encode([skipped]) };
  assert.match(updateStatus(after).join("\n"), /stale/);
  assert.equal(readFileSync(target, "utf8"), before);
  assert.deepEqual(updateStatus({ ...after, write: true }), []);
  assert.deepEqual(updateStatus(after), []);
  const latest = row(readFileSync(target, "utf8"), "astra-A01");
  assert.match(latest, /\| skipped \| unknown \|/);
  assert.ok(latest.includes(skipHash));
});
