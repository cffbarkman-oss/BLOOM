import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { invokeCli, spawnCli } from "./cli-invoke.js";
const MINT = "11111111111111111111111111111111";
const WALLET = "So11111111111111111111111111111111111111112";
const RULE = { id: "min", source: { kind: "token", mint: MINT }, quoteMint: WALLET, quoteDecimals: 9 };

function trade(quoteSize = "1") {
  return { id: "trade-1", kind: "trade", mint: MINT, blockTime: 1, payload: { quoteSize, trader: WALLET, quoteMint: WALLET, quoteDecimals: 9 } };
}

function fixture(t: TestContext, quoteSize = "1") {
  return storeFixture(t, [JSON.stringify(trade(quoteSize))]);
}

function storeFixture(t: TestContext, lines: string[], synthetic = false) {
  const dir = mkdtempSync(join(tmpdir(), "bark-alerts-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const rules = join(dir, synthetic ? "rules.synthetic.json" : "rules.json");
  const store = join(dir, synthetic ? "events.synthetic.jsonl" : "events.jsonl");
  writeFileSync(store, lines.join("\n") + "\n");
  return async (rulesJson: string, flags = ["--json"], spawn = false) => {
    writeFileSync(rules, rulesJson);
    const argv = ["alerts", "--rules", rules, "--store", store, ...flags];
    const result = spawn
      ? spawnCli(argv, { timeout: 10_000, env: {} })
      : await invokeCli(argv, { env: {} });
    assert.ifError(result.error);
    return result;
  };
}

function assertRejected(result: { status: number | null; stdout: string; stderr: string }, field: RegExp) {
  assert.equal(result.status, 2, result.stdout + result.stderr);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /alerts:/);
  assert.match(result.stderr, field);
}

test("alert dry run rejects a numeric minQuote instead of disabling the filter", async (t) => {
  const run = fixture(t);
  assertRejected(await run(JSON.stringify([{ ...RULE, minQuote: 100 }]), ["--json"], true), /minQuote/);
  assertRejected(await run(JSON.stringify([{ ...RULE, minQuote: 100 }])), /minQuote/);
});

test("alert dry run applies a decimal-string minQuote to the same trade", async (t) => {
  const run = fixture(t);
  const smoke = await run(JSON.stringify([{ ...RULE, minQuote: "100" }]), ["--json"], true);
  assert.equal(smoke.status, 0, smoke.stderr);
  const result = await run(JSON.stringify([{ ...RULE, minQuote: "100" }]));
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.events, 1);
  assert.equal(summary.wouldDeliver, 0);
  assert.deepEqual(summary.perRule, [
    { ruleId: "min", fired: 0, suppressed: [{ reason: "below the value threshold", count: 1 }] },
  ]);
});

test("alert dry run preserves minQuote precision above the safe integer range", async (t) => {
  const run = fixture(t, "9007199254740992");
  const result = await run(JSON.stringify([
    { ...RULE, minQuote: "9007199254740993" },
    { ...RULE, id: "equal", minQuote: "9007199254740992" },
  ]));
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.wouldDeliver, 1);
  assert.deepEqual(summary.perRule.map((rule: { ruleId: string; fired: number }) => [rule.ruleId, rule.fired]), [
    ["equal", 1], ["min", 0],
  ]);
});

test("alert dry run rejects invalid explicitly supplied minQuote values", async (t) => {
  const run = fixture(t);
  for (const minQuote of [null, false, "", "-1", "1.5", "0x10", " 100 "]) {
    assertRejected(await run(JSON.stringify([{ ...RULE, minQuote }])), /minQuote/);
  }
});

test("alert dry run rejects invalid flags and throttles", async (t) => {
  const run = fixture(t);
  for (const firstTouchOnly of ["true", 1, null]) {
    assertRejected(await run(JSON.stringify([{ ...RULE, firstTouchOnly }])), /firstTouchOnly/);
  }
  for (const throttleSeconds of ["10", -1, null]) {
    assertRejected(await run(JSON.stringify([{ ...RULE, throttleSeconds }])), /throttleSeconds/);
  }
  assertRejected(await run(JSON.stringify([{ ...RULE, throttleSeconds: 0 }]).replace('"throttleSeconds":0', '"throttleSeconds":1e400')), /throttleSeconds/);
});

