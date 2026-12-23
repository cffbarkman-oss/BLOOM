// w15-10 (23 Dec 2026): the frozen-register pin check, on synthetic trees in the OS temp folder only.
// The real docs/ files are only ever read or copied from, never written.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs, {
  cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FROZEN_DIRS, PINS, checkPins, pinDigest, pinTableProblems, selfTest } from "./history-pins.mjs";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const SCRIPT = join(REPO, "scripts/history-pins.mjs");

/** The synthetic register: two levels of frozen files, and one pinned file outside the frozen directory. */
const FILES = {
  "reg/STATUS.md": "status\n",
  "reg/notes/00-first.md": "first note\n",
  "reg/notes/INDEX.md": "index\n",
  "reg/notes/sub/deep.md": "deep\n",
};
const DIRS = ["reg/notes"];
/** Written here from scratch, so the code under test does not supply its own expected digests. */
const digestOf = bytes => {
  const hex = createHash("sha256").update(bytes).digest("hex");
  return [hex.slice(0, 16), hex.slice(16, 32), hex.slice(32, 48), hex.slice(48)].join("-");
};
const TABLE = Object.entries(FILES).map(([path, text]) => [path, digestOf(text)]);

const put = (root, path, bytes) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), bytes);
};

/** A fresh temp folder with the register in repo/ and an unrelated outside/ next to it. */
function tree(t, order = Object.keys(FILES)) {
  const base = mkdtempSync(join(tmpdir(), "bark-history-pins-test."));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "repo");
  const outside = join(base, "outside");
  mkdirSync(outside);
  for (const path of order) put(root, path, FILES[path]);
  return { base, root, outside };
}

/** Every entry below a folder with its type and content. Links are not resolved. */
function listing(dir, prefix = "") {
  return readdirSync(join(dir, prefix)).sort().flatMap(name => {
    const path = join(prefix, name);
    const info = lstatSync(join(dir, path));
    if (info.isDirectory()) return [[path, "directory"], ...listing(dir, path)];
    if (info.isSymbolicLink()) return [[path, "link", readlinkSync(join(dir, path))]];
    return [[path, "file", info.mtimeMs, readFileSync(join(dir, path), "hex")]];
  });
}

/** The real pinned files in a disposable folder, for runs of the command line. */
function realCopy(t) {
  const base = mkdtempSync(join(tmpdir(), "bark-history-pins-cli."));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "repo");
  for (const [path] of PINS) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    cpSync(join(REPO, path), join(root, path));
  }
  return { base, root };
}

const cli = (cwd, args = [], script = SCRIPT) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", timeout: 120_000 });

test("pinDigest groups the published SHA-256 test vectors", () => {
  // FIPS 180-4 examples: the empty message and "abc".
  assert.equal(pinDigest(""), "e3b0c44298fc1c14-9afbf4c8996fb924-27ae41e4649b934c-a495991b7852b855");
  assert.equal(pinDigest(Buffer.from("abc")), "ba7816bf8f01cfea-414140de5dae2223-b00361a396177a9c-b410ff61f20015ad");
  // Raw bytes are hashed, so two invalid UTF-8 sequences stay different.
  assert.notEqual(pinDigest(Buffer.from([0xff])), pinDigest(Buffer.from([0xfe])));
});

test("an unchanged register passes every time and nothing is written", t => {
  const { base, root } = tree(t);
  const before = listing(base);
  for (let run = 0; run < 5; run += 1) assert.deepEqual(checkPins(root, TABLE, DIRS), []);
  assert.deepEqual(listing(base), before);
});

