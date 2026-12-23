import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { secretCorpus } from "../packages/support/dist/test/fixtures/secrets.synthetic.js";
import { scanText } from "./secret-scan.mjs";
import { STOP_CLASSES, redactSkipOutput, renderSkipRecord, parseSkipRecord, readSkipRecords, skipFileForPrompt, validateSkipCommit } from "./skip-record.mjs";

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

// Invented, short and unlabelled. No shape rule matches it on its own. So each
// case below proves that the surrounding text gets the line masked.
const opaque = "Zq7" + "xK2mV9";
const SENSITIVE = "[REDACTED: sensitive line]";
const words = (count, separator = " ") => Array(count).fill("demoword").join(separator);
// Exact constant messages: they never hold any part of the input.
const promptError = { name: "Error", message: "invalid skip record prompt" };
const recordError = { name: "Error", message: "invalid skip record (schema, redaction or filename)" };
const commitError = { name: "Error", message: "invalid skip commit (parent, sole addition or content)" };

test("skip file names stay one bounded path segment for every prompt", () => {
  for (const [prompt, file] of [["astra-A23", "A23.md"], ["astra-A02b", "A02b.md"], ["astra-A21b-2", "A21b-2.md"], ["astra-Z99z-9999", "Z99z-9999.md"]]) {
    assert.equal(skipFileForPrompt(prompt), file);
  }
  const controls = [...Array(32).keys(), 127, 0x85, 0x200b, 0x2028].map(code => String.fromCodePoint(code));
  const rejected = ["", " ", "\t", "astra-", "..", "../A23", "astra-..", "astra-../A23", "astra-A23/..", "astra-A23/../../x",
    "/astra-A23", "astra-/A23", "astra-A23/x", "astra-A23\\x", "astra-A23.md", "astra-A2", "astra-a23", "astra-A23-", "astra-A23--1",
    "astra-A23 ", " astra-A23", "astra-A\u0662\u0663", "xastra-A23", "astra-A23-10000", "astra-A23-" + "1".repeat(5000),
    ...controls.flatMap(control => [control, control + "astra-A23", "astra-" + control + "A23", "astra-A23" + control]),
    undefined, null, 23, {}, ["astra-A23"], new String("astra-A23")];
  for (const prompt of rejected) {
    assert.throws(() => skipFileForPrompt(prompt), promptError, "prompt case " + JSON.stringify(prompt)?.slice(0, 40));
  }
});

test("skip redactor masks credentials after a name, flag, header or URL", () => {
  const lines = [
    // Environment and configuration names, with a prefix, suffix or camel case.
    ...["API_KEY", "HELIUS_API_KEY", "API_KEY_2", "AWS_SECRET_ACCESS_KEY", "GITHUB_TOKEN", "DB_PASSWORD", "PGPASSWORD", "MYSQL_PWD",
      "SMTP_PASS", "AWS_CREDENTIALS", "WALLET_SEED", "BARK_DEVNET_KEYPAIR", "PRIVATE_KEY", "SIGNING_KEY", "SECRET_KEY_BASE",
      "db_password", "githubToken", "clientSecret", "x-api-key", "accessTokenValue", "seed", "Set-Cookie", "session_id"]
      .flatMap(name => [name + "=" + opaque, "export " + name + "='" + opaque + "'", name + ": " + opaque, '{"' + name + '":"' + opaque + '"}']),
    "password -> " + opaque, "token => " + opaque, "token := " + opaque, "passphrase is " + opaque, "x-api-key " + opaque,
    // Command flags.
    ...["--api-key", "--token", "--password", "--db-password", "-token", "--secret"].flatMap(flag => ["run " + flag + " " + opaque, flag + "=" + opaque, flag + " lettersonly"]),
    // Authentication schemes with and without their header name.
    "Authorization: Bearer " + opaque, "sent Bearer " + opaque, "bearer " + opaque + " refused", "got Basic " + "dXNlcjpwYXNz" + "MTIz",
    // URL credentials, also when the scheme was cut off.
    "https://user:" + opaque + "@rpc", "redis://:" + opaque + "@cache", "user:" + opaque + "!@cache", "GET ?key=" + opaque, "retry &auth=" + opaque,
    // Provider prefixes and shapes without any name.
    ...["glpat-", "hf_", "xapp-", "xoxe.", "whsec_", "dop_v1_", "rk_test_", "glsa_", "shpat_", "eyJ", "AGE-SECRET-KEY-"].map(prefix => "found " + prefix + opaque),
    "found bk_" + "demo-0_x".repeat(4), "found 0123abcd-" + "0000-4000-8000-" + "0123456789ab",
    "value " + "ab01".repeat(8), "value " + "ab01".repeat(10), "value " + "Qk0-_abc".repeat(5) + "=",
  ];
  for (const [index, line] of lines.entries()) {
    const name = "credential case " + index;
    const output = redactSkipOutput("before\n" + line + "\nafter");
    assert.match(output, /^before\n\[REDACTED: [a-z ]+\]\nafter$/, name);
    assert.deepEqual(scanText("redacted.synthetic.txt", output), [], name);
    // The same line is refused where a record holds it unredacted.
    assert.throws(() => renderSkipRecord({ ...fixture, check: line }), recordError, name);
    const text = renderSkipRecord(fixture).replace("ordinary diagnostic", () => line);
    assert.throws(() => parseSkipRecord({ file: "A23.md", text }), recordError, name);
    const { stop } = parseSkipRecord({ file: "A23.md", text: renderSkipRecord({ ...fixture, stop: "STOP " + line }) });
    assert.match(stop, /^STOP \[REDACTED: [a-z ]+\]$/, name);
  }
});

