import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../src/main.js", import.meta.url));
const mint = "A".repeat(32);
const offline = "data:text/javascript," + encodeURIComponent('globalThis.fetch = async () => { throw new Error("unexpected fetch"); };');

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "bark-output-contract-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = join(dir, "events.synthetic.jsonl");
  writeFileSync(store, JSON.stringify({
    synthetic: true, id: "synthetic:0", kind: "trade", source: "pumpfun", slot: 1, index: 0,
    signature: "synthetic", mint, blockTime: 1795000000,
    payload: { price: 1, baseSize: "10", quoteSize: "10", trader: "synthetic-trader", side: "buy" },
  }) + "\n");
  const run = (...args: string[]) => {
    const result = spawnSync(process.execPath, ["--import", offline, CLI, ...args], {
      encoding: "utf8", timeout: 10_000, env: {},
    });
    assert.ifError(result.error);
    return result;
  };
  return { dir, store, run };
}

test("AUD-180: page JSON is one document and requested HTML and SVG go to files", t => {
  const { dir, store, run } = setup(t);
  const svg = join(dir, "chart.svg");
  const html = join(dir, "page.html");
  const result = run("page", mint, "--store", store, "--out", svg, "--html", html, "--json");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).mint, mint);
  assert.match(readFileSync(svg, "utf8"), /<svg/);
  assert.match(readFileSync(html, "utf8"), /<html/);
  assert.match(result.stderr, /wrote /);
  const text = run("page", mint, "--store", store, "--html", html);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /wrote /);
});

test("AUD-180: optional input and artifact failures do not print a JSON success result", t => {
  const { dir, store, run } = setup(t);
  const venue = join(dir, "venues.synthetic.json");
  writeFileSync(venue, "{");
  const result = run("page", mint, "--store", store, "--venues-file", venue, "--json");
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  const unwritable = run("page", mint, "--store", store, "--html", join(dir, "missing", "page.html"), "--json");
  assert.notEqual(unwritable.status, 0);
  assert.equal(unwritable.stdout, "");
});

test("AUD-181: liquidity observation exit status is independent of output format", t => {
  const { dir, run } = setup(t);
  const fixture = join(dir, "pairs.synthetic.json");
  const state = join(dir, "state.synthetic.json");
  for (const [pairs, expected, usd] of [
    [[], 1, null],
    [[{ liquidity: { usd: 100 } }], 0, 100],
    [[{ liquidity: { usd: 0 } }], 0, 0],
    [[{ liquidity: { usd: -1 } }], 2, null],
  ] as const) {
    writeFileSync(fixture, JSON.stringify({ synthetic: true, pairs }));
    for (const json of [false, true]) {
      rmSync(state, { force: true });
      const result = run("liqalert", mint, "--fixture", fixture, "--state", state, ...(json ? ["--json"] : []));
      assert.equal(result.status, expected, result.stdout + result.stderr);
      if (json && expected !== 2) {
        const value = JSON.parse(result.stdout);
        assert.equal(value.liquidityUsd, usd);
        assert.equal(value.alert, null);
      }
      if (expected !== 0) assert.equal(existsSync(state), false);
    }
  }
});