test("alert dry run validates rule IDs and source addresses without coercion", async (t) => {
  const run = fixture(t);
  for (const entry of [null, "rule", []]) {
    assertRejected(await run(JSON.stringify([entry])), /expected an object/);
  }
  for (const id of ["", " ", 1]) {
    assertRejected(await run(JSON.stringify([{ ...RULE, id }])), /id/);
  }
  for (const source of [
    null, { kind: "trending" }, { kind: "token" }, { kind: "token", mint: 123 },
    { kind: "token", mint: "not-an-address" }, { kind: "wallet", address: [WALLET] },
    { kind: "wallet", address: "" },
  ]) {
    assertRejected(await run(JSON.stringify([{ ...RULE, source }])), /source/);
  }
});

test("alert dry run accepts omitted options and valid zero and boolean options", (t) => {
  return (async () => {
    const run = fixture(t);
    const result = await run(JSON.stringify([
      RULE,
      { id: "wallet", source: { kind: "wallet", address: WALLET }, minQuote: "0", quoteMint: WALLET, quoteDecimals: 9, firstTouchOnly: false, throttleSeconds: 0 },
      { ...RULE, id: "first", firstTouchOnly: true, throttleSeconds: 0.5 },
    ]));
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).wouldDeliver, 3);
  })();
});

test("alert dry run skips non-trades before evaluating first-touch rules", async (t) => {
  const event = { ...trade("25"), blockTime: 2 };
  const run = storeFixture(t, [
    JSON.stringify({
      id: "graduation-1", kind: "graduation", mint: MINT, blockTime: 1, payload: { label: "graduation" },
    }),
    JSON.stringify({ id: "liquidity-1", kind: "liquidity", blockTime: 1, payload: {} }),
    JSON.stringify(event),
    JSON.stringify(event),
  ]);
  const rules = JSON.stringify([{ ...RULE, firstTouchOnly: true }]);
  const result = await run(rules, ["--json", "--channel", "webhook", "--webhook", "https://example.invalid/alerts"]);
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.events, 1);
  assert.equal(summary.duplicates, 1);
  assert.equal(summary.skippedNonTradeLines, 2);
  assert.equal(summary.malformedStoreLines, 0);
  assert.equal(summary.wouldDeliver, 1);
  assert.deepEqual(summary.perRule, [{ ruleId: "min", fired: 1, suppressed: [] }]);
  assert.equal(summary.previews.length, 1);
  assert.equal(summary.previews[0].body.at, 2);
  assert.match(summary.previews[0].body.message, /quote 25/);

  const human = await run(rules, []);
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /skipped non-trade store lines 2/);
});

test("alert dry run ignores malformed trades without consuming alert state", async (t) => {
  const event = trade();
  const malformed = [
    ...[undefined, null, 1, "", " ", "-1", "1.5", "0x10"].map((quoteSize) => ({
      ...event, payload: { quoteSize },
    })),
    ...[undefined, null, "1", 0, -1, 1e13].map((blockTime) => ({ ...event, blockTime })),
    { ...event, payload: null },
    { ...event, payload: { quoteSize: "1", trader: 1 } },
    { ...event, mint: "" },
    { ...event, kind: undefined },
    { ...event, kind: "unknown" },
    null,
  ].map((record) => JSON.stringify(record));
  malformed.push(JSON.stringify(event).replace('"blockTime":1', '"blockTime":1e400'), "not JSON");
  const run = storeFixture(t, [
    ...malformed,
    // Absence of trader is allowed, and zero is a valid decimal-string quote amount.
    JSON.stringify({ ...event, payload: { quoteSize: "0" } }),
  ]);
  const rules = JSON.stringify([{ ...RULE, firstTouchOnly: true }]);
  const result = await run(rules);
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.events, 1);
  assert.equal(summary.duplicates, 0);
  assert.equal(summary.skippedNonTradeLines, 0);
  assert.equal(summary.malformedStoreLines, malformed.length);
  assert.equal(summary.wouldDeliver, 1);
  assert.deepEqual(summary.perRule, [{ ruleId: "min", fired: 1, suppressed: [] }]);
});