test("skip redactor keeps ordinary diagnostics byte for byte", () => {
  const lines = ["not ok 12 - skip record selftests", "secret scan", "seed: 42", "{ seed: -1234567, path: 0 }", "tokenMint: missing",
    "token is missing", "the token count differs", "bearer of news", "Basic checks failed", "PASS: 12", "exit code: 137", "a < b && c = d",
    "340282366920938463463374607431768211455", "w14-16-scripts-skip-record-redaction-contract", "expected 3 = 4", "tab\tseparated", "", "  indented"];
  assert.equal(redactSkipOutput(lines.join("\n")), lines.join("\n"));
  for (const check of ["npm run check", "secret scan selftests", "frontier-status"]) {
    assert.equal(parseSkipRecord({ file: "A23.md", text: renderSkipRecord({ ...fixture, check }) }).check, check);
  }
});

test("skip redactor follows key blocks and values across lines", () => {
  const begin = secretCorpus.pemHeader, end = begin.replace("BEGIN", "END"), other = end.replace("PRIVATE KEY", "CERTIFICATE");
  const masked = (lines, expected) => assert.deepEqual(redactSkipOutput(lines.join("\n")).split("\n"),
    expected.map(line => line === null ? SENSITIVE : line));
  // Concatenated files: one line closes a block and opens another.
  masked([begin, opaque, end + begin, opaque, end, "after"], [null, null, null, null, null, "after"]);
  // Another label does not close the block, and a cut log never closes it.
  masked(["before", begin, opaque, other, opaque, "tail"], ["before", null, null, null, null, null]);
  // The log starts inside the block.
  masked([opaque, "Zm9v", end, "after"], [null, null, null, "after"]);
  masked(["not a body line", opaque, end], ["not a body line", null, null]);
  // SSH2 files use four dashes and a space.
  masked(["---- BEGIN SSH2 ENCRYPTED " + "PRIVATE KEY ----", opaque, "---- END SSH2 ENCRYPTED " + "PRIVATE KEY ----", "after"], [null, null, null, "after"]);
  // A name whose value is on the next line, also after a blank one.
  masked(["password:", "  " + opaque, "after"], [null, null, "after"]);
  masked(["GITHUB_TOKEN=", "", opaque, "after"], [null, "", null, "after"]);
  masked(["token: |", opaque, "after"], [null, null, "after"]);
  // Seed words inside a line, numbered, comma separated or stacked.
  // A run may wrap, so it also takes a next line that starts with a list word.
  masked(["wallet " + words(12) + " end1", "After"], [null, "After"]);
  masked(["mnemonic " + words(24), "After"], [null, "After"]);
  masked(["mnemonic " + words(20), words(4), "After"], [null, null, "After"]);
  masked([Array.from({ length: 12 }, (_, i) => i + 1 + ". demoword").join(" "), words(12, ", "), "After"], [null, null, "After"]);
  masked(["Begin", ...Array(15).fill("demoword"), "End"], ["Begin", ...Array(15).fill(null), "End"]);
  // Invisible characters and line separators cannot split a name.
  assert.match(redactSkipOutput("tok\u200ben=" + opaque + "\nok\u2028next\nok\ud800"), /^(?:\[REDACTED: control or markup line\](?:\n|$)){3}$/);
  assert.equal(redactSkipOutput("\uff54\uff4f\uff4b\uff45\uff4e\uff1d" + opaque), SENSITIVE);
});

