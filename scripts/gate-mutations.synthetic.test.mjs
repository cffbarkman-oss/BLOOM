import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import test from "node:test";
import { CASES, COMMAND_TIMEOUT_MS, DEFAULT_GATES, assessMutation, copyNeedsRegistersRefresh, gateNumber, renderGateGuide, runMutation, validateCases } from "./gate-mutations.mjs";
test("gate mutation manifest and guide cover the aggregate in order", () => {
  validateCases();
  assert.throws(() => validateCases(CASES.slice(1)), /must match/);
  assert.throws(() => validateCases([...CASES, CASES[0]]), /must match/);
  assert.equal(readFileSync("docs/gates.md", "utf8"), renderGateGuide());
});

test("gate mutation manifest names each duplicate, unknown, missing or misplaced case", () => {
  const [first, second, ...rest] = CASES;
  const refused = (cases, gates) => {
    try { validateCases(cases, gates); } catch (error) { return error.message; }
    return "accepted";
  };
  const prefix = "mutation manifest must match the ordered aggregate exactly: ";
  assert.equal(refused([...CASES, first]), prefix + "duplicate case: " + first.gate);
  assert.equal(refused([first, first, ...rest]), prefix + "duplicate case: " + first.gate + "; no case for gate: " + second.gate);
  assert.equal(refused([{ ...first, gate: "no such gate" }, second, ...rest]),
    prefix + "unknown gate: no such gate; no case for gate: " + first.gate);
  assert.equal(refused([second, ...rest]), prefix + "no case for gate: " + first.gate);
  assert.equal(refused([second, first, ...rest]), prefix + "the order differs or the aggregate repeats a gate");
  // The same repetition on both sides is no agreement: runMutation would run the first gate of that name twice.
  const item = { ...first, gate: "one" }, gate = ["one", ["node", "one.mjs"]];
  assert.equal(refused([item], [gate]), "accepted");
  assert.equal(refused([item, item], [gate, gate]), prefix + "duplicate case: one");
  assert.equal(refused([item], [gate, gate]), prefix + "the order differs or the aggregate repeats a gate");
});

test("gate mutation catalogue refuses a case that cannot give evidence", () => {
  const verdictOn = (gate, change) => {
    const item = { gate, description: "synthetic", mutate: () => {}, expect: /synthetic violation/, ...change };
    try { validateCases([item], [[gate, ["node", "synthetic.mjs"]]]); } catch (error) { return error.message; }
    return "accepted";
  };
  const advisory = { expectedStatus: 0, advisory: true, evidence: "synthetic" };
  for (const [gate, change] of [
    ["counts", {}],
    ["counts", { expect: /^synthetic$/im }],
    ["counts", { command: ["node", "narrower.mjs"], evidence: "synthetic" }],
    ["validator", advisory],
  ]) assert.equal(verdictOn(gate, change), "accepted");

  const empty = /expected-failure matcher is empty/, together = /advisory: true and expectedStatus: 0 must be set together/;
  const refused = [
    ["counts", { description: undefined }, /missing description/],
    ["counts", { description: " \n" }, /missing description/],
    ["counts", { mutate: undefined }, /missing mutation callback/],
    ["counts", { mutate: null }, /missing mutation callback/],
    ["counts", { mutate: "rm" }, /missing mutation callback/],
    ["counts", { expect: undefined }, /matcher is not a RegExp/],
    ["counts", { expect: "synthetic violation" }, /matcher is not a RegExp/],
    ["counts", { expect: /synthetic violation/g }, /matcher is stateful/],
    ["counts", { expect: /synthetic violation/y }, /matcher is stateful/],
    // Each of these also matches a run that prints nothing, so any nonzero exit would pass as a catch.
    ...[new RegExp(""), /.*/, /^/, /$/, /^$/, /^$/m, /\s*/, /\s/, /\n/, /(?:synthetic violation)?/, /synthetic violation|/]
      .map(expect => ["counts", { expect }, empty]),
    ["counts", { expectedStatus: 1 }, /expectedStatus must be 0 or absent/],
    ["counts", { expectedStatus: "0" }, /expectedStatus must be 0 or absent/],
    ["counts", { expectedStatus: null }, /expectedStatus must be 0 or absent/],
    ["validator", { ...advisory, advisory: undefined }, together],
    ["validator", { ...advisory, advisory: "yes" }, together],
    ["validator", { ...advisory, expectedStatus: undefined }, together],
    ["validator", { ...advisory, evidence: undefined }, /missing evidence text/],
    // Otherwise a gate that accepts its planted violation could be relabelled instead of repaired.
    ["counts", advisory, /only these gates may be advisory: validator/],
    ["counts", { command: ["node", "narrower.mjs"] }, /missing evidence text/],
    ["counts", { command: ["node", "narrower.mjs"], evidence: " " }, /missing evidence text/],
  ];
  for (const [gate, change, reason] of refused) {
    const label = JSON.stringify(change) + " " + String(change.expect);
    assert.match(verdictOn(gate, change), new RegExp("^invalid mutation case: " + gate + ": "), label);
    assert.match(verdictOn(gate, change), reason, label);
  }
  assert.deepEqual(CASES.filter(item => item.expectedStatus === 0).map(item => item.gate), ["validator"]);
});

