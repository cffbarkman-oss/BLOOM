// Offline tests for the pinned Meteora IDL check. Every archive and IDL here is
// synthetic. Only the test titled "retained excerpts" reads packages/bags/idl.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import * as verifier from "./verify-meteora-idls.mjs";

const { checkExcerpt, readPinnedIdl, releases, typeClosure, verifyRelease } = verifier;
const script = fileURLToPath(new URL("./verify-meteora-idls.mjs", import.meta.url));

const ref = name => ({ defined: { name } });
const struct = (name, ...types) => ({
  name, type: { kind: "struct", fields: types.map((type, i) => ({ name: "field_" + i, type })) },
});
const closure = (types, roots) => typeClosure({ types }, roots).map(def => def.name);

/** A small IDL with a reference cycle (Pool, Tick), nested containers and an enum. Nothing uses the last type. */
const syntheticIdl = () => ({
  address: "SyntheticProgram",
  metadata: { name: "synthetic_amm", version: "0.0.1", spec: "0.1.0" },
  instructions: [
    {
      name: "create_pool", docs: ["Synthetic."], discriminator: [1, 2, 3, 4, 5, 6, 7, 8],
      accounts: [
        { name: "creator", writable: true, signer: true },
        { name: "pool", writable: true, pda: { seeds: [] }, relations: ["creator"] },
        { name: "token_program", address: "SyntheticToken" },
        { name: "referral", docs: ["May be absent."], optional: true },
      ],
      args: [{ name: "params", type: ref("PoolParams") }, { name: "point", type: { option: "u64" } }],
    },
    { name: "swap", discriminator: [8, 7, 6, 5, 4, 3, 2, 1], accounts: [], args: [] },
  ],
  accounts: [
    { name: "Pool", discriminator: [9, 9, 9, 9, 9, 9, 9, 9] },
    { name: "Other", discriminator: [7, 7, 7, 7, 7, 7, 7, 7] },
  ],
  types: [
    { ...struct("Pool", "pubkey", { array: [ref("Tick"), 2] }), serialization: "bytemuck", repr: { kind: "c" } },
    struct("Tick", "u128", { option: ref("Pool") }),
    struct("PoolParams", { vec: ref("FeeMode") }, "bool"),
    { name: "FeeMode", docs: ["Synthetic."], type: { kind: "enum", variants: [{ name: "Flat" }, { name: "Tiered", fields: [ref("Tier")] }] } },
    struct("Tier", "u16"),
    struct("Unreachable", "u8"),
  ],
});

const pick = (full, ...names) => names.map(name => full.types.find(def => def.name === name));
const accountExcerpt = full => ({
  address: full.address, metadata: full.metadata, accounts: [full.accounts[0]], types: pick(full, "Tick", "Pool"),
});
const instructionExcerpt = full => ({
  address: full.address, metadata: full.metadata,
  instructions: [{
    name: "create_pool", discriminator: [1, 2, 3, 4, 5, 6, 7, 8],
    accounts: [
      { name: "creator" }, { name: "pool" }, { name: "token_program", address: "SyntheticToken" },
      { name: "referral", optional: true },
    ],
    args: full.instructions[0].args,
  }],
  types: pick(full, "PoolParams", "Tier", "FeeMode"),
});

/**
 * Write a synthetic archive and its excerpts to a new directory. The pins come
 * from the written bytes, so each option breaks one check only.
 */
