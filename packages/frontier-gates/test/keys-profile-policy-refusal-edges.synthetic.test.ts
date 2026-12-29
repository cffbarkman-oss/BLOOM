// synthetic: true. Refusal edges of the test signer and the gate dry run.
// Each key below is the hash of a public label. It controls nothing and lives in a temporary directory only.
// keys.ts never parses a key file. It passes the open descriptor to `solana-keygen` and judges the answer.
// The stand-in program here reads that descriptor. So the real content decides each outcome.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, createPrivateKey, createPublicKey, verify } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { decodeBase58, encodeBase58 } from "@bark/solana";
import { summarizeGateProfilePolicy, type GateProfilePolicyInput } from "../src/profile-policy-audit.js";

const REFUSED = "Devnet signer refused";
const UNAVAILABLE = "Signer unavailable";
const keysModule = new URL("../src/keys.js", import.meta.url);
const auditModule = new URL("../src/profile-policy-audit.js", import.meta.url).href;
const solanaModule = import.meta.resolve("@bark/solana");
const SYSTEM_PROGRAM = encodeBase58(new Uint8Array(32));
const PKCS8 = "302e020100300506032b657004220420"; // RFC 8410 prefix of a raw Ed25519 seed

function syntheticKey(label: string) {
  const seed = createHash("sha256").update("bark w31-09 synthetic key " + label).digest();
  const der = Buffer.concat([Buffer.from(PKCS8, "hex"), seed]);
  const publicKey = createPublicKey(createPrivateKey({ key: der, format: "der", type: "pkcs8" }));
  const raw = Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url");
  const bytes = [...seed, ...raw];
  return { bytes, text: JSON.stringify(bytes), address: encodeBase58(raw), publicKey };
}
const KEY = syntheticKey("approved");
const STRANGER = syntheticKey("stranger");

// A fresh directory for one test, removed in `finally`. The last test checks that all are gone.
const created: string[] = [];
function inScratch<T>(run: (at: string) => T): T {
  const at = realpathSync(mkdtempSync(join(tmpdir(), "bark-keys-policy-edges-")));
  created.push(at);
  try {
    mkdirSync(join(at, "bin"), { mode: 0o700 });
    // Really started, these fail. A load that passes was answered by the stand-in.
    for (const name of ["solana-keygen", "solana"]) writeFileSync(join(at, "bin", name), "#!/bin/sh\nexit 9\n", { mode: 0o700 });
    return run(at);
  } finally {
    rmSync(at, { recursive: true, force: true });
  }
}
function put(path: string, text: string): string {
  writeFileSync(path, text, { mode: 0o600 });
  return path;
}

interface Case {
  /** The key path. Left out, the argument is undefined. */
  path?: unknown;
  /** BARK_DEVNET_KEYPAIR: the path when left out, unset when null. */
  setting?: string | null;
  entry?: "loadPathSignerForTest" | "loadDevnetSigner";
  /** The approved address, by default that of KEY. */
  pin?: unknown;
  directory?: string;
  /** Printed by `solana-keygen` in place of the address it derives. */
  answer?: string;
  /** Start the named program for real. */
  real?: boolean;
  /** Deny-list text for a fresh load of a copied module. Null removes the file. */
  denied?: string | null;
  /** After loading, rename this file over the path. */
  swap?: string;
  /** After loading, write this text into the opened file. */
  rewrite?: string;
  /** Then sign this text. */
  sign?: string;
}
interface Outcome {
  address?: string;
  refusal?: string;
  signature?: string;
  signing?: string;
  /** The signer's own property names, listed only when it is frozen. */
  shape?: string[];
  /** Programs started, in order. */
  started: string[];
  /** How often the key path was opened. */
  opens: number;
  /** Descriptors left open on the deny-list or on a file the case names. No other descriptor counts. */
  leaked: number;
}