test("gate guide refuses an unknown gate name and numbers gates by aggregate position", () => {
  assert.throws(() => gateNumber("no such gate"), /gate guide names an unknown gate: no such gate/);
  // validateCases pins CASES to the aggregate's order, so case positions are gate numbers.
  assert.equal(gateNumber(CASES[0].gate), 1);
  assert.equal(gateNumber(CASES.at(-1).gate), CASES.length);
});

test("gate guide depends only on what the verification metadata says, never on its order", t => {
  // This root holds the metadata file and nothing else, so no directory listing can reach the guide.
  const root = mkdtempSync(tmpdir() + "/bark-gate-guide.synthetic.");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(root + "/docs");
  const render = entries => {
    writeFileSync(root + "/docs/verification.json", JSON.stringify({ entries }));
    return renderGateGuide(root);
  };
  const { entries } = JSON.parse(readFileSync("docs/verification.json", "utf8"));
  const guide = readFileSync("docs/gates.md", "utf8");
  const half = entries.length >> 1;
  for (const order of [entries, entries.toReversed(), [...entries.slice(half), ...entries.slice(0, half)]]) {
    assert.ok(render(order) === guide, "the guide changed with the order of its metadata");
  }
  const position = entries.findIndex(entry => entry.command === "node scripts/sbom.mjs");
  assert.ok(position >= 0, "the SBOM gate has verification metadata");
  const other = { ...entries[position], proves: "synthetic second meaning" };
  // Taking the first of two would print whichever entry the file lists first.
  assert.throws(() => render([...entries, other]), /^Error: verification metadata repeated for SBOM$/);
  assert.throws(() => render([other, ...entries]), /^Error: verification metadata repeated for SBOM$/);
  assert.throws(() => render(entries.toSpliced(position, 1)), /^Error: verification metadata missing for SBOM$/);
  for (const proves of [undefined, null, " "]) {
    assert.throws(() => render(entries.with(position, { ...other, proves })), /^Error: verification metadata has no proves text for SBOM$/);
  }
});

test("gate mutation commands get one time limit that fits a full npm test on a loaded host", () => {
  // 11 Dec 2026 weekly host run: the former 240 s limit killed the clean `unit tests` control.
  assert.equal(COMMAND_TIMEOUT_MS, 900_000);
  assert.match(renderGateGuide(), /Each clean and mutated command of every case gets 900 seconds/);
});