test("skip output stays bounded in line length and total size", () => {
  const line = length => "x1 ".repeat(Math.ceil(length / 3)).slice(0, length - 1) + "1";
  assert.equal(redactSkipOutput(line(1000)), line(1000));
  assert.equal(redactSkipOutput(line(1001)), "[REDACTED: overlong line]");
  const output = redactSkipOutput(Array(500).fill(line(1000)).join("\n") + "\n" + line(2_000_000));
  assert.equal(output.split("\n").length, 40);
  assert.equal(output.length, 39 * 1001 + "[REDACTED: overlong line]".length);
  // Unlimited metadata is refused or masked, never copied.
  assert.throws(() => renderSkipRecord({ ...fixture, check: line(1001) }), recordError);
  assert.match(renderSkipRecord({ ...fixture, stop: "STOP " + line(1001) }), /^fix-attempt STOP: STOP \[REDACTED: overlong line\]$/m);
});

test("skip-record CLI handles a huge hostile line without quadratic matching", () => {
  // Backtracking patterns need minutes for this input, linear ones well under a
  // second. The process limit only ends a regression.
  const input = ["a-", "a.", "a+", "_", "a@", "token ", "seed ", "[1,", '"a', "-----BEGIN A"].map(part => part.repeat(100_000)).join("\n");
  const run = spawnSync(process.execPath, ["scripts/skip-record.mjs", "--prompt", fixture.prompt, "--base", fixture.base,
    "--check", fixture.check, "--stop", fixture.stop], { input, encoding: "utf8", timeout: 30_000 });
  assert.equal(run.status, 0, run.stderr);
  assert.match(parseSkipRecord({ file: "A23.md", text: run.stdout }).output, /^(?:\[REDACTED: [a-z ]+\](?:\n|$)){10}$/);
});

test("every captured output renders to a stable, redacted record", () => {
  // The cut drops the first quote. The remaining ones then pair the other way
  // around, with the words between them.
  const half = Array(6).fill("demowordzz").join(" ");
  const quoted = ['began "first', ...Array(38).fill("diagnostic 1"), 'ended" ' + half, half + ' "next"', "failure persisted"].join("\n");
  const record = parseSkipRecord({ file: "A23.md", text: renderSkipRecord({ ...fixture, output: quoted }) });
  assert.deepEqual(record.output.split("\n").slice(-3), [SENSITIVE, SENSITIVE, "failure persisted"]);

  const parts = ["ok", " ", " ", "\n", "\n", "\r\n", "\t", '"', "'", "`", "```", "\x1b[31m", "\x1b[0m", "\r", "\u2028", "token", "password", "=", ":", "?",
    opaque, words(4), words(12), "demoword\n".repeat(6), "[" + "1, ".repeat(20), "1, ".repeat(20) + "1]", secretCorpus.pemHeader,
    secretCorpus.pemHeader.replace("BEGIN", "END"), "diagnostic 1\n".repeat(39), "x.y", "/", "@", "~", "-", "STOP", "x1 ".repeat(334)];
  let seed = 20261223;
  const next = limit => {
    seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 >>> 0;
    return seed % limit;
  };
  for (let round = 0; round < 600; round++) {
    const pick = count => Array.from({ length: count }, () => parts[next(parts.length)]).join("");
    const text = renderSkipRecord({ ...fixture, output: pick(next(14)), stop: "STOP " + pick(next(5)).replace(/[\r\n]/g, "") });
    const { output, stop } = parseSkipRecord({ file: "A23.md", text });
    // The added newline ends the last line, which may be blank.
    assert.equal(redactSkipOutput(output + "\n"), output, "round " + round);
    assert.deepEqual(scanText("redacted.synthetic.txt", output + "\n" + stop), [], "round " + round);
    assert(output.split("\n").length <= 40 && output.length <= 40 * 1001, "round " + round);
  }
});