test("each pinned file fails alone when missing, edited or replaced", async t => {
  const bytesOf = path => Buffer.from(FILES[path]);
  const cases = {
    "removed": [": frozen file removed", (root, path) => rmSync(join(root, path))],
    "emptied": [": frozen file changed (sha256 differs)", (root, path) => writeFileSync(join(root, path), "")],
    "one byte appended": [": frozen file changed (sha256 differs)", (root, path) => writeFileSync(join(root, path), FILES[path] + "\n")],
    "last byte cut": [": frozen file changed (sha256 differs)", (root, path) => writeFileSync(join(root, path), bytesOf(path).subarray(0, -1))],
    "line ending rewritten": [": frozen file changed (sha256 differs)", (root, path) => writeFileSync(join(root, path), FILES[path].replace("\n", "\r\n"))],
    "replaced by a directory": [": frozen file is not a regular file (directory)", (root, path) => {
      rmSync(join(root, path));
      mkdirSync(join(root, path));
    }],
  };
  for (const [name, [problem, change]] of Object.entries(cases)) {
    await t.test(name, t => {
      for (const path of Object.keys(FILES)) {
        const { root } = tree(t);
        change(root, path);
        assert.deepEqual(checkPins(root, TABLE, DIRS), [path + problem], path);
      }
    });
  }
});

test("a flip of any bit in a pinned file is reported", t => {
  const { root } = tree(t);
  const path = "reg/notes/INDEX.md";
  const original = Buffer.from(FILES[path]);
  for (let bit = 0; bit < original.length * 8; bit += 1) {
    const changed = Buffer.from(original);
    changed[bit >> 3] ^= 1 << (bit & 7);
    writeFileSync(join(root, path), changed);
    assert.deepEqual(checkPins(root, TABLE, DIRS), [path + ": frozen file changed (sha256 differs)"], "bit " + bit);
  }
  writeFileSync(join(root, path), original);
  assert.deepEqual(checkPins(root, TABLE, DIRS), []);
});

test("an extra file anywhere in a frozen directory is reported", t => {
  for (const extra of ["reg/notes/zz.md", "reg/notes/.hidden", "reg/notes/index.md.bak", "reg/notes/sub/new.md",
    "reg/notes/new/deeper/x.md", "reg/notes/caf\u00e9.md", "reg/notes/with space.md", "reg/notes/back\\slash.md", "reg/notes/line\nbreak.md"]) {
    const { root } = tree(t);
    // The bytes of a pinned file do not make an unpinned copy acceptable.
    put(root, extra, FILES["reg/notes/INDEX.md"]);
    assert.deepEqual(checkPins(root, TABLE, DIRS), [extra + ": file added to a frozen tree"]);
  }
});

test("files beside the frozen directory and empty subdirectories are not reported", t => {
  const { root } = tree(t);
  put(root, "reg/unrelated.md", "x\n");
  put(root, "reg/notes-2/other.md", "x\n");
  mkdirSync(join(root, "reg/notes/empty"));
  assert.deepEqual(checkPins(root, TABLE, DIRS), []);
});

test("a rename is reported as one file added and one removed", t => {
  const { root } = tree(t);
  renameSync(join(root, "reg/notes/sub/deep.md"), join(root, "reg/notes/sub/moved.md"));
  assert.deepEqual(checkPins(root, TABLE, DIRS), [
    "reg/notes/sub/moved.md: file added to a frozen tree",
    "reg/notes/sub/deep.md: frozen file removed",
  ]);
});

test("an unpinned symlink in a frozen directory is refused whatever it points to", t => {
  for (const [name, target] of Object.entries({
    "a pinned file": "INDEX.md",
    "a frozen subdirectory": "sub",
    "its own directory": ".",
    "a file outside the root": "../../../outside/secret.md",
    "a directory outside the root": "../../../outside",
    "nothing": "no-such-file",
    "itself": "link.md",
  })) {
    const { root, outside } = tree(t);
    writeFileSync(join(outside, "secret.md"), "outside\n");
    symlinkSync(target, join(root, "reg/notes/link.md"));
    assert.deepEqual(checkPins(root, TABLE, DIRS),
      ["reg/notes/link.md: not a regular file in a frozen tree (symlink at reg/notes/link.md)"], "link to " + name);
  }
});