test("gate mutation copy holds node_modules and the dist beside every package manifest", () => {
  // Copy rule: node_modules plus the dist beside every package manifest below the root.
  const listed = spawnSync("git", ["ls-files", "-z", "--", "*/package.json"], { encoding: "utf8" });
  assert.equal(listed.status, 0);
  const outputs = listed.stdout.split("\0").filter(path => /\/package\.json$/.test(path))
    .map(path => path.replace(/package\.json$/, "dist")).filter(path => existsSync(path));
  assert.ok(outputs.length > 0, "build the packages before the mutation tests");
  const probe = [
    "const { existsSync } = require('node:fs');",
    "const missing = ['node_modules', ...process.argv.slice(1)].filter(path => !existsSync(path));",
    "if (missing.length) { console.error('synthetic copy lacks ' + missing.join(', ')); process.exit(1); }",
  ].join("\n");
  const item = {
    gate: "synthetic copy probe",
    command: ["node", "-e", probe, ...outputs],
    mutate: root => rmSync(root + "/" + outputs[0], { recursive: true, force: true }),
    expect: new RegExp("synthetic copy lacks " + outputs[0].replaceAll(".", "\\.")),
  };
  const verdict = runMutation(item);
  assert.equal(verdict.result, "caught", JSON.stringify(verdict));
  assert.ok(existsSync(outputs[0]), "the checkout's own build output is untouched");
});

test("npm in each gate mutation copy reads a home .npmrc that turns its update check off", () => {
  // #80 review: with an empty home and no CI variable, npm asked the registry for a newer npm on every
  // command of the unit and system test cases. The probe's own npm runs with CI=true, so reading the
  // setting never starts that check, with or without the file.
  const probe = [
    "const { spawnSync } = require('node:child_process');",
    "const npm = spawnSync('npm', ['config', 'get', 'update-notifier'], { encoding: 'utf8', env: { ...process.env, CI: 'true' } });",
    "const value = npm.status === 0 ? npm.stdout.trim() : 'unreadable (' + (npm.error ? npm.error.code : 'npm exit ' + npm.status) + ')';",
    "if (value !== 'false') { console.error('npm update check in the copy: ' + value); process.exit(1); }",
  ].join("\n");
  let home, npmrc;
  const item = {
    gate: "synthetic npm update check probe",
    command: ["node", "-e", probe],
    // Negative control: without the file, the same probe must see npm's default (true).
    mutate: (root, settings) => {
      home = settings.HOME;
      npmrc = readFileSync(home + "/.npmrc", "utf8");
      rmSync(home + "/.npmrc");
    },
    expect: /npm update check in the copy: true/,
  };
  const verdict = runMutation(item);
  assert.equal(verdict.result, "caught", JSON.stringify(verdict));
  assert.equal(npmrc, "update-notifier=false\n", "the home .npmrc holds this one setting and nothing else");
  assert.match(home, /[/\\]bark-gate-mutation\.synthetic\.[^/\\]+[/\\]home$/, "the home is inside the disposable copy");
  assert.equal(existsSync(home), false, "the home and its .npmrc are removed with the copy");
});

test("gate mutation verdict requires a passing control, targeted diagnostic and exit", () => {
  const item = { expect: /synthetic expected violation/ };
  const clean = { status: 0, output: "clean" };
  const rejected = { status: 1, output: "synthetic expected violation" };
  assert.equal(assessMutation(clean, rejected, item).result, "caught");
  assert.equal(assessMutation(rejected, rejected, item).result, "error");
  assert.equal(assessMutation(clean, { ...rejected, error: "ETIMEDOUT" }, item).result, "error");
  assert.equal(assessMutation(clean, { status: 1, output: "unrelated failure" }, item).result, "missed");
  assert.equal(assessMutation(clean, { ...rejected, status: 0 }, item).result, "missed");
  assert.equal(assessMutation(clean, { ...rejected, status: 0 }, { ...item, expectedStatus: 0 }).result, "advisory");
  assert.equal(assessMutation(clean, rejected, { ...item, expectedStatus: 0 }).result, "missed");
});

