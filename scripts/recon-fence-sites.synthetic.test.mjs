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

test("recon fence register is deterministic, detects stale content and exposes zero runtime call sites", () => {
  const rows = scan('import {requireOwnerDecision} from "@bark/frontier"; requireOwnerDecision("Q14", "runtime-site");');
  const empty = renderFenceSites([]);
  assert.match(empty, /Runtime call sites: 0/);
  assert.throws(() => checkFenceSites(empty, rows), /stale/);
  checkFenceSites(renderFenceSites(rows), rows);
  assert.equal(renderFenceSites(rows), renderFenceSites([...rows].reverse()));
});
