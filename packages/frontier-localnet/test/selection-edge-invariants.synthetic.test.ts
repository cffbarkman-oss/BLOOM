import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { approvedValidators, candidates, select, ToolchainUnavailable, ValidatorNotApproved } from "../src/selection.js";

// These tests use real files, links and processes under one temporary root folder. The in-memory twin
// is validator-selection-fail-closed-invariants.synthetic.test.ts. Every "validator" here is synthetic.
// No validator starts and nothing opens a socket.
// Expected paths and reasons are compared whole, so a host path outside the folder fails the test.
const root = realpathSync(mkdtempSync(join(tmpdir(), "bark-selection-edge-")));
after(() => rmSync(root, { recursive: true, force: true }));

const name = "solana-test-validator";
const noCache = join(root, "no-cache");
function put(file: string, content: string | Uint8Array, mode = 0o700) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, { mode });
  return file;
}
const sha256 = (content: string | Uint8Array) => createHash("sha256").update(content).digest("hex");
const unapproved = (file: string, content: string | Uint8Array) =>
  file + ": SHA-256 " + sha256(content) + " is not an approved validator";
const unreadable = (file: string, code: string) => file + ": cannot be read (" + code + ")";
const noProbe = async (file: string) => assert.fail("unexpected probe of " + file);

type Refusal = typeof ToolchainUnavailable | typeof ValidatorNotApproved;
// Checks the exact class, its exit code, its kind and every reason in order.
async function refuses(run: Promise<unknown>, type: Refusal, kind: "missing" | "blocked", reasons: string[]) {
  await assert.rejects(run, error => {
    assert.ok(error instanceof ToolchainUnavailable, String(error));
    assert.equal(error.constructor, type);
    assert.equal((error.constructor as Refusal).exitCode, 2);
    assert.equal(error.name, type.name);
    assert.equal(error.kind, kind);
    assert.deepEqual(error.reasons, reasons);
    assert.equal(error.message, reasons.join("\n"));
    return true;
  });
}

test("no candidates at all is a missing toolchain, exit code 2", async () => {
  for (const approved of [undefined, [], [sha256("")]]) {
    await refuses(select([], noProbe, approved), ToolchainUnavailable, "missing", ["no executable candidates"]);
  }
});

test("unreadable candidates keep the system error code and are never probed", async () => {
  const good = put(join(root, "unreadable/good"), "approved build");
  const folder = join(root, "unreadable/folder");
  mkdirSync(folder);
  const loop = join(root, "unreadable/loop");
  symlinkSync(loop, loop);
  const executeOnly = put(join(root, "unreadable/execute-only"), "execute only", 0o100);
  // A user that bypasses file modes, such as root, can read this file. Its digest must then be refused.
  let bypass = true;
  try { accessSync(executeOnly, constants.R_OK); } catch { bypass = false; }
  const cases = [
    [join(root, "unreadable/absent"), "ENOENT"], [folder, "EISDIR"], [join(good, "below-a-file"), "ENOTDIR"], [loop, "ELOOP"],
    ...(bypass ? [] : [[executeOnly, "EACCES"]]),
  ] as [string, string][];
  const approved = [sha256("approved build")];
  for (const [file, code] of cases) {
    await refuses(select([file], noProbe, approved), ToolchainUnavailable, "missing", [unreadable(file, code)]);
  }
  if (bypass) await refuses(select([executeOnly], noProbe, approved), ValidatorNotApproved, "missing", [unapproved(executeOnly, "execute only")]);

  const files = cases.map(([file]) => file);
  await refuses(select(files, noProbe, approved), ToolchainUnavailable, "missing", cases.map(([file, code]) => unreadable(file, code)));
  const calls: string[] = [];
  assert.equal(await select([...files, good], async file => { calls.push(file); return file; }, approved), good);
  assert.deepEqual(calls, [good]);
});

test("an unapproved SHA-256 is refused as missing before any probe", async () => {
  const empty = put(join(root, "unapproved/empty"), "");
  const other = put(join(root, "unapproved/other"), "other build");
  // A file that merely contains the approved digest is not the approved build.
  const claim = put(join(root, "unapproved/claim"), approvedValidators[0] ?? "");
  await refuses(select([empty, other, claim], noProbe), ValidatorNotApproved, "missing",
    [unapproved(empty, ""), unapproved(other, "other build"), unapproved(claim, approvedValidators[0] ?? "")]);
});

