import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { secretCorpus } from "../packages/support/dist/test/fixtures/secrets.synthetic.js";
import { BaseRefNotFoundError, resolveBaseRef } from "./base-ref.mjs";
import { digest, historyEntries, historyBlobs, parseRawChanges } from "./security-scan-io.mjs";
import { checkSecretScan, renderSecretFinding, scanBytes, scanRepository, scanText, validateAllowlist } from "./secret-scan.mjs";
import { scanSource, validateSourceApprovals } from "./forbidden-source-check.mjs";

const fixture = {
  synthetic: true,
  path: "synthetic.test.ts",
  key: secretCorpus.keyShapeLong,
  words: secretCorpus.wordRun,
  pem: secretCorpus.pemHeader,
  prefixes: secretCorpus.keyPrefixes,
};

test("base58 long shape and PEM marker are rejected", () => {
  assert.equal(fixture.synthetic, true);
  assert.deepEqual(scanText(fixture.path, fixture.key).map(({ kind }) => kind), ["base58"]);
  assert.deepEqual(scanText(fixture.path, fixture.pem).map(({ kind }) => kind), ["pem"]);
});

test("reject common synthetic credential prefix shapes", () => {
  for (const prefix of fixture.prefixes) {
    assert.deepEqual(scanText(fixture.path, prefix).map(({ kind }) => kind), ["api-prefix"]);
  }
});

test("reject seed-word shapes in text and assigned values", () => {
  for (const text of [
    fixture.words,
    'const candidate = "' + fixture.words + '";',
    "mnemonic=" + fixture.words,
    'const candidate = `' + fixture.words.replace(" ", "\n") + '`;',
    fixture.words.toUpperCase(),
  ]) {
    assert(scanText(fixture.path, text).some(({ kind }) => kind === "seed-words"));
  }
  assert.equal(scanText(fixture.path, 'const x = "nothing here";').length, 0);
});

test("reject committed env files and nonempty example values", () => {
  assert(scanText("project/.env", "").some(({ kind }) => kind === "env-file"));
  assert(scanText("project/.env.production", "").some(({ kind }) => kind === "env-file"));
  assert(scanText(".env.example", "BARK_ENV=demo").some(({ kind }) => kind === "env-value"));
  assert.deepEqual(scanText(".env.example", "# placeholders\nBARK_ENV=\n"), []);
  const bytes = Buffer.from([0, 255]);
  const binaryApproval = validateAllowlist([{
    path: ".env", kind: "binary", digest: digest(bytes), reason: "Synthetic binary marker fixture.",
  }]);
  assert(scanBytes(".env", bytes, binaryApproval).some(({ kind }) => kind === "env-file"));
});

test("an approval permits only one exact path and complete line", () => {
  const text = 'const value = "' + fixture.key + '";';
  const match = scanText(fixture.path, text)[0];
  const entry = { path: fixture.path, digest: match.digest, kind: match.kind, reason: "Synthetic base58 shape from support fixture." };
  const approvals = validateAllowlist([entry]);
  assert.deepEqual(scanBytes(fixture.path, Buffer.from(text), approvals), []);
  assert.equal(scanBytes("another.synthetic.ts", Buffer.from(text), approvals).length, 1);
  assert.equal(scanBytes(fixture.path, Buffer.from(text + " // changed"), approvals).length, 1);
  assert.throws(() => validateAllowlist([entry, entry]), /Duplicate/);
  assert.throws(() => validateAllowlist([{ ...entry, reason: "" }]), /Invalid/);
  assert.throws(() => validateAllowlist([{ ...entry, kind: "env-file" }]), /Invalid/);
});

test("history scan rejects credentials removed from current tree", () => {
  const input = {
    trackedPaths: () => ["safe.txt"],
    readTreePath: () => Buffer.from("safe placeholder"),
    historyEntries: () => [{ path: "removed.synthetic.txt", oid: "synthetic-history" }],
    historyBlobs: () => new Map([["synthetic-history", Buffer.from(fixture.key)]]),
  };
  const findings = scanRepository(new Set(), input);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].scope, "history");
  assert.equal(findings[0].path, "removed.synthetic.txt");
  assert.equal(findings[0].kind, "base58");
  assert.equal(JSON.stringify(findings).includes(fixture.key), false);
});

