// w15-12: status grammar, path hints and exit codes of scripts/runner-preflight.mjs.
// Synthetic only. Buffers are built by hand, and the CLI runs against a stub `git`
// in a temporary folder: no repository is read, and no real Git command runs.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseStatus } from "./runner-preflight.mjs";

const SCRIPT = fileURLToPath(new URL("./runner-preflight.mjs", import.meta.url));

/** Joins records the way `git status -z` does: a NUL after each, nothing before the first. */
const listing = (...records) => Buffer.concat(records.flatMap(record => [Buffer.from(record), Buffer.from([0])]));
const only = (...records) => {
  const entries = parseStatus(listing(...records));
  assert.equal(entries.length, 1);
  return entries[0];
};

test("only an empty listing has no entries", () => {
  assert.deepEqual(parseStatus(Buffer.alloc(0)), []);
  assert.deepEqual(parseStatus(listing("?? a")), [{ status: "??", path: "a", classification: "unknown" }]);
});

test("known registers and tool outputs carry their generator", () => {
  const address = "1".repeat(32);
  const known = [
    ["docs/claims.md", "generated register", "scripts/claims.mjs"],
    ["packages/api-client/src/generated.ts", "generated register", "scripts/gen-api-client.mjs"],
    [".bark-data/events.jsonl", "known tool output", "scripts/serve.mjs"],
    ["docs/e2e-golden.json", "known tool output", "scripts/e2e.mjs"],
    ["docs/eval/holdout-2026-12-06.md", "known tool output", "scripts/eval-holdout.mjs"],
    ["fixtures/recorded/devnet/" + address + "-" + "2".repeat(12) + ".recorded.json", "known tool output", "scripts/capture-tx.mjs"],
    ["fixtures/recorded/devnet/" + address + "/manifest.recorded.json", "known tool output", "scripts/discover-tx.mjs"],
    ["packages/frontier-solana/test/fixtures/recorded/devnet/meteora-probe.2026-12-06.json", "known tool output", "scripts/frontier/meteora-probe.mjs"],
  ];
  assert.deepEqual(
    parseStatus(listing(...known.map(([path]) => " M " + path))),
    known.map(([path, classification, source]) => ({ status: " M", path, classification, source })),
  );
});

test("a path that only resembles a known one is unknown", () => {
  const near = [
    "scripts/runner-preflight.mjs", "packages/ledger/src/index.ts", "docs/claims.md.orig", "docs/Claims.md",
    "docs/claims.md ", " docs/claims.md", "docs/claims.md\n", "./docs/claims.md", "/docs/claims.md", "../docs/claims.md",
    "docs//claims.md", "docs\\claims.md", "x/docs/claims.md", ".bark-demo.html/", ".bark-demo.html/inner",
    "docs/eval/holdout-2026-12-06.md\n", "docs/eval/holdout-2026-12-6.md", "x/docs/eval/holdout-2026-12-06.md",
    "fixtures/recorded/testnet/" + "1".repeat(32) + "/manifest.recorded.json",
    "__proto__", "constructor", "toString",
  ];
  assert.deepEqual(
    parseStatus(listing(...near.map(path => "?? " + path))),
    near.map(path => ({ status: "??", path, classification: "unknown" })),
  );
});

test("spaces, dashes, quotes and control characters stay part of one path", () => {
  const paths = [
    "two words.txt", "  leading and trailing  ", "-rf", "--json", "-- x", "tab\there", "line\nbreak", "line\r\nbreak",
    "\"quoted\"", "back\\slash", "a -> b", "?? nested", "R  a", "\u001b[2J", "caf\u00e9/\u65e5\u672c \u{1f436}.md", "nested repository/",
  ];
  const entries = parseStatus(listing(...paths.map(path => " M " + path)));
  assert.deepEqual(entries.map(entry => entry.path), paths);
  assert.ok(entries.every(entry => entry.status === " M" && entry.classification === "unknown" && !("pathBytesHex" in entry)));
});

test("a path listed twice is reported twice", () => {
  // `git rm --cached x` leaves x both deleted from the index and untracked.
  assert.deepEqual(parseStatus(listing("D  docs/claims.md", "?? docs/claims.md")).map(entry => entry.status), ["D ", "??"]);
});