test("gate mutation verdict counts a catch only for two finished runs that differ by the diagnostic", () => {
  const diagnostic = "synthetic expected violation";
  const endings = [
    [{ status: 0 }, "pass"], [{ status: 1 }, "fail"], [{ status: 2 }, "fail"],
    // sh and npm report a child killed by signal n as exit 128 + n, for n from 1 to 64.
    [{ status: 128 }, "fail"], [{ status: 129 }, "cut"], [{ status: 137 }, "cut"], [{ status: 143 }, "cut"], [{ status: 192 }, "cut"],
    [{ status: 193 }, "fail"], [{ status: 255 }, "fail"],
    [{ status: null, signal: "SIGKILL" }, "cut"], [{ status: null, signal: "SIGTERM", error: "ETIMEDOUT" }, "cut"],
    // A child that traps SIGTERM still exits with a status of its own after the time limit.
    [{ status: 1, signal: null, error: "ETIMEDOUT" }, "cut"], [{ status: 0, signal: null, error: "ETIMEDOUT" }, "cut"],
    [{ status: 1, error: "ENOBUFS" }, "cut"], [{ status: 1, signal: "SIGTERM" }, "cut"], [{ status: 0, signal: "SIGTERM" }, "cut"],
    [{ status: null }, "cut"], [{}, "cut"], [{ status: "1" }, "cut"], [{ status: Number.NaN }, "cut"],
  ];
  const outputs = [["", "silent"], ["unrelated text", "silent"], ["before\n" + diagnostic + "\nafter", "speaks"], [undefined, "lost"]];
  const runs = endings.flatMap(([ending, kind]) => outputs.map(([output, says]) => ({ run: { ...ending, output }, kind, says })));
  const item = { expect: /synthetic expected violation/ };
  const wrong = [], tally = {};
  for (const control of runs) for (const mutated of runs) for (const expectedStatus of [undefined, 0]) {
    const verdict = assessMutation(control.run, mutated.run, { ...item, expectedStatus });
    const advisory = expectedStatus === 0;
    const comparable = control.kind === "pass" && control.says !== "lost" && mutated.kind !== "cut" && mutated.says !== "lost" &&
      (advisory || control.says === "silent");
    const shown = mutated.kind === (advisory ? "pass" : "fail") && mutated.says === "speaks";
    const expected = !comparable ? "error" : !shown ? "missed" : advisory ? "advisory" : "caught";
    const explained = expected === "error" || expected === "missed" ? Boolean(verdict.reason) : verdict.reason === undefined;
    tally[verdict.result] = (tally[verdict.result] ?? 0) + 1;
    if ((verdict.result !== expected || !explained) && wrong.length < 5) wrong.push({ control, mutated, expectedStatus, expected, verdict });
  }
  assert.deepEqual(wrong, []);
  // 2 usable controls x 5 failing statuses; 3 usable controls x 1 passing status.
  assert.equal(tally.caught, 10);
  assert.equal(tally.advisory, 3);
  assert.equal(tally.caught + tally.advisory + tally.missed + tally.error, runs.length * runs.length * 2);
});

test("gate mutation verdict says why a run proves nothing", () => {
  const item = { expect: /synthetic expected violation/ };
  const clean = { status: 0, output: "clean" }, rejected = { status: 1, output: "synthetic expected violation" };
  const reason = (control, mutated, change) => assessMutation(control, mutated, { ...item, ...change }).reason;
  assert.equal(reason({ ...clean, status: 3 }, rejected), "clean control did not pass (exit 3)");
  assert.equal(reason({ ...clean, status: null, signal: "SIGKILL" }, rejected), "clean control did not pass (SIGKILL)");
  assert.equal(reason({ ...clean, status: 137 }, rejected), "clean control did not pass (exit 137: killed by signal 9)");
  assert.equal(reason(clean, { ...rejected, status: null, signal: "SIGTERM", error: "ETIMEDOUT" }), "mutated process did not complete (ETIMEDOUT)");
  assert.equal(reason(clean, { ...rejected, status: 143 }), "mutated process did not complete (exit 143: killed by signal 15)");
  assert.equal(reason(clean, {}), "mutated process did not complete (no exit status or output)");
  assert.equal(reason(clean, { ...rejected, status: 0 }), "mutated command passed: the planted violation was not rejected");
  assert.equal(reason(clean, { status: 1, output: "unrelated" }), "exit/diagnostic did not match the planted case");
  assert.equal(reason({ ...clean, output: rejected.output }, rejected), "clean control already prints the expected diagnostic");
  // runMutation also takes cases that validateCases never saw, so the verdict refuses a bad matcher itself.
  for (const expect of [undefined, "synthetic", new RegExp(""), /.*/, /synthetic/g, /synthetic/y]) {
    assert.deepEqual([assessMutation(clean, rejected, { expect }).result, reason(clean, rejected, { expect })?.startsWith("expected-failure matcher is ")],
      ["error", true], String(expect));
  }
});

