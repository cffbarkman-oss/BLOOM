// Offline generator tests. All temporary documents and history records are synthetic.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createSyntheticRepo } from "./register-git.synthetic.mjs";
import { renderSkipRecord } from "./skip-record.mjs";
import { parseHistory, renderIndex, stopNote, updateIndex, workspaceCounts } from "./handoff-index.mjs";

const wave = (id, text) => ({ file: `wave2-${id}-synthetic.md`, text });
const simple = `# Synthetic handoff

Date: 2026-12-04

## Verification

| Suite | Before registered / pass / TODO / fail | After registered / pass / TODO / fail |
| --- | --- | --- |
| Workspace runtime | 101 / 99 / 2 / 0 | 102 / 100 / 2 / 0 |
| System (included in workspace) | 6 / 6 / 0 / 0 | 6 / 6 / 0 / 0 |

## STOP notes

None. Synthetic handoff only.
`;

test("historical rows use final verification totals", () => {
  const text = `## Verification

| Workspace | 10 registered / 9 pass / 1 TODO / 0 fail | 12 registered / 11 pass / 1 TODO / 0 fail |

## Files changed

Synthetic test declarations

## Final verification

| Workspace tests | 1,000 registered / 999 pass / 1 TODO / 0 fail | 2,000 registered / 1,998 pass / 2 TODO / 0 fail |
| System tests | 44 registered / 44 pass / 0 TODO / 0 fail | 44 registered / 44 pass / 0 TODO / 0 fail |`;
  assert.equal(workspaceCounts(text), "2,000 / 1,998 / 2 / 0");
});

test("wave-1 verification extracts explicit counts without assuming omitted failure counts", () => {
  const text = `## Verification record

| \`npm test\` | 9 registered / 8 pass / 1 TODO | 10 registered / 9 pass / 1 TODO |
| \`npm run test:system\` | 2/2 pass | 2/2 pass |
`;
  assert.equal(workspaceCounts(text), "10 / 9 / 1 / unknown");
  assert.equal(workspaceCounts(text + "\nNo skips, cancellations or failures.\n"), "10 / 9 / 1 / 0");
});

test("numeric wave2 counts and unknown historical reports are not inferred from package counts", () => {
  assert.equal(workspaceCounts(simple), "102 / 100 / 2 / 0");
  assert.equal(workspaceCounts("## Verification\n\nTargeted suite: 8 registered / 8 pass / 0 TODO / 0 fail."), "unknown / unknown / unknown / unknown");
  assert.throws(() => workspaceCounts(simple.replace("| System (included in workspace)", "| Workspace tests")), /ambiguous workspace/);
});

