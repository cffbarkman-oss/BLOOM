// synthetic: true. No key file is created or read: the "key" is a text canary and every CLI answer is a stand-in.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createPublicKey, verify } from "node:crypto";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { decodeBase58, encodeBase58 } from "@bark/solana";
import { OwnerDecisionPending as reexported } from "../src/decisions.js";
import { OwnerDecisionPending } from "../src/errors.js";
import { generateTestSigner } from "../src/keys.js";

const REFUSED = "Devnet signer refused";
const UNAVAILABLE = "Signer unavailable";
const approved = "FFJ3H7Dc1ardw88RuG9ErhQtBN5xvNmqJFuFYhjKRHpv"; // the public address pinned in keys.ts
const systemProgram = encodeBase58(new Uint8Array(32)); // the one entry of the deny-list
const canary = "w25-06-synthetic-canary-not-a-key";
const repository = realpathSync(fileURLToPath(new URL("../../../../", import.meta.url)));
const keysModule = new URL("../src/keys.js", import.meta.url).href;
const user = process.getuid!();

// Every temporary directory this file makes comes from here. The last test checks that all are gone.
const created: string[] = [];
function scratch(t: TestContext): string {
  const at = realpathSync(mkdtempSync(join(tmpdir(), "bark-keys-failclosed-")));
  created.push(at);
  t.after(() => rmSync(at, { recursive: true, force: true }));
  return at;
}

type Entry = { kind: "file" | "directory"; uid: number; mode: number; realpath?: string };
type Entries = Record<string, Entry>;
type Reply = { status: number | null; stdout: string; failed?: boolean };
interface Case {
  path: string;
  /** BARK_DEVNET_KEYPAIR for this case: `path` when absent, unset when null. */
  setting?: string | null;
  /** Arguments after the path. */
  args?: string[];
  /** Simulated file system entries. */
  entries?: Entries;
  /** The CLI's answer. Without one the named program really runs. */
  reply?: Reply;
  /** After loading, sign this text. */
  sign?: string;
}
interface Outcome {
  address?: string;
  refusal?: string;
  signing?: string;
  /** Each program the signer started, with its arguments. */
  started: string[][];
  /** Descriptors left open. */
  leaked: number;
  /** True when a refusal shows the path or the file's content. */
  disclosed: boolean;
}

// Runs in a child process, since a process reads its profile only once. It answers two file system lookups itself for
// the listed entries and for everything under /opt/bark, so an installed CLI changes nothing. It records each
// spawn. The module under test is the built one, unmodified.
const harness = `
  import { syncBuiltinESMExports } from "node:module";
  import { inspect } from "node:util";
  import fs from "node:fs";
  import childProcess from "node:child_process";
  const { keysModule, entry, cases, canary } = JSON.parse(process.argv[1]);
  const { lstatSync, realpathSync } = fs;
  const { spawnSync } = childProcess;
  let entries = {}, reply, started = [];
  const simulated = path => {
    if (!Object.hasOwn(entries, path) && !String(path).startsWith("/opt/bark")) return undefined;
    if (!Object.hasOwn(entries, path)) throw Object.assign(new Error("ENOENT: " + path), { code: "ENOENT" });
    return entries[path];
  };
  fs.lstatSync = (path, ...rest) => {
    const found = simulated(path);
    if (!found) return lstatSync(path, ...rest);
    return { uid: found.uid, mode: found.mode, isFile: () => found.kind === "file", isDirectory: () => found.kind === "directory" };
  };
  fs.realpathSync = (path, ...rest) => {
    const found = simulated(path);
    return found ? found.realpath ?? path : realpathSync(path, ...rest);
  };
  childProcess.spawnSync = (program, args, options) => {
    started.push([program, ...args]);
    if (Object.keys(options.env).length !== 0) throw new Error("The CLI must get an empty environment");
    if (!reply) return spawnSync(program, args, options);
    return { status: reply.status, stdout: reply.stdout, ...(reply.failed ? { error: new Error(canary) } : {}) };
  };
  syncBuiltinESMExports();
  const keys = await import(keysModule);
  const open = () => fs.readdirSync("/proc/self/fd").length;
  const outcomes = cases.map(one => {
    entries = one.entries ?? {};
    reply = one.reply;
    started = [];
    const setting = one.setting === undefined ? one.path : one.setting;
    if (setting === null) delete process.env.BARK_DEVNET_KEYPAIR;
    else process.env.BARK_DEVNET_KEYPAIR = setting;
    const result = { started, disclosed: false };
    const refused = error => {
      // This script's own stack frames name the working directory, so they are left out.
      const text = inspect(error, { showHidden: true }).split("\\n").filter(line => !line.includes("[eval")).join("\\n");
      if (text.includes(canary) || one.path !== "" && text.includes(one.path) || "cause" in error) result.disclosed = true;
      return error.message;
    };
    const before = open();
    try {
      const signer = keys[entry](one.path, ...(one.args ?? []));
      result.address = signer.publicKey;
      if (one.sign !== undefined) {
        try { signer.signOffchainMessage(one.sign); result.signing = "signed"; } catch (error) { result.signing = refused(error); }
      }
      signer.close();
    } catch (error) { result.refusal = refused(error); }
    result.leaked = open() - before;
    return result;
  });
  process.stdout.write(JSON.stringify(outcomes));
`;