test("a symlink in place of a pinned file is refused even with equal bytes", t => {
  for (const path of Object.keys(FILES)) {
    const { root, outside } = tree(t);
    renameSync(join(root, path), join(outside, "same-bytes.md"));
    symlinkSync(join(outside, "same-bytes.md"), join(root, path));
    assert.equal(readFileSync(join(root, path), "utf8"), FILES[path]);
    const refused = path + ": frozen file is not a regular file (symlink at " + path + ")";
    assert.deepEqual(checkPins(root, TABLE, DIRS), path.startsWith("reg/notes/")
      ? [path + ": not a regular file in a frozen tree (symlink at " + path + ")", refused]
      : [refused]);
  }
});

test("a symlinked parent directory is refused although all bytes match", async t => {
  // lstat follows a link in any path component but the last, so each level needs its own look.
  const under = prefix => Object.keys(FILES).filter(path => path.startsWith(prefix + "/"));
  const behind = (link, paths) => paths.map(path => path + ": frozen file is not a regular file (symlink at " + link + ")");
  const cases = {
    "reg": ["reg/notes/: frozen directory is not a real directory (symlink at reg)", ...behind("reg", under("reg"))],
    "reg/notes": ["reg/notes/: frozen directory is not a real directory (symlink at reg/notes)", ...behind("reg/notes", under("reg/notes"))],
    "reg/notes/sub": ["reg/notes/sub: not a regular file in a frozen tree (symlink at reg/notes/sub)", ...behind("reg/notes/sub", under("reg/notes/sub"))],
  };
  for (const [link, problems] of Object.entries(cases)) {
    await t.test(link, t => {
      const { root, outside } = tree(t);
      renameSync(join(root, link), join(outside, "moved"));
      symlinkSync(join(outside, "moved"), join(root, link));
      for (const [path, text] of Object.entries(FILES)) assert.equal(readFileSync(join(root, path), "utf8"), text);
      assert.deepEqual(checkPins(root, TABLE, DIRS), problems);
    });
  }
});

test("a checkout reached through a symlink is still checked", t => {
  const { base, root } = tree(t);
  symlinkSync("repo", join(base, "alias"));
  assert.deepEqual(checkPins(join(base, "alias"), TABLE, DIRS), []);
  writeFileSync(join(root, "reg/STATUS.md"), "edited\n");
  assert.deepEqual(checkPins(join(base, "alias"), TABLE, DIRS), ["reg/STATUS.md: frozen file changed (sha256 differs)"]);
});

test("a missing or replaced frozen directory is named with every file it held", t => {
  const pinned = Object.keys(FILES).filter(path => path.startsWith("reg/notes/"));
  const { root } = tree(t);
  rmSync(join(root, "reg/notes"), { recursive: true });
  const removed = pinned.map(path => path + ": frozen file removed");
  assert.deepEqual(checkPins(root, TABLE, DIRS), ["reg/notes/: frozen directory is missing", ...removed]);
  writeFileSync(join(root, "reg/notes"), "a file now\n");
  assert.deepEqual(checkPins(root, TABLE, DIRS), ["reg/notes/: frozen directory is not a real directory (file)", ...removed]);
  assert.deepEqual(checkPins(join(root, "no-such-root"), TABLE, DIRS),
    ["reg/notes/: frozen directory is missing", ...TABLE.map(([path]) => path + ": frozen file removed")]);
});

test("a named pipe is refused without being opened", t => {
  const { root } = tree(t);
  execFileSync("mkfifo", [join(root, "reg/notes/pipe")]);
  assert.deepEqual(checkPins(root, TABLE, DIRS), ["reg/notes/pipe: not a regular file in a frozen tree (special file at reg/notes/pipe)"]);
});

test("a path the file system cannot inspect is a problem, not a pass", t => {
  const { root } = tree(t);
  const path = "reg/z" + "z".repeat(400);
  assert.deepEqual(checkPins(root, [...TABLE, [path, digestOf("")]], DIRS),
    [path + ": frozen file is not a regular file (cannot inspect " + path + ": ENAMETOOLONG)"]);
});