test("embedded harden notes are independent entries with their own recorded verification", () => {
  const documents = [{
    file: "00-synthetic.md",
    text: `# Wave 1 synthetic handoff

**Date:** 2026-12-03

## Verification record

| \`npm test\` | 4 registered / 4 pass / 0 TODO | 5 registered / 5 pass / 0 TODO |
No failures. No STOP condition.

## Harden notes (Codex, 2026-12-04)

**Verification:** synthetic suite: 1,200 registered (up from 1,199), 1,198 passing, 2 unchanged TODO, zero
failures/skips/cancellations. No STOP condition.
`,
  }];
  const history = parseHistory("bbb2222\t2026-12-04\tharden harden-00: synthetic\naaa1111\t2026-12-03\trecon prompt 00: synthetic");
  const index = renderIndex(documents, history);
  assert.match(index, /\[wave1-00\]\(00-synthetic.md\) \| 2026-12-03 \| `aaa1111` \| 5 \/ 5 \/ 0 \/ 0/);
  assert.match(index, /\[harden-00\]\(00-synthetic.md#harden-notes-codex-2026-12-04\) \| 2026-12-04 \| `bbb2222` \| 1,200 \/ 1,198 \/ 2 \/ 0/);
});

test("STOP conditions remain visible despite green verification and unrelated audit IDs", () => {
  const text = `| AUD-001 | Open/STOP F16 | Protected under AUD-222 |
| AUD-004 | Open/document only F16 | No source change |
| AUD-010 | Closed | Passing test |
No STOP condition remains for permitted work.
`;
  assert.equal(stopNote(text), "STOP F16: AUD-001; Document-only F16: AUD-004");
  assert.equal(stopNote("**Disposition: STOP F16 (protected adapter); partial\nimplementation.**"), "STOP F16 (protected adapter); partial implementation.");
  assert.equal(stopNote(simple), "None recorded");
  assert.equal(stopNote("Unspecified disposition."), "unknown");
  assert.equal(stopNote("## STOP notes\n\nRequired input unavailable.\n\nMore details."), "Required input unavailable.");
});

test("the introducing HEAD marker is stable across the runner commit, but prior prompts record all historical commits", () => {
  const documents = [wave("02", simple), wave("01", simple)];
  const before = "aaa3333\t2026-12-04\twave2-01(merge): synthetic\naaa2222\t2026-12-04\twave2-01(docs): synthetic";
  const after = "bbb4444\t2026-12-05\twave2-02(docs): synthetic\n" + before;
  const rendered = renderIndex(documents, parseHistory(before));
  assert.equal(renderIndex(documents, parseHistory(after), { pending: new Map([["wave2-02", "head"]]) }), rendered);
  assert.match(rendered, /\[wave2-01\].*\| `aaa2222`, `aaa3333` \|/);
  assert.match(rendered, /\[wave2-02\].*2026-12-04 \| pending runner commit \|/);
  assert.match(renderIndex([...documents, wave("03", simple)], parseHistory(after)), /\[wave2-02\].*\| `bbb4444` \|/);
});

test("wave3 rollover preserves commit provenance", () => {
  const documents = [{ file: "wave3-39-synthetic.md", text: simple }, wave("38", simple)];
  const before = "aaa3333\t2026-12-04\twave2-38(docs): synthetic";
  const after = "bbb4444\t2026-12-05\twave3-39(status): synthetic\n" + before;
  const rendered = renderIndex(documents, parseHistory(before));
  assert.equal(renderIndex(documents, parseHistory(after), { pending: new Map([["wave3-39", "head"]]) }), rendered);
  assert.match(rendered, /\[wave2-38\].*\| `aaa3333` \|[^\n]*\n\| \[wave3-39\].*2026-12-04 \| pending runner commit \|/);
  assert.match(renderIndex([...documents, { file: "wave3-40-synthetic.md", text: simple }], parseHistory(after)),
    /\[wave3-39\].*\| `bbb4444` \|[^\n]*\n\| \[wave3-40\].*\| pending runner commit \|/);
  assert.throws(() => renderIndex([{ file: "wave3-39-synthetic.md", text: "# Synthetic report" }], new Map()), /Date:/);
});

test("new handoff requires a date; duplicates fail", () => {
  assert.throws(() => renderIndex([wave("38", "# Synthetic report")], new Map()), /Date:/);
  assert.throws(() => renderIndex([wave("38", simple), { file: "wave2-38-other.md", text: simple }], new Map()), /duplicate handoff/);
});

test("check detects stale content or omitted handoffs and never rewrites documents", (t) => {
  const root = mkdtempSync(join(tmpdir(), "bark-handoff-index.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "docs/handoff");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "wave2-01-synthetic.md"), simple);
  const history = new Map();
  assert.equal(updateIndex({ root, history }).length, 1);
  assert.deepEqual(updateIndex({ root, history, write: true }), []);
  const original = readFileSync(join(dir, "INDEX.md"), "utf8");
  assert.deepEqual(updateIndex({ root, history }), []);
  writeFileSync(join(dir, "wave2-02-synthetic.md"), simple);
  assert.equal(updateIndex({ root, history }).length, 1);
  assert.equal(readFileSync(join(dir, "INDEX.md"), "utf8"), original);
  assert.deepEqual(updateIndex({ root, history, write: true }), []);
  assert.match(readFileSync(join(dir, "INDEX.md"), "utf8"), /\[wave2-02\]/);
  assert.equal(readFileSync(join(dir, "wave2-01-synthetic.md"), "utf8"), simple);
});

test("the verification companion belongs to the numbered handoff, not a separate prompt", () => {
  const report = { file: "VERIFY-24-29.md", text: "# Synthetic claim review" };
  const handoff = { file: "wave3-53-verify-ingest-read-paths.md", text: simple + "\n[Claim review](VERIFY-24-29.md)\n" };
  assert.equal(renderIndex([handoff, report], new Map()), renderIndex([handoff], new Map()));
  assert.throws(() => renderIndex([report], new Map()), /companion/);
  assert.throws(() => renderIndex([handoff, { file: "unrecognized.md", text: simple }], new Map()), /unrecognized handoff/);
});

test("wave3 consolidation companions belong to the numbered handoff and require links", () => {
  const companions = [
    { file: "WAVE3-STATUS.md", text: "# Synthetic status" },
    { file: "WAVE3-REVIEW-CHECKLIST.md", text: "# Synthetic checklist" },
  ];
  const handoff = {
    file: "wave3-79-wave3-consolidation.md",
    text: simple + "\n[Status](WAVE3-STATUS.md)\n[Review](WAVE3-REVIEW-CHECKLIST.md)\n",
  };
  assert.equal(renderIndex([handoff, ...companions], new Map()), renderIndex([handoff], new Map()));
  for (const companion of companions) {
    assert.throws(() => renderIndex([companion], new Map()), /companion/);
    assert.throws(() => renderIndex([{ ...handoff, text: simple }, companion], new Map()), /companion/);
  }
  assert.throws(() => renderIndex([handoff, { file: "WAVE3-OTHER.md", text: simple }], new Map()), /unrecognized handoff/);
});

test("wave4 consolidation companions belong to S131 and require exact links", () => {
  const companions = ["WAVE4-STATUS.md", "WAVE4-REVIEW-CHECKLIST.md", "PR-ROUND3.md"]
    .map(file => ({ file, text: "# Synthetic consolidation companion" }));
  const handoff = {
    file: "wave4-131-wave4-consolidation.md",
    text: simple + "\n" + companions.map(({ file }) => `[Companion](${file})`).join("\n") + "\n",
  };
  assert.equal(renderIndex([handoff, ...companions], new Map()), renderIndex([handoff], new Map()));
  for (const companion of companions) {
    assert.throws(() => renderIndex([companion], new Map()), /companion/);
    assert.throws(() => renderIndex([{ ...handoff, text: simple }, companion], new Map()), /companion/);
    assert.throws(() => renderIndex([{ ...handoff, file: "wave4-130-synthetic.md" }, companion], new Map()), /companion/);
  }
  assert.throws(() => renderIndex([handoff, { file: "WAVE4-OTHER.md", text: simple }], new Map()), /unrecognized handoff/);
});

test("Astra prompts retain exact commit evidence with numeric and round ordering", () => {
  const docs = [
    { file: "wave3-81-synthetic.md", text: simple },
    { file: "astra-A01-synthetic.md", text: simple + "\n**Disposition: STOP — unavailable evidence.**\n" },
    { file: "astra-A02-synthetic.md", text: simple },
    { file: "astra-A10-synthetic.md", text: simple },
    { file: "astra-B01-synthetic.md", text: simple },
  ];
  const before = [
    "c333333\t2026-12-05\tastra-A10(synthetic): completed",
    "c222222\t2026-12-05\tSTOP-RECORDED astra-A02(synthetic): missing evidence",
    "c111111\t2026-12-05\tastra-A01(synthetic): STOP-RECORDED unavailable evidence",
    "b111111\t2026-12-05\twave3-81(synthetic): completed",
  ].join("\n");
  const index = renderIndex(docs, parseHistory(before));
  assert.match(index, /\[wave3-81\].*\| `b111111` \|/);
  assert.match(index, /\[astra-A01\].*\| `c111111` \| 102 \/ 100 \/ 2 \/ 0 \| STOP — unavailable evidence\./);
  assert.match(index, /\[astra-A02\].*\| `c222222` \|/);
  assert.match(index, /\[astra-A10\].*\| `c333333` \|/);
  assert.match(index, /\[astra-B01\].*\| pending runner commit \|/);
  assert.deepEqual([...index.matchAll(/^\| \[(astra-[A-Z]\d+)\]/gm)].map(match => match[1]), ["astra-A01", "astra-A02", "astra-A10", "astra-B01"]);
  const after = "d111111\t2026-12-06\tastra-B01(synthetic): completed\n" + before;
  assert.equal(renderIndex(docs, parseHistory(after), { pending: new Map([["astra-B01", "head"]]) }), index);
  const next = renderIndex([...docs, { file: "astra-B02-synthetic.md", text: simple }], parseHistory(after));
  assert.match(next, /\[astra-B01\].*\| `d111111` \|/);
  assert.match(next, /\[astra-B02\].*\| pending runner commit \|/);
  assert.match(next, /\[wave3-81\].*\| `b111111` \|/);
});

test("Astra handoffs require a strict prompt filename, unique ID and a prospective date", () => {
  for (const file of ["astra-a01-synthetic.md", "astra-A-synthetic.md", "astra-01-synthetic.md", "astra-A01.md", "astra-A01-Other.md", "astra-A01-two--segments.md"]) {
    assert.throws(() => renderIndex([{ file, text: simple }], new Map()), /unrecognized handoff/);
  }
  assert.throws(() => renderIndex([
    { file: "astra-A01-first.md", text: simple },
    { file: "astra-A01-second.md", text: simple },
  ], new Map()), /duplicate handoff/);
  assert.throws(() => renderIndex([{ file: "astra-A01-synthetic.md", text: "# Synthetic report" }], new Map()), /Date:/);
});

test("lower-number A21b-2 runner handoff and A22 history pass before and after commit, then mature", t => {
  const repo = createSyntheticRepo(t);
  const a22 = "docs/handoff/astra-A22-synthetic-e2e-composition.md";
  const a21 = "docs/handoff/astra-A21b-2-f13-review-recon-code.md";
  repo.write(a22, simple + "\nDisposition: pass-with-limitations — both synthetic candidate paths reach a synthetic claim. A02b and independent G4 review are outstanding.\n");
  const a22Hash = repo.commit("astra-A22(synthetic-e2e-composition): Synthetic composition", {Prompt: "astra-A22", Gate: "G4 (synthetic lane only)", Result: "pass-with-limitations"});
  repo.commit("r2-rebase(status): synthetic metadata");
  repo.write(a21, simple + "\nDisposition: pass — independent recon review delivered with two open findings and explicit gate verdicts.\n");
  const index = () => repo.read("docs/handoff/INDEX.md");
  const row = id => index().split("\n").find(line => line.startsWith("| [" + id + "]"));
  assert.deepEqual(updateIndex({root: repo.root, write: true}), []);
  assert.match(row("astra-A22"), new RegExp(a22Hash.slice(0, 7)));
  assert.match(row("astra-A21b-2"), /pending runner commit/);
  assert.match(row("astra-A21b-2"), /pass — independent recon review delivered with two open findings and explicit gate verdicts\./);
  assert.deepEqual(updateIndex({root: repo.root}), []);
  const pending = index();
  const runner = repo.commit("astra-A21b-2(f13-review-recon-code): Synthetic review", {Prompt: "astra-A21b-2", Gate: "G6 + G11 (recon part)", Result: "pass"});
  assert.deepEqual(updateIndex({root: repo.root}), []);
  assert.equal(index(), pending);
  repo.write("docs/handoff/INDEX.md", pending.replace("| pending runner commit |", "| `" + runner.slice(0, 7) + "` |"));
  assert.deepEqual(updateIndex({root: repo.root}), []);
  // The exception is for one exact row, not any arbitrary hash or stale field.
  repo.write("docs/handoff/INDEX.md", pending.replace("| pending runner commit |", "| `" + a22Hash.slice(0, 7) + "` |"));
  assert.notDeepEqual(updateIndex({root: repo.root}), []);
  repo.write("docs/handoff/INDEX.md", pending.replace("two open findings", "zero open findings"));
  assert.notDeepEqual(updateIndex({root: repo.root}), []);
  repo.write("docs/handoff/INDEX.md", pending);
  repo.commit("synthetic: later unrelated change");
  assert.notDeepEqual(updateIndex({root: repo.root}), []);
  assert.deepEqual(updateIndex({root: repo.root, write: true}), []);
  assert.match(row("astra-A21b-2"), new RegExp(runner.slice(0, 7)));
  assert.deepEqual(updateIndex({root: repo.root}), []);
  repo.write("docs/handoff/INDEX.md", index().replace(a22Hash.slice(0, 7), "pending runner commit"));
  assert.notDeepEqual(updateIndex({root: repo.root}), []);
});

test("consecutive wave4 and Astra prompt commits mature the prior HEAD row before committing", t => {
  const repo = createSyntheticRepo(t);
  repo.commit("synthetic: initial");
  repo.write("docs/handoff/wave4-83-synthetic.md", simple);
  assert.deepEqual(updateIndex({root: repo.root, write: true}), []);
  const first = repo.commit("wave4-83(self-referencing-registers): synthetic", {Prompt: "wave4-83", Result: "pass"});
  assert.deepEqual(updateIndex({root: repo.root}), []);
  repo.write("docs/handoff/astra-A23-synthetic.md", simple);
  assert.deepEqual(updateIndex({root: repo.root, write: true}), []);
  assert.match(repo.read("docs/handoff/INDEX.md"), new RegExp(first.slice(0, 7)));
  assert.deepEqual(updateIndex({root: repo.root}), []);
  const second = repo.commit("astra-A23(synthetic): synthetic", {Prompt: "astra-A23", Gate: "G1", Result: "pass"});
  assert.deepEqual(updateIndex({root: repo.root}), []);
  // A later same-prompt commit that edits rather than introduces the handoff
  // is not eligible for the pending exception.
  repo.write("docs/handoff/astra-A23-synthetic.md", simple + "\nSynthetic update.\n");
  const third = repo.commit("astra-A23(synthetic): synthetic amendment", {Prompt: "astra-A23", Gate: "G1", Result: "pass"});
  assert.notDeepEqual(updateIndex({root: repo.root}), []);
  assert.deepEqual(updateIndex({root: repo.root, write: true}), []);
  assert.match(repo.read("docs/handoff/INDEX.md"), new RegExp(second.slice(0, 7) + "`.*, `" + third.slice(0, 7)));
  assert.doesNotMatch(repo.read("docs/handoff/INDEX.md"), /\| pending runner commit \|/);
  assert.deepEqual(updateIndex({root: repo.root}), []);
});

test("plain A21b-2 pass disposition takes precedence over No STOP condition prose", () => {
  assert.equal(stopNote("Disposition: pass — independent recon review delivered with two open findings and explicit gate verdicts.\n\nNo STOP condition or owner decision blocked the recon review."),
    "pass — independent recon review delivered with two open findings and explicit gate verdicts.");
});

const syntheticSkip = (overrides = {}) => ({
  synthetic: true,
  file: "A23.md",
  prompt: "astra-A23",
  class: "toolchain",
  historical: false,
  cause: "recorded",
  base: "a".repeat(40),
  check: "npm run check",
  stop: "R3-RESULT: STOP synthetic toolchain failure",
  text: "# Synthetic skip evidence",
  ...overrides,
});
const skipHistoryLine = (overrides = {}) => {
  const record = {
    hash: "b".repeat(40), date: "2026-12-05",
    subject: "r3-runner(skip): astra-A23 synthetic failure",
    prompt: "astra-A23", result: "skipped", ...overrides,
  };
  return [record.hash, record.date, record.subject, record.prompt, record.result].join("\t");
};

test("a runner skip has a separate linked attempt and cannot inherit an older handoff's pass", () => {
  const documents = [{ file: "astra-A23-synthetic.md", text: simple + "\nDisposition: pass — synthetic prior attempt.\n" }];
  const history = parseHistory(skipHistoryLine() + "\n" +
    "aaaaaaa\t2026-12-04\tastra-A23(synthetic): prior attempt");
  const record = syntheticSkip();
  const index = renderIndex(documents, history, { skips: [record] });
  assert.match(index, /\[astra-A23\]\(astra-A23-synthetic.md\).*\| `aaaaaaa` \| 102 \/ 100 \/ 2 \/ 0 \| pass — synthetic prior attempt\..*latest attempt: skipped/);
  assert.match(index, /\[astra-A23\]\(\.\.\/frontier\/skips\/A23.md\).*\| 2026-12-05 \| `bbbbbbb` \| skipped \| toolchain \| recorded/);
});

test("historical inferred skip has explicit unknown date and commit without a synthetic handoff", () => {
  const historical = syntheticSkip({ historical: true, cause: "inferred", base: "unknown", check: "unknown", stop: "unknown" });
  const index = renderIndex([], new Map(), { skips: [historical] });
  assert.match(index, /\[astra-A23\]\(\.\.\/frontier\/skips\/A23.md\) \| unknown \| unknown \| skipped \| toolchain \| inferred, not verified/);
  assert.doesNotMatch(index, /pending runner commit \|/);
});

test("skip history requires matching unique trailers and cannot use a missing or inferred record", () => {
  for (const fields of [{ prompt: "" }, { prompt: "astra-A24" }, { prompt: "astra-A23\x1fastra-A23" },
    { result: "pass" }, { result: "skipped\x1fskipped" }, { subject: "astra-A23(synthetic): not a runner skip" }]) {
    assert.throws(() => parseHistory(skipHistoryLine(fields)), /skip/i);
  }
  const history = parseHistory(skipHistoryLine());
  assert.throws(() => renderIndex([], history), /skip record/i);
  assert.throws(() => renderIndex([], history, { skips: [syntheticSkip({ historical: true, cause: "inferred" })] }), /skip record/i);
  assert.throws(() => renderIndex([], new Map(), { skips: [syntheticSkip()] }), /skip record/i);
});

test("a skip-only commit needs regeneration and a later retry preserves its skipped attempt", (t) => {
  const root = mkdtempSync(join(tmpdir(), "bark-handoff-skip.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "docs/handoff");
  const skipDir = join(root, "docs/frontier/skips");
  mkdirSync(dir, { recursive: true });
  mkdirSync(skipDir, { recursive: true });
  const record = syntheticSkip();
  const skipText = renderSkipRecord({ ...record, output: "synthetic validation failure" });
  assert.deepEqual(updateIndex({ root, history: new Map(), write: true }), []);
  const previous = readFileSync(join(dir, "INDEX.md"), "utf8");
  writeFileSync(join(skipDir, record.file), skipText);
  const history = parseHistory(skipHistoryLine());
  assert.notDeepEqual(updateIndex({ root, history }), []);
  assert.equal(readFileSync(join(dir, "INDEX.md"), "utf8"), previous);
  assert.deepEqual(updateIndex({ root, history, write: true }), []);
  const regenerated = readFileSync(join(dir, "INDEX.md"), "utf8");
  assert.match(regenerated, /\[astra-A23\]\(\.\.\/frontier\/skips\/A23.md\).*\| `bbbbbbb` \| skipped /);
  assert.deepEqual(updateIndex({ root, history }), []);
  writeFileSync(join(dir, "astra-A23-synthetic.md"), simple + "\nDisposition: pass — synthetic retry.\n");
  const retried = parseHistory("ccccccc\t2026-12-06\tastra-A23(synthetic): later pass\n" + skipHistoryLine());
  assert.deepEqual(updateIndex({ root, history: retried, write: true }), []);
  const result = readFileSync(join(dir, "INDEX.md"), "utf8");
  assert.match(result, /\[astra-A23\]\(astra-A23-synthetic.md\).*\| `ccccccc` \| 102 \/ 100 \/ 2 \/ 0 \| pass — synthetic retry\. \|/);
  assert.match(result, /\[astra-A23\]\(\.\.\/frontier\/skips\/A23.md\).*\| `bbbbbbb` \| skipped /);
});

test("NUL-delimited Git history distinguishes actual trailers and preserves skip attempts", () => {
  const raw = [
    "c".repeat(40), "2026-12-06", "astra-A23(synthetic): later pass", "astra-A23", "pass",
    "b".repeat(40), "2026-12-05", "r3-runner(skip): astra-A23 synthetic", "astra-A23", "skipped", "",
  ].join("\0");
  const history = parseHistory(raw);
  assert.deepEqual(history.get("astra-A23").map(commit => [commit.hash, commit.result ?? "ordinary handoff"]),
    [["bbbbbbb", "skipped"], ["ccccccc", "ordinary handoff"]]);
  assert.throws(() => parseHistory(raw.slice(0, -1)), /invalid handoff history/);
});