type EntryPoint = "loadDevnetSigner" | "loadPathSignerForTest";
/** The outcome of each case in one child process, started in directory `at` (which relative paths are relative to). */
function outcomes(profile: string, entry: EntryPoint, at: string, cases: readonly Case[]): Outcome[] {
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", harness,
    JSON.stringify({ keysModule, entry, cases, canary })],
  { cwd: at, env: { BARK_FRONTIER_PROFILE: profile }, encoding: "utf8", timeout: 30_000 });
  assert.equal(child.status, 0, child.stderr);
  assert.ok(!(child.stdout + child.stderr).includes(canary));
  const results = JSON.parse(child.stdout) as Outcome[];
  assert.equal(results.length, cases.length);
  return results;
}
function check(profile: string, entry: EntryPoint, at: string, table: Readonly<Record<string, readonly [Case, Partial<Outcome>]>>) {
  const names = Object.keys(table);
  const results = outcomes(profile, entry, at, names.map(name => table[name][0]));
  for (const [i, name] of names.entries())
    assert.deepEqual(results[i], { leaked: 0, disclosed: false, started: [], ...table[name][1] }, name);
}

// The fixed install path as docs/frontier/devnet-signer.md installs it, root-owned from top to bottom.
const cli = "/opt/bark/solana/bin";
const keygen = cli + "/solana-keygen";
const solana = cli + "/solana";
const directories = ["/", "/opt", "/opt/bark", "/opt/bark/solana", cli];
function installed(change: Readonly<Record<string, Partial<Entry> | null>> = {}): Entries {
  const entries: Entries = {};
  for (const at of directories) entries[at] = { kind: "directory", uid: 0, mode: 0o40755 };
  for (const at of [keygen, solana]) entries[at] = { kind: "file", uid: 0, mode: 0o100755 };
  for (const [at, edit] of Object.entries(change)) {
    assert.ok(Object.hasOwn(entries, at), at);
    if (edit === null) delete entries[at];
    else Object.assign(entries[at], edit);
  }
  return entries;
}
const prints = (stdout: string): Reply => ({ status: 0, stdout: stdout + "\n" });
const asked = (program = keygen) => [program, "pubkey", "/proc/self/fd/3"];