test("exactly the status pairs that Git prints are accepted", () => {
  const pairs = [
    " M", " T", " A", " D", " R", " C", "M ", "MM", "MT", "MD", "T ", "TM", "TT", "TD", "A ", "AM", "AT", "AD",
    "R ", "RM", "RT", "RD", "C ", "CM", "CT", "CD", "D ", "DA", "DR", "DC", "DD", "AU", "UD", "UA", "DU", "AA", "UU", "??",
  ];
  const parses = buffer => {
    try { return parseStatus(buffer); } catch { return undefined; }
  };
  const accepted = [];
  const tail = Buffer.from(" new\0");
  const tailWithSource = Buffer.from(" new\0old\0");
  // All 65,536 byte pairs, which covers bytes that merely decode to a valid letter.
  for (let x = 0; x < 256; x += 1) {
    for (let y = 0; y < 256; y += 1) {
      const code = Buffer.from([x, y]);
      const alone = parses(Buffer.concat([code, tail]));
      const moved = parses(Buffer.concat([code, tailWithSource]));
      if (alone === undefined && moved === undefined) continue;
      const pair = code.toString("latin1");
      accepted.push(pair);
      const expected = { status: pair, path: "new", classification: "unknown" };
      if (/[RC]/.test(pair)) {
        assert.equal(alone, undefined, pair + " needs a source path");
        assert.deepEqual(moved, [{ ...expected, originalPath: "old", originalClassification: "unknown" }]);
      } else {
        assert.deepEqual(alone, [expected]);
        assert.equal(moved, undefined, pair + " takes no source path");
      }
    }
  }
  assert.deepEqual(accepted.sort(), pairs.sort());
});

test("every merge conflict is one blocking entry and keeps its code", () => {
  for (const status of ["DD", "AU", "UD", "UA", "DU", "AA", "UU"]) {
    assert.deepEqual(only(status + " src/a b.ts"), { status, path: "src/a b.ts", classification: "unknown" });
    // The register hint comes from the path; the status still shows the conflict.
    assert.deepEqual(only(status + " docs/claims.md"), {
      status, path: "docs/claims.md", classification: "generated register", source: "scripts/claims.mjs",
    });
  }
});

test("a rename or copy reads the destination first, then the source", () => {
  for (const status of ["R ", "C ", " R", " C", "RM", "CD", "DR"]) {
    assert.deepEqual(
      parseStatus(listing(status + " to here.ts", "from -> there.ts", "?? next")),
      [
        { status, path: "to here.ts", classification: "unknown", originalPath: "from -> there.ts", originalClassification: "unknown" },
        { status: "??", path: "next", classification: "unknown" },
      ],
    );
  }
  // A source shaped like a status record is still a path.
  const [moved, ...rest] = parseStatus(listing("R  new", "?? old", " M last"));
  assert.equal(moved.originalPath, "?? old");
  assert.deepEqual(rest, [{ status: " M", path: "last", classification: "unknown" }]);
});

test("a move between categories is unknown and names no generator", () => {
  assert.deepEqual(only("R  docs/claims.md", "src/notes.md"), {
    status: "R ", path: "docs/claims.md", classification: "unknown",
    originalPath: "src/notes.md", originalClassification: "unknown",
  });
  assert.deepEqual(only("R  src/notes.md", "docs/claims.md"), {
    status: "R ", path: "src/notes.md", classification: "unknown",
    originalPath: "docs/claims.md", originalClassification: "generated register", originalSource: "scripts/claims.mjs",
  });
  assert.deepEqual(only("C  labels.jsonl", "docs/claims.md"), {
    status: "C ", path: "labels.jsonl", classification: "unknown",
    originalPath: "docs/claims.md", originalClassification: "generated register", originalSource: "scripts/claims.mjs",
  });
  assert.deepEqual(only("R  docs/eval/holdout-2026-12-07.md", "docs/eval/holdout-2026-12-06.md"), {
    status: "R ", path: "docs/eval/holdout-2026-12-07.md", classification: "known tool output", source: "scripts/eval-holdout.mjs",
    originalPath: "docs/eval/holdout-2026-12-06.md", originalClassification: "known tool output", originalSource: "scripts/eval-holdout.mjs",
  });
});

test("bytes that are not UTF-8 never alias a known path", () => {
  // An overlong "/", and a stray byte. Both decode to text with U+FFFD.
  const overlong = Buffer.concat([Buffer.from("docs"), Buffer.from([0xc0, 0xaf]), Buffer.from("claims.md")]);
  const stray = Buffer.concat([Buffer.from("docs/claims.md"), Buffer.from([0xff])]);
  for (const bytes of [overlong, stray]) {
    const entry = only(Buffer.concat([Buffer.from("?? "), bytes]));
    assert.equal(entry.classification, "unknown");
    assert.equal(entry.pathBytesHex, bytes.toString("hex"));
    const moved = only("R  docs/claims.md", bytes);
    assert.equal(moved.classification, "unknown");
    assert.equal(moved.originalPathBytesHex, bytes.toString("hex"));
    assert.equal("pathBytesHex" in moved, false);
  }
  // These are valid UTF-8, so the text is exact and needs no hexadecimal copy.
  for (const path of ["\ufeffdocs/claims.md", "docs/\ufffdclaims.md"]) {
    assert.deepEqual(only("?? " + path), { status: "??", path, classification: "unknown" });
  }
});