test("unsupported binaries fail closed absent an exact approval", () => {
  const path = "binary.synthetic.bin";
  const bytes = Buffer.from([0, 255]);
  assert.deepEqual(scanBytes(path, bytes, new Set()).map(({ kind }) => kind), ["binary"]);
  const approvals = validateAllowlist([{ path, kind: "binary", digest: digest(bytes), reason: "Synthetic bytes for gate test." }]);
  assert.deepEqual(scanBytes(path, bytes, approvals), []);
  assert.equal(scanBytes(path, Buffer.from([0, 254]), approvals).length, 1);
});

test("restricted provenance markers fail in source text and paths", () => {
  const samples = [
    ["MeteoraAg/" + "damm-v2", "meteora-program"],
    ["MeteoraAg/" + "dynamic-bonding-curve", "meteora-program"],
    ["raydium-" + "sdk-V2", "raydium-sdk"],
    ["hyperliquid-" + "source", "hyperliquid"],
  ];
  for (const [marker, kind] of samples) {
    assert(scanSource(fixture.path, "// upstream: " + marker).some((match) => match.kind === kind));
    assert(scanSource("packages/" + marker + "/fixture.synthetic.ts", "").some((match) => match.kind === kind));
  }
  assert.deepEqual(scanSource(fixture.path, "// approved SDK: MeteoraAg/damm-v2-sdk"), []);
  assert.deepEqual(scanSource(fixture.path, "// approved SDK: MeteoraAg/dynamic-bonding-curve-sdk"), []);
});

test("reference approvals do not exempt a whole document", () => {
  const path = "reference.synthetic.md";
  const line = "Licence exclusion: " + "raydium-" + "sdk-V2";
  const finding = scanSource(path, line)[0];
  const entry = { path, digest: finding.digest, kind: finding.kind, reason: "Synthetic exclusion citation for unit testing." };
  const approvals = validateSourceApprovals([entry]);
  assert.deepEqual(scanSource(path, line, approvals), []);
  assert.equal(scanSource(path, line + "\n// source header: " + "raydium-" + "sdk-V2", approvals).length, 1);
  assert.equal(scanSource("copy.synthetic.ts", line, approvals).length, 1);
  assert.throws(() => validateSourceApprovals([entry, entry]), /Duplicate/);
});

test("history parser covers triple-dot diff plus intermediate blobs", () => {
  const zero = "0".repeat(40);
  const first = "a".repeat(40);
  const second = "b".repeat(40);
  const path = "spaced synthetic path.txt";
  const raw = (oldId, newId, mode, status, file) =>
    Buffer.from(`:100644 ${mode} ${oldId} ${newId} ${status}\0${file}\0`);
  const changed = raw(first, second, "100644", "M", path);
  const removed = raw(second, zero, "000000", "D", "removed.synthetic.txt");
  const added = raw(zero, first, "100644", "A", "removed.synthetic.txt");
  const commands = [];
  const base = { name: "origin/main", commit: first };
  const entries = historyEntries((args) => {
    commands.push(args);
    return args[0] === "diff" ? changed : Buffer.concat([changed, removed, added]);
  }, base);
  assert.deepEqual(commands, [
    ["diff", "--raw", "-z", "--no-abbrev", "--no-renames", first + "...HEAD", "--"],
    ["log", "--format=", "--raw", "-z", "--no-abbrev", "--no-renames", "-m", first + "..HEAD", "--"],
  ]);
  assert.deepEqual(entries, [{ path, oid: second }, { path: "removed.synthetic.txt", oid: first }]);
  const stored = Buffer.from(fixture.key);
  const current = Buffer.from("safe");
  const record = (oid, bytes) => Buffer.concat([Buffer.from(`${oid} blob ${bytes.length}\n`), bytes, Buffer.from("\n")]);
  const blobs = historyBlobs(entries, (args, input) => {
    assert.deepEqual(args, ["cat-file", "--batch"]);
    assert.equal(input.toString(), second + "\n" + first + "\n");
    return Buffer.concat([record(second, current), record(first, stored)]);
  });
  assert.deepEqual(blobs.get(first), stored);
  assert.deepEqual(blobs.get(second), current);
  assert.throws(() => parseRawChanges(Buffer.from("incomplete")), /Incomplete/);
  assert.throws(() => parseRawChanges(raw(zero, first, "120000", "A", path)), /Unsupported/);
  assert.throws(() => historyBlobs(entries, () => Buffer.from("malformed")), /Incomplete/);
});