// Key paths that no entry point may open, each next to a file that would load. `at` holds the files.
function keyPaths(at: string): Record<string, Case> {
  const key = join(at, "canary");
  mkdirSync(join(at, "held"), { mode: 0o700 });
  for (const file of [key, join(at, "held", "canary"), join(at, "twin")]) writeFileSync(file, canary, { mode: 0o600 });
  linkSync(join(at, "twin"), join(at, "twin-two"));
  symlinkSync(key, join(at, "link"));
  symlinkSync(join(at, "gone"), join(at, "dangling"));
  symlinkSync(join(at, "held"), join(at, "through"));
  symlinkSync(repository, join(at, "repository"));
  assert.equal(spawnSync("/usr/bin/mkfifo", [join(at, "pipe")]).status, 0);
  const tracked = join(repository, "package.json");
  assert.ok(existsSync(tracked));
  return {
    "missing file": { path: key + ".missing" },
    "missing directory": { path: join(at, "absent", "canary") },
    "empty path": { path: "" },
    // The child runs in `at`, so each relative path does name an existing file.
    "relative path": { path: "canary" },
    "relative path with a dot": { path: "./canary" },
    "relative path through the parent": { path: "../" + basename(at) + "/canary" },
    "symlink to the file": { path: join(at, "link") },
    "dangling symlink": { path: join(at, "dangling") },
    "symlinked directory on the way": { path: join(at, "through", "canary") },
    "dot-dot on the way": { path: at + "/held/../canary" },
    "doubled separator": { path: at + "//canary" },
    "directory": { path: at },
    "device": { path: "/dev/null" },
    "named pipe without a writer": { path: join(at, "pipe") }, // refused at once, never waited on
    "hard-linked file": { path: join(at, "twin") },
    "file in the repository": { path: tracked },
    "dot-dot into the repository": { path: at + "/" + relative(at, tracked) },
    "symlinked directory into the repository": { path: join(at, "repository", "package.json") },
    "variable names another file": { path: key, setting: join(at, "held", "canary") },
    "variable spells the path differently": { path: key, setting: at + "/./canary" },
    "variable is unset": { path: key, setting: null },
    "variable is empty": { path: key, setting: "" },
  };
}

test("OwnerDecisionPending is an Error that keeps its message unchanged", () => {
  assert.equal(reexported, OwnerDecisionPending);
  for (const message of ["Q03", "", "two\nlines", "Ägarbeslut väntar 🐕", "100% {} $& \\n"]) {
    const error = new OwnerDecisionPending(message);
    assert.ok(error instanceof Error);
    assert.ok(error instanceof OwnerDecisionPending);
    assert.equal(Object.getPrototypeOf(OwnerDecisionPending.prototype), Error.prototype);
    assert.equal(error.name, "OwnerDecisionPending");
    assert.equal(error.message, message);
    assert.equal(String(error), message === "" ? "OwnerDecisionPending" : "OwnerDecisionPending: " + message);
    assert.ok(error.stack?.includes(message));
    assert.equal("cause" in error, false);
  }
  const cause = new TypeError("synthetic");
  assert.equal(new OwnerDecisionPending("Q03", { cause }).cause, cause);
  assert.equal(new OwnerDecisionPending().message, "");
  // A plain error with that name and text is no substitute.
  const lookalike = Object.assign(new Error("Q03"), { name: "OwnerDecisionPending" });
  assert.equal(lookalike instanceof OwnerDecisionPending, false);
});

test("loadDevnetSigner opens the pinned wallet through the fixed CLI only", t => {
  const at = scratch(t);
  const path = join(at, "canary");
  writeFileSync(path, canary, { mode: 0o600 });
  const answer = { path, reply: prints(approved) };
  const loads = { address: approved, started: [asked()] };
  check("devnet", "loadDevnetSigner", at, {
    "root-owned install": [{ ...answer, entries: installed() }, loads],
    "install owned by this user": [{ ...answer, entries: installed({ [keygen]: { uid: user }, [cli]: { uid: user } }) }, loads],
    "sticky directory above the CLI directory": [{ ...answer, entries: installed({ "/opt": { mode: 0o41777 } }) }, loads],
    // Extra arguments select nothing: not a directory and not another address.
    "ignored overrides": [{ ...answer, args: [at, systemProgram], entries: installed() }, loads],
  });
  // The other profiles refuse before the path is looked at.
  for (const profile of ["test", "localnet"]) check(profile, "loadDevnetSigner", at,
    { [profile]: [{ ...answer, entries: installed() }, { refusal: "Devnet profile required" }] });
});