test("a read failure is reported, neither passed nor thrown", async t => {
  const refuse = () => { throw Object.assign(new Error("synthetic refusal"), { code: "EACCES" }); };
  const cases = {
    readFileSync: TABLE.map(([path]) => path + ": frozen file cannot be read (EACCES)"),
    readdirSync: ["reg/notes/: frozen directory cannot be read (EACCES)"],
    lstatSync: ["reg/notes/: frozen directory is not a real directory (cannot inspect reg: EACCES)",
      ...TABLE.map(([path]) => path + ": frozen file is not a regular file (cannot inspect reg: EACCES)")],
  };
  for (const [name, problems] of Object.entries(cases)) {
    await t.test(name, t => {
      const { root } = tree(t);
      const mocked = t.mock.method(fs, name, refuse);
      syncBuiltinESMExports();
      let found;
      try {
        found = checkPins(root, TABLE, DIRS);
      } finally {
        mocked.mock.restore();
        syncBuiltinESMExports();
      }
      assert.deepEqual(found, problems);
      assert.deepEqual(checkPins(root, TABLE, DIRS), []);
    });
  }
});

const GOOD = TABLE[0][1];
const DAMAGED_TABLES = {
  "no pins": [[], DIRS, ["pin table: no pins"]],
  "null pins": [null, DIRS, ["pin table: no pins"]],
  "pins as an object": [Object.fromEntries(TABLE), DIRS, ["pin table: no pins"]],
  "no frozen directories": [TABLE, [], ["pin table: no frozen directories"]],
  "a string for the directories": [TABLE, "reg/notes", ["pin table: no frozen directories"]],
  "a hole": [[, ...TABLE], DIRS, ["pin table: entry 0 is not a [path, digest] pair"]],
  "an array-like object": [[{ 0: "reg/A.md", 1: GOOD, length: 2 }, ...TABLE], DIRS, ["pin table: entry 0 is not a [path, digest] pair"]],
  "a bare path": [["reg/A.md", ...TABLE], DIRS, ["pin table: entry 0 is not a [path, digest] pair"]],
  "a path without a digest": [[["reg/A.md"], ...TABLE], DIRS, ["pin table: entry 0 is not a [path, digest] pair"]],
  "a third field": [[["reg/A.md", GOOD, GOOD], ...TABLE], DIRS, ["pin table: entry 0 is not a [path, digest] pair"]],
  "a duplicate": [[TABLE[0], ...TABLE], DIRS, ["pin table: entry 1 (reg/STATUS.md) is a duplicate or out of order"]],
  "two entries swapped": [[TABLE[1], TABLE[0], TABLE[2], TABLE[3]], DIRS, ["pin table: entry 1 (reg/STATUS.md) is a duplicate or out of order"]],
  "no pin under a frozen directory": [TABLE.slice(0, 1), DIRS, ["pin table: frozen directory 0 (reg/notes) has no pinned file"]],
  "a frozen directory with a shared name prefix": [TABLE, ["reg/note"], ["pin table: frozen directory 0 (reg/note) has no pinned file"]],
  "every fault at once": [[["../x", GOOD], ["reg/notes/b.md", "x"], ["reg/notes/a.md", GOOD]], ["reg/notes", ".."], [
    "pin table: entry 0 has no plain repository-relative path",
    "pin table: entry 1 (reg/notes/b.md) has a malformed digest",
    "pin table: entry 2 (reg/notes/a.md) is a duplicate or out of order",
    "pin table: frozen directory 1 has no plain repository-relative path",
  ]],
};

test("a damaged pin table is refused with the entry at fault", async t => {
  for (const [name, [pins, dirs, problems]] of Object.entries(DAMAGED_TABLES)) {
    await t.test(name, t => {
      assert.deepEqual(pinTableProblems(pins, dirs), problems);
      // The register on disk is intact, so only the table can be the reason.
      assert.deepEqual(checkPins(tree(t).root, pins, dirs), problems);
    });
  }
});