// Runs in a child process, since a profile is read once. The module under test is the built one.
// The patches made here end with that process, as does any handle left open.
const harness = `
  import { syncBuiltinESMExports } from "node:module";
  import { basename, dirname } from "node:path";
  import { createPrivateKey, createPublicKey, sign } from "node:crypto";
  import fs from "node:fs";
  import childProcess from "node:child_process";
  const { at, module, solanaModule, deniedFile, approved, pkcs8, cases } = JSON.parse(fs.readFileSync(0, "utf8"));
  const { encodeBase58 } = await import(solanaModule);
  const { closeSync, fstatSync, lstatSync, openSync, constants } = fs;
  const { spawnSync } = childProcess;
  let one = {}, result = {};
  // The host's temporary root may be writable by others. Only what lies above the scratch directory is simulated.
  const above = new Set();
  for (let up = dirname(at); !above.has(up); up = dirname(up)) above.add(up);
  fs.lstatSync = (path, ...rest) => above.has(path)
    ? { uid: 0, mode: 0o40755, isFile: () => false, isDirectory: () => true } : lstatSync(path, ...rest);
  fs.openSync = (path, ...rest) => { if (path === one.path) result.opens++; return openSync(path, ...rest); };
  childProcess.spawnSync = (program, args, options) => {
    result.started.push(basename(program));
    if (!(options.timeout > 0 && options.maxBuffer > 0)) throw new Error("Unbounded program");
    if (one.real) return spawnSync(program, args, options);
    if (one.answer !== undefined) return { status: 0, stdout: one.answer + "\\n" };
    // A failing CLI still prints the approved address, so only its exit status can refuse the file.
    const failed = { status: 1, stdout: approved };
    let key;
    try { key = JSON.parse(fs.readFileSync("/proc/self/fd/" + options.stdio[3], "utf8")); } catch { return failed; }
    const isByte = value => Number.isInteger(value) && value >= 0 && value < 256;
    if (!Array.isArray(key) || key.length !== 64 || !key.every(isByte)) return failed;
    const der = Buffer.concat([Buffer.from(pkcs8, "hex"), Buffer.from(key.slice(0, 32))]);
    const secret = createPrivateKey({ key: der, format: "der", type: "pkcs8" });
    const address = Buffer.from(createPublicKey(secret).export({ format: "jwk" }).x, "base64url");
    if (!address.equals(Buffer.from(key.slice(32)))) return failed;
    if (args[0] === "pubkey") return { status: 0, stdout: encodeBase58(address) + "\\n" };
    const text = Buffer.from(args.at(-1));
    const message = Buffer.concat([Buffer.from([255]), Buffer.from("solana offchain"), Buffer.from([0, 0, text.length, 0]), text]);
    return { status: 0, stdout: encodeBase58(sign(null, message, secret)) + "\\n" };
  };
  syncBuiltinESMExports();
  // Device and inode tell which file a descriptor has open. Numbers are reused, and paths can be renamed or removed.
  const identity = fd => { const { dev, ino } = fstatSync(fd, { bigint: true }); return dev + ":" + ino; };
  const openOn = files => fs.readdirSync("/proc/self/fd").filter(fd => {
    try { return files.has(identity(Number(fd))); }
    catch (error) { if (error.code === "EBADF") return false; throw error; } // closed since it was listed
  }).length;
  const hold = path => {
    try { return [openSync(path, constants.O_RDONLY | constants.O_NONBLOCK)]; }
    catch (error) { if (error.code === "ENOENT") return []; throw error; }
  };
  const outcomes = [];
  for (const [i, next] of cases.entries()) {
    one = next;
    result = { started: [], opens: 0, leaked: 0 };
    outcomes.push(result);
    if (one.denied === null) fs.rmSync(deniedFile);
    else if (one.denied !== undefined) fs.writeFileSync(deniedFile, one.denied);
    // The harness opens each file of the case itself. No new file can take over their inodes until the count is done.
    const held = [one.path, one.setting, one.swap, deniedFile].filter(path => typeof path === "string").flatMap(hold);
    const files = new Set(held.map(identity));
    const before = openOn(files);
    try {
      let keys;
      try { keys = await import(module + (one.denied === undefined ? "" : "?" + i)); }
      catch (error) { result.refusal = "module: " + (error.code ?? error.name); continue; }
      const setting = one.setting === undefined ? one.path : one.setting;
      if (typeof setting === "string") process.env.BARK_DEVNET_KEYPAIR = setting;
      else delete process.env.BARK_DEVNET_KEYPAIR;
      const pin = one.pin === undefined ? approved : one.pin;
      const signer = keys[one.entry ?? "loadPathSignerForTest"](one.path, one.directory ?? at + "/bin", pin);
      result.address = signer.publicKey;
      if (Object.isFrozen(signer)) result.shape = Reflect.ownKeys(signer);
      if (one.swap !== undefined) fs.renameSync(one.swap, one.path);
      if (one.rewrite !== undefined) fs.writeFileSync(one.path, one.rewrite);
      if (one.sign !== undefined) {
        try { result.signature = Buffer.from(signer.signOffchainMessage(one.sign)).toString("hex"); }
        catch (error) { result.signing = error.message; }
      }
      signer.close();
    } catch (error) { result.refusal = error.message; }
    finally {
      result.leaked = openOn(files) - before;
      for (const fd of held) closeSync(fd);
    }
  }
  process.stdout.write(JSON.stringify(outcomes));
`;
const shape = ["publicKey", "signOffchainMessage", "close"];
const loaded: Partial<Outcome> = { address: KEY.address, shape };
/** Refused by path or environment alone. The file is never opened and no program starts. */
const untouched = { refusal: REFUSED, started: [], opens: 0 };

const testProfile: Readonly<Record<string, string>> = { BARK_FRONTIER_PROFILE: "test" };
function runCases(at: string, cases: readonly Case[], module = keysModule, settings = testProfile): Outcome[] {
  const deniedFile = fileURLToPath(new URL("../../../../docs/frontier/denied-public-keys.json", module));
  assert.ok(deniedFile.startsWith(at + "/") || cases.every(one => one.denied === undefined), "only a copied deny-list is ever written");
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", harness], {
    cwd: at, env: settings, encoding: "utf8", timeout: 60_000,
    input: JSON.stringify({ at, module: module.href, solanaModule, deniedFile, approved: KEY.address, pkcs8: PKCS8, cases }) });
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout) as Outcome[];
}
type Table = Readonly<Record<string, readonly [Case, Partial<Outcome>]>>;
/** Compares each named case with its whole outcome. By default one open and one `solana-keygen` run. */
function check(at: string, table: Table, module?: URL) {
  const names = Object.keys(table);
  const outcomes = runCases(at, names.map(name => table[name][0]), module);
  assert.equal(outcomes.length, names.length);
  for (const [i, name] of names.entries())
    assert.deepEqual(outcomes[i], { started: ["solana-keygen"], opens: 1, leaked: 0, ...table[name][1] }, name);
}
/** A repository of its own under `at`, with a copy of the built package. Returns the copied keys module. */
function copyRepository(at: string): URL {
  const root = join(at, "repository");
  const target = join(root, "packages", "frontier-gates");
  for (const name of [join(target, "dist"), join(root, "docs", "frontier"), join(root, "node_modules", "@bark")])
    mkdirSync(name, { recursive: true });
  cpSync(new URL(".", keysModule), join(target, "dist", "src"), { recursive: true });
  cpSync(new URL("../../package.json", keysModule), join(target, "package.json"));
  symlinkSync(fileURLToPath(new URL("../../", solanaModule)), join(root, "node_modules", "@bark", "solana"));
  put(join(root, "docs", "frontier", "denied-public-keys.json"), JSON.stringify([SYSTEM_PROGRAM]));
  return pathToFileURL(join(target, "dist", "src", "keys.js"));
}
/** A handle that a faulty signer never closes. It is on the opened key, the deny-list, or the path reopened by close. */
type Forgotten = "key" | "list" | "path";
/** Runs a copied keys module over a forgetful `node:fs`. The module itself is unchanged.
 *  Each time the key is opened, that many `unrelated` descriptors are first added, or released when negative. */