test("loadDevnetSigner never starts a missing or untrusted CLI", t => {
  const at = scratch(t);
  const path = join(at, "canary");
  writeFileSync(path, canary, { mode: 0o600 });
  const stranger = user + 1;
  const changes: Record<string, Parameters<typeof installed>[0]> = {
    "nothing installed": Object.fromEntries([...directories.slice(2), keygen, solana].map(name => [name, null])),
    "keygen missing": { [keygen]: null },
    "keygen is a directory": { [keygen]: { kind: "directory" } },
    "keygen is a symlink": { [keygen]: { realpath: "/opt/other/solana-keygen" } },
    "CLI directory is a file": { [cli]: { kind: "file" } },
    "sticky CLI directory": { [cli]: { mode: 0o41777 } },
    "sticky keygen": { [keygen]: { mode: 0o101777 } },
  };
  for (const name of [...directories, keygen]) {
    changes["another owner: " + name] = { [name]: { uid: stranger } };
    changes["group-writable: " + name] = { [name]: { mode: 0o775 } };
    changes["world-writable: " + name] = { [name]: { mode: 0o757 } };
  }
  // The stand-in answers with the approved address, so only the trust check can refuse.
  check("devnet", "loadDevnetSigner", at, Object.fromEntries(Object.entries(changes).map(([name, change]) =>
    [name, [{ path, reply: prints(approved), entries: installed(change) }, { refusal: UNAVAILABLE }]])));
  // `solana` has its own check at signing time. The key is confirmed again first, and then nothing else starts.
  for (const change of [null, { uid: stranger }, { mode: 0o775 }, { realpath: "/opt/other/solana" }, { kind: "directory" as const }])
    check("devnet", "loadDevnetSigner", at, { [JSON.stringify(change)]: [
      { path, reply: prints(approved), entries: installed({ [solana]: change }), sign: "synthetic" },
      { address: approved, signing: UNAVAILABLE, started: [asked(), asked()] }] });
});

test("loadDevnetSigner refuses every key path that is not one plain file", t => {
  const at = scratch(t);
  const paths = Object.entries(keyPaths(at));
  // The CLI is trusted and would answer with the approved address. Only the path decides the outcome.
  const table = paths.map(([name, one]) =>
    [name, [{ ...one, reply: prints(approved), entries: installed() }, { refusal: REFUSED }]] as const);
  check("devnet", "loadDevnetSigner", at, Object.fromEntries(table));
  // A bad path is named as such even where no CLI is installed.
  check("devnet", "loadDevnetSigner", at, Object.fromEntries(paths.map(([name, one]) => [name, [one, { refusal: REFUSED }]])));
});

test("loadDevnetSigner refuses another address and a CLI without an answer", t => {
  const at = scratch(t);
  const path = join(at, "canary");
  writeFileSync(path, canary, { mode: 0o600 });
  const answers = (table: Record<string, Reply>, refusal: string) => check("devnet", "loadDevnetSigner", at,
    Object.fromEntries(Object.entries(table).map(([name, reply]) =>
      [name, [{ path, reply, entries: installed() }, { refusal, started: [asked()] }]])));
  answers({
    "another wallet": prints(generateTestSigner().publicKey),
    "deny-listed address": prints(systemProgram),
    "last character changed": prints(approved.slice(0, -1) + "w"),
    "other letter case": prints(approved.toLowerCase()),
    "cut short": prints(approved.slice(0, -1)),
    "two lines": prints(approved + "\n" + approved),
    "text around the address": prints("pubkey: " + approved),
    "nothing printed": prints(""),
  }, REFUSED);
  answers({
    "exit status 1": { status: 1, stdout: approved },
    "ended by a signal": { status: null, stdout: approved },
    "timed out or not startable": { status: 0, stdout: approved, failed: true },
  }, UNAVAILABLE);
});