test("alert dry run throttles in event-time order regardless of store order", async (t) => {
  const early = JSON.stringify({ ...trade("10"), id: "early", blockTime: 100 });
  const late = JSON.stringify({ ...trade("20"), id: "late", blockTime: 200 });
  const rules = JSON.stringify([{ ...RULE, throttleSeconds: 60 }]);
  const flags = ["--json", "--channel", "webhook", "--webhook", "https://example.invalid/alerts"];
  const chronological = await storeFixture(t, [early, late])(rules, flags);
  const reversed = await storeFixture(t, [late, early])(rules, flags);
  assert.equal(chronological.status, 0, chronological.stderr);
  assert.equal(reversed.status, 0, reversed.stderr);
  const summary = JSON.parse(chronological.stdout);
  const replay = JSON.parse(reversed.stdout);
  assert.equal(summary.wouldDeliver, 2);
  assert.equal(replay.wouldDeliver, 2);
  assert.deepEqual(summary.previews.map((preview: { body: { at: number } }) => preview.body.at), [100, 200]);
  assert.deepEqual(replay, summary);
});

test("alert dry run first-touch follows event time and transaction order on ties", async (t) => {
  const early = JSON.stringify({
    ...trade("10"), blockTime: 100, slot: 10, transactionIndex: 0, signature: "z", index: 0, id: "z:0",
  });
  const tied = JSON.stringify({
    ...trade("20"), blockTime: 100, slot: 10, transactionIndex: 1, signature: "a", index: 0, id: "a:0",
  });
  const late = JSON.stringify({
    ...trade("30"), blockTime: 200, slot: 11, transactionIndex: 0, signature: "b", index: 0, id: "b:0",
  });
  const rules = JSON.stringify([{ ...RULE, firstTouchOnly: true }]);
  const flags = ["--json", "--channel", "webhook", "--webhook", "https://example.invalid/alerts"];
  for (const lines of [[early, tied, late], [late, tied, early], [tied, early, late]]) {
    const result = await storeFixture(t, lines)(rules, flags);
    assert.equal(result.status, 0, result.stderr);
    const summary = JSON.parse(result.stdout);
    assert.equal(summary.events, 3);
    assert.equal(summary.malformedStoreLines, 0);
    assert.equal(summary.wouldDeliver, 1);
    assert.equal(summary.previews[0].body.at, 100);
    assert.match(summary.previews[0].body.message, /quote 10\)/);
    assert.deepEqual(summary.perRule, [
      { ruleId: "min", fired: 1, suppressed: [{ reason: "already alerted on this token", count: 2 }] },
    ]);
  }
});