test("approval covers every byte of a file longer than one read", async () => {
  const image = Buffer.alloc(3 * 65_536 + 1, 7);
  const lastByte = Buffer.from(image);
  lastByte[lastByte.length - 1] = 8;
  const truncated = image.subarray(0, -1), extended = Buffer.concat([image, Buffer.of(7)]);
  const approved = [sha256(image)];
  for (const [label, content] of Object.entries({ lastByte, truncated, extended })) {
    const file = put(join(root, "large", label), content);
    await refuses(select([file], noProbe, approved), ValidatorNotApproved, "missing", [unapproved(file, content)]);
  }
  const exact = put(join(root, "large/exact"), image);
  assert.equal(await select([exact], async file => file, approved), exact);
});

test("an approved binary is probed once, keeping its reasons and kind", async () => {
  const file = put(join(root, "probed/build"), "probed build");
  for (const kind of ["missing", "blocked"] as const) {
    const calls: string[] = [];
    await refuses(select([file], async path => {
      calls.push(path);
      throw new ToolchainUnavailable(["io_uring denied", "port busy"], kind);
    }, [sha256("probed build")]), ToolchainUnavailable, kind, [file + ": io_uring denied", file + ": port busy"]);
    assert.deepEqual(calls, [file]);
  }
});

// The precedence table. Each row says what one candidate does when selection reaches it. The test
// walks every ordered list of up to three candidates, repeats included, and derives the expected
// probes, result, class, kind and reasons from the rows alone.
test("every list of up to three candidates follows the precedence table", async () => {
  const at = (row: string) => join(root, "table", row);
  const bug = new Error("identity mismatch");
  const rows: { file: string; probed: boolean; ends?: "accepted" | "aborted"; kind?: "missing" | "blocked"; reasons: string[] }[] = [
    { file: put(at("works"), "works"), probed: true, ends: "accepted", reasons: [] },
    { file: put(at("defect"), "defect"), probed: true, ends: "aborted", reasons: [] },
    { file: put(at("blocked"), "blocked"), probed: true, kind: "blocked", reasons: ["port busy", "denied"] },
    { file: put(at("incomplete"), "incomplete"), probed: true, kind: "missing", reasons: ["loader absent"] },
    { file: put(at("refused"), "refused"), probed: false, reasons: [unapproved(at("refused"), "refused")] },
    { file: at("absent"), probed: false, reasons: [unreadable(at("absent"), "ENOENT")] },
  ];
  const approved = ["works", "defect", "blocked", "incomplete"].map(sha256);
  let lists: (typeof rows)[] = [[]], checked = 0;
  for (let length = 0; length <= 3; length++) {
    for (const list of lists) {
      const calls: string[] = [];
      const paths = list.map(row => row.file);
      const run = select(Object.freeze([...paths]) as string[], async file => {
        calls.push(file);
        const row = rows.find(entry => entry.file === file);
        if (row?.ends === "accepted") return file;
        if (row?.ends === "aborted") throw bug;
        throw new ToolchainUnavailable(row?.reasons ?? [], row?.kind);
      }, approved);
      const last = list.findIndex(row => row.ends);
      const reached = last < 0 ? list : list.slice(0, last + 1);
      if (reached.at(-1)?.ends === "accepted") assert.equal(await run, at("works"));
      else if (reached.at(-1)?.ends === "aborted") await assert.rejects(run, error => error === bug);
      else {
        const reasons = reached.flatMap(row => row.probed ? row.reasons.map(reason => row.file + ": " + reason) : row.reasons);
        const onlyRefused = reached.some(row => row.file === at("refused")) && !reached.some(row => row.probed);
        await refuses(run, onlyRefused ? ValidatorNotApproved : ToolchainUnavailable,
          reached.some(row => row.kind === "blocked") ? "blocked" : "missing", reasons.length ? reasons : ["no executable candidates"]);
      }
      assert.deepEqual(calls, reached.filter(row => row.probed).map(row => row.file), paths.join(" "));
      checked++;
    }
    lists = lists.flatMap(list => rows.map(row => [...list, row]));
  }
  assert.equal(checked, 1 + 6 + 36 + 216);
});