function faultySigner(module: URL, forgotten: readonly Forgotten[], unrelated: readonly number[] = []): URL {
  const path = new URL("./faulty-" + (forgotten.join("-") || "nothing") + ".js", module);
  put(fileURLToPath(path), `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const forgotten = ${JSON.stringify(forgotten)}, unrelated = ${JSON.stringify(unrelated)};
    const { closeSync, openSync, readFileSync } = fs;
    const other = () => openSync("/dev/null");
    const others = [];
    let wanted, key, asPlanned;
    // Node opens and closes module files through these two as well. Only the key is treated differently.
    fs.openSync = (path, ...rest) => {
      if (path !== wanted) return openSync(path, ...rest);
      const change = unrelated.shift(), filled = [];
      for (let i = 0; i < change; i++) others.push(other());
      // Every number below the released ones is taken first. So the key gets a number that was in use before the case.
      if (change < 0) do filled.push(other()); while (filled.at(-1) < Math.max(...others));
      const released = others.splice(0, -change);
      for (const fd of released) closeSync(fd);
      key = openSync(path, ...rest);
      for (const fd of filled) closeSync(fd);
      asPlanned = change > 0 || released.includes(key);
      return key;
    };
    fs.closeSync = fd => { if (fd !== key || !forgotten.includes("key")) closeSync(fd); };
    fs.readFileSync = (path, ...rest) =>
      readFileSync(forgotten.includes("list") && String(path).endsWith("/denied-public-keys.json") ? openSync(path) : path, ...rest);
    syncBuiltinESMExports();
    const keys = await import("./keys.js");
    export function loadPathSignerForTest(path, ...rest) {
      wanted = path;
      const signer = keys.loadPathSignerForTest(path, ...rest);
      if (!asPlanned) throw new Error("The unrelated descriptors did not change as planned");
      return Object.freeze({ ...signer, close() {
        if (forgotten.includes("path")) openSync(path);
        signer.close();
      } });
    }
  `);
  return path;
}

test("only an undamaged approved key file loads", () => inScratch(at => {
  const edited = (index: number, value: unknown) => JSON.stringify(Object.assign([...KEY.bytes], { [index]: value }));
  const [secretHalf, publicHalf] = [KEY.bytes.slice(0, 32), KEY.bytes.slice(32)];
  const damaged: Record<string, string> = {
    "empty file": "", "white space": " \n", "no JSON": "not a key", "cut short": KEY.text.slice(0, -1),
    "text after the list": KEY.text + "]", "second list": KEY.text + KEY.text,
    "JSON null": "null", "JSON string": JSON.stringify(KEY.text), "JSON object": JSON.stringify({ ...KEY.bytes }),
    "nested list": "[" + KEY.text + "]", "two halves": JSON.stringify([secretHalf, publicHalf]),
    "halves swapped": JSON.stringify([...publicHalf, ...secretHalf]),
    "byte over 255": edited(0, 256), "negative byte": edited(0, -1), "fraction": edited(0, 0.5),
    "byte as text": edited(0, String(KEY.bytes[0])), "null byte entry": edited(63, null),
    // One bit is off in either half. The halves no longer belong together.
    "secret half changed": edited(0, KEY.bytes[0] ^ 1), "public half changed": edited(63, KEY.bytes[63] ^ 1),
    "public half of another key": JSON.stringify([...secretHalf, ...STRANGER.bytes.slice(32)]),
  };
  for (const width of [0, 1, 31, 32, 33, 63, 65, 128])
    damaged[width + " bytes"] = JSON.stringify(Array.from({ length: width }, (_, i) => KEY.bytes[i % 64]));
  const files = Object.entries(damaged).map(([name, text], i) => [name, put(join(at, i + ".json"), text), text] as const);
  const good = put(join(at, "good.json"), KEY.text);
  const other = put(join(at, "other.json"), STRANGER.text);
  const table: Record<string, readonly [Case, Partial<Outcome>]> = {
    "approved key": [{ path: good }, loaded],
    // The stand-in reads the content, not a remembered text.
    "approved key, spread over lines": [{ path: put(join(at, "lines.json"), JSON.stringify(KEY.bytes, null, 2) + "\n") }, loaded],
    // Undamaged, but another key: the program answers, and the pin refuses.
    "unapproved key": [{ path: other }, { refusal: REFUSED }],
    "unapproved key under its own pin": [{ path: other, pin: STRANGER.address }, { address: STRANGER.address, shape }],
    "approved key under another pin": [{ path: good, pin: STRANGER.address }, { refusal: REFUSED }],
    "missing file": [{ path: join(at, "missing.json") }, { refusal: REFUSED, started: [] }],
    ...Object.fromEntries(files.map(([name, path]) => [name, [{ path }, { refusal: UNAVAILABLE }]])),
  };
  assert.equal(Object.keys(table).length, 34); // no name was used twice
  check(at, table);
  // The same files give the same outcomes in a second process, and none of them was changed.
  check(at, table);
  for (const [name, path, text] of [...files, ["good", good, KEY.text], ["other", other, STRANGER.text]] as const)
    assert.equal(readFileSync(path, "utf8"), text, name);
}));

