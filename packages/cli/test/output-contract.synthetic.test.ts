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
    payload: { price: 1, baseSize: "10", quoteSize: "10", quoteMint: "synthetic-quote", quoteDecimals: 6, trader: "synthetic-trader", side: "buy" },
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
  const report = JSON.parse(result.stdout);
  assert.equal(report.mint, mint);
  assert.equal(report.quoteMint, "synthetic-quote");
  assert.equal(report.quoteDecimals, 6);
  assert.equal(report.chart.quoteMint, "synthetic-quote");
  assert.equal(report.chart.quoteDecimals, 6);
  assert.match(readFileSync(svg, "utf8"), /<svg/);
  assert.match(readFileSync(html, "utf8"), /<html/);
  assert.match(result.stderr, /wrote /);
  const text = run("page", mint, "--store", store, "--html", html);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /wrote /);
});

test("AUD-021/AUD-064: unresolved or mixed chart history refuses JSON and artifacts", t => {
  const { dir, store, run } = setup(t);
  const first = JSON.parse(readFileSync(store, "utf8"));
  const svg = join(dir, "chart.svg");
  const html = join(dir, "page.html");
  for (const payload of [
    { ...first.payload, quoteMint: undefined },
    { ...first.payload, quoteMint: "another-quote" },
    { ...first.payload, quoteDecimals: 9 },
  ]) {
    writeFileSync(store, [first, { ...first, id: "synthetic-next:0", signature: "synthetic-next", slot: 2, payload }]
      .map(row => JSON.stringify(row)).join("\n") + "\n");
    const result = run("page", mint, "--store", store, "--out", svg, "--html", html, "--json");
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /quote denomination/);
    assert.equal(result.stdout, "");
    assert.equal(existsSync(svg), false);
    assert.equal(existsSync(html), false);
  }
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
  const identity = { synthetic: true, chainId: "solana", dexId: "synthetic-dex", pairAddress: "p",
    baseToken: { address: mint }, quoteToken: { address: "synthetic-quote" } };
  for (const [pairs, expected, usd] of [
    [[], 1, null],
    [[{ ...identity, liquidity: { usd: 100 } }], 0, 100],
    [[{ ...identity, liquidity: { usd: 0 } }], 0, 0],
    [[{ ...identity, liquidity: { usd: -1 } }], 2, null],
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
