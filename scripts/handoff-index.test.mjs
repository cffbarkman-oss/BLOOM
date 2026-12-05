// Offline generator tests. All temporary documents and history records are synthetic.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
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

test("the newest trailer is stable across the runner commit, but prior prompts record all historical commits", () => {
  const documents = [wave("02", simple), wave("01", simple)];
  const before = "aaa3333\t2026-12-04\twave2-01(merge): synthetic\naaa2222\t2026-12-04\twave2-01(docs): synthetic";
  const after = "bbb4444\t2026-12-05\twave2-02(docs): synthetic\n" + before;
  const rendered = renderIndex(documents, parseHistory(before));
  assert.equal(renderIndex(documents, parseHistory(after)), rendered);
  assert.match(rendered, /\[wave2-01\].*\| `aaa2222`, `aaa3333` \|/);
  assert.match(rendered, /\[wave2-02\].*2026-12-04 \| `Prompt: wave2-02` \|/);
  assert.match(renderIndex([...documents, wave("03", simple)], parseHistory(after)), /\[wave2-02\].*\| `bbb4444` \|/);
});

test("wave3 rollover preserves commit provenance", () => {
  const documents = [{ file: "wave3-39-synthetic.md", text: simple }, wave("38", simple)];
  const before = "aaa3333\t2026-12-04\twave2-38(docs): synthetic";
  const after = "bbb4444\t2026-12-05\twave3-39(status): synthetic\n" + before;
  const rendered = renderIndex(documents, parseHistory(before));
  assert.equal(renderIndex(documents, parseHistory(after)), rendered);
  assert.match(rendered, /\[wave2-38\].*\| `aaa3333` \|[^\n]*\n\| \[wave3-39\].*2026-12-04 \| `Prompt: wave3-39` \|/);
  assert.match(renderIndex([...documents, { file: "wave3-40-synthetic.md", text: simple }], parseHistory(after)),
    /\[wave3-39\].*\| `bbb4444` \|[^\n]*\n\| \[wave3-40\].*\| `Prompt: wave3-40` \|/);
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

test("Astra prompts have their own stable trailer stream with numeric and round ordering", () => {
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
  assert.match(index, /\[wave3-81\].*\| `Prompt: wave3-81` \|/);
  assert.match(index, /\[astra-A01\].*\| `c111111` \| 102 \/ 100 \/ 2 \/ 0 \| STOP — unavailable evidence\./);
  assert.match(index, /\[astra-A02\].*\| `c222222` \|/);
  assert.match(index, /\[astra-A10\].*\| `c333333` \|/);
  assert.match(index, /\[astra-B01\].*\| `Prompt: astra-B01` \|/);
  assert.deepEqual([...index.matchAll(/^\| \[(astra-[A-Z]\d+)\]/gm)].map(match => match[1]), ["astra-A01", "astra-A02", "astra-A10", "astra-B01"]);
  const after = "d111111\t2026-12-06\tastra-B01(synthetic): completed\n" + before;
  assert.equal(renderIndex(docs, parseHistory(after)), index);
  const next = renderIndex([...docs, { file: "astra-B02-synthetic.md", text: simple }], parseHistory(after));
  assert.match(next, /\[astra-B01\].*\| `d111111` \|/);
  assert.match(next, /\[astra-B02\].*\| `Prompt: astra-B02` \|/);
  assert.match(next, /\[wave3-81\].*\| `Prompt: wave3-81` \|/);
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
