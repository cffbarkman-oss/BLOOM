import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { secretCorpus } from "../packages/support/dist/test/fixtures/secrets.synthetic.js";
import { BaseRefNotFoundError, resolveBaseRef } from "./base-ref.mjs";
import { HistoryRangeError, digest, historyEntries, historyBlobs, parseRawChanges, resolveHistoryRange } from "./security-scan-io.mjs";
import { BLOOM_EXACT, HISTORY_EXACT, checkSecretScan, exactKey, historyKey, renderSecretFinding, scanBytes, scanRepository, scanText, validateAllowlist } from "./secret-scan.mjs";
import { BLOOM_PIN, RETAINED_FILES, bloomOwnedTree, pinnedMarkerLines, retainedKey, retainedSource, scanSource, scopeFindings, unpinnedFindings, validateSourceApprovals } from "./forbidden-source-check.mjs";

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

// Materialize a disposable, synthetic repository for the real Git reader.
// No git write commands, real credentials, or changes to this worktree's
// Git metadata. Loose fixture objects suffice for read-only history commands.
function syntheticRepository(t, withRemovedShape = false) {
  const root = mkdtempSync(join(tmpdir(), "bark-secret-gate.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, content) => {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  };
  const object = (type, content) => {
    const body = Buffer.from(content);
    const bytes = Buffer.concat([Buffer.from(`${type} ${body.length}\0`), body]);
    const oid = createHash("sha1").update(bytes).digest("hex");
    write(`.git/objects/${oid.slice(0, 2)}/${oid.slice(2)}`, deflateSync(bytes));
    return oid;
  };
  const tree = (entries) => object("tree", Buffer.concat(entries.map(([name, oid]) =>
    Buffer.concat([Buffer.from(`100644 ${name}\0`), Buffer.from(oid, "hex")]))));
  const commit = (treeId, parent) => object("commit", [
    `tree ${treeId}`,
    ...(parent ? [`parent ${parent}`] : []),
    "author Synthetic Fixture <fixture@example.invalid> 1000000000 +0000",
    "committer Synthetic Fixture <fixture@example.invalid> 1000000000 +0000",
    "", "Synthetic gate test", "",
  ].join("\n"));
  const safe = JSON.stringify({ synthetic: true });
  const safeName = "safe.synthetic.json";
  const safeBlob = object("blob", safe);
  const cleanTree = tree([[safeName, safeBlob]]);
  const base = commit(cleanTree);
  let head = base;
  if (withRemovedShape) {
    const marker = object("blob", JSON.stringify({ synthetic: true, marker: fixture.key }));
    const changed = tree([["history-marker.synthetic.json", marker], [safeName, safeBlob]]);
    const intermediate = commit(changed, base);
    head = commit(cleanTree, intermediate);
  }
  write(".git/config", "[core]\nrepositoryformatversion = 0\nbare = false\n");
  write(".git/HEAD", "ref: refs/heads/synthetic\n");
  write(".git/refs/heads/synthetic", head + "\n");
  write(".git/refs/remotes/origin/main", base + "\n");
  write(safeName, safe);
  return root;
}

function secretCommand(root, extra = {}) {
  // Ignore any inherited Git directory/index configuration: the child reads
  // only the temporary repository. Optional Git filesystem updates are off.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_|BARK_SECRET_SCAN_)/.test(name)));
  const result = spawnSync(process.execPath, [fileURLToPath(new URL("./secret-scan.mjs", import.meta.url)), "--check"], {
    cwd: root, encoding: "utf8",
    env: { ...env, BARK_BASE_REF: "origin/main", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: devNull, GIT_OPTIONAL_LOCKS: "0", ...extra },
  });
  assert.equal(result.error, undefined);
  return result;
}

test("secret CLI rejects a prohibited env in an otherwise clean synthetic repository", (t) => {
  const root = syntheticRepository(t);
  const clean = secretCommand(root);
  assert.equal(clean.status, 0, clean.stderr);
  writeFileSync(join(root, ".env"), "# synthetic: true\n");
  const result = secretCommand(root);
  assert.equal(result.status, 1);
  assert.equal(result.stderr.trim(), 'secret-scan: tree ".env":1 [env-file]');
});

test("secret CLI rejects an inert credential shape present only in intermediate Git history", (t) => {
  const clean = secretCommand(syntheticRepository(t));
  assert.equal(clean.status, 0, clean.stderr);
  const result = secretCommand(syntheticRepository(t, true));
  assert.equal(result.status, 1);
  assert.equal(result.stderr.trim(), 'secret-scan: history "history-marker.synthetic.json":1 [base58]');
  assert.equal((result.stdout + result.stderr).includes(fixture.key), false);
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
      env: { ...process.env, BARK_BASE_REF: ref, BARK_SECRET_SCAN_EVENT: "" }, encoding: "utf8",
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

test("known fingerprint fields and synthetic secret shapes stay scoped", async (t) => {
  const fingerprint = "a".repeat(64);
  const field = '"digest": "' + fingerprint + '"';
  const path = "config/secret-scan-allowlist.json";
  assert.deepEqual(scanText(path, "{" + field + "}"), []);
  assert.equal(scanText(path, "{" + field + ', "reason": "' + fingerprint + '"}').length, 1);
  assert.equal(scanText(fixture.path, "{" + field + "}").length, 1);

  const kinds = (text) => scanText(fixture.path, text).map(({ kind }) => kind);
  const named = (...parts) => parts.join("");
  const assigned = (name, value) => name + ' = "' + value + '"';
  const query = (name, value) => "https://rpc.synthetic.test/?" + name + "=" + value;
  const base58 = (length) => {
    const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    return Array.from(randomBytes(length), (byte) => alphabet[byte % alphabet.length]).join("");
  };

  await t.test("Bark API keys and malformed prefix lengths", () => {
    const key = "bk_" + randomBytes(24).toString("base64url");
    assert.deepEqual(kinds(key), ["api-prefix"]);
    assert.deepEqual(kinds("bk_" + randomBytes(15).toString("base64url")), []);
    assert.deepEqual(kinds("bk_read_" + "x".repeat(27)), []);
    assert.deepEqual(kinds("x" + key), []);
  });

  await t.test("hex private keys stay distinct from ordinary digests", () => {
    const hex32 = randomBytes(32).toString("hex");
    const hex64 = randomBytes(64).toString("hex");
    for (const text of [
      assigned(named("private", "Key"), hex32),
      JSON.stringify({ [named("secret", "Key")]: "0x" + hex64.toUpperCase() }),
      assigned(named("signing", "Key"), hex64),
    ]) assert.ok(kinds(text).includes("hex-key"));
    assert.deepEqual(kinds(named("SECRET", "KEY") + "=0" + hex32.slice(1)), ["hex-key"]);
    for (const text of [
      assigned("sha256", hex32),
      JSON.stringify({ digest: hex64 }),
      assigned(named("private", "Key"), hex32.slice(1)),
    ]) assert.equal(kinds(text).includes("hex-key"), false);
  });

  await t.test("32 and 64 byte arrays work inline and across lines", () => {
    const bytes32 = [...randomBytes(32)];
    assert.deepEqual(kinds(JSON.stringify(bytes32)), []);
    assert.deepEqual(kinds(JSON.stringify([...randomBytes(64)])), ["byte-array"]);
    for (const length of [32, 64]) {
      const bytes = [...randomBytes(length)];
      const json = JSON.stringify({ [named("key", "pair")]: bytes }, null, 2);
      const findings = scanText(fixture.path, json).filter(({ kind }) => kind === "byte-array");
      assert.equal(findings.length, 1);
      assert.equal(findings[0].line, 2);
    }
    for (const name of ["key", "secret", "seed"]) {
      assert.deepEqual(kinds(JSON.stringify({ [name]: bytes32 })), ["byte-array"]);
    }
    for (const constructor of ["Uint8Array.from", "new Uint8Array"]) {
      const literal = "const seed = " + constructor + "([" + bytes32.join(",") + "]);";
      assert.ok(kinds(literal).includes("byte-array"));
    }
    // A 32-byte seed passed straight into a seed or private-key call, bare or
    // wrapped once, on one line or across lines.
    for (const call of ["Keypair.from" + "Seed(", "nacl.sign.keyPair.from" + "Seed(", "createKeyPairFrom" + "PrivateKeyBytes("]) {
      for (const wrapper of ["", "new Uint8Array(", "Uint8Array.from(", "Buffer.from("]) {
        assert.ok(kinds(call + wrapper + "[" + bytes32.join(",") + "]").includes("byte-array"));
        assert.ok(kinds(call + "\n  " + wrapper + "[\n    " + bytes32.join(",\n    ") + "\n  ]").includes("byte-array"));
      }
    }
    // A typed declaration (TypeScript or Rust) of a key-like name still counts.
    for (const text of [
      "const seed: Uint8Array = Uint8Array.from([" + bytes32.join(",") + "]);",
      "const seed: number[] = [" + bytes32.join(", ") + "];",
      "const " + named("SECRET", "_KEY") + ": [u8; 32] = [" + bytes32.join(", ") + "];",
      "let seed: [u8; 32] = [\n    " + bytes32.join(",\n    ") + "\n];",
    ]) assert.deepEqual(kinds(text), ["byte-array"]);
    for (const text of [
      "PublicKey.createWith" + "Seed(new PublicKey([" + bytes32.join(",") + "]), base, programId)",
      "new PublicKey([" + bytes32.join(",") + "])",
      "verify(Uint8Array.from([" + bytes32.join(",") + "]))",
      // Public keys in byte form, by type, wrapper or field name.
      "const mint: PublicKey = new PublicKey([" + bytes32.join(",") + "]);",
      "ownerKey = new PublicKey([" + bytes32.join(",") + "]);",
      JSON.stringify({ pubkey: bytes32 }),
      "{ " + named("public", "Key") + ": [" + bytes32.join(", ") + "] }",
      "{ seed: 1, data: [" + bytes32.join(", ") + "] }",
      "const data: number[] = [" + bytes32.join(", ") + "];",
    ]) assert.deepEqual(kinds(text), []);
    for (const length of [31, 33, 63, 65]) {
      assert.equal(kinds(JSON.stringify([...randomBytes(length)])).includes("byte-array"), false);
    }
    // One out-of-range integer stops a match even where the same array with
    // in-range bytes is reported (64 bytes anywhere, 32 under a key name).
    for (const length of [32, 64]) {
      const outOfRange = [...randomBytes(length)];
      const labelled = (bytes) => JSON.stringify({ [named("key", "pair")]: bytes });
      assert.deepEqual(kinds(labelled(outOfRange)), ["byte-array"]);
      outOfRange[length - 1] = 256;
      assert.deepEqual(kinds(labelled(outOfRange)), []);
      if (length === 64) assert.deepEqual(kinds(JSON.stringify(outOfRange)), []);
    }
    assert.deepEqual(kinds(JSON.stringify({ data: [...randomBytes(32)] })), []);
  });

  await t.test("literal credential assignments reject placeholders and code references", () => {
    const value = "A9!" + randomBytes(18).toString("base64url");
    const uuidHex = randomBytes(16).toString("hex");
    const uuid = [uuidHex.slice(0, 8), uuidHex.slice(8, 12), uuidHex.slice(12, 16), uuidHex.slice(16, 20), uuidHex.slice(20)].join("-");
    const envReference = ["process", "env", "API_KEY"].join(".");
    for (const text of [
      assigned(named("pass", "word"), value),
      assigned(named("api", "Key"), value),
      JSON.stringify({ [named("client", "Secret")]: value }),
      assigned(named("authorization"), "Bearer " + value),
      named("HELIUS_API", "KEY") + "=" + uuid,
      JSON.stringify({ [named("helius", "Api", "Key")]: uuid }),
      JSON.stringify({ [named("db", "Password")]: value }),
    ]) assert.ok(kinds(text).includes("credential-assignment"));
    for (const text of [
      assigned(named("pass", "word"), ""),
      assigned(named("not", "password"), value),
      assigned(named("api", "Key"), "synthetic-key"),
      assigned(named("api", "Key"), "${" + envReference + "}"),
      named("api", "Key") + " = " + envReference,
      named("authorization") + ': "Bearer " + token',
      'credentials: "omit"',
      '"' + named("pass", "word") + ':" + "fictional-sample"',
    ]) assert.deepEqual(kinds(text), []);
    // Unquoted header, shell and YAML values: a leading Bearer scheme word is
    // kept, and a JWT is a literal although it contains dots.
    const jwt = ["eyJ" + randomBytes(12).toString("base64url"), randomBytes(24).toString("base64url"),
      randomBytes(32).toString("base64url")].join(".");
    const header = named("Author", "ization") + ": Bearer ";
    for (const text of [
      header + jwt,
      header + value,
      "curl -H \"" + header + jwt + "\" https://rpc.synthetic.test/",
      "export " + named("ACCESS", "_TOKEN") + "=" + jwt,
      named("access", "_token") + ": " + jwt,
    ]) assert.ok(kinds(text).includes("credential-assignment"));
    // An earlier assignment on the same line does not swallow a later one: an
    // unquoted value ends at `&` or at a parenthesis, bracket or brace.
    for (const text of [
      'curl -d "user=alice&' + named("pass", "word") + "=" + value + '"',
      "grant_type=client_credentials&" + named("client", "_secret") + "=" + value,
      "o={" + named("api", "Key") + ':"' + value + '"}',
      "const c = {" + named("api", "Key") + ': "' + value + '"}',
      'x={"' + named("api", "Key") + '":"' + value + '"}',
      "auth: {" + named("pass", "word") + ': "' + value + '"}',
      "client = Client(" + named("api", "_key") + '="' + value + '")',
      "conn = psycopg2.connect(" + named("pass", "word") + '="' + value + '")',
      "const c = createClient({" + named("api", "Key") + ':"' + value + '"})',
      "headers = dict(" + named("Author", "ization") + '="Bearer ' + value + '")',
      "let c = Config{" + named("api", "_key") + ': "' + value + '"}',
      "let c = cache[" + named("api", "Key") + ': "' + value + '"]',
    ]) assert.deepEqual(kinds(text), ["credential-assignment"]);
    // A callee or indexed name that the unquoted value runs into is code.
    for (const text of [
      named("api", "_key") + " = load_" + named("api", "_key") + "(config)",
      named("pass", "word") + " = db_secrets[env]",
      named("client", "_secret") + " = make_secret_box{ size: 32 }",
      "conn = connect(" + named("pass", "word") + "=db_password)",
    ]) assert.deepEqual(kinds(text), []);
    // A fixture word followed by random text is not a placeholder; short
    // words and numbers after it still are.
    const randomHex = randomBytes(16).toString("hex");
    assert.deepEqual(kinds(assigned(named("pass", "word"), "test_" + randomHex)), ["credential-assignment"]);
    assert.deepEqual(kinds(named("api", "Key") + ': "demo-' + randomHex + '"'), ["credential-assignment"]);
    assert.deepEqual(kinds(assigned(named("api", "Key"), "fixture-read-only-key-2")), []);
    for (const text of [
      header + "<token>",
      header + "${token}",
      header + "short",
      named("access", "Token") + ": sessionStore.currentSession.accessToken",
      named("access", "Token") + " = " + ["eyJ", "headerPart", "payloadPart"].join("."),
    ]) assert.deepEqual(kinds(text), []);
    const findings = scanText(fixture.path, assigned(named("pass", "word"), value));
    assert.equal(JSON.stringify(findings).includes(value), false);
  });

  await t.test("credential-bearing URLs cover queries and userinfo", () => {
    const value = "A9_" + randomBytes(18).toString("base64url");
    const userinfo = (password, host = "rpc.synthetic.test/") => "https://" + ["user", password].join(":") + "@" + host;
    for (const text of [
      query(named("api", "key"), value),
      query("token", value),
      userinfo(value),
      // Default words are inert only as the whole value, on any host.
      userinfo(named("sec", "ret-") + randomBytes(8).toString("hex"), "127.0.0.1:8899"),
    ]) assert.deepEqual(kinds(text), ["credential-url"]);
    for (const text of [
      query(named("api", "key"), ""),
      query("token", "synthetic-query"),
      "https://" + ["synthetic-user", "synthetic-password"].join(":") + "@provider.example.invalid/",
      "https://rpc.synthetic.test/?program=" + base58(44),
      ...["sec" + "ret", "pass" + "word", "pass" + "wd", "pass", "change" + "me", "SEC" + "RET"].flatMap((word) => [
        "http://" + ["operator", word].join(":") + "@127.0.0.1:8899",
        query("token", word),
        assigned(named("pass", "word"), word),
      ]),
    ]) assert.deepEqual(kinds(text), []);
  });

  await t.test("short base58 requires key-like assignment context", () => {
    for (const [name, value] of [
      [named("api", "Key"), base58(32)],
      [named("wallet", "Secret"), base58(43)],
      [named("seed"), base58(44)],
      [named("key", "pair"), base58(32)],
    ]) assert.ok(kinds(JSON.stringify({ [name]: value })).includes("base58-key"));
    const publicId = base58(44);
    for (const text of [
      publicId,
      JSON.stringify({ programId: publicId }),
      JSON.stringify({ mint: publicId }),
      JSON.stringify({ pubkey: publicId }),
      JSON.stringify({ ammKey: publicId }),
      assigned("programId", publicId),
    ]) assert.deepEqual(kinds(text), []);
    for (const length of [31, 45]) {
      assert.equal(kinds(assigned(named("api", "Key"), base58(length))).includes("base58-key"), false);
    }
  });

  await t.test("long lines and many arrays scan in linear time", () => {
    // A quadratic rule takes several seconds on each input (measured 4-17 s);
    // a linear scan takes well under 100 ms. The bound is generous for a
    // loaded CI runner and only catches the quadratic shape.
    for (const [label, text] of [
      ["400 KB base64url line", randomBytes(300_000).toString("base64url")],
      ["80 KB hyphenated line", "a-".repeat(40_000)],
      ["80 KB dotted line", "a.".repeat(40_000)],
      ["80 KB colon URL", "https://" + "a:".repeat(40_000)],
      ["4000 unlabelled 32-byte arrays", Array.from({ length: 4000 }, () => "[" + [...randomBytes(32)].join(",") + "]").join("\n")],
    ]) {
      const started = performance.now();
      scanText(fixture.path, text);
      const elapsed = performance.now() - started;
      assert.ok(elapsed < 2000, label + " took " + Math.round(elapsed) + " ms");
    }
  });

  await t.test("allowlist validation accepts the new scoped finding kinds", () => {
    const entries = ["base58-key", "credential-assignment", "credential-url"].map((kind) => ({
      path: "fixtures/vector.json", kind, digest: "0".repeat(64), reason: "Synthetic test vector only.",
    }));
    assert.equal(validateAllowlist(entries).size, entries.length);
  });
});

test("history blob reader bounds individual Git batches without losing later objects", () => {
  const entries = Array.from({ length: 65 }, (_, i) => ({
    synthetic: true, path: "history-" + i + ".synthetic.txt",
    oid: createHash("sha1").update("synthetic blob " + i).digest("hex"),
  }));
  const batches = [];
  const read = (args, input) => {
    assert.deepEqual(args, ["cat-file", "--batch"]);
    const ids = input.toString().trimEnd().split("\n");
    assert.ok(ids.length <= 32, "one Git batch must be bounded");
    batches.push(ids);
    return Buffer.concat(ids.map(oid => {
      const bytes = Buffer.from("synthetic payload " + entries.findIndex(entry => entry.oid === oid));
      return Buffer.concat([Buffer.from(oid + " blob " + bytes.length + "\n"), bytes, Buffer.from("\n")]);
    }));
  };
  const blobs = historyBlobs([...entries, entries[0]], read);
  assert.deepEqual(batches.map(batch => batch.length), [32, 32, 1]);
  assert.equal(blobs.size, entries.length);
  for (const [i, entry] of entries.entries()) assert.equal(blobs.get(entry.oid).toString(), "synthetic payload " + i);
  assert.throws(() => historyBlobs(entries, (args, input) =>
    input.toString().includes(entries[64].oid) ? Buffer.from("incomplete") : read(args, input)), /Incomplete/);
});

// Combined BLOOM + bark-recon tree (docs/bark/recon-import/combined-gate-scope.md).
// Everything below is invented in the shape of the BLOOM files that failed the
// rehearsal; no BLOOM file is copied here.
const blobOf = (bytes) => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");

test("combined tree: the BLOOM-owned set is the pinned commit's exact listing, or empty", () => {
  const names = ["docs/bark/evidence/MANIFEST.synthetic.json", "phase-a/tool.synthetic.mjs"];
  const oids = names.map((name) => blobOf(Buffer.from(name)));
  const listing = Buffer.from(`100644 blob ${oids[0]}\t${names[0]}\x00100755 blob ${oids[1]}\t${names[1]}\x00`);
  const pin = { commit: "c".repeat(40), paths: 2, names: digest(names.map((name) => name + "\n").join("")) };
  const calls = [];
  const present = (answer) => (args) => {
    calls.push(args);
    return ["cat-file", "merge-base"].includes(args[1]) ? Buffer.alloc(0) : answer;
  };
  assert.deepEqual([...bloomOwnedTree(present(listing), pin)], [[names[0], oids[0]], [names[1], oids[1]]]);
  assert.deepEqual(calls, [
    ["--no-replace-objects", "cat-file", "-e", pin.commit + "^{commit}"],
    ["--no-replace-objects", "merge-base", "--is-ancestor", pin.commit, "HEAD"],
    ["--no-replace-objects", "ls-tree", "-r", "-z", "--full-tree", pin.commit],
  ]);
  // bark-recon alone, or a shallow checkout: no commit, no scope, every gate applies to every file.
  assert.equal(bloomOwnedTree(() => { throw new Error("Git repository read failed"); }, pin).size, 0);
  // The pinned commit in the object store but not an ancestor of HEAD: no scope, and no listing read.
  calls.length = 0;
  const fetchedOnly = (args) => {
    if (args[1] === "merge-base") throw new Error("Git repository read failed");
    return present(listing)(args);
  };
  assert.equal(bloomOwnedTree(fetchedOnly, pin).size, 0);
  assert.deepEqual(calls.map((args) => args[1]), ["cat-file"]);
  // A present commit that is not the pinned tree fails the gate instead of widening the scope.
  assert.throws(() => bloomOwnedTree(present(listing), { ...pin, paths: 3 }), /does not match its pin/);
  assert.throws(() => bloomOwnedTree(present(listing), { ...pin, names: digest("another listing") }), /does not match its pin/);
  const renamed = Buffer.from(listing.toString().replace("tool.synthetic", "other.synthetic"));
  assert.throws(() => bloomOwnedTree(present(renamed), pin), /does not match its pin/);
  for (const record of [`120000 blob ${oids[0]}\tlink.synthetic\0`, `160000 commit ${oids[0]}\tmodule.synthetic\0`, "malformed\0"]) {
    assert.throws(() => bloomOwnedTree(present(Buffer.from(record)), { ...pin, paths: 1 }), /Unsupported BLOOM manifest entry/);
  }
  // The committed pin: a full commit id, a path count and a SHA-256 over the names.
  assert.match(BLOOM_PIN.commit, /^[0-9a-f]{40}$/);
  assert.match(BLOOM_PIN.names, /^[0-9a-f]{64}$/);
  assert(Number.isSafeInteger(BLOOM_PIN.paths) && BLOOM_PIN.paths > 0 && Object.isFrozen(BLOOM_PIN));
  // In this checkout the pinned commit is either absent or exactly the pinned tree.
  assert([0, BLOOM_PIN.paths].includes(bloomOwnedTree().size));
});

// A disposable repository holding a synthetic BLOOM commit and a bark-recon
// commit with no shared history, written as loose objects (no Git writes).
// HEAD is the bark-recon commit alone, or a merge of both.
function pinRepository(t, merged) {
  const root = mkdtempSync(join(tmpdir(), "bark-bloom-pin.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, content) => {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  };
  const object = (type, content) => {
    const bytes = Buffer.concat([Buffer.from(`${type} ${content.length}\0`), content]);
    const oid = createHash("sha1").update(bytes).digest("hex");
    write(`.git/objects/${oid.slice(0, 2)}/${oid.slice(2)}`, deflateSync(bytes));
    return oid;
  };
  const tree = (entries) => object("tree", Buffer.concat(entries.map(([mode, name, oid]) =>
    Buffer.concat([Buffer.from(`${mode} ${name}\0`), Buffer.from(oid, "hex")]))));
  const commit = (treeId, parents, message) => object("commit", Buffer.from([
    `tree ${treeId}`, ...parents.map((parent) => `parent ${parent}`),
    "author Synthetic Fixture <fixture@example.invalid> 1000000000 +0000",
    "committer Synthetic Fixture <fixture@example.invalid> 1000000000 +0000",
    "", message, "",
  ].join("\n")));
  const doc = object("blob", Buffer.from("Fetched https://bloom-only.invalid/a and F" + 841 + ".\n"));
  const docs = tree([["100644", "bloom.synthetic.md", doc]]);
  const bloom = commit(tree([["40000", "docs", docs]]), [], "Synthetic BLOOM commit");
  const recon = commit(tree([["40000", "docs", docs]]), [], "Synthetic bark-recon commit");
  const head = merged ? commit(tree([["40000", "docs", docs]]), [recon, bloom], "Synthetic merge") : recon;
  write(".git/config", "[core]\nrepositoryformatversion = 0\nbare = false\n");
  write(".git/HEAD", "ref: refs/heads/synthetic\n");
  write(".git/refs/heads/synthetic", head + "\n");
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  const readGit = (args) => {
    const result = spawnSync("git", args, {
      cwd: root, env: { ...env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: devNull, GIT_OPTIONAL_LOCKS: "0" },
    });
    if (result.error || result.status !== 0) throw new Error("Git repository read failed");
    return result.stdout;
  };
  return { readGit, pin: { commit: bloom, paths: 1, names: digest("docs/bloom.synthetic.md\n") } };
}

test("combined tree: a pinned commit that is present but not an ancestor of HEAD keeps the gates closed", async (t) => {
  // Loaded here so the line numbers that docs/review/attack-surface.md cites in this file stay put.
  const { findingReferences } = await import("./findings-refs-check.mjs");
  const { urlInventory } = await import("./urls-check.mjs");
  const planted = "docs/bloom.synthetic.md";
  const docs = new Map([[planted, "Fetched https://bloom-only.invalid/a and F" + 841 + "."]]);
  const read = (file) => docs.get(file);
  const gates = (owned) => ({
    urls: urlInventory([...docs.keys()], read, new Set(), [], owned).problems,
    refs: findingReferences([...docs.keys()], read, new Set([1]), owned).problems,
  });
  // bark-recon alone with only the pin fetched: the commit is in the object store, HEAD does not contain it.
  const fetched = pinRepository(t, false);
  fetched.readGit(["cat-file", "-e", fetched.pin.commit + "^{commit}"]);
  assert.equal(bloomOwnedTree(fetched.readGit, fetched.pin).size, 0);
  const closed = gates(bloomOwnedTree(fetched.readGit, fetched.pin));
  assert.deepEqual(closed.urls, ["bloom-only.invalid is named in " + planted + " but is neither a bibliography host nor an allowlisted exception"]);
  assert.deepEqual(closed.refs, [planted + " cites F841, which the map does not have"]);
  // The combined tree (HEAD merges the pin): the same file is BLOOM-owned and out of scope.
  const combined = pinRepository(t, true);
  assert.deepEqual([...bloomOwnedTree(combined.readGit, combined.pin).keys()], [planted]);
  assert.deepEqual(gates(bloomOwnedTree(combined.readGit, combined.pin)), { urls: [], refs: [] });
});

test("combined tree: a retained BLOOM file leaves the marker gate only while listed and unchanged", () => {
  const marker = "raydium-" + "sdk-V2";
  const path = "phase-a/launchpad/research/sources/" + marker + "/index.synthetic.ts";
  const bytes = Buffer.from("// retained research copy of " + marker + "\nexport const pool = 1;\n");
  const oid = blobOf(bytes);
  const found = scanSource(path, bytes.toString()).length;
  assert.equal(found, 2, "one path marker and one line marker");
  const owned = new Map([[path, oid]]);
  const listed = new Set([retainedKey(path, oid, found)]);
  assert.equal(retainedSource(path, bytes, found, owned, listed), true);
  // Listing is exact: BLOOM-owned and unchanged is not enough on its own.
  assert.equal(retainedSource(path, bytes, found, owned), false);
  assert.equal(retainedSource(path, bytes, found, owned, new Set()), false);
  // An edit, even one that adds no marker, puts every finding of the file back.
  const edited = Buffer.concat([bytes, Buffer.from("export const fee = 2;\n")]);
  assert.equal(retainedSource(path, edited, found, owned, listed), false);
  // A marker hit the review did not see (a new marker rule) puts the file back.
  assert.equal(retainedSource(path, bytes, found + 1, owned, listed), false);
  // The same bytes at any other path, or without the pinned commit, are not retained.
  assert.equal(retainedSource("packages/copy/index.synthetic.ts", bytes, 1, owned, listed), false);
  assert.equal(retainedSource(path, bytes, found, new Map(), listed), false);
  assert.equal(retainedSource(path, bytes, 0, owned, new Set([retainedKey(path, oid, 0)])), false);
});

test("combined tree: BLOOM-owned content rules are decided by content and skip no file", async (t) => {
  const path = "docs/bark/workflow-v2/evidence/MANIFEST.synthetic.json";
  const owned = { owned: true };
  const kinds = (findings) => findings.map(({ kind }) => kind);
  const set = (rule, text, file = path) => {
    const tally = new Map();
    assert.deepEqual(scanText(file, text, true, tally), [], rule);
    assert(tally.get(rule) > 0, rule);
  };

  await t.test("CG-S1: a 64-character lowercase hex run is a digest, not a base58 key", () => {
    const hex = "a1b2c3d4".repeat(8);
    const line = '  "sha256": "' + hex + '",';
    assert.deepEqual(kinds(scanText(path, line)), ["base58"], "outside BLOOM-owned paths nothing changes");
    set("CG-S1", line);
    set("CG-S1", hex + "  evidence/log.synthetic.txt");
    // Still reported on a BLOOM-owned path: other lengths, upper case, real base58, key-like names.
    assert.deepEqual(kinds(scanText(path, '"sha256": "' + hex + "a1" + '"', true)), ["base58"]);
    assert.deepEqual(kinds(scanText(path, '"sha256": "' + hex.toUpperCase() + '"', true)), ["base58"]);
    assert.deepEqual(kinds(scanText(path, fixture.key, true)), ["base58"]);
    assert.deepEqual(kinds(scanText(path, 'signing_key = "' + hex + '"', true)), ["hex-key"]);
    // A digest-named file is not a credential-shaped name on a BLOOM-owned path only.
    const named = "docs/bark/history/" + hex + ".gz.b64";
    assert.deepEqual(kinds(scanBytes(named, Buffer.from("safe"), new Set())), ["filename"]);
    assert.deepEqual(scanBytes(named, Buffer.from("safe"), new Set(), owned), []);
    assert.deepEqual(kinds(scanBytes("docs/bark/" + fixture.key + ".txt", Buffer.from("safe"), new Set(), owned)), ["filename"]);
  });

  await t.test("CG-S2: a well-formed PNG is image data; every other binary still fails closed", () => {
    const chunk = (type, data = Buffer.alloc(0)) => {
      const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
      const frame = Buffer.alloc(8 + body.length);
      frame.writeUInt32BE(data.length, 0);
      body.copy(frame, 4);
      frame.writeUInt32BE(crc32(body), 4 + body.length);
      return frame;
    };
    const signature = Buffer.from("89504e470d0a1a0a", "hex");
    const header = chunk("IHDR", Buffer.from("00000001000000010800000000", "hex"));
    const pixels = chunk("IDAT", deflateSync(Buffer.from([0, 0])));
    const png = (...chunks) => Buffer.concat([signature, header, ...chunks, chunk("IEND")]);
    const image = png(chunk("tEXt", Buffer.from("Software\0Synthetic renderer", "latin1")), pixels);
    const tally = new Map();
    assert.deepEqual(scanBytes("docs/bark/previews/desktop.synthetic.png", image, new Set(), { owned: true, tally }), []);
    assert.deepEqual([...tally], [["CG-S2", 1]]);
    assert.deepEqual(kinds(scanBytes("docs/assets/desktop.synthetic.png", image, new Set())), ["binary"], "bark-recon images keep their exact approvals");
    const rejected = {
      "bytes after the end chunk": Buffer.concat([image, Buffer.from("appended")]),
      "missing end chunk": image.subarray(0, image.length - 12),
      "chunk type outside the list": png(chunk("zTXt", Buffer.from("Comment\0\0x")), pixels),
      "private chunk": png(chunk("prVt", Buffer.from(fixture.key)), pixels),
      "wrong checksum": Buffer.concat([signature, header, pixels.subarray(0, pixels.length - 1), Buffer.from([pixels.at(-1) ^ 1]), chunk("IEND")]),
      "header not first": Buffer.concat([signature, pixels, header, chunk("IEND")]),
      "second header": png(header, pixels),
      "key-shaped text chunk": png(chunk("tEXt", Buffer.from("Comment\0" + fixture.key, "latin1")), pixels),
      "credential in a text chunk": png(chunk("tEXt", Buffer.from("password\0synthetic-" + "x9!".repeat(5), "latin1")), pixels),
      "larger than the limit": png(chunk("IDAT", Buffer.alloc(1024 * 1024))),
      "JPEG bytes under a .png name": Buffer.from("ffd8ffe000104a46494600010100ffd9", "hex"),
      "arbitrary bytes": Buffer.from([0, 1, 2, 255]),
      "signature only": signature,
    };
    for (const [why, bytes] of Object.entries(rejected)) {
      assert.deepEqual(kinds(scanBytes("docs/bark/previews/desktop.synthetic.png", bytes, new Set(), owned)), ["binary"], why);
    }
    // The image rule never hides the env-file rule.
    assert.deepEqual(kinds(scanBytes("docs/bark/.env", image, new Set(), owned)), ["env-file"]);
  });

  await t.test("CG-S3: a word run that holds a two-letter word is prose", () => {
    const words = (...parts) => parts.flatMap((part) => part.split(" "));
    const title = words("new server and browser restore the exact", "version of an archive directory");
    assert.equal(title.length, 12);
    const line = '  "details": "' + title.join(" ") + '",';
    assert.deepEqual(kinds(scanText(path, line)), ["seed-words"], "outside BLOOM-owned paths nothing changes");
    set("CG-S3", line);
    set("CG-S3", "test('" + title.join(" ") + "', () => {});", "phase-a/launchpad/ui/check.synthetic.mjs");
    const multiLine = "const text = `" + title.join(" ").replace(" ", "\n") + "`;";
    assert.deepEqual(kinds(scanText(path, multiLine)), ["seed-words"], "multi-line prose outside BLOOM-owned paths nothing changes");
    set("CG-S3", multiLine);
    set("CG-S3", Array.from({ length: 12 }, (_, index) => index === 4 ? "of" : "licence").join(" "));
    // Still reported: a run without a two-letter word (a long word alone proves nothing), and other scripts.
    const listShaped = Array.from({ length: 12 }, (_, index) => ["demo", "wordlist", "abc"][index % 3]).join(" ");
    assert.deepEqual(kinds(scanText(path, listShaped, true)), ["seed-words"]);
    assert.deepEqual(kinds(scanText(path, Array.from({ length: 12 }, (_, index) => index === 4 ? "redistributions" : "licence").join(" "), true)), ["seed-words"]);
    assert.deepEqual(kinds(scanText(path, '"' + listShaped + '"', true)), ["seed-words"]);
    const assigned = "mnemonic=" + listShaped;
    assert.deepEqual(kinds(scanText(path, assigned, true)), ["seed-words"]);
    const accented = Array.from({ length: 12 }, () => "d\u00e9mo").join(" ") + " \u00e0";
    assert.equal(accented.split(" ").length, 13);
    assert.deepEqual(kinds(scanText(path, Array.from({ length: 11 }, () => "d\u00e9mot").join(" ") + " \u00e0b", true)), ["seed-words"]);
  });

  await t.test("CG-S4: only a block labelled PGP SIGNATURE is public verification data", () => {
    const begin = "-----BEGIN ";
    const signature = begin + "PGP SIGNATURE-----";
    assert.deepEqual(kinds(scanText(path, '"signature": "' + signature + "\\n\\nwsFcBAAB" + '"')), ["pem"], "outside BLOOM-owned paths nothing changes");
    set("CG-S4", '"signature": "' + signature + "\\n\\nwsFcBAAB" + '"');
    set("CG-S4", "gpgsig " + signature);
    for (const label of ["PGP PRIVATE KEY BLOCK-----", "PRIVATE KEY-----", "OPENSSH PRIVATE KEY-----", "PGP SIGNATURE KEY-----", "pgp signature-----"]) {
      assert.deepEqual(kinds(scanText(path, begin + label, true)), ["pem"], label);
    }
    assert.deepEqual(kinds(scanText(path, signature + " " + begin + "PRIVATE KEY-----", true)), ["pem"]);
  });

  await t.test("CG-S5: an exact entry matches one kind and one content on BLOOM-owned paths", () => {
    const field = (name, value) => '  "' + name + '": "' + value + '",';
    const line = field("merge_" + "authorization", "WAITING FOR THE OWNER GATE");
    const finding = scanBytes(path, Buffer.from(line), new Set(), owned)[0];
    assert.equal(finding.kind, "credential-assignment");
    const exact = new Set([exactKey(finding)]);
    const tally = new Map();
    assert.deepEqual(scanBytes(path, Buffer.from(line), new Set(), { owned: true, exact, tally }), []);
    assert.deepEqual([...tally], [["CG-S5", 1]]);
    // Not listed in the committed entries, so the committed gate reports it.
    assert.deepEqual(kinds(scanBytes(path, Buffer.from(line), new Set(), owned)), ["credential-assignment"]);
    // Any other content, kind or owner is reported.
    assert.deepEqual(kinds(scanBytes(path, Buffer.from(line + " "), new Set(), { owned: true, exact })), ["credential-assignment"]);
    assert.deepEqual(kinds(scanBytes(path, Buffer.from(line), new Set(), { owned: false, exact })), ["credential-assignment"]);
    assert.deepEqual(kinds(scanBytes(path, Buffer.from(line), new Set(), { owned: true, exact: new Set([exactKey({ ...finding, kind: "base58" })]) })), ["credential-assignment"]);
    // A binary entry is the digest of the whole file.
    const archive = Buffer.from([80, 75, 3, 4, 0, 255]);
    const pinned = new Set([exactKey(scanBytes("docs/bark/artifacts/plan.synthetic.zip", archive, new Set(), owned)[0])]);
    assert.deepEqual(scanBytes("docs/bark/artifacts/plan.synthetic.zip", archive, new Set(), { owned: true, exact: pinned }), []);
    assert.deepEqual(kinds(scanBytes("docs/bark/artifacts/plan.synthetic.zip", Buffer.concat([archive, Buffer.from([1])]), new Set(), { owned: true, exact: pinned })), ["binary"]);
  });

  await t.test("CG-S6: a history entry matches one path, one blob, one kind and one content", () => {
    const old = "docs/evidence/capture.synthetic.json";
    const bytes = Buffer.from('{\n  "signature": "' + fixture.key + '"\n}\n');
    const oid = blobOf(bytes);
    const finding = scanBytes(old, bytes, new Set())[0];
    assert.equal(finding.kind, "base58");
    const history = new Set([historyKey(old, oid, finding)]);
    const tally = new Map();
    assert.deepEqual(scanBytes(old, bytes, new Set(), { oid, history, tally }), []);
    assert.deepEqual([...tally], [["CG-S6", 1]]);
    // The working tree (no blob id), another blob, another path and another content are reported.
    assert.deepEqual(kinds(scanBytes(old, bytes, new Set(), { history })), ["base58"]);
    assert.deepEqual(kinds(scanBytes(old, bytes, new Set(), { oid: "b".repeat(40), history })), ["base58"]);
    assert.deepEqual(kinds(scanBytes("docs/evidence/other.synthetic.json", bytes, new Set(), { oid, history })), ["base58"]);
    assert.deepEqual(kinds(scanBytes(old, Buffer.from(bytes.toString().replace("  ", " ")), new Set(), { oid, history })), ["base58"]);
    assert.deepEqual(kinds(scanBytes(old, bytes, new Set(), { oid })), ["base58"], "not in the committed entries");
  });
});

test("combined tree: the repository scan applies the rules to BLOOM-owned paths in tree and history only", () => {
  const hex = "9f8e7d6c".repeat(8);
  const manifest = Buffer.from('{ "sha256": "' + hex + '" }');
  const older = Buffer.from('{ "sha256": "' + hex + '", "previous": "' + hex.replace("9", "8") + '" }');
  const ownedPath = "docs/bark/evidence/MANIFEST.synthetic.json";
  const reconPath = "docs/evidence/manifest.synthetic.json";
  const input = (bloomOwned) => ({
    trackedPaths: () => [ownedPath, reconPath],
    readTreePath: () => manifest,
    historyEntries: () => [{ path: ownedPath, oid: blobOf(older) }, { path: reconPath, oid: blobOf(older) }],
    historyBlobs: () => new Map([[blobOf(older), older]]),
    ...(bloomOwned ? { bloomOwned } : {}),
  });
  const summary = (findings) => findings.map(({ path, scope, kind }) => `${scope} ${path} ${kind}`);
  const before = ["tree " + ownedPath + " base58", "tree " + reconPath + " base58", "history " + ownedPath + " base58", "history " + reconPath + " base58"];
  // Without the pinned commit (bark-recon alone) and without the new input, nothing changes.
  assert.deepEqual(summary(scanRepository(new Set(), input())), before);
  assert.deepEqual(summary(scanRepository(new Set(), input(() => new Map()))), before);
  const tally = new Map();
  const combined = scanRepository(new Set(), input(() => new Map([[ownedPath, blobOf(manifest)]])), tally);
  assert.deepEqual(summary(combined), ["tree " + reconPath + " base58", "history " + reconPath + " base58"]);
  assert.deepEqual([...tally].sort(), [["CG-0", 1], ["CG-S1", 3]]);
  let output = "";
  assert.equal(checkSecretScan(new Set(), input(() => new Map([[ownedPath, blobOf(manifest)], [reconPath, blobOf(manifest)]])), (line) => { output += line; }), 0);
  assert.equal(output, "");
  // CG-S6 is a combined-tree rule like the rest: a listed history entry is set aside only with the pin.
  const listed = new Set([historyKey(reconPath, blobOf(older), scanBytes(reconPath, older, new Set())[0])]);
  const entry = (bloomOwned) => ({ ...input(bloomOwned), historyExact: listed });
  assert.deepEqual(summary(scanRepository(new Set(), entry())), before);
  assert.deepEqual(summary(scanRepository(new Set(), entry(() => new Map()))), before);
  const pinned = new Map();
  assert.deepEqual(summary(scanRepository(new Set(), entry(() => new Map([[ownedPath, blobOf(manifest)]])), pinned)), ["tree " + reconPath + " base58"]);
  assert.equal(pinned.get("CG-S6"), 2, "both runs on the one listed line");
});

test("combined-gate-scope.md carries the pin, every rule and every exact entry of the gates", () => {
  const scope = readFileSync(new URL("../docs/bark/recon-import/combined-gate-scope.md", import.meta.url), "utf8");
  for (const value of [BLOOM_PIN.commit, BLOOM_PIN.names, "| Paths | " + BLOOM_PIN.paths.toLocaleString("en-GB") + " |"]) {
    assert(scope.includes(value), "pin value missing from the document: " + value);
  }
  for (const rule of ["CG-0", "CG-R1", "CG-U1", "CG-N1", "CG-P1", "CG-S1", "CG-S2", "CG-S3", "CG-S4", "CG-S5", "CG-S6"]) {
    assert.match(scope, new RegExp("^### " + rule + " ", "mu"), rule + " has no section");
  }
  const rows = (width) => [...scope.matchAll(new RegExp("^\\| `([0-9a-f]{" + width + "})` \\|", "gmu"))].map((match) => match[1]);
  // One table row per entry, both ways: nothing set aside without a written reason,
  // and no written entry the gates do not carry.
  assert.deepEqual(rows(32).sort(), [...BLOOM_EXACT, ...HISTORY_EXACT].sort());
  assert.deepEqual(rows(24).sort(), [...RETAINED_FILES].sort());
  assert.equal(new Set([...BLOOM_EXACT, ...HISTORY_EXACT]).size, BLOOM_EXACT.length + HISTORY_EXACT.length);
  assert.equal(new Set(RETAINED_FILES).size, RETAINED_FILES.length);
});

// BLOOM main moving past the pin (import-02c). A disposable repository with
// three BLOOM commits in a line (the old pin, the BLOOM main that is merged, a
// later BLOOM commit that is not) and a bark-recon commit; HEAD merges the
// middle one. Loose objects only, as in pinRepository above.
function movedPinRepository(t, generations) {
  const root = mkdtempSync(join(tmpdir(), "bark-bloom-repin.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, content) => {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  };
  const object = (type, content) => {
    const bytes = Buffer.concat([Buffer.from(`${type} ${content.length}\0`), content]);
    const oid = createHash("sha1").update(bytes).digest("hex");
    write(`.git/objects/${oid.slice(0, 2)}/${oid.slice(2)}`, deflateSync(bytes));
    return oid;
  };
  const tree = (files) => {
    const entries = [...files].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, bytes]) =>
      Buffer.concat([Buffer.from(`100644 ${name}\0`), Buffer.from(object("blob", bytes), "hex")]));
    const docs = object("tree", Buffer.concat(entries));
    return object("tree", Buffer.concat([Buffer.from("40000 docs\0"), Buffer.from(docs, "hex")]));
  };
  const commit = (files, parents, message) => object("commit", Buffer.from([
    `tree ${tree(files)}`, ...parents.map((parent) => `parent ${parent}`),
    "author Synthetic Fixture <fixture@example.invalid> 1000000000 +0000",
    "committer Synthetic Fixture <fixture@example.invalid> 1000000000 +0000",
    "", message, "",
  ].join("\n")));
  const bloom = [];
  for (const files of generations) bloom.push(commit(files, bloom.slice(-1), "Synthetic BLOOM commit " + bloom.length));
  const recon = commit([["recon.synthetic.md", Buffer.from("bark-recon\n")]], [], "Synthetic bark-recon commit");
  const merged = generations[1];
  const head = commit([...merged, ["recon.synthetic.md", Buffer.from("bark-recon\n")]], [recon, bloom[1]], "Synthetic import merge");
  write(".git/config", "[core]\nrepositoryformatversion = 0\nbare = false\n");
  write(".git/HEAD", "ref: refs/heads/synthetic\n");
  write(".git/refs/heads/synthetic", head + "\n");
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  const readGit = (args) => {
    const result = spawnSync("git", args, {
      cwd: root, env: { ...env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: devNull, GIT_OPTIONAL_LOCKS: "0" },
    });
    if (result.error || result.status !== 0) throw new Error("Git repository read failed");
    return result.stdout;
  };
  const pin = (i) => {
    const names = generations[i].map(([name]) => "docs/" + name).sort();
    return { commit: bloom[i], paths: names.length, names: digest(names.map((name) => name + "\n").join("")) };
  };
  return { readGit, pins: [pin(0), pin(1), pin(2)], head: new Map(merged.map(([name, bytes]) => ["docs/" + name, bytes])) };
}

test("combined tree: a BLOOM file added after the pin, or a new marker line, fails the marker gate until re-pinned and re-reviewed", (t) => {
  const marker = "raydium-" + "sdk-V2";
  const brief = "docs/BRIEF.synthetic.md", added = "docs/ADDED.synthetic.md";
  const before = Buffer.from("Licence note: the retained copy of " + marker + " keeps its own licence.\n");
  const after = Buffer.concat([before, Buffer.from("A revised paragraph with no marker in it.\n")]);
  const extra = Buffer.from("A new note that names " + marker + " again.\n");
  const later = Buffer.from("BLOOM kept moving after the import merge.\n");
  const { readGit, pins: [old, moved, ahead], head } = movedPinRepository(t, [
    [["BRIEF.synthetic.md", before]],
    [["BRIEF.synthetic.md", after], ["ADDED.synthetic.md", extra]],
    [["BRIEF.synthetic.md", after], ["ADDED.synthetic.md", extra], ["LATER.synthetic.md", later]],
  ]);
  // The marker gate's own loop over the merged tree (main() in forbidden-source-check.mjs).
  const gate = (owned, listed) => [...head].flatMap(([path, bytes]) => {
    const findings = scanSource(path, bytes.toString());
    return scopeFindings(path, bytes, findings, owned, { readGit, retained: listed }).open.map(({ line }) => path + ":" + line);
  }).sort();
  const reviewedAtOld = new Set([retainedKey(brief, blobOf(before), 1)]);
  const reviewedAtMoved = new Set([retainedKey(brief, blobOf(after), 1)]);
  // Old pin, old register: the edited file keeps its pinned marker line out of scope; the new file is not BLOOM-owned.
  const atOld = bloomOwnedTree(readGit, old);
  assert.deepEqual([...atOld], [[brief, blobOf(before)]]);
  assert.deepEqual(gate(atOld, reviewedAtOld), [added + ":1"]);
  // A moved commit with the old count and digest is refused: count and digest come from the new listing.
  assert.throws(() => bloomOwnedTree(readGit, { ...old, commit: moved.commit }), /does not match its pin/);
  // Moved pin, old register: the old key names the old blob, so the edited file still fails.
  const atMoved = bloomOwnedTree(readGit, moved);
  assert.deepEqual([...atMoved.keys()], [added, brief]);
  assert.deepEqual(gate(atMoved, reviewedAtOld), [added + ":1", brief + ":1"]);
  // Moved pin, regenerated register: only the reviewed file leaves; the unlisted new file still fails.
  assert.deepEqual(gate(atMoved, reviewedAtMoved), [added + ":1"]);
  // The new key does nothing at the old pin, and a pin ahead of the merged BLOOM main closes the scope.
  assert.deepEqual(gate(atOld, reviewedAtMoved), [added + ":1", brief + ":1"]);
  assert.equal(bloomOwnedTree(readGit, ahead).size, 0);
  assert.deepEqual(gate(bloomOwnedTree(readGit, ahead), reviewedAtMoved), [added + ":1", brief + ":1"]);
});

// CLAUDE-gates-docs-007: a push run scans the pushed commits, not origin/main..HEAD
// (empty when the push is to main itself). Disposable loose-object repositories,
// as above: no Git writes, no real credentials, nothing outside the temporary directory.
function pushRangeRepository(t) {
  const root = mkdtempSync(join(tmpdir(), "bark-secret-push.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, content) => {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  };
  const object = (type, content) => {
    const bytes = Buffer.concat([Buffer.from(`${type} ${Buffer.byteLength(content)}\0`), Buffer.from(content)]);
    const oid = createHash("sha1").update(bytes).digest("hex");
    write(`.git/objects/${oid.slice(0, 2)}/${oid.slice(2)}`, deflateSync(bytes));
    return oid;
  };
  const safe = JSON.stringify({ synthetic: true });
  const marker = JSON.stringify({ synthetic: true, marker: fixture.key });
  // `secret`: the commit's tree also holds a credential shape (removed again by a later clean commit).
  const commit = (parents, message, secret = false) => {
    const files = [...(secret ? [["history-marker.synthetic.json", marker]] : []), ["safe.synthetic.json", safe]];
    const treeId = object("tree", Buffer.concat(files.map(([name, content]) =>
      Buffer.concat([Buffer.from(`100644 ${name}\0`), Buffer.from(object("blob", content), "hex")]))));
    return object("commit", [
      `tree ${treeId}`, ...parents.map((parent) => `parent ${parent}`),
      "author Synthetic Fixture <fixture@example.invalid> 1000000000 +0000",
      "committer Synthetic Fixture <fixture@example.invalid> 1000000000 +0000",
      "", message, "",
    ].join("\n"));
  };
  // HEAD's own tree is always clean, so any finding comes from history.
  const point = (head, main) => {
    write(".git/config", "[core]\nrepositoryformatversion = 0\nbare = false\n");
    write(".git/HEAD", "ref: refs/heads/synthetic\n");
    write(".git/refs/heads/synthetic", head + "\n");
    if (main) write(".git/refs/remotes/origin/main", main + "\n");
    write("safe.synthetic.json", safe);
  };
  return { root, commit, point };
}

const historyFinding = 'secret-scan: history "history-marker.synthetic.json":1 [base58]';

test("a push run finds a credential shape added and removed within the pushed commits", (t) => {
  const repo = pushRangeRepository(t);
  const before = repo.commit([], "Synthetic main before the push");
  const added = repo.commit([before], "Synthetic push adds a shape", true);
  const head = repo.commit([added], "Synthetic push removes the shape");
  repo.point(head, head); // CI pushes to main: the fetched origin/main is the pushed head.
  // The finding: origin/main..HEAD is empty, so the base-ref range misses the shape.
  const baseOnly = secretCommand(repo.root);
  assert.equal(baseOnly.status, 0, baseOnly.stderr);
  const pushed = secretCommand(repo.root, { BARK_SECRET_SCAN_EVENT: "push", BARK_SECRET_SCAN_BEFORE: before });
  assert.equal(pushed.status, 1);
  assert.equal(pushed.stderr.trim(), historyFinding);
  assert.equal(pushed.stdout, "secret-scan: push run, history " + before + "..HEAD (the pushed commits)\n");
  assert.equal((pushed.stdout + pushed.stderr).includes(fixture.key), false);
  // The pushed range is all it reads: a push of only the clean removal passes.
  const later = secretCommand(repo.root, { BARK_SECRET_SCAN_EVENT: "push", BARK_SECRET_SCAN_BEFORE: added });
  assert.equal(later.status, 0, later.stderr);
});

test("a push run with an all-zero, missing or unusable before scans the branch from its merge base", (t) => {
  const repo = pushRangeRepository(t);
  const main = repo.commit([], "Synthetic main");
  const added = repo.commit([main], "Synthetic branch adds a shape", true);
  const head = repo.commit([added], "Synthetic branch removes the shape");
  const sibling = repo.commit([main], "Synthetic rewritten branch");
  repo.point(head, main);
  const branch = "secret-scan: push run, before revision not usable, history " + main +
    "..HEAD (the branch from its merge base with origin/main)\n";
  // All zeros (a new branch), absent, malformed or a revision expression, not in
  // this clone, not an ancestor of HEAD (a force push), and HEAD itself.
  for (const before of ["0".repeat(40), undefined, "", "HEAD~1", "f".repeat(40), sibling, head]) {
    const result = secretCommand(repo.root, { BARK_SECRET_SCAN_EVENT: "push", ...(before === undefined ? {} : { BARK_SECRET_SCAN_BEFORE: before }) });
    assert.equal(result.status, 1, String(before));
    assert.equal(result.stderr.trim(), historyFinding);
    assert.equal(result.stdout, branch);
  }
});

test("a push run with no merge base scans every commit from the root", (t) => {
  const repo = pushRangeRepository(t);
  const unrelated = repo.commit([], "Synthetic unrelated main");
  const first = repo.commit([], "Synthetic root adds a shape", true);
  const head = repo.commit([first], "Synthetic branch removes the shape");
  repo.point(head, unrelated);
  const result = secretCommand(repo.root, { BARK_SECRET_SCAN_EVENT: "push", BARK_SECRET_SCAN_BEFORE: "0".repeat(40) });
  assert.equal(result.status, 1);
  assert.equal(result.stderr.trim(), historyFinding);
  assert.equal(result.stdout, "secret-scan: push run, before revision not usable, history from the root (no merge base with origin/main)\n");
});

test("a push run fails closed when neither the pushed range nor the branch range resolves", (t) => {
  const repo = pushRangeRepository(t);
  const main = repo.commit([], "Synthetic main");
  const added = repo.commit([main], "Synthetic push adds a shape", true);
  const head = repo.commit([added], "Synthetic push removes the shape");
  // No base ref to take a merge base with.
  repo.point(head);
  const missing = secretCommand(repo.root, { BARK_SECRET_SCAN_EVENT: "push", BARK_SECRET_SCAN_BEFORE: "0".repeat(40) });
  assert.equal(missing.status, 1);
  assert.equal(missing.stdout, "");
  assert.equal(missing.stderr, "secret-scan: push range unresolved: the before revision is not usable and " +
    "base ref origin/main not found: run git fetch origin main or set BARK_BASE_REF\n");
  // HEAD is the base ref itself, so the branch range would be empty: never scan it.
  repo.point(head, head);
  for (const before of ["0".repeat(40), "f".repeat(40)]) {
    const empty = secretCommand(repo.root, { BARK_SECRET_SCAN_EVENT: "push", BARK_SECRET_SCAN_BEFORE: before });
    assert.equal(empty.status, 1);
    assert.equal(empty.stdout, "");
    assert.equal(empty.stderr, "secret-scan: push range unresolved: the before revision is not usable and HEAD has no " +
      "commits beyond its merge base with origin/main; set BARK_SECRET_SCAN_BEFORE to a pushed-from ancestor of HEAD\n");
    assert.equal(empty.stderr.includes(before), false);
  }
});

test("pull-request and local runs keep the base-ref range and ignore a before revision", (t) => {
  const repo = pushRangeRepository(t);
  const main = repo.commit([], "Synthetic main");
  const added = repo.commit([main], "Synthetic pull request adds a shape", true);
  const head = repo.commit([added], "Synthetic pull request removes the shape");
  repo.point(head, main);
  // A before revision past the shape would hide it if it were used.
  for (const extra of [{}, { BARK_SECRET_SCAN_EVENT: "pull_request", BARK_SECRET_SCAN_BEFORE: added },
    { BARK_SECRET_SCAN_EVENT: "workflow_dispatch", BARK_SECRET_SCAN_BEFORE: "" }, { BARK_SECRET_SCAN_BEFORE: added }]) {
    const result = secretCommand(repo.root, extra);
    assert.equal(result.status, 1, JSON.stringify(extra));
    assert.equal(result.stderr.trim(), historyFinding);
    assert.equal(result.stdout, "");
  }
  // Still the same missing-base diagnostic as before.
  const absent = secretCommand(repo.root, { BARK_BASE_REF: "refs/remotes/origin/absent", BARK_SECRET_SCAN_EVENT: "pull_request" });
  assert.equal(absent.status, 1);
  assert.equal(absent.stderr, "secret-scan: base ref refs/remotes/origin/absent not found: run git fetch origin main or set BARK_BASE_REF\n");
});

test("history range resolution: base mode, root reads and Git failures", () => {
  const commit = "a".repeat(40);
  const ok = (stdout) => ({ status: 0, stdout });
  assert.deepEqual(resolveHistoryRange({ BARK_SECRET_SCAN_EVENT: "pull_request", BARK_SECRET_SCAN_BEFORE: "b".repeat(40) },
    () => ok(commit + "\n")), { mode: "base", name: "origin/main", commit });
  const commands = [];
  const entries = historyEntries((args) => {
    commands.push(args);
    return Buffer.alloc(0);
  }, { mode: "root", name: "origin/main", commit: null });
  assert.deepEqual(entries, []);
  assert.deepEqual(commands, [["log", "--format=", "--raw", "-z", "--no-abbrev", "--no-renames", "-m", "--root", "HEAD", "--"]]);
  // A Git error is not "not an ancestor" or "no merge base": it fails the read.
  const failing = (program, args) => {
    if (args[0] !== "rev-parse") return { status: 128, stdout: "" };
    const name = args.at(-1).replace("^{commit}", "");
    return ok((/^[0-9a-f]{40}$/.test(name) ? name : commit) + "\n");
  };
  for (const before of ["b".repeat(40), "0".repeat(40)]) {
    assert.throws(() => resolveHistoryRange({ BARK_SECRET_SCAN_EVENT: "push", BARK_SECRET_SCAN_BEFORE: before }, failing),
      /Git repository read failed/);
  }
  assert.throws(() => resolveHistoryRange({ BARK_SECRET_SCAN_EVENT: "push" }, () => ({ status: 1 })),
    { constructor: HistoryRangeError, message: "push range unresolved: HEAD is not a commit" });
});

// gate-forbidden-pin-lines (import-04b F3): an edited register file keeps only
// the marker lines it already had at the pin out of scope, counted by kind and
// line digest. Everything else in it fails as before. Synthetic files only.
test("combined tree: an edited retained BLOOM file fails only on marker lines it did not have at the pin", (t) => {
  const marker = "raydium-" + "sdk-V2";
  const brief = "docs/BRIEF.synthetic.md", copy = "docs/COPY.synthetic.md", marked = "docs/" + marker + ".synthetic.md";
  const lines = ["# Synthetic brief", "| folder | " + marker + " | licence |", "Plain text.", "See " + marker + " at the pinned commit.", ""];
  const before = Buffer.from(lines.join("\n"));
  const named = Buffer.from("Copied from the upstream repository.\n");
  const { readGit, pins: [pin] } = movedPinRepository(t, [
    [["BRIEF.synthetic.md", before], [marker + ".synthetic.md", named]],
    [["BRIEF.synthetic.md", before], [marker + ".synthetic.md", named]],
    [["BRIEF.synthetic.md", before], [marker + ".synthetic.md", named]],
  ]);
  const owned = bloomOwnedTree(readGit, pin);
  assert.deepEqual([...owned.keys()].sort(), [brief, marked].sort());
  const listed = new Set([retainedKey(brief, blobOf(before), 2), retainedKey(marked, blobOf(named), 1)]);
  // The marker gate's per-file step (main() in forbidden-source-check.mjs).
  const gate = (path, text, scope = owned, git = readGit) => {
    const bytes = Buffer.from(text);
    return scopeFindings(path, bytes, scanSource(path, text), scope, { readGit: git, retained: listed }).open
      .map(({ line, kind }) => path + ":" + line + " [" + kind + "]");
  };
  const edit = (change) => { const copyOf = [...lines]; change(copyOf); return copyOf.join("\n"); };
  // Unchanged: the whole file is out of scope, as before.
  assert.deepEqual(scopeFindings(brief, before, scanSource(brief, before.toString()), owned, { readGit, retained: listed }), { open: [], whole: true });
  // The pinned marker lines, read from the object store at the pin.
  assert.deepEqual([...pinnedMarkerLines(brief, owned, new Set(), readGit, listed).values()], [1, 1]);
  // (a) An appended clean line passes, and so do old lines on new line numbers.
  assert.deepEqual(gate(brief, edit((l) => l.splice(4, 0, "A new paragraph with no marker in it."))), []);
  assert.deepEqual(gate(brief, edit((l) => l.splice(1, 0, "Inserted above.", "And again."))), []);
  // (b) An appended marker line fails.
  assert.deepEqual(gate(brief, edit((l) => l.splice(4, 0, "A new note that names " + marker + " again."))), [brief + ":5 [raydium-sdk]"]);
  // (c) An old marker line duplicated: the copy beyond the pinned count fails.
  assert.deepEqual(gate(brief, edit((l) => l.splice(4, 0, l[1]))), [brief + ":5 [raydium-sdk]"]);
  // (d) An old marker line edited fails.
  assert.deepEqual(gate(brief, edit((l) => { l[3] = "See " + marker + " at another commit."; })), [brief + ":4 [raydium-sdk]"]);
  // (e) The same text at a new path is not BLOOM-owned: every line fails.
  const moved = edit((l) => l.splice(4, 0, "Moved."));
  assert.deepEqual(gate(copy, moved), [copy + ":2 [raydium-sdk]", copy + ":4 [raydium-sdk]"]);
  assert.equal(pinnedMarkerLines(copy, owned, new Set(), readGit, listed).size, 0);
  // Path markers stay unsuppressible: an edited register file named after the source fails on its path.
  assert.deepEqual(gate(marked, named.toString() + "Edited.\n"), [marked + ":0 [raydium-sdk]"]);
  // (f) No pinned commit: empty set, everything applies (today's behaviour).
  const none = bloomOwnedTree(() => { throw new Error("Git repository read failed"); }, pin);
  assert.equal(none.size, 0);
  assert.equal(pinnedMarkerLines(brief, none, new Set(), readGit, listed).size, 0);
  assert.deepEqual(gate(brief, edit((l) => l.splice(4, 0, "Clean.")), none), [brief + ":2 [raydium-sdk]", brief + ":4 [raydium-sdk]"]);
  // The pinned blob must be a register file, must be readable and must hash to the pinned id.
  const unlisted = scopeFindings(brief, Buffer.from(moved), scanSource(brief, moved), owned, { readGit, retained: new Set() }).open;
  assert.equal(unlisted.length, 2);
  const unreadable = () => { throw new Error("Git repository read failed"); };
  assert.deepEqual(gate(brief, moved, owned, unreadable), [brief + ":2 [raydium-sdk]", brief + ":4 [raydium-sdk]"]);
  const forged = (args) => args[1] === "cat-file" && args[2] === "blob" ? Buffer.from(moved) : readGit(args);
  assert.deepEqual(gate(brief, moved, owned, forged), [brief + ":2 [raydium-sdk]", brief + ":4 [raydium-sdk]"]);
});

test("combined tree: pinned marker lines are counted per kind and line digest", () => {
  const finding = (kind, line, lineDigest) => ({ kind, line, digest: lineDigest });
  const pinned = new Map([["raydium-sdk\0" + "a".repeat(64), 1], ["meteora-program\0" + "b".repeat(64), 1]]);
  const found = [
    finding("raydium-sdk", 0, "a".repeat(64)),
    finding("raydium-sdk", 3, "a".repeat(64)),
    finding("raydium-sdk", 9, "a".repeat(64)),
    finding("raydium-sdk", 4, "b".repeat(64)),
    finding("meteora-program", 4, "b".repeat(64)),
  ];
  // The path finding, the second copy of an old line and an old digest under another kind stay in scope.
  assert.deepEqual(unpinnedFindings(found, pinned).map(({ line, kind }) => line + kind), ["0raydium-sdk", "9raydium-sdk", "4raydium-sdk"]);
  assert.deepEqual(unpinnedFindings(found, new Map()), found);
  assert.equal(pinned.get("raydium-sdk\0" + "a".repeat(64)), 1, "the pinned counts are not consumed");
});
import "./forbidden-source-check.synthetic.test.mjs";
