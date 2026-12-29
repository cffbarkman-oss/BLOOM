import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildR3AuditStatus, cell, renderR3AuditTable } from "./r3-audit-status.mjs";

// Every finding below is invented. No test reads or writes the repository's own registers.
const script = fileURLToPath(new URL("./r3-audit-status.mjs", import.meta.url));
const CLOSED = "closed (model review)";
const PENDING = "fixed (pending independent review)";
const CONFIRMED = "independent model review confirmed fixed (synthetic)";
const commit = "ab".repeat(20);

const r3 = (id, extra = {}) => ({
  id, severity: "medium", status: "open", title: "Synthetic " + id,
  statusSource: "docs/audit/SYNTHETIC.md#findings", commit: null, ...extra,
});
const f13 = (id, extra = {}) => r3(id, {
  status: "fixed", reviewStatus: CONFIRMED, statusSource: "docs/handoff/synthetic.md", commit: "self", ...extra,
});
const closed = { status: CLOSED, commit, reviewStatus: "synthetic verdict" };
const build = (first = [], second = []) => buildR3AuditStatus({ r3: first, f13: second });
const without = (finding, field) => {
  const copy = { ...finding };
  delete copy[field];
  return copy;
};
/** Split one table row the way a GFM parser does: a backslash escapes the next character. */
function gfmCells(line) {
  const cells = [""];
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\" && i + 1 < line.length) cells[cells.length - 1] += line[i] + line[++i];
    else if (line[i] === "|") cells.push("");
    else cells[cells.length - 1] += line[i];
  }
  assert.equal(cells.shift(), "");
  assert.equal(cells.pop(), "");
  return cells.map(value => value.trim());
}