test("the approved list cannot be changed at run time", async () => {
  const file = put(join(root, "frozen/build"), "smuggled build");
  const digest = sha256("smuggled build");
  const before = [...approvedValidators];
  assert.ok(Object.isFrozen(approvedValidators));
  const list = approvedValidators as string[];
  for (const change of [() => list.push(digest), () => list.unshift(digest), () => list.splice(0, 1, digest),
    () => { list[0] = digest; }, () => { list.length = 0; }, () => { delete list[0]; }]) assert.throws(change, TypeError);
  assert.deepEqual(approvedValidators, before);
  // Each entry must be a full lowercase digest, or it could never match and would hide a typing error.
  assert.ok(before.length > 0);
  for (const entry of before) assert.match(entry, /^[0-9a-f]{64}$/);
  assert.equal(new Set(before).size, before.length);
  await refuses(select([file], noProbe), ValidatorNotApproved, "missing", [unapproved(file, "smuggled build")]);
});

test("discovery orders real files and lists each one once", async () => {
  const cache = join(root, "discovery/cache"), bin = join(root, "discovery/bin"), linked = join(root, "discovery/linked");
  const cached = (version: string) => join(cache, version, "solana-release/bin", name);
  const newest = put(cached("2.3.13"), "newest"), older = put(cached("2.3.9"), "older"), oldest = put(cached("1.18.26"), "oldest");
  put(cached("3.0.0"), "not executable", 0o600);
  mkdirSync(join(cache, "4.0.0"));
  // Versions compare as numbers, so 2.3.13 comes before 2.3.9.
  assert.deepEqual(candidates("", cache, ""), [newest, older, oldest]);
  // An alias such as this sorts before every version, so its target moves to the front, still listed once.
  symlinkSync("1.18.26", join(cache, "active"));
  const found = put(join(bin, name), "found");
  symlinkSync(bin, linked);
  const broken = join(root, "discovery/broken"), loop = join(root, "discovery/loop"), alias = join(root, "discovery/alias");
  for (const folder of [broken, loop, alias]) mkdirSync(folder);
  symlinkSync("nowhere", join(broken, name));
  symlinkSync(name, join(loop, name));
  symlinkSync(older, join(alias, name));
  // A hard link is a second file name, not an alias, so it stays a separate candidate.
  const hard = join(root, "discovery/hard", name);
  mkdirSync(dirname(hard));
  linkSync(found, hard);
  // A folder passes the execute check. Selection must still refuse it without a probe.
  const folder = join(root, "discovery/folder", name);
  mkdirSync(folder, { recursive: true });

  // The explicit argument is always passed here: leaving it out would read the host's own setting.
  const path = [linked, broken, bin, loop, alias, bin, dirname(folder), linked, dirname(hard)].join(delimiter);
  const paths = candidates("", cache, path);
  assert.deepEqual(paths, [oldest, newest, older, found, folder, hard]);
  assert.deepEqual(candidates("", noCache, path), [found, older, folder, hard]);
  assert.deepEqual(candidates("", noCache, [broken, loop].join(delimiter)), []);
  await refuses(select(paths, noProbe), ValidatorNotApproved, "missing", [
    unapproved(oldest, "oldest"), unapproved(newest, "newest"), unapproved(older, "older"),
    unapproved(found, "found"), unreadable(folder, "EISDIR"), unapproved(hard, "found"),
  ]);
});

test("duplicate paths passed directly are each checked and reported", async () => {
  const file = put(join(root, "duplicates/build"), "duplicate build");
  const absent = join(root, "duplicates/absent");
  await refuses(select([file, absent, file, absent], noProbe), ValidatorNotApproved, "missing", [
    unapproved(file, "duplicate build"), unreadable(absent, "ENOENT"), unapproved(file, "duplicate build"), unreadable(absent, "ENOENT"),
  ]);
  const calls: string[] = [];
  assert.equal(await select([absent, file, file], async path => { calls.push(path); return path; }, [sha256("duplicate build")]), file);
  assert.deepEqual(calls, [file]);
});