test("a coloured STOP line keeps its marker without terminal codes", () => {
  for (const [line, expected] of [
    ["\x1b[31mSTOP gate failed\x1b[0m\n", "STOP gate failed"], ["R3-RESULT:\t STOP: \x1b[1m gate failed \x1b[0m", "R3-RESULT: STOP gate failed"],
    ["STOP nested code \x1b\x1b[0m[0m", "STOP nested code"], ["STOP-RECORDED", "STOP-RECORDED"], ["STOP", "STOP"], ["STOP-RECORDED: " + "token=" + opaque, "STOP-RECORDED " + SENSITIVE]]) {
    assert.equal(parseSkipRecord({ file: "A23.md", text: renderSkipRecord({ ...fixture, stop: line }) }).stop, expected);
  }
  for (const stop of ["", "PASS", "STOPPED early", "R3-RESULT: PASS", "STOP first\nSTOP second", "note STOP " + opaque]) {
    assert.throws(() => renderSkipRecord({ ...fixture, stop }), recordError);
  }
});

test("skip schema rejects unknown classes, missing fields and bad headers", () => {
  const text = renderSkipRecord(fixture);
  const parse = value => parseSkipRecord({ file: "A23.md", text: value });
  for (const name of STOP_CLASSES) assert.equal(parse(renderSkipRecord({ ...fixture, class: name })).class, name);
  // The taxonomy records an unidentified cause as unknown.
  const { class: _omitted, ...unclassified } = fixture;
  assert.equal(parse(renderSkipRecord(unclassified)).class, "unknown");
  for (const name of ["", " process", "Process", "process ", "surprise", "constructor", "0", "process\ncause: inferred", opaque]) {
    assert.throws(() => renderSkipRecord({ ...fixture, class: name }), recordError);
    assert.throws(() => parse(text.replace("class: process", () => "class: " + name)), recordError);
  }
  for (const name of [null, 0, ["process"], {}]) assert.throws(() => renderSkipRecord({ ...fixture, class: name }), recordError);

  for (const field of ["base", "check", "stop", "output"]) {
    const { [field]: _missing, ...rest } = fixture;
    for (const value of [rest, { ...fixture, [field]: null }, { ...fixture, [field]: [fixture[field]] }, { ...fixture, [field]: 7 }]) {
      assert.throws(() => renderSkipRecord(value), recordError, field);
    }
  }
  const { prompt: _prompt, ...unnamed } = fixture;
  for (const value of [undefined, null, {}, unnamed, { ...fixture, prompt: Symbol("synthetic") }, { ...fixture, prompt: "../" + opaque }]) {
    assert.throws(() => renderSkipRecord(value), promptError);
  }
  for (const base of ["unknown", "a".repeat(39), "a".repeat(41), "A".repeat(40), "a".repeat(40) + "\n", "-" + "a".repeat(39)]) {
    assert.throws(() => renderSkipRecord({ ...fixture, base }), recordError);
  }

  const lines = text.split("\n");
  // Lines 0 to 11: title, metadata, heading, opening fence and the blanks between.
  for (let index = 0; index < 12; index++) {
    const variants = [
      lines.toSpliced(index, 1), lines.toSpliced(index, 0, lines[index]), lines.toSpliced(index, 1, lines[index] + " " + opaque + "\0"),
      ...(lines[index] ? [lines.toSpliced(index, 1, ""), lines.toSpliced(index, 1, " " + lines[index]),
        lines.toSpliced(index, 1, lines[index].replace(/[a-z]/, letter => letter.toUpperCase()))] : []),
    ];
    for (const [variant, value] of variants.entries()) assert.throws(() => parse(value.join("\n")), recordError, "line " + index + " variant " + variant);
  }
  for (const value of [text.slice(0, -1), text + "\n", text + "note\n", "\ufeff" + text, text.replaceAll("\n", "\r\n"), text.replace("\n```\n", "\n"), "", "\n",
    text.replace("cause: recorded", "cause: inferred"), text.replace("cause: recorded", "cause: " + opaque)]) {
    assert.throws(() => parse(value), recordError);
  }
  for (const value of [undefined, null, {}, { file: "A23.md" }, { text }, { file: ["A23.md"], text }, { file: "../A23.md", text }, { file: "A23.md\0", text }, { file: "A23.md", text: Buffer.from(text) }]) {
    assert.throws(() => parseSkipRecord(value), recordError);
  }
});