test("an address that is not 32 bytes wide is refused, even as the pin", () => inScratch(at => {
  const path = put(join(at, "key.json"), KEY.text);
  const address = (width: number, first = 7) => encodeBase58(Uint8Array.from({ length: width }, (_, i) => i === 0 ? first : 7));
  const table: Record<string, readonly [Case, Partial<Outcome>]> = {
    // Two controls of the full width. The second starts with a zero byte.
    "32 bytes": [{ path, answer: address(32), pin: address(32) }, { address: address(32), shape }],
    "32 bytes from zero": [{ path, answer: address(32, 0), pin: address(32, 0) }, { address: address(32, 0), shape }],
  };
  for (const [width, first] of [[1, 7], [31, 7], [33, 1], [33, 0], [64, 7]])
    table[width + " bytes from " + first] = [{ path, answer: address(width, first), pin: address(width, first) }, { refusal: REFUSED }];
  // Both 33-byte texts fit the 44 characters of an address. Only the decoded width differs.
  assert.deepEqual([address(33, 1).length, address(33, 0).length], [44, 44]);
  // A pin is compared as it is. Nothing that merely turns into the address passes.
  for (const pin of [[KEY.address], { address: KEY.address }, null, true, 0, "", KEY.address + " ", KEY.address.slice(1)])
    table["pin " + JSON.stringify(pin)] = [{ path, pin }, { refusal: REFUSED }];
  check(at, table);
}));

test("the repository boundary follows path components, not name prefixes", () => inScratch(at => {
  const module = copyRepository(at);
  const root = join(at, "repository");
  // The directory next door shares the repository's name as a prefix.
  for (const name of [join(root, "..keys"), join(root, "docs", "..."), at + "/repository-keys", join(at, "held")]) mkdirSync(name);
  const inside = [root + "/key.json", root + "/..key.json", root + "/..keys/key.json", root + "/docs/.../key.json",
    root + "/packages/frontier-gates/dist/src/key.json"];
  const outside = [at + "/key.json", at + "/..key.json", at + "/repository-keys/key.json", at + "/held/key.json"];
  for (const path of [...inside, ...outside]) put(path, KEY.text);
  check(at, {
    ...Object.fromEntries(outside.map(path => [path, [{ path }, loaded]])),
    // Every file here holds the approved key. Its place alone refuses it, before it is opened.
    ...Object.fromEntries(inside.map(path => [path, [{ path }, untouched]])),
    "the repository itself": [{ path: root }, untouched],
    "dot-dot into the repository": [{ path: at + "/held/../repository/key.json" }, untouched],
    // The next two do name an approved file outside. Their spelling is not its own path.
    "dot-dot out of the repository": [{ path: root + "/../key.json" }, { refusal: REFUSED, started: [] }],
    "dot-dot between two directories": [{ path: at + "/held/../key.json" }, { refusal: REFUSED, started: [] }],
    "relative path": [{ path: "key.json" }, untouched],
    "variable names another good file": [{ path: outside[0], setting: outside[3] }, untouched],
    "neither path nor variable": [{ setting: null }, untouched],
    "path inside a list": [{ path: [outside[0]], setting: outside[0] }, untouched],
    "path is null": [{ path: null, setting: null }, untouched],
  }, module);
}));

test("a deny-list that is damaged or missing refuses every key", () => inScratch(at => {
  const module = copyRepository(at);
  const path = put(join(at, "key.json"), KEY.text);
  const listed = (denied: string | null, expected: Partial<Outcome>) => [{ path, denied }, expected] as const;
  const short = encodeBase58(new Uint8Array(31).fill(7));
  const table: Record<string, readonly [Case, Partial<Outcome>]> = {};
  for (const good of [[], [SYSTEM_PROGRAM], [STRANGER.address, SYSTEM_PROGRAM]])
    table[JSON.stringify(good)] = listed(JSON.stringify(good), loaded);
  // The approved key itself is listed, first and last. The pin does not outrank the list.
  for (const bad of [[KEY.address], [KEY.address, SYSTEM_PROGRAM], [SYSTEM_PROGRAM, KEY.address],
    // None of these names the approved key. One unreadable entry leaves the whole list in doubt.
    [""], [short], ["not an address"], [SYSTEM_PROGRAM, KEY.address + " "], [null], [[SYSTEM_PROGRAM]], [SYSTEM_PROGRAM, 0],
    {}, { 0: SYSTEM_PROGRAM, length: 1 }, SYSTEM_PROGRAM, null, false])
    table[JSON.stringify(bad)] = listed(JSON.stringify(bad), { refusal: REFUSED });
  // Without a readable list the module does not load at all.
  table["cut short"] = listed('["' + SYSTEM_PROGRAM, { refusal: "module: SyntaxError", started: [], opens: 0 });
  table["missing"] = listed(null, { refusal: "module: ENOENT", started: [], opens: 0 });
  assert.equal(Object.keys(table).length, 20);
  check(at, table, module);
}));

test("a handle left open on a file of the case is counted, and no other descriptor is", () => inScratch(at => {
  const module = copyRepository(at);
  // Three unrelated descriptors appear in the first case, and one goes away in each later case.
  const unrelated = [3, -1, -1, -1];
  const run = (forgotten: Forgotten[], leaked: number[]) => {
    const folder = mkdtempSync(join(at, "keys-"));
    const file = (name: string, text = KEY.text) => put(join(folder, name), text);
    const opens = forgotten.includes("path") ? 2 : 1;
    check(at, {
      "first": [{ path: file("first.json") }, { ...loaded, opens, leaked: leaked[0] }],
      "second": [{ path: file("second.json") }, { ...loaded, opens, leaked: leaked[1] }],
      "refused": [{ path: file("other.json", STRANGER.text) }, { refusal: REFUSED, leaked: leaked[2] }],
      // The rename removes the file that the signer opened. The path then names the other one.
      "swapped": [{ path: file("swapped.json"), swap: file("new.json", STRANGER.text) }, { ...loaded, opens, leaked: leaked[3] }],
    }, faultySigner(module, forgotten, unrelated));
  };
  run([], [0, 0, 0, 0]);
  run(["key"], [1, 1, 1, 1]);
  run(["path"], [1, 1, 0, 1]);
  // Only the first case loads the module, which reads the list.
  run(["list"], [1, 0, 0, 0]);
  run(["key", "list", "path"], [3, 2, 1, 2]);
  // A list that stops the module from loading can be left open too.
  put(join(at, "repository", "docs", "frontier", "denied-public-keys.json"), "[");
  const path = put(join(at, "key.json"), KEY.text);
  for (const [forgotten, leaked] of [[[], 0], [["list"], 1]] as const)
    check(at, { "damaged list": [{ path }, { refusal: "module: SyntaxError", started: [], opens: 0, leaked }] },
      faultySigner(module, forgotten));
}));