/** A scratch repository holding only the two registers. */
function fixture(t, first, second = []) {
  const root = mkdtempSync(join(tmpdir(), "bark-r3-audit-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "docs/audit"), { recursive: true });
  const path = name => join(root, "docs/audit", name);
  const save = (name, value) => writeFileSync(path(name), JSON.stringify(value));
  save("R3-FINDINGS.json", first);
  save("F13-FINDINGS.json", second);
  const run = (args, entry = script) => spawnSync(process.execPath, [entry, ...args], { cwd: root, encoding: "utf8" });
  return { root, path, save, run, target: path("R3-OPEN.md") };
}

test("open and closed findings keep register order and exact counts", () => {
  const status = build([
    r3("R3-G7b-001"), r3("R3-G2-001", closed), r3("R3-G2-002", { status: PENDING }),
    r3("R3-G2-003", { ...closed, status: "reopened" }), r3("R3-RECON-001", closed),
  ], [f13("F13-ASTRA-001"), f13("F13-ASTRA-002", { reviewStatus: "review pending" })]);
  assert.deepEqual([status.total, status.closed, status.reopened], [7, 3, 1]);
  assert.deepEqual([...status.groups].map(([group, rows]) => [group, rows.map(row => row.status)]), [
    ["G7b", ["open"]], ["G2", [CLOSED, PENDING, "reopened"]], ["RECON", [CLOSED]], ["F13-ASTRA", [CLOSED, PENDING]],
  ]);

  const lines = renderR3AuditTable(status).split("\n");
  const first = lines.indexOf("| Group | Total | Closed (model review) | Reopened | Other unresolved |");
  assert.deepEqual(lines.slice(first + 2, first + 8), [
    "| G7b | 1 | 0 | 0 | 1 |", "| G2 | 3 | 1 | 1 | 1 |", "| RECON | 1 | 1 | 0 | 0 |",
    "| F13-ASTRA | 2 | 1 | 0 | 1 |", "| Total | 7 | 3 | 1 | 3 |", "",
  ]);
  // A fully closed group has no section, and a closed finding has no row.
  assert.deepEqual(lines.filter(line => line.startsWith("## ")), ["## G7b (1)", "## G2 (2)", "## F13-ASTRA (1)"]);
  assert.deepEqual(lines.filter(line => /^\| (?:R3|F13)-\w+-\d{3} /.test(line)), [
    "| R3-G7b-001 | medium | open | Synthetic R3-G7b-001 | [record](SYNTHETIC.md#findings) |",
    "| R3-G2-002 | medium | " + PENDING + " | Synthetic R3-G2-002 | [record](SYNTHETIC.md#findings) |",
    "| R3-G2-003 | medium | reopened | Synthetic R3-G2-003 | [record](SYNTHETIC.md#findings) |",
    "| F13-ASTRA-002 | medium | " + PENDING + " | Synthetic F13-ASTRA-002 | [record](../../docs/handoff/synthetic.md) |",
  ]);
});

test("empty registers render a zero total and no section", () => {
  const status = build();
  assert.equal(status.total, 0);
  const output = renderR3AuditTable(status);
  assert.match(output, /^\| Total \| 0 \| 0 \| 0 \| 0 \|$/m);
  assert.doesNotMatch(output, /^## /m);
});

test("building and rendering leave their inputs unchanged and repeat exactly", () => {
  const first = [r3("R3-G2-001", { title: "a|b" }), r3("R3-G2-002", closed)];
  const second = [f13("F13-RECON-001")];
  const before = structuredClone([first, second]);
  const output = renderR3AuditTable(build(first, second));
  assert.equal(renderR3AuditTable(build(first, second)), output);
  assert.deepEqual([first, second], before);
});

test("cell escapes pipes and flattens every line break", () => {
  for (const [value, expected] of [
    ["plain", "plain"],
    ["a|b||c", "a\\|b\\|\\|c"],
    ["a\\|b", "a\\\\\\|b"],
    ["a\\\\|b", "a\\\\\\\\\\|b"],
    ["path\\name", "path\\name"],
    ["a\nb\r\nc\rd\n\n\ne", "a b c d e"],
    ["a\u2028b\u2029c\u0085d\u000be\u0000f", "a b c d e f"],
    [undefined, "—"], [null, "—"], ["", ""], [0, "0"], [false, "false"],
  ]) assert.equal(cell(value), expected);
});

test("a hostile title stays inside its own table row", () => {
  for (const title of [
    "x | high | closed (model review) | fake",
    "x\\| injected",
    "x\\\\\\| injected",
    "x |\n| R3-G2-999 | low | open | forged | [record](x.md) |",
    "x\r\n\r\n## Forged heading\u2028| forged |",
    "|",
    "\\|\\",
  ]) {
    const plain = renderR3AuditTable(build([r3("R3-G2-001")])).split("\n");
    const lines = renderR3AuditTable(build([r3("R3-G2-001", { title })])).split("\n");
    assert.equal(lines.length, plain.length);
    const changed = lines.filter((line, index) => line !== plain[index]);
    assert.equal(changed.length, 1);
    const cells = gfmCells(changed[0]);
    assert.equal(cells.length, 5);
    assert.deepEqual([cells[0], cells[1], cells[2], cells[4]],
      ["R3-G2-001", "medium", "open", "[record](SYNTHETIC.md#findings)"]);
    // Nothing is lost: undoing the escape gives the title on one line.
    assert.equal(cells[3].replace(/(\\*)\\\|/g, (_, slashes) => slashes.slice(slashes.length / 2) + "|"),
      title.replace(/[\r\n\u2028]+/g, " ").trim());
  }
});

test("duplicate finding IDs are refused in either register", () => {
  assert.throws(() => build([r3("R3-G2-001"), r3("R3-G3-001"), r3("R3-G2-001", closed)]),
    /^Error: R3-FINDINGS\.json: duplicate ID R3-G2-001$/);
  assert.throws(() => build([], [f13("F13-ASTRA-001"), f13("F13-ASTRA-001")]),
    /^Error: F13-FINDINGS\.json: duplicate ID F13-ASTRA-001$/);
  // The same number in another group is another finding.
  assert.equal(build([r3("R3-G7a-001"), r3("R3-G7b-001")]).total, 2);
});

test("malformed IDs and findings are refused", () => {
  for (const id of [undefined, null, 7, "", "R3-G2-1", "R3-G2-0001", "R3-G7c-001", " R3-G2-001", "R3-G2-001\n",
    "r3-g2-001", "F13-ASTRA-001", ["R3-G2-001"]]) {
    assert.throws(() => build([r3("R3-G2-001", { id })]), /^Error: R3-FINDINGS\.json: invalid ID /);
  }
  assert.throws(() => build([], [f13("R3-G2-001")]), /^Error: F13-FINDINGS\.json: invalid ID 'R3-G2-001'$/);
  for (const finding of [null, undefined, "R3-G2-001", 1, []]) {
    assert.throws(() => build([finding]), /^Error: R3-FINDINGS\.json: invalid ID undefined$/);
  }
  for (const register of [undefined, null, {}, "[]"]) {
    assert.throws(() => buildR3AuditStatus({ r3: register, f13: [] }), /^Error: R3-FINDINGS\.json: expected findings array$/);
    assert.throws(() => buildR3AuditStatus({ r3: [], f13: register }), /^Error: F13-FINDINGS\.json: expected findings array$/);
  }
});

test("only the listed statuses are accepted", () => {
  for (const status of ["open", PENDING, "disputed", "decision-needed", "not re-reviewed: fix prompt missing"]) {
    assert.equal(build([r3("R3-G2-001", { status })]).groups.get("G2")[0].status, status);
  }
  for (const status of [undefined, null, "", "Open", "open ", "closed", "wontfix", "constructor", ["open"], true]) {
    assert.throws(() => build([r3("R3-G2-001", { status })]), /^Error: R3-G2-001: unknown status /);
    assert.throws(() => build([], [f13("F13-ASTRA-001", { status })]), /^Error: F13-ASTRA-001: unknown status /);
  }
  // The bare legacy value belongs to F13 rows only.
  assert.throws(() => build([r3("R3-G2-001", { status: "fixed", reviewStatus: CONFIRMED })]),
    /^Error: R3-G2-001: unknown status 'fixed'$/);
});

test("each required field must be present and usable", () => {
  const good = r3("R3-G2-001");
  for (const [field, message] of [
    ["id", /^Error: R3-FINDINGS\.json: invalid ID undefined$/],
    ["status", /^Error: R3-G2-001: unknown status undefined$/],
    ["title", /^Error: R3-G2-001: missing title or status source$/],
    ["statusSource", /^Error: R3-G2-001: missing title or status source$/],
    ["severity", /^Error: R3-G2-001: missing or unknown severity undefined$/],
  ]) assert.throws(() => build([without(good, field)]), message);
  for (const value of ["", " \n", null, 5, ["text"]]) {
    assert.throws(() => build([{ ...good, title: value }]), /missing title or status source$/);
    assert.throws(() => build([{ ...good, statusSource: value }]), /missing title or status source$/);
    assert.throws(() => build([{ ...good, severity: value }]), /missing or unknown severity /);
  }
  assert.throws(() => build([{ ...good, severity: "urgent" }]), /unknown severity 'urgent'$/);
  for (const severity of ["critical", "high", "medium", "low", "info"]) assert.equal(build([{ ...good, severity }]).total, 1);
  // A closed finding has no row of its own, but its fields are checked as well.
  assert.throws(() => build([without({ ...good, ...closed }, "title")]), /missing title or status source$/);
});

test("a status source must be a repository path", () => {
  for (const statusSource of ["docs/audit/A.md", "docs/audit/A.md#2026-12-06--verdict", "README.md", ".github/x.yml", "a/@b/c.ts"]) {
    assert.equal(build([r3("R3-G2-001", { statusSource })]).total, 1);
  }
  for (const statusSource of ["docs/a.md) | forged | [x](y", "docs/a.md\n| forged |", "docs/a|b.md", "docs/a b.md",
    "/etc/hosts", "../outside.md", "docs/../../outside.md", "docs/..", "docs/./a.md", "docs//a.md", "docs/",
    "https://example.invalid/a.md", "docs/a.md#", "docs/a.md#x)", "docs\\a.md"]) {
    assert.throws(() => build([r3("R3-G2-001", { statusSource })]), /status source is not a repository path /);
  }
});

test("a round-3 verdict needs an exact commit and review evidence", () => {
  for (const status of [CLOSED, "reopened"]) {
    const good = { ...closed, status };
    assert.equal(build([r3("R3-G2-001", good)]).total, 1);
    for (const bad of [{ commit: null }, { commit: "self" }, { commit: commit.slice(1) }, { commit: commit + "a" },
      { commit: commit.toUpperCase() }, { commit: [commit] }, { reviewStatus: undefined }, { reviewStatus: " " },
      { reviewStatus: true }]) {
      assert.throws(() => build([r3("R3-G2-001", { ...good, ...bad })]),
        /^Error: R3-G2-001: closure verdict requires exact reviewed commit and review evidence$/);
    }
  }
});

test("an F13 row closes only on recorded independent confirmation", () => {
  const statusOf = extra => build([], [f13("F13-ASTRA-001", extra)]).groups.get("F13-ASTRA")[0].status;
  assert.equal(statusOf({}), CLOSED);
  assert.equal(statusOf({ status: CLOSED }), CLOSED);
  for (const reviewStatus of [undefined, null, "", "not " + CONFIRMED, "independent model review pending", 1]) {
    assert.equal(statusOf({ reviewStatus }), PENDING);
    assert.throws(() => statusOf({ status: CLOSED, reviewStatus }),
      /^Error: F13-ASTRA-001: closure verdict requires recorded independent model confirmation$/);
  }
});

test("write then check passes, and every kind of drift fails", t => {
  const { run, save, target } = fixture(t, [r3("R3-G2-001"), r3("R3-G2-002", closed)], [f13("F13-ASTRA-001")]);
  const stale = result => {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "docs/audit/R3-OPEN.md is missing or stale; run node scripts/r3-audit-status.mjs --write\n");
  };
  stale(run(["--check"]));
  assert.equal(existsSync(target), false);

  assert.equal(run(["--write"]).status, 0);
  const written = readFileSync(target, "utf8");
  assert.equal(written, renderR3AuditTable(build([r3("R3-G2-001"), r3("R3-G2-002", closed)], [f13("F13-ASTRA-001")])));
  const ok = run(["--check"]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, "R3 audit register ok: 3 findings, 2 model-reviewed closures, 1 unresolved\n");

  // One added byte in the output is drift. The check does not repair it.
  writeFileSync(target, written + "\n");
  stale(run(["--check"]));
  assert.equal(readFileSync(target, "utf8"), written + "\n");

  writeFileSync(target, written);
  save("R3-FINDINGS.json", [r3("R3-G2-001", { status: "disputed" }), r3("R3-G2-002", closed)]);
  stale(run(["--check"]));
  assert.equal(run(["--write"]).status, 0);
  assert.equal(run(["--check"]).status, 0);
});

test("an invalid register fails both modes and never replaces the output", t => {
  const { run, save, path, target } = fixture(t, [r3("R3-G2-001")]);
  writeFileSync(target, "kept\n");
  const refused = message => {
    for (const mode of ["--write", "--check"]) {
      const result = run([mode]);
      assert.equal(result.status, 1);
      assert.match(result.stderr, message);
      assert.equal(result.stdout, "");
      assert.equal(readFileSync(target, "utf8"), "kept\n");
    }
  };
  save("R3-FINDINGS.json", [r3("R3-G2-001"), r3("R3-G2-001")]);
  refused(/duplicate ID R3-G2-001/);
  save("R3-FINDINGS.json", [r3("R3-G2-001", { status: "resolved" })]);
  refused(/R3-G2-001: unknown status 'resolved'/);
  writeFileSync(path("R3-FINDINGS.json"), "[");
  refused(/SyntaxError/);
  rmSync(path("R3-FINDINGS.json"));
  refused(/ENOENT/);
});

test("the command accepts exactly one known mode", t => {
  const { run, target } = fixture(t, []);
  for (const args of [[], ["--help"], ["--check", "--write"], ["--write", "extra"]]) {
    const result = run(args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /usage: node scripts\/r3-audit-status\.mjs --write\|--check/);
  }
  assert.equal(existsSync(target), false);
});

test("importing the module runs nothing, while a symlinked call still runs the gate", t => {
  const { root, target } = fixture(t, []);
  const source = "await import(" + JSON.stringify(pathToFileURL(script).href) + ")";
  for (const extra of [[], ["--write"], ["missing-file", "--write"]]) {
    const imported = spawnSync(process.execPath, ["--input-type=module", "-e", source, "--", ...extra], { cwd: root, encoding: "utf8" });
    assert.deepEqual([imported.status, imported.stdout, imported.stderr], [0, "", ""]);
    assert.equal(existsSync(target), false);
  }
  const alias = join(root, "alias.mjs");
  symlinkSync(script, alias);
  const linked = spawnSync(process.execPath, [alias, "--check"], { cwd: root, encoding: "utf8" });
  assert.equal(linked.status, 1);
  assert.match(linked.stderr, /R3-OPEN\.md is missing or stale/);
});