test("a listing cut at any byte is refused or gives only its complete records", () => {
  const records = [["?? a b"], ["R  docs/claims.md", "old name"], ["UU src/x.ts"], [" M docs/claims.md"]];
  const whole = listing(...records.flat());
  const expected = parseStatus(whole);
  assert.equal(expected.length, records.length);
  // Maps each complete length to its number of entries.
  const complete = Object.fromEntries(records.map((_, index) => [listing(...records.slice(0, index + 1).flat()).length, index + 1]));
  complete[0] = 0;
  let refused = 0;
  for (let cut = 0; cut <= whole.length; cut += 1) {
    const part = whole.subarray(0, cut);
    if (cut in complete) assert.deepEqual(parseStatus(part), expected.slice(0, complete[cut]));
    else {
      assert.throws(() => parseStatus(part), /^Error: invalid or truncated Git porcelain record at byte \d+$/);
      refused += 1;
    }
  }
  assert.equal(refused, whole.length + 1 - 5);
});

test("a malformed record is refused with its byte offset", () => {
  const record = "invalid or truncated Git porcelain record at byte ";
  const status = "invalid Git porcelain status at byte ";
  const cases = [
    ["\0", record + 0], ["\0?? a\0", record + 0], ["?? a\0\0", record + 5], ["?? a\0?? b", record + 5],
    ["R  new\0", record + 7], ["R  new\0\0", record + 7], ["R  new\0old", record + 7],
    ["?? \0", status + 0], ["??\0", status + 0], ["a\0", status + 0], ["??a\0", status + 0], ["??\ta\0", status + 0],
    ["   a\0", status + 0], ["!! a\0", status + 0], ["?? a\0xx b\0", status + 5], ["## main\0", status + 0],
    ["1 .M N... 100644 a\0", status + 0], [" M a\n M b\n\0 X c\0", status + 11],
  ];
  for (const [text, message] of cases) {
    assert.throws(() => parseStatus(Buffer.from(text)), { name: "Error", message }, JSON.stringify(text));
  }
});

test("a value that is not a Buffer is refused, never read as clean", () => {
  for (const value of ["", "?? a\0", [], {}, { length: 0 }, new Uint8Array(0), new ArrayBuffer(8), 0, null, undefined]) {
    assert.throws(() => parseStatus(value), { name: "Error", message: "Git porcelain status must be a Buffer" });
  }
});

/** Makes a temporary folder with a stub `git` that prints fixed bytes and records its arguments. */
function stubGit(t, { stdout = "", stderr = "", finish = "exit 0" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "bark-runner-preflight.synthetic."));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(root, "stdout"), stdout);
  writeFileSync(join(root, "stderr"), stderr);
  writeFileSync(join(bin, "git"), [
    "#!/bin/sh", "printf '%s\\n' \"$@\" > '" + join(root, "arguments") + "'",
    "/bin/cat '" + join(root, "stdout") + "'", "/bin/cat '" + join(root, "stderr") + "' >&2", finish, "",
  ].join("\n"), { mode: 0o755 });
  const run = (args = [], { script = SCRIPT, path = bin, input } = {}) => {
    const result = spawnSync(process.execPath, [script, ...args], { cwd: root, env: { PATH: path }, encoding: "utf8", input, timeout: 60_000 });
    assert.ifError(result.error);
    return { code: result.status, stdout: result.stdout, stderr: result.stderr };
  };
  return { root, run };
}
const UNKNOWN = "worktree cleanliness is unknown";
const refusal = error => JSON.stringify({ clean: false, entries: [], error }) + "\n";

test("a clean tree exits 0 after one read-only status command", t => {
  const { root, run } = stubGit(t);
  assert.deepEqual(run(), { code: 0, stdout: "clean worktree\n", stderr: "" });
  assert.deepEqual(run(["--check"]), { code: 0, stdout: "clean worktree\n", stderr: "" });
  assert.deepEqual(run(["--json"]), { code: 0, stdout: '{"clean":true,"entries":[]}\n', stderr: "" });
  assert.equal(readFileSync(join(root, "arguments"), "utf8"),
    "--no-optional-locks\nstatus\n--porcelain=v1\n-z\n--untracked-files=all\n--ignore-submodules=none\n");
});