test("a signer stays with the file it opened and notices a changed key", () => inScratch(at => {
  const text = "synthetic edge";
  const started = ["solana-keygen", "solana-keygen"];
  const approved = (name: string) => put(join(at, name), KEY.text);
  const cases: Case[] = [
    { path: approved("plain.json"), sign: text },
    // Another key moved over the path is another file. The open descriptor still reads the first.
    { path: approved("swapped.json"), swap: put(join(at, "new.json"), STRANGER.text), sign: text },
    // Written into the opened file, a new key or a damaged one stops the signer before `solana`.
    { path: approved("rewritten.json"), rewrite: STRANGER.text, sign: text },
    { path: approved("damaged.json"), rewrite: KEY.text.slice(1), sign: text },
    { path: approved("emptied.json"), rewrite: "", sign: text },
  ];
  const [plain, swapped, ...changed] = runCases(at, cases);
  for (const { signature, ...rest } of [plain, swapped]) {
    assert.deepEqual(rest, { ...loaded, started: [...started, "solana"], opens: 1, leaked: 0 });
    // The off-chain header is written out here, apart from the source's own encoder.
    const message = Buffer.from("\xffsolana offchain\0\0" + String.fromCharCode(text.length) + "\0" + text, "latin1");
    assert.equal(verify(null, message, KEY.publicKey, Buffer.from(signature!, "hex")), true);
    assert.equal(verify(null, message, STRANGER.publicKey, Buffer.from(signature!, "hex")), false);
  }
  assert.equal(readFileSync(join(at, "swapped.json"), "utf8"), STRANGER.text);
  assert.equal(changed.length, 3);
  for (const outcome of changed) assert.deepEqual(outcome, { ...loaded, signing: UNAVAILABLE, started, opens: 1, leaked: 0 });
}));

test("a program that prints more than 256 bytes gives no answer", () => inScratch(at => {
  const path = put(join(at, "key.json"), KEY.text);
  const printing = (width: number) => {
    const directory = join(at, "prints-" + width);
    mkdirSync(directory, { mode: 0o700 });
    // The address comes first and blanks follow, so a reader without a limit would accept both.
    writeFileSync(join(directory, "solana-keygen"), "#!/bin/sh\nprintf '%-" + width + "s' '" + KEY.address + "'\n", { mode: 0o700 });
    return { path, directory, real: true };
  };
  check(at, { "256 bytes": [printing(256), loaded], "257 bytes": [printing(257), { refusal: UNAVAILABLE }],
    // The scratch directory's own programs exit with status 9.
    "a failing program": [{ path, real: true }, { refusal: UNAVAILABLE }] });
}));

type Json = Record<string, unknown>;
const summarize = (input: unknown) => summarizeGateProfilePolicy(input as GateProfilePolicyInput);
const DEVNET = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const TESTNET = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const MAINNET = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const PIN = encodeBase58(new Uint8Array(32).fill(42));
const STORE = "ASSUME-Q08-EDGE-STORE";
const catalogRow = { id: STORE, question: "Q08", profiles: ["test", "localnet"], source: "synthetic row",
  assumed: "synthetic store", restriction: "tests only", decision: "D-EDGE" };
const record = { question: "Q08", status: "answered", source: "synthetic", answeredOn: "2026-12-27", fenceRelease: false };
const answer = { id: "D-EDGE", qid: "Q08", status: "answered", source: "Charlie via T3", date: "2026-12-27" };
const registers = { assumptions: [catalogRow], decisions: [record], ownerAnswers: [answer] };

test("the signer opens only under the profile the audit calls test", () => inScratch(at => {
  const path = put(join(at, "key.json"), KEY.text);
  const closed = "module: OwnerDecisionPending";
  const expected: [string | undefined, string | undefined, string][] = [
    // The raw profile, then the refusal of each entry point.
    [undefined, closed, closed], ["", closed, closed], ["mainnet", closed, closed],
    ["localnet", "Test profile required", "Devnet profile required"],
    // The variable is unset, so the devnet entry point refuses before any program.
    ["devnet", "Test profile required", REFUSED],
    ["test", undefined, "Devnet profile required"],
  ];
  for (const [profile, testRefusal, devnetRefusal] of expected) {
    const settings: Record<string, string> = profile === undefined ? {} : { BARK_FRONTIER_PROFILE: profile };
    const outcomes = runCases(at, [{ path }, { path, setting: null, entry: "loadDevnetSigner" }], keysModule, settings);
    assert.deepEqual(outcomes.map(outcome => outcome.refusal), [testRefusal, devnetRefusal], String(profile));
    assert.deepEqual(outcomes.map(outcome => outcome.opens), [testRefusal === undefined ? 1 : 0, 0], String(profile));
    const audited = summarize({ profile }).profile;
    assert.equal(audited.verdict === "refused", testRefusal === closed, String(profile));
    assert.equal(audited.value === "test", outcomes[0].address === KEY.address, String(profile));
  }
}));

