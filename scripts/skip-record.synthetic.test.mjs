import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { secretCorpus } from "../packages/support/dist/test/fixtures/secrets.synthetic.js";
import { scanText } from "./secret-scan.mjs";
import { redactSkipOutput, renderSkipRecord, parseSkipRecord, readSkipRecords, skipFileForPrompt, validateSkipCommit } from "./skip-record.mjs";

const fixture = {
  synthetic: true,
  prompt: "astra-A23",
  base: "a".repeat(40),
  check: "frontier-status",
  class: "process",
  stop: "R3-RESULT: STOP stale register",
  output: "ordinary diagnostic\nfailed: generated register is stale\n",
};
const historical = ({ inference = "inferred, not verified — the register may have been stale." } = {}) => [
  "# Prompt skip record", "", "prompt: astra-A23", "base: unknown", "check: unknown",
  "class: process", "cause: inferred", "inference: " + inference,
  "fix-attempt STOP: unknown", "", "## Redacted failing output (last 40 lines)", "", "```text", "unknown", "```", "",
].join("\n");

test("skip redactor removes synthetic secrets, hosts, IPs and paths", () => {
  assert.equal(fixture.synthetic, true);
  const sensitive = [
    "remote: https://fake-user:fake-password@runner.example.invalid/path",
    "failed on runner.example.invalid",
    "host: ephemeral-runner",
    "IPv4 192.0.2.19:8080", "IPv6 [2001:db8::19]:8080",
    "at /home/synthetic/work with spaces/package.ts:1",
    "failed at /opt/synthetic/build",
    "path ~/.ssh/config", "read .ssh",
    "at C:\\Users\\synthetic\\file.ts",
    "at packages/sample/dist/test/result.js",
    "key: " + secretCorpus.keyShapeLong,
    "public shape " + "A".repeat(44),
    "quoted words: \"" + secretCorpus.wordRun + "\"",
    ...secretCorpus.keyPrefixes.map(value => "marker: " + value),
    "password=" + "plain" + "example",
  ];
  const output = redactSkipOutput(["reason: stale register", ...sensitive, "failure persisted"].join("\n"));
  assert.equal(output.split("\n").length, sensitive.length + 2);
  assert.equal(output.split("\n")[0], "reason: stale register");
  assert.equal(output.split("\n").at(-1), "failure persisted");
  for (const [index, line] of output.split("\n").slice(1, -1).entries()) {
    assert.match(line, /REDACTED/, "synthetic redaction case " + index);
  }
  assert.deepEqual(scanText("redacted.synthetic.txt", output), []);
});

test("skip redactor handles multiline keys and seed-word shapes before clipping", () => {
  const begin = secretCorpus.pemHeader;
  const end = begin.replace("BEGIN", "END");
  const body = "synthetic opaque body";
  const input = [begin, ...Array(45).fill(body), end, "failure persisted"].join("\n");
  const output = redactSkipOutput(input);
  assert.equal(output.split("\n").length, 40);
  assert(!output.includes(body));
  assert.equal(output.split("\n").at(-1), "failure persisted");
  const multiline = 'test="' + secretCorpus.wordRun.replace(" ", "\n") + '"';
  const masked = redactSkipOutput(multiline);
  assert.equal(masked.split("\n").length, 2);
  assert(masked.split("\n").every(line => line.includes("REDACTED")));
  assert.deepEqual(scanText("redacted.synthetic.txt", masked), []);
});

test("skip redactor captures exactly the last forty lines and neutralizes fences and terminal controls", () => {
  const lines = Array.from({ length: 41 }, (_, i) => "diagnostic " + i);
  lines.push("```", "\x1b[31mreason: failure\x1b[0m");
  const result = redactSkipOutput(lines.join("\r\n") + "\r\n");
  assert.equal(result.split("\n").length, 40);
  assert.equal(result.split("\n")[0], "diagnostic 3");
  assert(!result.includes("```"));
  assert.equal(result.split("\n").at(-1), "reason: failure");
  assert(!result.includes("\x1b"));
});

test("skip schema rejects unredacted output and noncanonical records", () => {
  const text = renderSkipRecord(fixture);
  const record = parseSkipRecord({ file: skipFileForPrompt(fixture.prompt), text });
  assert.equal(record.prompt, fixture.prompt);
  assert.equal(record.file, "A23.md");
  assert.equal(record.base, fixture.base);
  assert.equal(record.check, fixture.check);
  assert.equal(record.class, fixture.class);
  assert.equal(record.cause, "recorded");
  assert.equal(record.historical, false);
  assert.equal(record.stop, fixture.stop);
  assert.equal(record.output, fixture.output.trimEnd());
  assert.equal(record.text, text);
  assert.throws(() => parseSkipRecord({ file: "A02b.md", text }), /invalid skip record/);
  assert.throws(() => parseSkipRecord({ file: "A23.md", text: text.replace(fixture.base, "unknown") }), /invalid skip record/);
  assert.throws(() => parseSkipRecord({ file: "A23.md", text: text.replace("ordinary diagnostic", secretCorpus.keyShapeLong) }), /invalid skip record/);
  assert.throws(() => parseSkipRecord({ file: "A23.md", text: text.replace("ordinary diagnostic", "/home/synthetic/private") }), /invalid skip record/);
  assert.throws(() => parseSkipRecord({ file: "A23.md", text: text.replace("class: process", "class: surprise") }), /invalid skip record/);
  assert.throws(() => parseSkipRecord({ file: "A23.md", text: text.replace("fix-attempt STOP:", "unrelated:") }), /invalid skip record/);
  assert.throws(() => parseSkipRecord({ file: "A23.md", text: text.replace("ordinary diagnostic", Array(40).fill("ordinary diagnostic").join("\n")) }), /invalid skip record/);
});