test("retargeting a link after discovery does not swap the candidate", async () => {
  const reviewed = put(join(root, "retarget/reviewed"), "reviewed build");
  const swapped = put(join(root, "retarget/swapped"), "swapped build");
  const link = join(root, "retarget/current");
  symlinkSync(reviewed, link);
  const approved = [sha256("reviewed build")];
  const paths = candidates(link, noCache, "");
  assert.deepEqual(paths, [reviewed]);
  rmSync(link);
  symlinkSync(swapped, link);
  assert.equal(await select(paths, async file => file, approved), reviewed);
  await refuses(select(candidates(link, noCache, ""), noProbe, approved), ValidatorNotApproved, "missing", [unapproved(swapped, "swapped build")]);
});

test("default arguments read only the setting, the home cache and PATH", () => {
  const home = join(root, "defaults/home"), bin = join(root, "defaults/bin"), work = join(root, "defaults/work");
  const cached = put(join(home, ".cache/bark-agave/2.3.13/solana-release/bin", name), "cached");
  const found = put(join(bin, name), "found");
  // The working folder holds a decoy, which an empty PATH entry would find in a shell.
  put(join(work, name), "decoy");
  const named = put(join(work, "named"), "named");
  const cases: [Record<string, string>, string[]][] = [
    [{ PATH: ["", bin, ""].join(delimiter) }, [cached, found]],
    [{}, [cached]],
    [{ PATH: bin, BARK_VALIDATOR_BIN: "" }, [cached, found]],
    [{ PATH: bin, BARK_VALIDATOR_BIN: "./named" }, [named]],
    [{ PATH: bin, BARK_VALIDATOR_BIN: "./gone" }, [join(work, "gone")]],
    // A bare name is searched on PATH only, never in the working folder.
    [{ PATH: bin, BARK_VALIDATOR_BIN: "named" }, [join(bin, "named")]],
  ];
  const code = "import { candidates } from " + JSON.stringify(import.meta.resolve("../src/selection.js")) + ";" +
    "console.log(JSON.stringify(JSON.parse(process.argv[1]).map(settings => {" +
    "delete process.env.PATH; delete process.env.BARK_VALIDATOR_BIN; Object.assign(process.env, settings); return candidates(); })));";
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", code, JSON.stringify(cases.map(([settings]) => settings))],
    { cwd: work, env: { HOME: home }, encoding: "utf8", timeout: 60_000 });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout), cases.map(([, expected]) => expected));
});

// The localnet self test turns a refusal into the exit code of its process. Its own exit checks need
// the opt-in localnet lane. These runs stop inside selection, so they are safe offline.
test("a refused toolchain ends the self test with exit code 2", () => {
  const home = join(root, "exit/home"), bin = join(root, "exit/bin"), absent = join(root, "exit/absent");
  mkdirSync(home, { recursive: true });
  // This fake leaves a marker file when it runs.
  const script = "#!/bin/sh\n: > \"$0.ran\"\n";
  const fake = put(join(bin, name), script);
  const probe = (settings: Record<string, string>) => spawnSync(process.execPath,
    [fileURLToPath(new URL("../../test/self.localnet.mjs", import.meta.url)), "--probe"], { cwd: home, encoding: "utf8", timeout: 60_000,
      env: { HOME: home, PATH: home, TMPDIR: home, BARK_FRONTIER_PROFILE: "test", BARK_LOCALNET: "1", ...settings } });
  const cases: [Record<string, string>, string][] = [
    [{}, "no executable candidates"],
    [{ BARK_VALIDATOR_BIN: absent }, unreadable(absent, "ENOENT")],
    [{ BARK_VALIDATOR_BIN: fake }, unapproved(fake, script)],
    [{ PATH: bin }, unapproved(fake, script)],
  ];
  for (const [settings, reason] of cases) {
    const { status, stdout, stderr } = probe(settings);
    assert.deepEqual({ status, stdout, stderr }, { status: 2, stdout: "", stderr: "blocked: toolchain missing: " + reason + "\n" });
  }
  assert.ok(!existsSync(fake + ".ran"), "an unapproved binary ran");
  // Controls: an ordinary failure has another exit code, and the fake does leave its marker when run.
  const failed = probe({ BARK_LOCALNET: "0" });
  assert.equal(failed.status, 1, failed.stderr);
  assert.equal(spawnSync(fake, [], { env: {}, timeout: 60_000 }).status, 0);
  assert.ok(existsSync(fake + ".ran"));
});