test("base ref resolves the default or override to one commit", () => {
  const commit = "a".repeat(40);
  for (const [env, name] of [[{}, "origin/main"], [{ BARK_BASE_REF: "refs/heads/review" }, "refs/heads/review"]]) {
    const resolved = resolveBaseRef(env, (program, args, options) => {
      assert.equal(program, "git");
      assert.deepEqual(args, ["rev-parse", "--verify", "--quiet", "--end-of-options", name + "^{commit}"]);
      assert.equal(options.encoding, "utf8");
      return { status: 0, stdout: commit + "\n" };
    });
    assert.deepEqual(resolved, { name, commit });
  }
});

test("base ref missing diagnostics do not disguise other Git failures", () => {
  for (const [env, name] of [[{}, "origin/main"], [{ BARK_BASE_REF: "refs/heads/review" }, "refs/heads/review"]]) {
    assert.throws(() => resolveBaseRef(env, () => ({ status: 1 })), {
      constructor: BaseRefNotFoundError,
      message: "base ref " + name + " not found: run git fetch origin main or set BARK_BASE_REF",
    });
  }
  assert.throws(() => resolveBaseRef({}, () => ({ status: 128 })), /Git repository read failed/);
  assert.throws(() => resolveBaseRef({}, () => ({ status: 0, stdout: "not a commit" })), /Invalid Git commit ID/);
});

test("both offline gate CLIs reject a missing configured base ref", () => {
  const ref = "refs/heads/base-ref-absent.synthetic";
  for (const script of ["scripts/secret-scan.mjs", "scripts/openapi.mjs"]) {
    const result = spawnSync(process.execPath, [script, "--check"], {
      env: { ...process.env, BARK_BASE_REF: ref }, encoding: "utf8",
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1);
    assert(result.stderr.includes("base ref " + ref + " not found: run git fetch origin main or set BARK_BASE_REF"));
  }
});

test("failure diagnostics expose rule and location only", () => {
  const input = {
    trackedPaths: () => [fixture.path],
    readTreePath: () => Buffer.from(fixture.key),
    historyEntries: () => [],
    historyBlobs: () => new Map(),
  };
  let output = "";
  assert.equal(checkSecretScan(new Set(), input, (line) => { output += line; }), 1);
  assert.match(output, /tree "synthetic.test.ts":1 \[base58\]/);
  assert.equal(output.includes(fixture.key), false);
  const fileFinding = scanBytes(fixture.key + ".txt", Buffer.from("safe"), new Set())[0];
  assert.equal(fileFinding.kind, "filename");
  assert.equal(renderSecretFinding({ ...fileFinding, path: fixture.key + ".txt", scope: "tree" }).includes(fixture.key), false);
  const passing = { ...input, readTreePath: () => Buffer.from("safe placeholder") };
  assert.equal(checkSecretScan(new Set(), passing, () => assert.fail("unexpected output")), 0);
});

test("known fingerprint fields do not exempt other shaped data", () => {
  const fingerprint = "a".repeat(64);
  const field = '"digest": "' + fingerprint + '"';
  const path = "config/secret-scan-allowlist.json";
  assert.deepEqual(scanText(path, "{" + field + "}"), []);
  assert.equal(scanText(path, "{" + field + ', "reason": "' + fingerprint + '"}').length, 1);
  assert.equal(scanText(fixture.path, "{" + field + "}").length, 1);
});