test("historical skip retains unknowns and demands explicit unverified inference", () => {
  const record = parseSkipRecord({ file: "A23.md", text: historical() });
  assert.equal(record.historical, true);
  assert.equal(record.cause, "inferred");
  assert.equal(record.base, "unknown");
  assert.equal(record.check, "unknown");
  assert.equal(record.stop, "unknown");
  assert.equal(record.output, "unknown");
  assert.match(record.inference, /^inferred, not verified/);
  assert.throws(() => parseSkipRecord({ file: "A23.md", text: historical({ inference: "definitively established" }) }), /invalid skip record/);
  assert.throws(() => parseSkipRecord({ file: "A23.md", text: historical().replace("base: unknown", "base: " + fixture.base) }), /invalid skip record/);
});

test("read skip records rejects non-regular entries and uses canonical prompt path", t => {
  const root = mkdtempSync(join(tmpdir(), "bark-skip.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "docs/frontier/skips");
  assert.deepEqual(readSkipRecords(root), []);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "A23.md"), renderSkipRecord(fixture));
  assert.equal(readSkipRecords(root)[0].prompt, fixture.prompt);
  mkdirSync(join(dir, "A24.md"));
  assert.throws(() => readSkipRecords(root), /invalid skip record/);
});

test("skip commit validates sole regular file addition and exact parent and committed text", () => {
  const hash = "b".repeat(40);
  const blob = "c".repeat(40);
  const path = "docs/frontier/skips/A23.md";
  const record = parseSkipRecord({ file: "A23.md", text: renderSkipRecord(fixture) });
  const run = (_root, args) => {
    if (args[0] === "show") return fixture.base + "\n";
    if (args[0] === "diff-tree") return "A\0" + path + "\0";
    if (args.includes("ls-tree")) return "100644 blob " + blob + "\t" + path + "\0";
    if (args[0] === "cat-file") return record.text;
    assert.fail("unexpected Git query");
  };
  const commit = { hash, prompt: fixture.prompt };
  assert.doesNotThrow(() => validateSkipCommit("unused", commit, record, run));
  assert.throws(() => validateSkipCommit("unused", commit, record, (root, args) => args[0] === "show" ? fixture.base + " " + hash + "\n" : run(root, args)), /invalid skip commit/);
  assert.throws(() => validateSkipCommit("unused", commit, record, (root, args) => args[0] === "diff-tree" ? run(root, args) + "A\0extra.md\0" : run(root, args)), /invalid skip commit/);
  assert.throws(() => validateSkipCommit("unused", commit, record, (root, args) => args[0] === "diff-tree" ? "M\0" + path + "\0" : run(root, args)), /invalid skip commit/);
  assert.throws(() => validateSkipCommit("unused", commit, record, (root, args) => args[0] === "cat-file" ? record.text + "\n" : run(root, args)), /invalid skip commit/);
  assert.throws(() => validateSkipCommit("unused", commit, parseSkipRecord({ file: "A23.md", text: historical() }), run), /invalid skip commit/);
});

test("skip-record CLI redacts both output and the STOP line, suppressing unsafe arguments", () => {
  const args = ["scripts/skip-record.mjs", "--prompt", fixture.prompt, "--base", fixture.base,
    "--check", fixture.check, "--class", fixture.class, "--stop", "R3-RESULT: STOP /home/synthetic/private"];
  const run = spawnSync(process.execPath, args, { input: "failed: " + secretCorpus.keyShapeLong, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const parsed = parseSkipRecord({ file: "A23.md", text: run.stdout });
  assert.match(parsed.output, /REDACTED/);
  assert.match(parsed.stop, /^R3-RESULT: STOP .*REDACTED/);
  assert.deepEqual(scanText("redacted.synthetic.txt", run.stdout), []);
  const rejected = spawnSync(process.execPath, [...args, "--bad", secretCorpus.keyShapeLong], { encoding: "utf8" });
  assert.notEqual(rejected.status, 0);
  assert(!rejected.stderr.includes(secretCorpus.keyShapeLong));
  assert.equal(rejected.stdout, "");
});
