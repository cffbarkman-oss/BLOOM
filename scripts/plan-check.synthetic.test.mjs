import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import fc from "fast-check";
import { checkPlan } from "./plan-check.mjs";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const SCRIPT = join(REPO, "scripts/plan-check.mjs");
const MAP = "docs/research/bark-map.md";

/** A synthetic repository with only docs/routes.md, docs/research, packages/chart and scripts/run.mjs. */
function repository(t) {
  const root = mkdtempSync(join(tmpdir(), "bark-plan-check-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "docs/research"), { recursive: true });
  mkdirSync(join(root, "packages/chart"), { recursive: true });
  mkdirSync(join(root, "scripts"));
  writeFileSync(join(root, "docs/routes.md"), "synthetic\n");
  writeFileSync(join(root, "scripts/run.mjs"), "// synthetic\n");
  return root;
}

const run = (cwd, args) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, args, { cwd, encoding: "utf8" });
  return { status, stdout, stderr };
};
const missing = (paths, line = 1) => "a done item cites a path that does not exist: " + paths + " (line " + line + ")";
const unreadable = (words, line = 1) => "a done item cites a path this check cannot read: " + words + " (line " + line + ")";

test("synthetic done items that cite existing paths pass", (t) => {
  const root = repository(t);
  for (const item of [
    "1. [done] Routes (docs/routes.md)",
    "- [done] Routes (docs/routes.md)",
    "* [done] Routes (docs/routes.md)",
    "+ [done] Routes (docs/routes.md)",
    "12) [done] Routes (docs/routes.md)",
    "   - [done] Routes (docs/routes.md)",
    "2. **[done] Chart** (#11). Shipped as packages/chart with candles.",
    "- Chart, packages/chart/ [done]",
    "- [done] See docs/routes.md.",
    "- [done] Is it docs/routes.md?",
    "- [done] `docs/routes.md`, **scripts/run.mjs**; \"packages/chart\"",
    "- [done] 'docs/routes.md'|scripts/run.mjs;packages/chart",
    "- [done] [the routes](../routes.md) are in <docs/routes.md>",
    "- [done] [the routes](../../docs/routes.md#health)",
    "- [done] docs/routes.md:12 and docs/routes.md:12-40 and ./scripts/run.mjs",
  ]) {
    assert.deepEqual(checkPlan(item + "\n", root), { done: 1, problems: [] }, item);
  }
});

test("synthetic done item with no path fails", (t) => {
  const root = repository(t);
  const long = "- [done] " + "x".repeat(200);
  assert.deepEqual(checkPlan("# Plan\n\n  - [done] Everything (#11)\n" + long + "\n", root), {
    done: 2,
    problems: [
      "a done item cites no path: - [done] Everything (#11) (line 3)",
      "a done item cites no path: " + long.slice(0, 90) + " (line 4)",
    ],
  });
});

test("synthetic done item with a missing path fails and names every missing one", (t) => {
  const root = repository(t);
  symlinkSync(join(root, "docs/removed.md"), join(root, "docs/dangling.md"));
  for (const [item, paths] of [
    ["- [done] Gone (docs/gone.md)", "docs/gone.md"],
    ["- [done] One good, one gone: docs/routes.md docs/gone.md", "docs/gone.md"],
    ["- [done] packages/gone, scripts/gone.mjs.", "packages/gone, scripts/gone.mjs"],
    ["- [done] A renamed file under a real folder: packages/chart/src/index.ts", "packages/chart/src/index.ts"],
    ["- [done] A file used as a folder: docs/routes.md/", "docs/routes.md/"],
    ["- [done] A link to nothing: docs/dangling.md", "docs/dangling.md"],
    ["- [done] An anchor on nothing: docs/gone.md#top", "docs/gone.md"],
  ]) {
    assert.deepEqual(checkPlan(item, root), { done: 1, problems: [missing(paths)] }, item);
  }
});

test("synthetic paths are looked up under the given folder only", (t) => {
  const root = repository(t);
  const plan = "- [done] This very test (scripts/plan-check.synthetic.test.mjs)";
  assert.deepEqual(checkPlan(plan, REPO).problems, []);
  assert.deepEqual(checkPlan(plan, root).problems, [missing("scripts/plan-check.synthetic.test.mjs")]);
});