test("a digest other than four groups of lowercase hex is refused", t => {
  const { root } = tree(t);
  const bare = GOOD.replaceAll("-", "");
  for (const digest of ["", GOOD.slice(1), GOOD + "0", GOOD + "\n", " " + GOOD, GOOD.toUpperCase(), bare, "sha256:" + bare,
    GOOD.replace(/^./, "g"), GOOD.replaceAll("-", "_"), GOOD + "-" + GOOD, undefined, null, 0, [GOOD], { toString: () => GOOD }]) {
    assert.deepEqual(checkPins(root, [[TABLE[0][0], digest], ...TABLE.slice(1)], DIRS),
      ["pin table: entry 0 (reg/STATUS.md) has a malformed digest"], String(digest));
  }
});

test("a path that could leave the root is refused before any file is touched", t => {
  const { root, outside } = tree(t);
  writeFileSync(join(outside, "x.md"), "outside\n");
  const calls = ["lstatSync", "readdirSync", "readFileSync"].map(name => t.mock.method(fs, name));
  syncBuiltinESMExports();
  try {
    // The first entries name a real file whose digest is right, which the old check accepted.
    for (const path of ["../outside/x.md", "reg/../../outside/x.md", "reg/notes/../../../outside/x.md", join(outside, "x.md"),
      "..", ".", "", "/", "/reg/STATUS.md", "./reg/STATUS.md", "reg/./STATUS.md", "reg//STATUS.md", "reg/STATUS.md/", "reg/STATUS.md\n",
      "reg\\STATUS.md", "C:/reg/STATUS.md", "reg/STATUS.md\0", "reg/\u0405TATUS.md", undefined, null, 7, ["reg/STATUS.md"]]) {
      assert.deepEqual(checkPins(root, [[path, digestOf("outside\n")], ...TABLE], DIRS),
        ["pin table: entry 0 has no plain repository-relative path"], String(path));
      assert.deepEqual(checkPins(root, TABLE, [...DIRS, path]),
        ["pin table: frozen directory 1 has no plain repository-relative path"], String(path));
    }
    assert.deepEqual(calls.map(call => call.mock.callCount()), [0, 0, 0]);
  } finally {
    for (const call of calls) call.mock.restore();
    syncBuiltinESMExports();
  }
  assert.deepEqual(checkPins(root, TABLE, DIRS), []);
});

test("a name that only starts with dots is an ordinary name", t => {
  const { root } = tree(t);
  const pins = [["..reg/...md", digestOf("x\n")], [".reg/.md", digestOf("x\n")], ...TABLE];
  for (const [path] of pins.slice(0, 2)) put(root, path, "x\n");
  assert.deepEqual(checkPins(root, pins, DIRS), []);
});

test("the report is the same for every run and every creation order, and the inputs stay unchanged", t => {
  const pins = Object.freeze(TABLE.map(pin => Object.freeze([...pin])));
  const dirs = Object.freeze([...DIRS]);
  const reports = [];
  for (const order of [Object.keys(FILES), Object.keys(FILES).reverse()]) {
    const { root } = tree(t, order);
    const extras = ["reg/notes/b.md", "reg/notes/B.md", "reg/notes/a/z.md", "reg/notes/10.md", "reg/notes/9.md"];
    for (const path of order[0] === Object.keys(FILES)[0] ? extras : extras.reverse()) put(root, path, "x\n");
    symlinkSync("INDEX.md", join(root, "reg/notes/link.md"));
    rmSync(join(root, "reg/notes/00-first.md"));
    writeFileSync(join(root, "reg/STATUS.md"), "edited\n");
    for (let run = 0; run < 3; run += 1) reports.push(checkPins(root, pins, dirs));
  }
  for (const report of reports) {
    assert.deepEqual(report, [
      "reg/notes/link.md: not a regular file in a frozen tree (symlink at reg/notes/link.md)",
      "reg/notes/10.md: file added to a frozen tree",
      "reg/notes/9.md: file added to a frozen tree",
      "reg/notes/B.md: file added to a frozen tree",
      "reg/notes/a/z.md: file added to a frozen tree",
      "reg/notes/b.md: file added to a frozen tree",
      "reg/STATUS.md: frozen file changed (sha256 differs)",
      "reg/notes/00-first.md: frozen file removed",
    ]);
  }
});