function fixture(t, {
  full = syntheticIdl(), idlText = JSON.stringify(full), manifest = {}, licence = "Synthetic licence\n",
  map = {}, mapText, excerpts = {}, omit = [],
} = {}) {
  const directory = mkdtempSync(join(tmpdir(), "bark-meteora-idls-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const release = {
    name: "@synthetic/sdk", version: "1.0.0", filename: "synthetic-sdk.tgz",
    map: "package/dist/index.map", source: "../src/idl/synthetic",
    sourceHash: createHash("sha256").update(idlText).digest("hex"),
    accounts: ["pool-excerpt", "Pool"], instructions: ["create-excerpt", ["create_pool"]],
  };
  const members = {
    "package.json": JSON.stringify({ name: release.name, version: release.version, license: "MIT", ...manifest }),
    LICENSE: licence,
    "dist/index.map": mapText ?? JSON.stringify({
      sources: ["../src/other", release.source], sourcesContent: ["decoy", idlText], ...map,
    }),
  };
  mkdirSync(join(directory, "package/dist"), { recursive: true });
  for (const [name, text] of Object.entries(members)) {
    if (!omit.includes(name)) writeFileSync(join(directory, "package", name), text);
  }
  const archive = join(directory, release.filename);
  execFileSync("tar", ["-czf", archive, "-C", directory, "package"]);
  release.integrity = createHash("sha512").update(readFileSync(archive)).digest("base64");

  const retained = join(directory, "retained");
  mkdirSync(retained);
  const files = {
    LICENSE: "Synthetic licence\n",
    "pool-excerpt": JSON.stringify(accountExcerpt(full)),
    "create-excerpt": JSON.stringify(instructionExcerpt(full)),
    ...excerpts,
  };
  for (const [name, text] of Object.entries(files)) writeFileSync(join(retained, name), text);
  return { directory, archive, release, full, read: name => readFileSync(join(retained, name)) };
}

/** Capture the success lines, so a test can prove that refused input printed none. */
const captureLog = t => {
  const lines = [];
  t.mock.method(console, "log", line => { lines.push(line); });
  return lines;
};

test("exports the pure helpers next to the pinned releases", () => {
  for (const name of ["typeClosure", "checkExcerpt", "readPinnedIdl", "verifyRelease"]) {
    assert.equal(typeof verifier[name], "function", name);
  }
  assert.deepEqual(releases.map(release => release.name + "@" + release.version),
    ["@meteora-ag/cp-amm-sdk@1.5.1", "@meteora-ag/dynamic-bonding-curve-sdk@2.0.1"]);
});

test("type closure follows every container and leaves unreachable types out", () => {
  const full = syntheticIdl();
  assert.deepEqual(typeClosure(full, ["PoolParams"]), pick(full, "FeeMode", "PoolParams", "Tier"));
  assert.deepEqual(typeClosure(full, [full.instructions[0].args]), pick(full, "FeeMode", "PoolParams", "Tier"));
  assert.deepEqual(typeClosure(full, [{ vec: { option: { array: [ref("Tier"), 0] } } }]), pick(full, "Tier"));
  assert.deepEqual(typeClosure(full, [[{ name: "amount", docs: [], type: "u64" }]]), []);
  assert.deepEqual(typeClosure(full, []), []);
});

test("type closure reads named and tuple enum fields", () => {
  const variants = [{ name: "Unit" }, { name: "Tuple", fields: ["u8", ref("B")] }, { name: "Named", fields: [{ name: "c", type: ref("C") }] }];
  const types = [{ name: "A", type: { kind: "enum", variants } }, struct("B", "u8"), struct("C", "u8")];
  assert.deepEqual(closure(types, ["A"]), ["A", "B", "C"]);
});

test("cyclic type definitions end with each definition listed once", () => {
  assert.deepEqual(closure([struct("Self", { option: ref("Self") })], ["Self"]), ["Self"]);
  const ring = [struct("A", ref("B"), ref("C")), struct("B", ref("C"), ref("A")), struct("C", { vec: ref("A") }, ref("C"))];
  for (const root of ["A", "B", "C"]) assert.deepEqual(closure(ring, [root, root]), ["A", "B", "C"]);
});

test("a long reference chain that closes on itself does not overflow the stack", () => {
  const size = 4_000;
  const label = i => "T" + String(i).padStart(4, "0");
  const chain = Array.from({ length: size }, (_, i) => struct(label(i), ref(label((i + 1) % size))));
  assert.deepEqual(closure(chain, [label(0)]), chain.map(def => def.name));
});

test("a missing or repeated definition is refused at any distance from the root", () => {
  assert.throws(() => closure([], ["Gone"]), /type "Gone": expected one definition, found 0/);
  assert.throws(() => closure([struct("A", ref("B")), struct("B", { option: { vec: ref("Gone") } })], ["A"]),
    /type "Gone": expected one definition, found 0/);
  assert.throws(() => closure([struct("A", ref("B")), struct("B", "u8"), struct("B", "u64")], ["A"]),
    /type "B": expected one definition, found 2/);
  assert.throws(() => typeClosure({}, ["A"]), /type list: expected a list/);
  // Inherited object keys are not definitions.
  assert.throws(() => closure([struct("A", ref("constructor"))], ["A"]), /type "constructor": .* found 0/);
});

test("an unresolved or unknown type expression is refused instead of skipped", () => {
  const cases = [
    ["Missing", /type "A": unknown bare type "Missing"/],
    ["publicKey", /unknown bare type "publicKey"/],
    [{ generic: "T" }, /unsupported key "generic"/],
    [{ defined: "B" }, /expected an object/],
    [{ defined: { name: "B", generics: [] } }, /unsupported key "generics"/],
    [{ defined: { name: 7 } }, /a type reference needs a name/],
    [{ defined: { name: "B" }, option: "u8" }, /exactly one kind/],
    [{}, /exactly one kind/],
    [{ array: "u8" }, /expected a list/],
    [{ array: ["u8"] }, /fixed length/],
    [{ array: ["u8", -1] }, /fixed length/],
    [{ array: ["u8", 1.5] }, /fixed length/],
    [{ array: ["u8", { generic: "N" }] }, /fixed length/],
    [{ array: ["Missing", 2] }, /unknown bare type "Missing"/],
    [{ option: null }, /expected an object/],
    [["u8"], /expected an object/],
    [7, /expected an object/],
  ];
  for (const [type, expected] of cases) {
    assert.throws(() => closure([struct("A", type), struct("B", "u8")], ["A"]), expected, JSON.stringify(type));
  }
});

test("an unknown definition shape is refused instead of skipped", () => {
  const cases = [
    [{ name: "A" }, /missing key "type"/],
    [{ ...struct("A", "u8"), generics: [{ kind: "type", name: "T" }] }, /unsupported key "generics"/],
    [{ name: "A", type: null }, /unsupported definition kind/],
    [{ name: "A", type: { kind: "union", fields: [] } }, /unsupported definition kind/],
    [{ name: "A", type: { kind: "struct" } }, /missing key "fields"/],
    [{ name: "A", type: { kind: "struct", fields: null } }, /expected a list/],
    [{ name: "A", type: { kind: "struct", fields: [], extra: ref("Gone") } }, /unsupported key "extra"/],
    [{ name: "A", type: { kind: "struct", fields: [{ name: "x" }] } }, /missing key "type"/],
    [{ name: "A", type: { kind: "struct", fields: [{ name: "x", type: "u8", alias: ref("Gone") }] } }, /unsupported key "alias"/],
    [{ name: "A", type: { kind: "enum" } }, /missing key "variants"/],
    [{ name: "A", type: { kind: "enum", variants: [{ name: "V", fields: null }] } }, /expected a list/],
    [{ name: "A", type: { kind: "enum", variants: [{ name: "V", type: ref("Gone") }] } }, /unsupported key "type"/],
  ];
  for (const [def, expected] of cases) assert.throws(() => closure([def], ["A"]), expected, JSON.stringify(def));
  for (const root of [undefined, null, 7]) assert.throws(() => closure([], [root]), /root: expected an object/);
  assert.throws(() => closure([], "A"), /roots: expected a list/);
});

test("type nesting is bounded, so a self-containing object is refused", () => {
  const nest = depth => depth === 0 ? "u8" : { option: nest(depth - 1) };
  assert.deepEqual(closure([struct("A", nest(32))], ["A"]), ["A"]);
  assert.throws(() => closure([struct("A", nest(33))], ["A"]), /nested too deeply/);
  const loop = {};
  loop.vec = loop;
  assert.throws(() => closure([struct("A", loop)], ["A"]), /nested too deeply/);
});

test("a synthetic release verifies end to end, one line per file", t => {
  const { directory, release, full, read } = fixture(t);
  const lines = captureLog(t);
  assert.deepEqual(readPinnedIdl(directory, release, read), full);
  verifyRelease(directory, release, read);
  assert.deepEqual(lines, [
    "@synthetic/sdk@1.0.0: pinned archive, licence and full IDL hash verified",
    "pool-excerpt: complete selected layout matches the full MIT SDK IDL",
    "create-excerpt: complete selected layout matches the full MIT SDK IDL",
  ]);
});

test("any tampered account excerpt field is refused without a success line", t => {
  const { full, read } = fixture(t);
  const lines = captureLog(t);
  const selected = { accounts: [full.accounts[0]] };
  const compare = text => checkExcerpt(full, "pool-excerpt", selected, ["Pool"], () => Buffer.from(text));
  const differs = /pool-excerpt: excerpt differs from the full IDL/;
  const edits = {
    address: x => { x.address = "OtherProgram"; },
    metadata: x => { x.metadata.version = "0.0.2"; },
    "account name": x => { x.accounts[0].name = "Other"; },
    discriminator: x => { x.accounts[0].discriminator[7] = 8; },
    "extra account": x => { x.accounts.push(full.accounts[1]); },
    "extra key": x => { x.note = "synthetic"; },
    "missing key": x => { delete x.metadata; },
    "field type": x => { x.types[0].type.fields[0].type = "u64"; },
    "field name": x => { x.types[0].type.fields[0].name = "renamed"; },
    "field order": x => { x.types[1].type.fields.reverse(); },
    "array length": x => { x.types[1].type.fields[1].type.array[1] = 3; },
    representation: x => { delete x.types[1].repr; },
    "missing type": x => { x.types.pop(); },
    "extra type": x => { x.types.push(full.types.at(-1)); },
    "repeated type": x => { x.types.push(x.types[0]); },
  };
  for (const [name, edit] of Object.entries(edits)) {
    const excerpt = JSON.parse(read("pool-excerpt"));
    edit(excerpt);
    assert.throws(() => compare(JSON.stringify(excerpt)), differs, name);
  }
  for (const text of ["", "{", "\ufeff{}"]) assert.throws(() => compare(text), /pool-excerpt: invalid JSON/);
  for (const text of ["null", "{}", '{"types":{}}']) assert.throws(() => compare(text), /pool-excerpt types: expected a list/);
  assert.deepEqual(lines, []);
  compare(read("pool-excerpt"));
  assert.equal(lines.length, 1);
});

test("any tampered instruction excerpt field is refused by the release check", t => {
  const edits = {
    name: ix => { ix.name = "swap"; },
    discriminator: ix => { ix.discriminator.reverse(); },
    "role order": ix => { ix.accounts.reverse(); },
    "role name": ix => { ix.accounts[1].name = "vault"; },
    "missing role": ix => { ix.accounts.pop(); },
    "fixed address": ix => { ix.accounts[2].address = "OtherToken"; },
    "dropped optional flag": ix => { delete ix.accounts[3].optional; },
    "retained signer flag": ix => { ix.accounts[0].signer = true; },
    "argument type": ix => { ix.args[1].type = { option: "u32" }; },
    "missing argument": ix => { ix.args.pop(); },
  };
  const { directory, release, full, read } = fixture(t);
  const lines = captureLog(t);
  for (const [name, edit] of Object.entries(edits)) {
    const excerpt = JSON.parse(JSON.stringify(instructionExcerpt(full)));
    edit(excerpt.instructions[0]);
    const tampered = file => file === "create-excerpt" ? Buffer.from(JSON.stringify(excerpt)) : read(file);
    assert.throws(() => verifyRelease(directory, release, tampered), /create-excerpt: excerpt differs from the full IDL/, name);
  }
  assert.equal(lines.filter(line => line.startsWith("create-excerpt")).length, 0);
});

test("an account key that the excerpt would drop unseen is refused", t => {
  const cases = [
    [account => { account.accounts = [{ name: "a" }, { name: "b" }]; }, /unsupported key "accounts"/],
    [account => { account.isOptional = true; }, /unsupported key "isOptional"/],
    [account => { delete account.name; }, /missing key "name"/],
  ];
  for (const [edit, expected] of cases) {
    const full = syntheticIdl();
    edit(full.instructions[0].accounts[1]);
    const { directory, release, read } = fixture(t, { full });
    captureLog(t);
    assert.throws(() => verifyRelease(directory, release, read), expected);
    t.mock.restoreAll();
  }
});

test("a selected item that is absent, repeated or incomplete is refused", t => {
  const cases = [
    [full => { full.accounts.shift(); }, /account "Pool": expected one definition, found 0/],
    [full => { full.accounts.push(full.accounts[0]); }, /account "Pool": expected one definition, found 2/],
    [full => { full.instructions[0].name = "other"; }, /instruction "create_pool": expected one definition, found 0/],
    [full => { full.instructions[1].name = "create_pool"; }, /instruction "create_pool": expected one definition, found 2/],
    [full => { delete full.instructions[0].discriminator; }, /missing key "discriminator"/],
    [full => { full.instructions[0].returns = ref("Pool"); }, /unsupported key "returns"/],
  ];
  for (const [edit, expected] of cases) {
    const full = syntheticIdl();
    const excerpts = {
      "pool-excerpt": JSON.stringify(accountExcerpt(full)), "create-excerpt": JSON.stringify(instructionExcerpt(full)),
    };
    edit(full);
    const { directory, release, read } = fixture(t, { full, excerpts });
    captureLog(t);
    assert.throws(() => verifyRelease(directory, release, read), expected);
    t.mock.restoreAll();
  }
});

test("a changed archive byte is refused before anything is unpacked", t => {
  const { directory, archive, release, read } = fixture(t);
  const lines = captureLog(t);
  const mismatch = /synthetic-sdk\.tgz: SHA-512 integrity mismatch/;
  const bytes = readFileSync(archive);
  bytes[bytes.length - 1] ^= 1;
  writeFileSync(archive, bytes);
  assert.throws(() => verifyRelease(directory, release, read), mismatch);
  // Not an archive at all: the digest check still answers first.
  writeFileSync(archive, "not an archive");
  assert.throws(() => readPinnedIdl(directory, release, read), mismatch);
  assert.throws(() => readPinnedIdl(directory, { ...release, integrity: undefined }, read), mismatch);
  rmSync(archive);
  assert.throws(() => readPinnedIdl(directory, release, read), { code: "ENOENT" });
  assert.deepEqual(lines, []);
});

test("a repacked archive with another IDL fails the IDL digest", t => {
  const { directory, release, read } = fixture(t);
  assert.throws(() => readPinnedIdl(directory, { ...release, sourceHash: "0".repeat(64) }, read), /synthetic: SHA-256 mismatch/);
  const { sourceHash } = release;
  const full = syntheticIdl();
  full.types[4].type.fields[0].type = "u32";
  const repacked = fixture(t, { full });
  assert.throws(() => readPinnedIdl(repacked.directory, { ...repacked.release, sourceHash }, repacked.read), /SHA-256 mismatch/);
});

test("wrong archive contents are refused even when the archive digest matches", t => {
  const source = "../src/idl/synthetic";
  const cases = [
    [{ manifest: { name: "@synthetic/other" } }, /package name mismatch/],
    [{ manifest: { version: "1.0.1" } }, /package version mismatch/],
    [{ manifest: { license: "GPL-3.0" } }, /package licence is not MIT/],
    [{ licence: "Another licence\n" }, /LICENSE differs from the retained notice/],
    [{ mapText: "{" }, /index\.map: invalid JSON/],
    [{ map: { sources: undefined } }, /index\.map sources: expected a list/],
    [{ map: { sources: ["../src/other"] } }, /expected one source, found 0/],
    [{ map: { sources: [source, source] } }, /expected one source, found 2/],
    [{ map: { sourcesContent: undefined } }, /source map holds no content/],
    [{ map: { sourcesContent: ["decoy", null] } }, /source map holds no content/],
    [{ idlText: "{\"types\":[" }, /synthetic: invalid JSON/],
    [{ omit: ["package.json"] }, /Command failed: tar/],
    [{ omit: ["LICENSE"] }, /Command failed: tar/],
    [{ omit: ["dist/index.map"] }, /Command failed: tar/],
  ];
  for (const [options, expected] of cases) {
    const { directory, release, read } = fixture(t, options);
    assert.throws(() => readPinnedIdl(directory, release, read), expected, JSON.stringify(options));
  }
});

test("retained excerpts are transitively closed and carry no unused type", t => {
  const lines = captureLog(t);
  for (const { accounts: [accountFile, accountName], instructions: [instructionFile, names] } of releases) {
    const load = file => JSON.parse(readFileSync(new URL("../packages/bags/idl/" + file, import.meta.url)));
    const account = load(accountFile);
    assert.deepEqual(account.accounts.map(item => item.name), [accountName]);
    checkExcerpt(account, accountFile, { accounts: account.accounts }, [accountName]);
    const { instructions, ...rest } = load(instructionFile);
    assert.deepEqual(instructions.map(ix => ix.name), names);
    checkExcerpt(rest, instructionFile, { instructions }, instructions.map(ix => ix.args));
  }
  assert.equal(lines.length, 4);
});

test("the command line keeps its usage message, exit codes and pins", t => {
  const { directory } = fixture(t);
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
  for (const args of [[], [directory, "extra"]]) {
    const { status, stdout, stderr } = run(...args);
    assert.deepEqual([status, stdout, stderr],
      [2, "", "Usage: node scripts/verify-meteora-idls.mjs <local tarball directory>\n"]);
  }
  const missing = run(directory);
  assert.deepEqual([missing.status, missing.stdout], [1, ""]);
  assert.match(missing.stderr, /ENOENT/);
  writeFileSync(join(directory, releases[0].filename), "synthetic bytes");
  const tampered = run(directory);
  assert.deepEqual([tampered.status, tampered.stdout], [1, ""]);
  assert.match(tampered.stderr, /meteora-ag-cp-amm-sdk-1\.5\.1\.tgz: SHA-512 integrity mismatch/);
});