test("skip commit refuses flag-like hashes and forged records before reading Git", () => {
  const hash = "b".repeat(40);
  const record = parseSkipRecord({ file: "A23.md", text: renderSkipRecord(fixture) });
  let reads = 0;
  const readGit = () => {
    reads++;
    throw new Error("synthetic Git failure " + opaque);
  };
  const refuse = (commit, value, label) => assert.throws(() => validateSkipCommit("unused", commit, value, readGit), commitError, label);
  for (const value of ["-", "--", "-h", "--all", "--output=x", "-" + "b".repeat(39), "--" + "b".repeat(38), "HEAD", "b".repeat(39), hash + "\n", hash + "^", hash + ":x",
    "B".repeat(40), "", undefined, null, 7, [hash], ["--output=x"]]) refuse({ hash: value, prompt: fixture.prompt }, record, "hash " + String(value));
  for (const commit of [undefined, null, {}, { hash }, { hash, prompt: "astra-A24" }, { hash, prompt: "../A23" }, { hash, prompt: [fixture.prompt] }]) refuse(commit, record, "commit");
  const forged = { class: "timeout", check: "npm test", stop: "STOP other", output: "clean", cause: "inferred", historical: true, prompt: "astra-A24",
    file: "A24.md", base: "c".repeat(40), text: renderSkipRecord({ ...fixture, class: "timeout" }) };
  assert.deepEqual(Object.keys(forged).sort(), Object.keys(record).sort());
  for (const [field, value] of Object.entries(forged)) {
    refuse({ hash, prompt: fixture.prompt }, { ...record, [field]: value }, field);
    const { [field]: _missing, ...rest } = record;
    refuse({ hash, prompt: fixture.prompt }, rest, field);
  }
  for (const value of [undefined, null, { ...record, base: [record.base] }, { ...record, base: "--output=x" }]) refuse({ hash, prompt: fixture.prompt }, value, "record");
  refuse({ hash, prompt: fixture.prompt }, parseSkipRecord({ file: "A23.md", text: historical() }), "historical");
  assert.equal(reads, 0);
  // A failing or malformed reader is a refusal too. Its message is dropped.
  refuse({ hash, prompt: fixture.prompt }, record, "reader");
  assert.equal(reads, 1);
  for (const answer of [undefined, null, "", Buffer.from(fixture.base)]) {
    assert.throws(() => validateSkipCommit("unused", { hash, prompt: fixture.prompt }, record, () => answer), commitError);
  }
});

test("skip commit provenance holds against a real repository", t => {
  const root = mkdtempSync(join(tmpdir(), "bark-skip-git.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => {
    const run = spawnSync("git", ["-c", "user.name=synthetic", "-c", "user.email=synthetic@example.invalid", "-c", "commit.gpgsign=false", ...args],
      { cwd: root, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout.trim();
  };
  const commit = message => {
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q");
  const base = commit("base");
  const path = join(root, "docs/frontier/skips/A23.md");
  mkdirSync(join(root, "docs/frontier/skips"), { recursive: true });
  writeFileSync(path, renderSkipRecord({ ...fixture, base }));
  const [record] = readSkipRecords(root);
  const added = { hash: commit("add"), prompt: fixture.prompt };
  assert.doesNotThrow(() => validateSkipCommit(root, added, record));
  // Refused: the base itself, a later edit, and an extra file.
  writeFileSync(path, renderSkipRecord({ ...fixture, base: added.hash }));
  const edited = { hash: commit("edit"), prompt: fixture.prompt };
  const [later] = readSkipRecords(root);
  assert.throws(() => validateSkipCommit(root, { ...added, hash: base }, record), commitError);
  assert.throws(() => validateSkipCommit(root, edited, later), commitError);
  assert.throws(() => validateSkipCommit(root, added, later), commitError);
  writeFileSync(join(root, "extra.txt"), "synthetic");
  writeFileSync(join(root, "docs/frontier/skips/A24.md"), renderSkipRecord({ ...fixture, prompt: "astra-A24", base: edited.hash }));
  const both = { hash: commit("both"), prompt: "astra-A24" };
  assert.throws(() => validateSkipCommit(root, both, readSkipRecords(root)[1]), commitError);
});
