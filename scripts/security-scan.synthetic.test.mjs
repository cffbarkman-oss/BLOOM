import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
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

function secretCommand(root) {
  // Ignore any inherited Git directory/index configuration: the child reads
  // only the temporary repository. Optional Git filesystem updates are off.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  const result = spawnSync(process.execPath, [fileURLToPath(new URL("./secret-scan.mjs", import.meta.url)), "--check"], {
    cwd: root, encoding: "utf8",
    env: { ...env, BARK_BASE_REF: "origin/main", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: devNull, GIT_OPTIONAL_LOCKS: "0" },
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