// Each state pairs an input with its verdicts under `test`. All are written by hand.
interface Verdict { verdict: string; reason: string | null }
type State<V> = readonly [Json, V];
const refused = (reason: string) => ({ verdict: "refused", reason });
const passed = (verdict: string) => ({ verdict, reason: null });
const CLUSTERS: State<(Verdict & { target: string | null }) | null>[] = [
  [{}, null],
  [{ cluster: { target: "devnet", genesisHash: DEVNET } }, { target: "devnet", ...passed("admitted") }],
  [{ cluster: { target: "localnet", genesisHash: MAINNET, localGenesis: MAINNET } }, { target: "localnet", ...refused("mainnet-genesis") }],
  [{ cluster: { target: "mainnet-beta", genesisHash: MAINNET } }, { target: null, ...refused("unknown-target") }],
  [{ cluster: null }, { target: null, ...refused("unknown-target") }],
];
const pending = { verdict: "pending", reason: "owner-decision-pending" };
const DECISIONS: State<(Verdict & { question: string | null })[]>[] = [
  [{}, []],
  [{ decisions: [] }, []],
  [{ decisions: ["Q03", "Q17"] }, [{ question: "Q03", ...pending }, { question: "Q17", ...pending }]],
  // An unknown question does not hide its pending neighbours.
  [{ decisions: ["Q03", "Q18", 3, "Q03"] }, [{ question: "Q03", ...pending }, { question: "Q18", ...refused("unknown-question") },
    { question: null, ...refused("unknown-question") }, { question: "Q03", ...pending }]],
  [{ decisions: "Q03" }, [{ question: null, ...refused("requests-malformed") }]],
];
const ASSUMPTIONS: State<(Verdict & { id: string | null; question: string | null })[]>[] = [
  [{}, []],
  [{ assumptions: [STORE], registers }, [{ id: STORE, question: "Q08", ...passed("assumed") }]],
  [{ assumptions: ["ASSUME-Q08-NONE", STORE, 8], registers }, [{ id: "ASSUME-Q08-NONE", question: null, ...refused("not-registered") },
    { id: STORE, question: "Q08", ...passed("assumed") }, { id: null, question: null, ...refused("not-registered") }]],
  // Unusable registers outrank an unusable id.
  [{ assumptions: [STORE, 8] }, [STORE, null].map(id => ({ id, question: null, ...refused("registers-unavailable") }))],
  [{ assumptions: [STORE, 8], registers: null }, [STORE, null].map(id => ({ id, question: null, ...refused("registers-malformed") }))],
  // An unusable list outranks unusable registers.
  [{ assumptions: { 0: STORE, length: 1 }, registers: null }, [{ id: null, question: null, ...refused("requests-malformed") }]],
];
interface FlagState { flags: (Verdict & { item: string | null })[]; root: Verdict }
const loads = passed("loads");
const FLAGS: State<FlagState>[] = [
  [{}, { flags: [], root: loads }],
  [{ flags: { F06: "off", F01: undefined } }, { flags: ["F01", "F06"].map(item => ({ item, ...passed("disabled") })), root: loads }],
  [{ flags: { F06: "test" } }, { flags: [{ item: "F06", ...passed("enabled") }], root: refused("owner-decision-pending") }],
  // An unknown item is unknown whatever its value, and it leaves the root alone.
  [{ flags: { F18: "test", F1: "off", XF06: "mainnet" } },
    { flags: ["F1", "F18", "XF06"].map(item => ({ item, ...refused("unknown-item") })), root: loads }],
  // An invalid value outranks an enabled flag at the root, in either order.
  [{ flags: { F02: "test", F06: "mainnet", F09: "test" } }, { flags: [{ item: "F02", ...passed("enabled") },
    { item: "F06", ...refused("invalid-value") }, { item: "F09", ...passed("enabled") }], root: refused("invalid-flag") }],
  [{ flags: ["F06"] }, { flags: [{ item: null, ...refused("flags-malformed") }], root: refused("invalid-flag") }],
];
const REFUSED_PROFILES: [unknown, string][] =
  [[undefined, "unset"], ["mainnet", "unsupported"], ["Test", "unsupported"], [null, "unsupported"]];

test("a refused profile overrides every section, and the sections stay independent", () => {
  const before = structuredClone([CLUSTERS, DECISIONS, ASSUMPTIONS, FLAGS]);
  const cascade = refused("profile-refused");
  const counts = { admitted: 0, held: 0, cascaded: 0 };
  for (const [clusterInput, cluster] of CLUSTERS) for (const [decisionInput, decisions] of DECISIONS)
    for (const [assumptionInput, assumptions] of ASSUMPTIONS) for (const [flagInput, { flags, root }] of FLAGS) {
      const sections = { ...clusterInput, ...decisionInput, ...assumptionInput, ...flagInput };
      const judge = (profile: unknown, verdicts: Json & { reason: string | null }, expected: {
        cluster: typeof cluster; decisions: typeof decisions; assumptions: typeof assumptions; flags: typeof flags; root: Verdict }) => {
        const blockers = [
          ["profile", null, verdicts.reason], ...expected.cluster ? [["cluster", expected.cluster.target, expected.cluster.reason]] : [],
          ...expected.decisions.map(row => ["decision", row.question, row.reason]),
          ...expected.assumptions.map(row => ["assumption", row.id, row.reason]),
          ...expected.flags.map(row => ["flag", row.item, row.reason]), ["root", null, expected.root.reason],
        ].filter(([, , reason]) => reason !== null).map(([check, subject, reason]) => ({ check, subject, reason }));
        const summary = summarize({ profile, ...sections });
        assert.deepEqual(summary, { admitted: blockers.length === 0, profile: verdicts, ...expected, blockers });
        // Byte for byte the same when asked again.
        assert.equal(JSON.stringify(summarize({ profile, ...sections })), JSON.stringify(summary));
        return summary.admitted;
      };
      const admitted = judge("test", { verdict: "admitted", value: "test", source: "explicit", reason: null },
        { cluster, decisions, assumptions, flags, root });
      counts[admitted ? "admitted" : "held"]++;
      // A refused profile leaves each request its name and takes every other finding away.
      for (const [profile, reason] of REFUSED_PROFILES) {
        assert.equal(judge(profile, { verdict: "refused", value: null, source: null, reason }, {
          cluster: cluster && { ...cluster, ...cascade }, decisions: decisions.map(row => ({ ...row, ...cascade })),
          assumptions: assumptions.map(row => ({ ...row, question: null, ...cascade })),
          flags: flags.map(row => ({ ...row, ...cascade })), root: cascade }), false);
        counts.cascaded++;
      }
    }
  // Two passing states in each of the four sections.
  assert.deepEqual(counts, { admitted: 16, held: 884, cascaded: 3600 });
  // All those runs shared one set of inputs and changed none of it.
  assert.deepEqual([CLUSTERS, DECISIONS, ASSUMPTIONS, FLAGS], before);
});