test("alert dry run deterministically orders lightweight equal-time trades by their event ids", async (t) => {
  const early = JSON.stringify({ ...trade("10"), id: "a" });
  const tied = { ...trade("20"), id: "z" };
  const rules = JSON.stringify([{ ...RULE, firstTouchOnly: true }]);
  const flags = ["--json", "--channel", "webhook", "--webhook", "https://example.invalid/alerts"];
  // Absent optional order metadata retains deterministic fallback order.
  const line = JSON.stringify(tied);
  for (const lines of [[early, line], [line, early]]) {
    const result = await storeFixture(t, lines)(rules, flags);
    assert.equal(result.status, 0, result.stderr);
    const summary = JSON.parse(result.stdout);
    assert.equal(summary.events, 2);
    assert.equal(summary.malformedStoreLines, 0);
    assert.equal(summary.orderUnknown, true);
    assert.equal(summary.wouldDeliver, 1);
    assert.match(summary.previews[0].body.message, /quote 10\)/);
  }
  // Present malformed metadata is not evidence of a valid legacy observation.
  for (const row of [{ ...tied, slot: -1 }, { ...tied, signature: ["0"], index: -1, transactionIndex: "unknown" }]) {
    const invalid = JSON.stringify(row);
    for (const lines of [[early, invalid], [invalid, early]]) {
      const result = await storeFixture(t, lines)(rules, flags);
      assert.equal(result.status, 0, result.stderr);
      const summary = JSON.parse(result.stdout);
      assert.equal(summary.events, 1);
      assert.equal(summary.malformedStoreLines, 1);
      assert.equal(summary.historyIncomplete, true);
      assert.equal(summary.wouldDeliver, 1);
      assert.match(summary.previews[0].body.message, /quote 10\)/);
    }
  }
});

test("alert dry run reports every configured rule for an empty store", async (t) => {
  const run = storeFixture(t, []);
  const rules = JSON.stringify([RULE, { id: "wallet", source: { kind: "wallet", address: WALLET } }]);
  const result = await run(rules);
  assert.equal(result.status, 0, result.stderr);
  const summary = JSON.parse(result.stdout);
  assert.equal(summary.events, 0);
  assert.equal(summary.wouldDeliver, 0);
  assert.deepEqual(summary.perRule, [
    { ruleId: "min", fired: 0, suppressed: [] },
    { ruleId: "wallet", fired: 0, suppressed: [] },
  ]);
  const human = await run(rules, []);
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /rules  2 from/);
  assert.match(human.stdout, /no event mentions what these rules watch[^\n]*\n    min\n    wallet/);
});

test("AUD-096: webhook preview shows only the origin and keeps the delivery body in both formats", async (t) => {
  const run = storeFixture(t, [JSON.stringify({ ...trade(), synthetic: true })], true);
  const rules = JSON.stringify([{ ...RULE, synthetic: true }]);
  const flags = ["--channel", "webhook", "--webhook", "https://example.invalid:8443/alerts?format=json#preview"];
  const json = await run(rules, ["--json", ...flags]);
  assert.equal(json.status, 0, json.stderr);
  const preview = JSON.parse(json.stdout).previews[0];
  assert.equal(preview.url, "https://example.invalid:8443");
  assert.equal(preview.body.ruleId, RULE.id);
  const human = await run(rules, flags);
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /^preview webhook https:\/\/example\.invalid:8443$/m);
});

test("AUD-096: Discord preview shows only the origin and keeps mentions suppressed", async (t) => {
  const run = storeFixture(t, [JSON.stringify({ ...trade(), synthetic: true })], true);
  const rules = JSON.stringify([{ ...RULE, synthetic: true }]);
  const flags = ["--channel", "discord", "--webhook", "https://discord.com/api/webhooks/example"];
  const json = await run(rules, ["--json", ...flags]);
  assert.equal(json.status, 0, json.stderr);
  const preview = JSON.parse(json.stdout).previews[0];
  assert.equal(preview.url, "https://discord.com");
  assert.deepEqual(preview.body.allowed_mentions, { parse: [] });
  const human = await run(rules, flags);
  assert.equal(human.status, 0, human.stderr);
  assert.match(human.stdout, /^preview discord https:\/\/discord\.com$/m);
});

test("AUD-096: a malformed HTTPS destination is refused without a preview", async (t) => {
  const run = storeFixture(t, [JSON.stringify({ ...trade(), synthetic: true })], true);
  assertRejected(await run(JSON.stringify([{ ...RULE, synthetic: true }]), [
    "--json", "--channel", "webhook", "--webhook", "https://",
  ]), /webhook URL/);
});

test("alert dry run rejects duplicate configured rule identities", async (t) => {
  const run = fixture(t);
  assertRejected(await run(JSON.stringify([RULE, RULE])), /duplicate rule id/);
});