test("synthetic path the check cannot read fails beside a good path", (t) => {
  const root = repository(t);
  for (const [word, shown = word] of [
    ["docs/.."],
    ["docs/../docs/routes.md"],
    ["docs/../../../etc/hosts"],
    ["docs//routes.md"],
    ["docs/"],
    ["docs/*.md", "docs/"],
    ["packages/*/src", "packages/"],
    ["packages/{chart}"],
    ["packages/chart@old"],
    ["packages/chart%2fsrc"],
    ["docs/routes.md:12:docs/gone.md"],
    ["apps/docs/routes.md"],
    ["https://example.invalid/docs/routes.md"],
  ]) {
    assert.deepEqual(checkPlan("- [done] docs/routes.md " + word, root), { done: 1, problems: [unreadable(shown)] }, word);
  }
  assert.deepEqual(checkPlan("- [done] docs/.. docs/gone.md", root).problems, [unreadable("docs/.."), missing("docs/gone.md")]);
});

test("synthetic wrapped lines belong to their item", (t) => {
  const root = repository(t);
  for (const [plan, problems] of [
    // The path, the marker or a broken path can be wrapped.
    ["1. [done] Chart, served as\n   docs/routes.md says", []],
    ["1. [done] Chart (packages/chart), served at\n   docs/gone.md", [missing("docs/gone.md")]],
    ["1. [done] Chart (packages/chart), served at\ndocs/gone.md", [missing("docs/gone.md")]],
    ["1. [done] Chart (packages/chart).\n\n   Served at docs/gone.md", [missing("docs/gone.md")]],
    ["1. [done] Chart (packages/chart).\n\n   Served at\ndocs/gone.md", [missing("docs/gone.md")]],
    ["1. The chart, which is\n   [done] (docs/gone.md)", [missing("docs/gone.md")]],
    // The next item, a heading and a new paragraph are not part of it.
    ["1. [done] Chart\n2. Routes (docs/routes.md)", ["a done item cites no path: 1. [done] Chart (line 1)"]],
    ["1. [done] Chart\n## Routes (docs/routes.md)", ["a done item cites no path: 1. [done] Chart (line 1)"]],
    ["1. [done] Chart\n\nRoutes (docs/routes.md)", ["a done item cites no path: 1. [done] Chart (line 1)"]],
    ["1. [done] Chart\n\nRoutes\n   (docs/routes.md)", ["a done item cites no path: 1. [done] Chart (line 1)"]],
    ["1. [done] Chart (packages/chart)\n2. Routes, later (docs/gone.md)", []],
  ]) {
    assert.deepEqual(checkPlan(plan, root), { done: 1, problems }, plan);
  }
});

test("synthetic misspelled marker fails although its path exists", (t) => {
  const root = repository(t);
  for (const marker of ["[Done]", "[DONE]", "[ done ]", "[done ]", "[done\u00a0]", "[**done**]", "[done 4 Dec]", "[done: see #11]"]) {
    const item = "- " + marker + " Routes (docs/routes.md)";
    assert.deepEqual(checkPlan(item, root),
      { done: 1, problems: ["a done marker must read exactly [done]: " + item + " (line 1)"] }, marker);
  }
  assert.deepEqual(checkPlan("- [done Routes, docs/routes.md", root).problems,
    ["a done marker must read exactly [done]: - [done Routes, docs/routes.md (line 1)"]);
});

test("synthetic marker outside a list item fails", (t) => {
  const root = repository(t);
  for (const line of [
    "[done] Routes (docs/routes.md)",
    "### [done] Routes (docs/routes.md)",
    "| [done] Routes | docs/routes.md |",
    "> - [done] Routes (docs/routes.md)",
    "-[done] Routes (docs/routes.md)",
  ]) {
    assert.deepEqual(checkPlan("- open\n\n" + line, root),
      { done: 0, problems: ["a done marker is not on a list item: " + line + " (line 3)"] }, line);
  }
});

test("synthetic lines without a done marker are ignored", (t) => {
  const root = repository(t);
  const plan = [
    "# Plan", "", "Work done so far is in docs/gone.md.", "- [open] Later (docs/gone.md)", "- [ ] done soon (docs/gone.md)",
    "1. Undone (packages/gone)", "2. [undone] Not yet (docs/..)", "3. [abandoned] Never (docs/gone.md)", "| docs/gone.md | x |",
  ].join("\n");
  assert.deepEqual(checkPlan(plan, root), { done: 0, problems: [] });
  assert.deepEqual(checkPlan(plan + "\n4. [done] Routes (docs/routes.md)", root), { done: 1, problems: [] });
});

