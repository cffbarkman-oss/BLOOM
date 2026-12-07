import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateAlert, emptyAlertState, type AlertRule, type AlertEvent } from "../src/alerts.js";
import { deliver, stdoutChannel, fileChannel, type AlertChannel } from "../src/delivery.js";

const QUOTE = "So11111111111111111111111111111111111111112";
const rule: AlertRule = { id: "whale-sol", source: { kind: "token", mint: "MINT" }, minQuote: 1_000n, quoteMint: QUOTE, quoteDecimals: 9, channels: ["app"] };
const event: AlertEvent = { mint: "MINT", quoteSize: 5_000n, quoteMint: QUOTE, quoteDecimals: 9, at: 1_795_000_000 };

test("a decision that does not fire sends nothing and fails nothing", async () => {
  const decision = evaluateAlert({ ...rule, minQuote: 10_000n }, event, emptyAlertState());
  const outcome = await deliver(decision, rule, event, [stdoutChannel("app", () => {})]);
  assert.equal(outcome.attempted, false);
  assert.equal(outcome.sent, 0);
  assert.equal(outcome.failed, 0);
});

test("a firing decision writes exactly one line per channel", async () => {
  const lines: string[] = [];
  const decision = evaluateAlert(rule, event, emptyAlertState());
  const outcome = await deliver(decision, rule, event, [stdoutChannel("app", (line) => lines.push(line))]);
  assert.equal(outcome.sent, 1);
  assert.equal(lines.length, 1);
  assert.match(lines[0] as string, /^\[app\] whale-sol fired for MINT/);
});

test("only channels the rule named are used", async () => {
  const lines: string[] = [];
  const telegram: AlertChannel = { channel: "telegram", send: async () => ({ channel: "telegram", ok: true, error: null }) };
  const decision = evaluateAlert(rule, event, emptyAlertState());
  const outcome = await deliver(decision, rule, event, [stdoutChannel("app", (line) => lines.push(line)), telegram]);
  assert.equal(outcome.results.length, 1);
  assert.equal(outcome.results[0]?.channel, "app");
});

test("a failing channel is counted, not swallowed", async () => {
  const broken: AlertChannel = { channel: "app", send: async () => { throw new Error("socket closed"); } };
  const decision = evaluateAlert(rule, event, emptyAlertState());
  const outcome = await deliver(decision, rule, event, [broken]);
  assert.equal(outcome.failed, 1);
  assert.equal(outcome.sent, 0);
  assert.equal(outcome.results[0]?.error, "socket closed");
});

test("the file channel appends one JSON object per delivery", async () => {
  const writes: string[] = [];
  const channel = fileChannel("app", "/tmp/alerts.jsonl", (_path, text) => writes.push(text));
  const decision = evaluateAlert(rule, event, emptyAlertState());
  const outcome = await deliver(decision, rule, event, [channel]);
  assert.equal(outcome.sent, 1);
  const parsed = JSON.parse((writes[0] as string).trim()) as { ruleId: string };
  assert.equal(parsed.ruleId, "whale-sol");
});

test("delivery locale preserves exact base units and the existing English message", async () => {
  const exactEvent = { ...event, quoteSize: 9007199254740993123456789n };
  const lines: string[] = [];
  const channels = [stdoutChannel("app", line => lines.push(line))];
  await deliver({ fire: true }, rule, exactEvent, channels);
  await deliver({ fire: true }, rule, exactEvent, channels, "sv");
  const amount = exactEvent.quoteSize.toString();
  const time = new Date(event.at * 1000).toISOString();
  assert.equal(lines[0], `[app] whale-sol fired for MINT... at ${time} (quote ${amount}) [raw units; quote mint ${QUOTE}; precision 9]`);
  assert.equal(lines[1], `[app] whale-sol utlöstes för MINT... vid ${time} (kvot ${amount}) [råa enheter; kvotens mint ${QUOTE}; precision 9]`);
});