test("a dirty tree exits 1 with unchanged text and JSON", t => {
  const { run } = stubGit(t, { stdout: listing(" M docs/claims.md", "?? a\tb", "R  labels.jsonl", "old.jsonl", "UU -x") });
  const text = [
    ' M "docs/claims.md" \u2014 generated register', '?? "a\\tb" \u2014 unknown',
    'R  "labels.jsonl" (from "old.jsonl") \u2014 unknown', 'UU "-x" \u2014 unknown', "dirty worktree; no changes made", "",
  ].join("\n");
  assert.deepEqual(run(), { code: 1, stdout: text, stderr: "" });
  assert.deepEqual(run(["--check"]), { code: 1, stdout: text, stderr: "" });
  assert.deepEqual(run(["--json"]), {
    code: 1, stderr: "", stdout: '{"clean":false,"entries":['
      + '{"status":" M","path":"docs/claims.md","classification":"generated register","source":"scripts/claims.mjs"},'
      + '{"status":"??","path":"a\\tb","classification":"unknown"},'
      + '{"status":"R ","path":"labels.jsonl","classification":"unknown","originalPath":"old.jsonl","originalClassification":"unknown"},'
      + '{"status":"UU","path":"-x","classification":"unknown"}]}\n',
  });
});

test("a listing that is missing, broken or incomplete exits 2 and is never clean", t => {
  const failed = "Git status failed; " + UNKNOWN;
  const warned = "Git status printed a warning and no entries; " + UNKNOWN + " (run git status for details)";
  const cases = [
    [{ stderr: "fatal: not a git repository\n", finish: "exit 128" }, failed],
    [{ stdout: listing("?? a"), finish: "exit 1" }, failed],
    [{ finish: "kill -TERM $$" }, failed],
    [{ stdout: "?? a" }, "invalid or truncated Git porcelain record at byte 0"],
    [{ stdout: listing("?? a", "zz b") }, "invalid Git porcelain status at byte 5"],
    // Real Git also exits 0 when it skips an unreadable directory.
    [{ stderr: "warning: could not open directory 'locked/': Permission denied\n" }, warned],
  ];
  for (const [reply, message] of cases) {
    const { run } = stubGit(t, reply);
    assert.deepEqual(run(["--json"]), { code: 2, stdout: refusal(message), stderr: "" });
    assert.deepEqual(run(["--check"]), { code: 2, stdout: "", stderr: message + "\n" });
  }
  const { root, run } = stubGit(t);
  assert.deepEqual(run(["--json"], { path: join(root, "empty") }), { code: 2, stdout: refusal(failed), stderr: "" });
});

test("a warning does not hide the entries of a dirty tree", t => {
  const { run } = stubGit(t, { stdout: listing("?? a"), stderr: "warning: could not open directory 'locked/': Permission denied\n" });
  assert.deepEqual(run(["--json"]), {
    code: 1, stdout: '{"clean":false,"entries":[{"status":"??","path":"a","classification":"unknown"}]}\n', stderr: "",
  });
});

test("a run through a symlink still inspects the tree", t => {
  const { root, run } = stubGit(t, { stdout: listing("?? a") });
  const file = join(root, "linked.mjs");
  const folder = join(root, "linked");
  symlinkSync(SCRIPT, file);
  symlinkSync(fileURLToPath(new URL(".", import.meta.url)), folder);
  for (const script of [SCRIPT, file, join(folder, "runner-preflight.mjs")]) {
    assert.deepEqual(run([], { script }), { code: 1, stdout: '?? "a" \u2014 unknown\ndirty worktree; no changes made\n', stderr: "" });
  }
});

test("importing the module inspects nothing", t => {
  const { root, run } = stubGit(t, { stdout: listing("?? a") });
  const input = "import(" + JSON.stringify(new URL("./runner-preflight.mjs", import.meta.url).href) + ").then(m => console.log(typeof m.parseStatus));";
  assert.deepEqual(run([], { script: "-", input }), { code: 0, stdout: "function\n", stderr: "" });
  assert.equal(existsSync(join(root, "arguments")), false);
});

test("an unsupported argument exits 2 before Git runs", t => {
  const { root, run } = stubGit(t);
  const usage = "usage: node scripts/runner-preflight.mjs [--json|--check]";
  assert.deepEqual(run(["--fix"]), { code: 2, stdout: "", stderr: usage + "\n" });
  assert.deepEqual(run(["--check", "--json"]), { code: 2, stdout: refusal(usage), stderr: "" });
  assert.equal(existsSync(join(root, "arguments")), false);
});