test("synthetic line endings never change the result", (t) => {
  const root = repository(t);
  const lines = [
    "# Plan", "", "1. [done] Chart (packages/chart), served at", "   docs/gone.md", "2. [done] Routes (docs/routes.md)", "3. [done] Nothing", "",
  ];
  const expected = { done: 3, problems: [missing("docs/gone.md", 3), "a done item cites no path: 3. [done] Nothing (line 6)"] };
  for (const ending of ["\n", "\r\n", "\r"]) assert.deepEqual(checkPlan(lines.join(ending), root), expected, JSON.stringify(ending));

  const line = fc.constantFrom("", "   ", "# Plan", "text", "   wrapped docs/gone.md", "   docs/routes.md", "- open (docs/gone.md)",
    "- [done] a (docs/routes.md)", "1. [done] b (docs/gone.md)", "* [done] c", "- [Done] d (packages/chart)", "[done] e", "- f docs/.. [done]");
  const plans = fc.array(fc.tuple(line, fc.constantFrom("\n", "\r\n")), { minLength: 1, maxLength: 12 });
  let withProblems = 0;
  fc.assert(fc.property(plans, (plan) => {
    const unix = checkPlan(plan.map(([text]) => text + "\n").join(""), root);
    if (unix.problems.length > 0) withProblems += 1;
    assert.deepEqual(checkPlan(plan.map(([text]) => text + "\r\n").join(""), root), unix);
    assert.deepEqual(checkPlan(plan.map(([text]) => text + "\r").join(""), root), unix);
    assert.deepEqual(checkPlan(plan.map(([text, ending]) => text + ending).join(""), root), unix);
  }), { seed: 20_261_223, numRuns: 300 });
  assert.ok(withProblems > 100, "the generated plans must exercise failures: " + withProblems);
});

test("synthetic empty plan fails and a wrong argument throws", (t) => {
  const root = repository(t);
  for (const plan of ["", "\n", " \r\n\t\r\n", "\ufeff"]) {
    assert.deepEqual(checkPlan(plan, root), { done: 0, problems: ["the plan is empty"] }, JSON.stringify(plan));
  }
  for (const args of [[], [undefined, root], [null, root], [Buffer.from("- [done] x"), root], ["- open"], ["- open", ""], ["- open", null]]) {
    assert.throws(() => checkPlan(...args), { name: "TypeError", message: "checkPlan needs the plan text and the repository folder" });
  }
});

test("synthetic command prints the verdict and sets the exit code", (t) => {
  const root = repository(t);
  const write = (text) => writeFileSync(join(root, MAP), text);

  write("1. [done] Chart (packages/chart)\r\n2. [done] Routes (docs/routes.md)\r\n");
  const ok = { status: 0, stdout: "plan check ok: 2 done item(s), all citing existing paths\n", stderr: "" };
  assert.deepEqual(run(root, [SCRIPT]), ok);

  write("1. [done] Chart (packages/gone)\n2. [done] Routes\n");
  const failed = {
    status: 1,
    stdout: "plan check failed:\n  - " + missing("packages/gone") + "\n  - a done item cites no path: 2. [done] Routes (line 2)\n",
    stderr: "",
  };
  assert.deepEqual(run(root, [SCRIPT]), failed);

  // A run through a symlink checks the plan as well, instead of doing nothing and exiting 0.
  const link = join(root, "linked.mjs");
  symlinkSync(SCRIPT, link);
  assert.deepEqual(run(root, [link]), failed);
  assert.deepEqual(run(root, ["--preserve-symlinks-main", link]), failed);
});

test("synthetic repository without a plan fails", (t) => {
  const { status, stdout, stderr } = run(repository(t), [SCRIPT]);
  assert.equal(status, 1);
  assert.equal(stdout, "");
  assert.match(stderr, /ENOENT.*bark-map\.md/);
});

test("importing the module checks and prints nothing", (t) => {
  // This folder has no plan, so an import that ran the command would throw.
  const code = "const { checkPlan } = await import(" + JSON.stringify(pathToFileURL(SCRIPT).href) + "); console.log(typeof checkPlan);";
  assert.deepEqual(run(repository(t), ["--input-type=module", "--eval", code]), { status: 0, stdout: "function\n", stderr: "" });
});

test("the real plan passes and every marker in it is counted", () => {
  const plan = readFileSync(join(REPO, MAP), "utf8");
  const marked = plan.split("\n").filter((line) => line.toLowerCase().includes("[done")).length;
  assert.ok(marked > 0, "the plan has no done item, so this gate proves nothing");
  assert.deepEqual(checkPlan(plan, REPO), { done: marked, problems: [] });
  assert.deepEqual(run(REPO, [SCRIPT]),
    { status: 0, stdout: "plan check ok: " + marked + " done item(s), all citing existing paths\n", stderr: "" });
});