test("a cluster request with several faults names the first one", () => {
  const wide = encodeBase58(Uint8Array.from({ length: 33 }, (_, i) => i === 0 ? 1 : 7));
  assert.equal(wide.length, 44); // as long as an address, but 33 bytes
  let profile = "mainnet";
  const request: Json = { target: "testnet", localGenesis: "0" };
  // Each step repairs the fault just named. A later one stays.
  const steps: [string | null, () => void][] = [
    ["profile-refused", () => {}],
    ["unknown-target", () => { profile = "devnet"; }],
    ["genesis-unavailable", () => { request.target = "localnet"; }],
    ["genesis-malformed", () => { request.genesisHash = request.localGenesis = wide; }],
    ["mainnet-genesis", () => { request.genesisHash = request.localGenesis = MAINNET; }],
    ["profile-not-admitted", () => { request.genesisHash = request.localGenesis = TESTNET; }],
    ["public-cluster-pin", () => { profile = "localnet"; }],
    ["genesis-mismatch", () => { request.genesisHash = PIN; }],
    [null, () => { request.localGenesis = PIN; }],
  ];
  for (const [reason, repair] of steps) {
    repair();
    const summary = summarize({ profile, cluster: request });
    assert.deepEqual(summary.cluster, { target: request.target === "localnet" ? "localnet" : null,
      verdict: reason === null ? "admitted" : "refused", reason });
    assert.equal(summary.admitted, reason === null);
  }
});

test("an assumption with several faults names the first one", () => {
  const id = "ASSUME-Q07-EDGE-LADDER"; // its row says Q08, which is the last fault
  const row: Json = { ...catalogRow, id, question: 8, source: " ", profiles: ["devnet"] };
  const open: Json = { ...record, status: "open", fenceRelease: true };
  const unrecorded: Json = { ...answer, source: "T3" };
  const rows = { assumptions: [{ ...row, id: STORE }] as Json[], decisions: [] as Json[], ownerAnswers: [] as Json[] };
  const input: Json = { profile: "mainnet", assumptions: [id] };
  const steps: [string | null, string | null, () => void][] = [
    ["profile-refused", null, () => {}],
    ["registers-unavailable", null, () => { input.profile = "test"; }],
    ["registers-malformed", null, () => { input.registers = { ...rows, ownerAnswers: null }; }],
    ["not-registered", null, () => { input.registers = rows; }],
    ["duplicate-id", null, () => { rows.assumptions = [row, { ...catalogRow, id }]; }],
    ["incomplete-row", null, () => { rows.assumptions = [row]; }],
    ["unknown-question", "Q18", () => { row.question = "Q18"; }],
    ["incomplete-row", "Q08", () => { row.question = "Q08"; }],
    ["profile-not-in-scope", "Q08", () => { row.source = "synthetic row"; }],
    ["decision-record-missing", "Q08", () => { row.profiles = ["test"]; }],
    ["decision-record-duplicate", "Q08", () => { rows.decisions = [open, { ...record }]; }],
    ["fence-released", "Q08", () => { rows.decisions = [open]; }],
    ["decision-record-incomplete", "Q08", () => { open.fenceRelease = false; }],
    ["owner-answer-missing", "Q08", () => { open.status = "answered"; }],
    // Each of these two answers matches only half of the row.
    ["owner-answer-missing", "Q08", () => { rows.ownerAnswers = [{ ...answer, qid: "Q07" }, { ...answer, id: "D-OTHER" }]; }],
    ["owner-answer-duplicate", "Q08", () => { rows.ownerAnswers = [unrecorded, { ...answer }]; }],
    ["owner-answer-unrecorded", "Q08", () => { rows.ownerAnswers = [unrecorded]; }],
    ["id-prefix-mismatch", "Q08", () => { unrecorded.source = "Charlie via T3"; }],
  ];
  for (const [reason, question, repair] of steps) {
    repair();
    const summary = summarize(input);
    assert.deepEqual(summary.assumptions, [{ id, question, verdict: "refused", reason }], String(reason));
    assert.equal(summary.admitted, false);
  }
  row.id = STORE;
  assert.deepEqual(summarize({ ...input, assumptions: [STORE] }).assumptions,
    [{ id: STORE, question: "Q08", verdict: "assumed", reason: null }]);
});