test("loadPathSignerForTest refuses relative, symlinked and escaping paths and a wrong address", t => {
  const at = scratch(t);
  const paths = keyPaths(at);
  const path = join(at, "canary");
  const standIn = generateTestSigner().publicKey;
  // Real programs in real directories. Only what lies above the temporary directory is simulated as
  // root-owned, so the result does not depend on where the host keeps its temporary files.
  const entries: Entries = {};
  for (let up = dirname(at); ; up = dirname(up)) {
    entries[up] = { kind: "directory", uid: 0, mode: 0o40755 };
    if (up === dirname(up)) break;
  }
  const program = (directory: string, output: string) => {
    mkdirSync(join(at, directory), { mode: 0o700 });
    writeFileSync(join(at, directory, "solana-keygen"), `#!/bin/sh\necho '${output}'\n`, { mode: 0o700 });
  };
  program("bin", standIn);
  program("away", standIn);
  program("empty", "");
  program("denied", systemProgram);
  for (const name of ["escape", "dangling-program"]) mkdirSync(join(at, name), { mode: 0o700 });
  symlinkSync(join(at, "bin"), join(at, "linked"));
  symlinkSync("../away/solana-keygen", join(at, "escape", "solana-keygen"));
  symlinkSync("../away/gone", join(at, "dangling-program", "solana-keygen"));

  const bin = join(at, "bin");
  const from = (directory: string, pin = standIn): Case => ({ path, args: [directory, pin], entries });
  const ran = (directory: string) => [asked(join(at, directory, "solana-keygen"))];
  check("test", "loadPathSignerForTest", at, {
    "the approved stand-in": [from(bin), { address: standIn, started: ran("bin") }],
    // `away` itself is a good directory. The two escapes below fail only for how they reach it.
    "the directory next to it": [from(join(at, "away")), { address: standIn, started: ran("away") }],
    "dot-dot out of the directory": [from(bin + "/../away"), { refusal: UNAVAILABLE }],
    "program linked out of the directory": [from(join(at, "escape")), { refusal: UNAVAILABLE }],
    "dangling program": [from(join(at, "dangling-program")), { refusal: UNAVAILABLE }],
    "symlinked directory": [from(join(at, "linked")), { refusal: UNAVAILABLE }],
    "relative directory": [from("bin"), { refusal: UNAVAILABLE }],
    "relative directory with a dot": [from("./bin"), { refusal: UNAVAILABLE }],
    "empty directory name": [from(""), { refusal: UNAVAILABLE }],
    "missing directory": [from(join(at, "absent")), { refusal: UNAVAILABLE }],
    "another approved address": [from(bin, generateTestSigner().publicKey), { refusal: REFUSED, started: ran("bin") }],
    "the default approved address": [{ path, args: [bin], entries }, { refusal: REFUSED, started: ran("bin") }],
    // An equal answer is not enough: it must be an address, and not a deny-listed one.
    "empty answer, empty pin": [from(join(at, "empty"), ""), { refusal: REFUSED, started: ran("empty") }],
    "deny-listed answer and pin": [from(join(at, "denied"), systemProgram), { refusal: REFUSED, started: ran("denied") }],
    ...Object.fromEntries(Object.entries(paths).map(([name, one]) =>
      [name, [{ ...from(bin), ...one }, { refusal: REFUSED }] as const])),
  });
  for (const profile of ["devnet", "localnet"])
    check(profile, "loadPathSignerForTest", at, { [profile]: [from(bin), { refusal: "Test profile required" }] });
});

test("generateTestSigner makes a valid Ed25519 pair and writes nothing", t => {
  const at = scratch(t);
  // Node's permission model denies this child every file write and every child process.
  const script = `import { generateTestSigner } from ${JSON.stringify(keysModule)};
    import { writeFileSync } from "node:fs";
    let denied; try { writeFileSync("probe", ""); } catch (error) { denied = error.code; }
    const pair = generateTestSigner();
    process.stdout.write(JSON.stringify({ denied, signer: pair, signature: pair.sign(Buffer.from("synthetic")).toString("hex") }));`;
  const child = spawnSync(process.execPath, ["--permission", "--allow-fs-read=*", "--input-type=module", "-e", script],
    { cwd: at, env: { BARK_FRONTIER_PROFILE: "test", TMPDIR: at, HOME: at }, encoding: "utf8", timeout: 30_000 });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(readdirSync(at), []);
  const { denied, signer, signature } = JSON.parse(child.stdout);
  assert.equal(denied, "ERR_ACCESS_DENIED");
  assert.deepEqual(Object.keys(signer), ["publicKey"]);
  const raw = decodeBase58(signer.publicKey);
  assert.equal(raw.length, 32);
  // SPKI prefix for Ed25519 (RFC 8410), so the address is checked without the JWK form keys.ts uses.
  const spki = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), raw]);
  const address = createPublicKey({ key: spki, format: "der", type: "spki" });
  assert.equal(address.asymmetricKeyType, "ed25519");
  const proof = Buffer.from(signature, "hex");
  assert.equal(proof.length, 64);
  assert.equal(verify(null, Buffer.from("synthetic"), address, proof), true);
  assert.equal(verify(null, Buffer.from("synthetid"), address, proof), false);
  assert.notEqual(signer.publicKey, generateTestSigner().publicKey);
});

test("every temporary directory made here is removed", async t => {
  await t.test("a directory with content exists while its test runs", inner => {
    const at = scratch(inner);
    writeFileSync(join(at, "file"), canary);
    assert.ok(existsSync(at));
  });
  assert.ok(created.length > 0);
  assert.deepEqual(created.filter(at => existsSync(at)), []);
});