test("the committed table is sound and matches the checkout it is read from", () => {
  assert.deepEqual(FROZEN_DIRS, ["docs/handoff"]);
  assert.deepEqual(pinTableProblems(), []);
  // The one frozen file outside docs/handoff/ is not covered by a directory listing.
  assert.deepEqual(PINS.map(([path]) => path).filter(path => !path.startsWith("docs/handoff/")), ["docs/frontier/STATUS.md"]);
  for (const [path, digest] of PINS) assert.equal(digestOf(readFileSync(join(REPO, path))), digest, path);
  assert.deepEqual(checkPins(REPO), []);
});

test("the built-in self-test passes here and fails when the source tree is not clean", t => {
  assert.deepEqual(selfTest(REPO), []);
  const { root } = realCopy(t);
  writeFileSync(join(root, "docs/handoff/INDEX.md"), "edited\n");
  const failures = selfTest(root);
  assert.ok(failures.some(line => line.startsWith("clean copy: ") && line.includes("docs/handoff/INDEX.md: frozen file changed")), JSON.stringify(failures));
});

test("the command line checks by default and exits nonzero on faults", t => {
  const { base, root } = realCopy(t);
  const before = listing(base);
  for (const args of [[], ["--check"]]) {
    const run = cli(root, args);
    assert.deepEqual([run.status, run.stdout, run.stderr], [0, "history pins ok: " + PINS.length + " frozen files unchanged\n", ""]);
  }
  const printed = cli(root, ["--print"]);
  assert.deepEqual([printed.status, printed.stderr], [0, ""]);
  assert.deepEqual(printed.stdout.trimEnd().split("\n").map(line => JSON.parse(line)), PINS);
  for (const args of [["--write"], ["--check", "--print"], [""]]) {
    const run = cli(root, args);
    assert.deepEqual([run.status, run.stdout], [2, ""], args.join(" "));
    assert.match(run.stderr, /^usage: /);
  }
  assert.deepEqual(listing(base), before);

  // A pinned pipe would block a reader for ever; the child's time limit turns that into a failure.
  rmSync(join(root, "docs/handoff/INDEX.md"));
  execFileSync("mkfifo", [join(root, "docs/handoff/INDEX.md")]);
  const refused = cli(root);
  assert.deepEqual([refused.status, refused.signal, refused.stdout], [1, null, ""]);
  assert.match(refused.stderr, /^ {2}- docs\/handoff\/INDEX\.md: frozen file is not a regular file \(special file at docs\/handoff\/INDEX\.md\)$/m);
});

test("a run through a symlinked checkout still checks", t => {
  const { base, root } = realCopy(t);
  symlinkSync(join(REPO, "scripts"), join(base, "scripts"));
  const script = join(base, "scripts/history-pins.mjs");
  const clean = cli(root, ["--check"], script);
  assert.deepEqual([clean.status, clean.stdout], [0, "history pins ok: " + PINS.length + " frozen files unchanged\n"]);
  rmSync(join(root, "docs/frontier/STATUS.md"));
  const broken = cli(root, ["--check"], script);
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /docs\/frontier\/STATUS\.md: frozen file removed/);
});

test("the digest listing names what it cannot pin and fails", t => {
  const { root } = realCopy(t);
  for (const path of ["docs/frontier/STATUS.md", "docs/handoff/INDEX.md"]) {
    renameSync(join(root, path), join(root, "moved.md"));
    symlinkSync(join(root, "moved.md"), join(root, path));
    const run = cli(root, ["--print"]);
    assert.equal(run.status, 1);
    assert.ok(run.stderr.includes("  - " + path + ": ") && run.stderr.includes("(symlink at " + path + ")"), run.stderr);
    assert.deepEqual(run.stdout.trimEnd().split("\n").map(line => JSON.parse(line)), PINS.filter(([pinned]) => pinned !== path));
    rmSync(join(root, path));
    renameSync(join(root, "moved.md"), join(root, path));
  }
});
