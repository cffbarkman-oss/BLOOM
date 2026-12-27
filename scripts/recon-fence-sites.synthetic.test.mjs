import assert from "node:assert/strict";
import test from "node:test";
import { scanFenceSites, renderFenceSites, checkFenceSites } from "./recon-fence-sites.mjs";

const fenceModule = new Map([
  ["packages/frontier/src/decision.ts", 'export function requireOwnerDecision(question: string, site: string, expectedDecisionId?: string): void {}'],
  ["packages/frontier/src/index.ts", 'export { requireOwnerDecision } from "./decision.js";'],
]);
const scan = (source, path = "packages/example/src/example.ts", additional = []) =>
  scanFenceSites(new Map([...fenceModule, [path, source], ...additional]));

test("recon fence inventory finds actual calls, including aliases, qualified calls and reexports", () => {
  const rows = scan([
    'import { requireOwnerDecision as fence } from "@bark/frontier";',
    'import * as gate from "@bark/frontier";',
    'import { forwarded } from "./bridge.js";',
    'fence("Q14", "example.copy");',
    'gate.requireOwnerDecision("Q03", "example.fee", "synthetic-id");',
    'gate["requireOwnerDecision"]("N1", "example.retry");',
    'const renamed = fence; renamed("N2", "example.clone");',
    'forwarded("Q04", "example.conduct");',
    'function shadow(fence: (question: string, site: string) => void) { fence("Q05", "unrelated"); }',
    '// gate.requireOwnerDecision("Q05", "comment");',
    'const message = \'requireOwnerDecision("Q05", "string")\';',
    'const other = {requireOwnerDecision: (question: string, site: string) => {}};',
    'other.requireOwnerDecision("Q05", "unrelated");',
  ].join("\n"), undefined, [["packages/example/src/bridge.ts", 'export { requireOwnerDecision as forwarded } from "@bark/frontier";']]);
  assert.deepEqual(rows.map(row => [row.line, row.question, row.site, row.expectedDecisionId]), [
    [4, "Q14", "example.copy", null],
    [5, "Q03", "example.fee", "synthetic-id"],
    [6, "N1", "example.retry", null],
    [7, "N2", "example.clone", null],
    [8, "Q04", "example.conduct", null],
  ]);
  assert.ok(rows.every(row => row.scope === "runtime" && row.path === "packages/example/src/example.ts"));
});

test("recon fence inventory distinguishes test calls and unknown positional arguments", () => {
  const rows = scan([
    'import {requireOwnerDecision} from "../src/index.js";',
    'for (const question of ["Q01", "N9"]) requireOwnerDecision(question, "test|fixture");',
  ].join("\n"), "packages/frontier/test/calls.test.ts");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].scope, "test");
  assert.equal(rows[0].question, undefined);
  assert.equal(rows[0].site, "test|fixture");
  assert.match(renderFenceSites(rows), /test&#124;fixture/);
  assert.match(renderFenceSites(rows), /computed/);
});