test("an assumption id must carry its own question between dashes", () => {
  const verdict = (id: string, question: string) => {
    const rows = { assumptions: [{ ...catalogRow, id, question }], decisions: [{ ...record, question }],
      ownerAnswers: [{ ...answer, qid: question }] };
    const { reason, ...rest } = summarize({ profile: "test", assumptions: [id], registers: rows }).assumptions[0];
    assert.deepEqual(rest, { id, question, verdict: reason === null ? "assumed" : "refused" });
    return reason;
  };
  for (const [id, question] of [["ASSUME-Q08-X", "Q08"], ["DECISION-Q08-X", "Q08"], ["ASSUME-SETTLEMENT-OPTION-3", "Q01"]])
    assert.equal(verdict(id, question), null, id);
  for (const [id, question] of [["ASSUME-Q08", "Q08"], ["ASSUME-Q08X", "Q08"], ["DECISION-Q08X", "Q08"], ["DECISION-Q080-X", "Q08"],
    ["assume-Q08-X", "Q08"], [" ASSUME-Q08-X", "Q08"], ["X-ASSUME-Q08-X", "Q08"], ["ASSUME-Q01-Q08-X", "Q08"], ["Q08", "Q08"],
    // The settlement id names no question. It belongs to Q01, letter for letter.
    ["ASSUME-SETTLEMENT-OPTION-3", "Q08"], ["ASSUME-SETTLEMENT-OPTION-2", "Q01"], ["ASSUME-SETTLEMENT-OPTION-3-X", "Q01"],
    ["ASSUME-SETTLEMENT-OPTION-3 ", "Q01"], ["DECISION-SETTLEMENT-OPTION-3", "Q01"]])
    assert.equal(verdict(id, question), "id-prefix-mismatch", id);
});

test("an unanswered record counts only while it claims no answer", () => {
  const reason = (change: Json) => summarize({ profile: "test", assumptions: [STORE], registers: { ...registers,
    decisions: [{ ...record, status: "unanswered", source: null, answeredOn: null, ...change }] } }).assumptions[0].reason;
  assert.equal(reason({}), null);
  for (const field of ["source", "answeredOn"]) for (const value of ["2026-12-27", "", " ", undefined, false, 0])
    assert.equal(reason({ [field]: value }), "decision-record-incomplete", field + " " + JSON.stringify(value));
  // A released fence is named first, whatever else the record says.
  assert.equal(reason({ fenceRelease: true, source: "synthetic" }), "fence-released");
});

test("near misses of a question or an item name are never pending or enabled", () => {
  const digits = ["06\n", "\n06", "06 ", " 06", "6", "006", "060", "0", "00", "18", "0\u0666", "\uff10\uff16", "06\0", "06,07", ""];
  const near = [...digits.map(end => ["Q" + end, "F" + end]), ["q06", "f06"], ["XQ06", "XF06"], ["QQ06", "FF06"], [" Q06", " F06"],
    ["\nQ06", "\nF06"], ["F06 Q06", "Q06 F06"]];
  for (const [question, item] of near) {
    const summary = summarize({ profile: "test", decisions: ["Q06", question, "Q07"], flags: { [item]: "test", F06: "off" } });
    assert.deepEqual(summary.decisions.map(row => row.reason),
      ["owner-decision-pending", "unknown-question", "owner-decision-pending"], JSON.stringify(question));
    assert.deepEqual(summary.flags, [{ item: "F06", ...passed("disabled") }, { item, ...refused("unknown-item") }]);
    assert.deepEqual(summary.root, loads);
  }
  // Controls: the exact names are recognised.
  const exact = summarize({ profile: "test", decisions: ["Q06"], flags: { F06: "test" } });
  assert.deepEqual(exact.blockers.map(blocker => [blocker.check, blocker.reason]),
    [["decision", "owner-decision-pending"], ["root", "owner-decision-pending"]]);
});

test("the audit reads its input alone, not the profile or flags of its process", () => {
  const states = [CLUSTERS, DECISIONS, ASSUMPTIONS, FLAGS].flatMap(section => section.map(([input]) => input));
  const inputs = [undefined, "test", "localnet", "devnet", "mainnet"].flatMap(profile => states.map(state => ({ profile, ...state })));
  assert.equal(inputs.length, 110);
  const text = JSON.stringify(inputs);
  const expected = JSON.stringify((JSON.parse(text) as Json[]).map(input => summarize(input)));
  assert.ok(expected.includes('"admitted":true') && expected.includes('"admitted":false'));
  const script = `import { readFileSync } from "node:fs";
    const { summarizeGateProfilePolicy } = await import(${JSON.stringify(auditModule)});
    process.stdout.write(JSON.stringify(JSON.parse(readFileSync(0, "utf8")).map(input => summarizeGateProfilePolicy(input))));`;
  for (const profile of ["localnet", "devnet"]) {
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], { input: text, encoding: "utf8", timeout: 60_000,
      env: { BARK_FRONTIER_PROFILE: profile, BARK_FRONTIER_F06: profile, BARK_FRONTIER_F01: "invalid" } });
    assert.equal(child.status, 0, child.stderr);
    assert.ok(child.stdout === expected, profile);
  }
});

test("no key file outlives its test, not even after a failure", () => {
  assert.throws(() => inScratch(at => {
    put(join(at, "key.json"), KEY.text);
    throw new Error("synthetic failure");
  }), /synthetic failure/);
  assert.ok(created.length > 0);
  assert.deepEqual(created.filter(at => existsSync(at)), []);
  // The synthetic addresses are real 32-byte keys, and neither is the approved wallet or a deny-listed one.
  const listed = JSON.parse(readFileSync(new URL("../../../../docs/frontier/denied-public-keys.json", keysModule), "utf8")) as string[];
  for (const { address } of [KEY, STRANGER]) {
    assert.equal(decodeBase58(address).length, 32);
    assert.ok(!address.startsWith("FFJ3") && !listed.includes(address));
  }
});