/** A throwaway source checkout. Its one gate asks Git for the status, prints input.json's text and ends as told. */
function syntheticCheckout(t, branch) {
  const root = mkdtempSync(tmpdir() + "/bark-gate-source.synthetic.");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(root + "/node_modules");
  writeFileSync(root + "/node_modules/synthetic.txt", "synthetic\n");
  writeFileSync(root + "/.gitignore", "node_modules/\n");
  writeFileSync(root + "/input.json", JSON.stringify({ text: "synthetic clean run", status: 0 }));
  writeFileSync(root + "/gate.mjs", [
    'import { spawnSync } from "node:child_process";',
    'import { readFileSync, writeSync } from "node:fs";',
    'if (spawnSync("git", ["status", "--short"]).status !== 0) throw new Error("synthetic gate cannot read Git");',
    'const input = JSON.parse(readFileSync("input.json", "utf8"));',
    'writeSync(2, input.text + "\\n");',
    'if (input.signal) process.kill(process.pid, input.signal);',
    'process.exitCode = input.status;',
  ].join("\n") + "\n");
  for (const args of [["init", "-q", "--template=", "-b", branch], ["add", "."]]) {
    const run = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
  }
  return root;
}
/** Every file below a synthetic checkout with its bytes, its Git database included. */
function filesOf(root) {
  return readdirSync(root, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    .map(entry => entry.parentPath + "/" + entry.name).sort().map(path => [path, readFileSync(path, "base64")]);
}

test("gate mutation runs fail closed end to end and leave the checkout and its Git database unchanged", t => {
  const source = syntheticCheckout(t, "synthetic"), before = filesOf(source);
  assert.ok(before.some(([path]) => path === source + "/.git/index"), "the Git index is part of the comparison");
  const text = "synthetic planted violation", copies = [];
  const plant = input => ({ mutate: root => { copies.push(root); writeFileSync(root + "/input.json", JSON.stringify(input)); } });
  const rows = [
    [plant({ text, status: 1 }), "caught", undefined],
    [plant({ text, status: 0 }), "missed", /^mutated command passed/],
    [plant({ text: "unrelated failure", status: 1 }), "missed", /^exit\/diagnostic did not match/],
    [plant({ text, status: 1, signal: "SIGKILL" }), "error", /^mutated process did not complete \(SIGKILL\)$/],
    [plant({ text, status: 1, signal: "SIGTERM" }), "error", /^mutated process did not complete \(SIGTERM\)$/],
    [plant({ text, status: 137 }), "error", /^mutated process did not complete \(exit 137: killed by signal 9\)$/],
    [{ ...plant({ text, status: 1 }), expect: /synthetic (?:clean|planted)/ }, "error", /^clean control already prints/],
    [{ mutate: root => { copies.push(root); throw new Error("synthetic anchor missing"); } }, "error", /^synthetic anchor missing$/],
    [{ mutate: () => assert.fail("planted after a failed control"), command: ["node", "-e", "process.exit(3)"] },
      "error", /^clean control did not pass \(exit 3\)$/],
    [{ mutate: () => assert.fail("planted after a failed control"), command: ["synthetic-command-that-does-not-exist"] },
      "error", /^clean control did not pass \(ENOENT\)$/],
  ];
  for (const [change, result, reason] of rows) {
    const verdict = runMutation({ gate: "synthetic", command: ["node", "gate.mjs"], expect: /synthetic planted violation/, ...change }, { source });
    assert.equal(verdict.result, result, JSON.stringify(verdict));
    if (reason) assert.match(verdict.reason, reason);
    else assert.equal(verdict.reason, undefined);
  }
  assert.equal(copies.length, 8);
  assert.deepEqual(copies.filter(copy => copy.startsWith(source) || existsSync(copy)), [], "every copy is elsewhere and removed");
  assert.ok(JSON.stringify(filesOf(source)) === JSON.stringify(before), "a mutation run changed the checkout or its Git database");
});

test("gate mutation copies refuse every Git transport, so a gate command cannot fetch", t => {
  const source = syntheticCheckout(t, "synthetic");
  for (const [scheme, url] of [["https", "https://gate-mutation.invalid/r.git"], ["ssh", "ssh://gate-mutation.invalid/r.git"],
    ["git", "git://gate-mutation.invalid/r.git"], ["file", "file://" + source]]) {
    const verdict = runMutation({ gate: "synthetic", command: ["git", "ls-remote", url], expect: /synthetic/, mutate: () => {} }, { source });
    assert.equal(verdict.result, "error");
    assert.ok(verdict.diagnostic.includes("transport '" + scheme + "' not allowed"), verdict.diagnostic);
  }
});

test("gate mutation copies render the aggregates first only where check-all reports their drift as a notice", () => {
  // diag-main-red-09fba774 (21 Dec 2026): on a push to main the real counts gate passed with a
  // registers-drift notice, while the strict copy's clean control failed on the same lag.
  const push = { GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/heads/main" };
  assert.equal(copyNeedsRegistersRefresh({ mode: "main", env: push }), true);
  assert.equal(copyNeedsRegistersRefresh({ mode: "pr", env: push }), false);
  assert.equal(copyNeedsRegistersRefresh({ mode: "main", env: {} }), false);
  assert.equal(copyNeedsRegistersRefresh({ mode: "main", env: { ...push, GITHUB_EVENT_NAME: "schedule" } }), false);
  assert.equal(copyNeedsRegistersRefresh({ mode: "main", env: { ...push, GITHUB_EVENT_NAME: "workflow_dispatch" } }), false);
  assert.equal(copyNeedsRegistersRefresh({ mode: "main", env: { ...push, GITHUB_REF: "refs/heads/other" } }), false);
});

test("gate mutation copies read the registers mode from Git and refuse an unknown one", t => {
  const push = { GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/heads/main" };
  const main = syntheticCheckout(t, "main"), branch = syntheticCheckout(t, "synthetic");
  assert.equal(copyNeedsRegistersRefresh({ source: main, env: push }), true);
  assert.equal(copyNeedsRegistersRefresh({ source: main, env: {} }), false);
  assert.equal(copyNeedsRegistersRefresh({ source: branch, env: push }), false);
  assert.equal(copyNeedsRegistersRefresh({ source: main, env: push, mode: "pr" }), false);
  // Read as "no refresh needed", a mistyped mode would hide which aggregates the control ran on.
  for (const mode of ["loose", "MAIN", "", null, true]) {
    assert.throws(() => copyNeedsRegistersRefresh({ source: main, env: push, mode }), /registers mode must be pr or main/, String(mode));
  }
});

test("gate mutation full run refuses without exact opt-in", () => {
  for (const value of ["", "true"]) {
    const run = spawnSync(process.execPath, ["scripts/gate-mutations.mjs"], {
      cwd: process.cwd(), env: { BARK_GATE_MUTATIONS: value }, encoding: "utf8",
    });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /require BARK_GATE_MUTATIONS=1/);
    assert.equal(run.stdout, "");
  }
});

for (const gate of DEFAULT_GATES) {
  test("gate mutation catches " + gate, () => {
    const item = CASES.find(candidate => candidate.gate === gate);
    assert.ok(item, "default case must exist in the manifest");
    const paths = ["package-lock.json", "README.md"];
    const before = paths.map(path => readFileSync(path, "utf8"));
    const verdict = runMutation(item);
    assert.equal(verdict.result, "caught", JSON.stringify(verdict));
    assert.deepEqual(paths.map(path => readFileSync(path, "utf8")), before);
    assert.equal(existsSync("packages/solana/src/s127.synthetic.ts"), false);
  });
}