test("recon fence register is deterministic, detects stale content and pins no lines or totals", () => {
  const rows = scan('import {requireOwnerDecision} from "@bark/frontier"; requireOwnerDecision("Q14", "runtime-site");');
  const empty = renderFenceSites([]);
  assert.doesNotMatch(empty, /call sites: \d/);
  assert.throws(() => checkFenceSites(empty, rows), /stale/);
  checkFenceSites(renderFenceSites(rows), rows);
  assert.equal(renderFenceSites(rows), renderFenceSites([...rows].reverse()));
  assert.ok(renderFenceSites(rows).includes("| `packages/example/src/example.ts` | (module) | runtime |"));
  assert.doesNotMatch(renderFenceSites(rows), /example\.ts:\d|#L\d/);
});

const keyedSource = body => [
  'import { requireOwnerDecision } from "@bark/frontier";',
  ...body,
].join("\n");
const render = body => renderFenceSites(scan(keyedSource(body)));
const base = [
  "export class Venue {",
  "  constructor() { requireOwnerDecision(\"N1\", \"venue.create\"); }",
  "  get ready() { requireOwnerDecision(\"N1\", \"venue.ready\"); return true; }",
  "  #guard = () => requireOwnerDecision(\"N1\", \"venue.guard\");",
  "}",
  "export function plan() {",
  "  requireOwnerDecision(\"Q14\", \"plan\");",
  "}",
  "export function other() {}",
];

test("recon fence register keys rows by file and enclosing symbol, not by line", () => {
  const rendered = render(base);
  for (const symbol of ["Venue &gt; constructor", "Venue &gt; get ready", "Venue &gt; #guard", "plan"]) {
    assert.ok(rendered.includes("| `packages/example/src/example.ts` | " + symbol + " | runtime |"), symbol);
  }
  // Inserting lines above a site (and above the whole file) leaves the register unchanged.
  assert.equal(render(["// synthetic shift", "", ...base.slice(0, 6), "  const unrelated = 1;", ...base.slice(6)]), rendered);
  // Adding a site changes it.
  assert.notEqual(render([...base, "export function added() { requireOwnerDecision(\"Q14\", \"added\"); }"]), rendered);
  // Moving a site to another function changes it.
  const moved = render([...base.slice(0, 6), "}", "export function other() {", "  requireOwnerDecision(\"Q14\", \"plan\");", "}"]);
  assert.notEqual(moved, rendered);
  assert.ok(moved.includes("| `packages/example/src/example.ts` | other | runtime | \"Q14\" | \"plan\" |"));
});

test("recon fence register numbers several sites in one symbol and keys test titles", () => {
  const rows = scan(keyedSource([
    "export function plan() {",
    "  requireOwnerDecision(\"Q14\", \"first\");",
    "  requireOwnerDecision(\"Q14\", \"second\");",
    "}",
  ]));
  const rendered = renderFenceSites(rows);
  assert.ok(rendered.includes("| plan #1 | runtime | \"Q14\" | \"first\" |"));
  assert.ok(rendered.includes("| plan #2 | runtime | \"Q14\" | \"second\" |"));
  assert.equal(renderFenceSites([...rows].reverse()), rendered);
  const tests = renderFenceSites(scan([
    'import test from "node:test";',
    'import {requireOwnerDecision} from "@bark/frontier";',
    'test("pending | <fence>", () => { requireOwnerDecision("Q14", "in-test"); });',
    'test.skip(title, () => requireOwnerDecision("Q14", "computed-title"));',
  ].join("\n"), "packages/example/test/fence.test.ts"));
  assert.ok(tests.includes("| test \"pending &#124; &lt;fence&gt;\" | test |"));
  assert.ok(tests.includes("| test (computed title) | test |"));
});

// scanFenceSites type-checks only files whose imports reach the fence. Each case below is a call in a
// file that never names the fence's package, so a wrong shortcut would silently drop it.
const caller = "packages/example/src/caller.ts";
const unrelated = ["packages/other/src/index.ts", "export const unrelated = (value: string) => value; unrelated(\"none\");"];
const callers = (source, files) => scan(source, caller, [unrelated, ...files]).map(row => [row.path, row.question]);

test("recon fence inventory follows chains of re-exports, import types and require", () => {
  const bridge = ["packages/example/src/bridge.ts", 'export * from "./inner.js";'];
  const inner = ["packages/example/src/inner.ts", 'export { requireOwnerDecision as gate } from "@bark/frontier";'];
  assert.deepEqual(callers('import { gate } from "./bridge.js"; gate("Q14", "chain");', [bridge, inner]), [[caller, "Q14"]]);
  assert.deepEqual(callers('export function run(gate: typeof import("./bridge.js").gate) { gate("N1", "import type"); }', [bridge, inner]), [[caller, "N1"]]);
  assert.deepEqual(scan('export {}; const { gate } = require("./bridge.js"); gate("N2", "required");', "scripts/caller.mjs", [
    unrelated, ["scripts/bridge.mjs", ""], ["scripts/bridge.js", 'export { requireOwnerDecision as gate } from "@bark/frontier";'],
  ]).map(row => row.question), ["N2"]);
});

test("recon fence inventory follows a fence passed on as a value or an inferred type", () => {
  const holder = ["packages/example/src/holder.ts",
    'import { requireOwnerDecision } from "@bark/frontier"; export const tools = { run: requireOwnerDecision };'];
  const maker = ["packages/example/src/maker.ts",
    'import { tools } from "./holder.js"; export function make() { return { inner: tools }; }'];
  assert.deepEqual(callers('import { make } from "./maker.js"; const { run } = make().inner; run("Q14", "value");', [holder, maker]), [[caller, "Q14"]]);
  // A callback parameter gets its type from the module that calls it.
  const taker = ["packages/example/src/taker.ts",
    'import { tools } from "./holder.js"; export function use(action: (run: typeof tools.run) => void) { action(tools.run); }'];
  assert.deepEqual(callers('import { use } from "./taker.js"; use(run => run("Q03", "callback"));', [holder, taker]), [[caller, "Q03"]]);
});

test("recon fence inventory checks every file when types can travel without an import", () => {
  const typeOf = 'typeof import("@bark/frontier").requireOwnerDecision';
  const cases = {
    "global augmentation": ["packages/example/src/globals.ts", "export {}; declare global { var fence: " + typeOf + "; }"],
    "script file": ["packages/example/src/script.ts", "declare var fence: " + typeOf + ";"],
    "UMD global": ["packages/example/src/umd.d.ts", "export const run: " + typeOf + "; export as namespace umd;"],
  };
  for (const [name, file] of Object.entries(cases)) {
    const call = name === "UMD global" ? "umd.run" : "fence";
    assert.deepEqual(callers("export {}; " + call + '("Q14", "ambient");', [file]), [[caller, "Q14"]], name);
  }
  // A module augmentation adds the fence to a type the caller imports from a file that does not reach it.
  assert.deepEqual(callers('import { box } from "./box.js"; box.fence("Q14", "augmented");', [
    ["packages/example/src/box.ts", "export interface Box { size: number } export declare const box: Box;"],
    ["packages/example/src/augment.ts", 'export {}; declare module "./box.js" { interface Box { fence: ' + typeOf + " } }"],
  ]), [[caller, "Q14"]]);
  // JavaScript external modules that assign to globalThis augment the global symbol table.
  assert.deepEqual(scan('export function run() { globalThis.guard("Q14", "js-global"); }', "scripts/fence-use.mjs", [
    unrelated,
    ["scripts/fence-setup.mjs", 'import { requireOwnerDecision } from "@bark/frontier"; globalThis.guard = requireOwnerDecision;'],
    ["scripts/fence-main.mjs", 'import "./fence-setup.mjs"; import { run } from "./fence-use.mjs"; run();'],
  ]).map(row => [row.path, row.question]), [["scripts/fence-use.mjs", "Q14"]]);
});
