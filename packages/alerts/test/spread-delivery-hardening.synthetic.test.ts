/**
 * Input hardening for spreadDelivery and deliverSpread (synthetic, offline).
 *
 * Every signal, context and adapter below is a synthetic fixture. No network, file or clock is
 * touched, and every channel adapter is a small in-memory recorder. The cases cover the ways a malformed
 * input used to reach an alert: NaN or Infinity formatted into the message, a negative or fractional
 * time, a blank pair or text, a holed or shared channel list, and a holed adapter list.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Channel } from "../src/alerts.js";
import type { AlertChannel, Delivery } from "../src/delivery.js";
import { deliverSpread, spreadDelivery, type SpreadAlertContext, type SpreadSignalLike } from "../src/spread-delivery.js";

const TEXT = "venue spread 108.7 bps (threshold 50): raydium-amm-v4 68.2392 vs raydium-clmm 68.3512";
const NOT_OBJECT_SIGNAL = /^spread signal must be an object$/;
const NOT_OBJECT_CONTEXT = /^spread alert context must be an object$/;
const BAD_FIRE = /^spread signal fire must be a boolean$/;
const BAD_SPREAD = /^a firing spread signal needs a finite positive spreadBps$/;
const NO_TEXT_EN = /^a firing spread signal must carry text$/;
const NO_TEXT_SV = /^en utlöst signal för prisskillnad måste innehålla text$/;
const BAD_PAIR = /^spread alert pair must be a nonempty string without surrounding whitespace$/;
const BAD_TIME = /^spread alert time must be nonnegative safe-integer unix seconds$/;
const BAD_LOCALE = /^spread alert locale is not supported$/;
const BAD_RULE = /^spread alert ruleId must be a nonempty string without surrounding whitespace$/;
const CHANNELS_NOT_ARRAY = /^spread alert channels must be an array$/;
const CHANNELS_EMPTY = /^spread alert channels must name at least one channel$/;
const CHANNELS_HOLED = /^spread alert channels must not have holes$/;
const CHANNEL_UNKNOWN = /^spread alert channels must be app, telegram, discord or webhook$/;
const ADAPTERS_NOT_ARRAY = /^spread delivery adapters must be an array$/;
const ADAPTERS_HOLED = /^spread delivery adapters must not have holes$/;
const ADAPTER_SHAPE = /^each spread delivery adapter must be an object that has a send function$/;
const ADAPTER_CHANNEL = /^each spread delivery adapter must name a known channel$/;

function fired(overrides: Record<string, unknown> = {}): SpreadSignalLike {
  return { fire: true, spreadBps: 108.7, above: true, reason: "crossed the threshold", text: TEXT, ...overrides } as SpreadSignalLike;
}

function quiet(overrides: Record<string, unknown> = {}): SpreadSignalLike {
  return { fire: false, spreadBps: 12, above: false, reason: "below threshold", text: null, ...overrides } as SpreadSignalLike;
}

function context(overrides: Record<string, unknown> = {}): SpreadAlertContext {
  return { pair: "SOL/USDC", at: 1_700_000_000, channels: ["webhook"], ...overrides } as SpreadAlertContext;
}

/** An in-memory adapter that records every delivery it is handed. */
function recorder(channel: Channel = "webhook") {
  const seen: Delivery[] = [];
  const adapter: AlertChannel = {
    channel,
    send: async (delivery) => {
      seen.push(delivery);
      return { channel, ok: true, error: null };
    },
  };
  return { adapter, seen };
}

/** Accepts only the given error class with a message matching the anchored pattern. */
function is(kind: ErrorConstructor | TypeErrorConstructor | RangeErrorConstructor, pattern: RegExp) {
  return (error: unknown): boolean => error instanceof kind && pattern.test(error.message);
}

function label(value: unknown): string {
  if (typeof value === "bigint") return value + "n";
  if (Object.is(value, -0)) return "-0";
  return typeof value === "string" ? JSON.stringify(value) : String(value);
}

test("a null or non-object signal is refused with a TypeError", async () => {
  for (const signal of [null, undefined, 42, "fire", true, [], () => fired()]) {
    assert.throws(() => spreadDelivery(signal as unknown as SpreadSignalLike, context()),
      is(TypeError, NOT_OBJECT_SIGNAL), label(signal));
    await assert.rejects(deliverSpread(signal as unknown as SpreadSignalLike, context(), [recorder().adapter]), is(TypeError, NOT_OBJECT_SIGNAL));
  }
});

test("a null or non-object context is refused with a TypeError", async () => {
  for (const candidate of [null, undefined, 0, "SOL/USDC", [], () => context()]) {
    for (const signal of [fired(), quiet()]) {
      assert.throws(() => spreadDelivery(signal, candidate as unknown as SpreadAlertContext),
        is(TypeError, NOT_OBJECT_CONTEXT), label(candidate));
    }
    await assert.rejects(deliverSpread(fired(), candidate as unknown as SpreadAlertContext, [recorder().adapter]), is(TypeError, NOT_OBJECT_CONTEXT));
  }
});

test("fire must be a real boolean, so a truthy string can never send", () => {
  for (const fire of ["false", "true", 1, 0, null, undefined]) {
    assert.throws(() => spreadDelivery(fired({ fire }), context()),
      is(TypeError, BAD_FIRE), label(fire));
  }
});

test("NaN and infinite spreads are refused, never formatted into a message", async () => {
  for (const spreadBps of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.throws(() => spreadDelivery(fired({ spreadBps }), context()),
      is(RangeError, BAD_SPREAD), label(spreadBps));
    assert.throws(() => spreadDelivery(fired({ spreadBps }), context({ locale: "sv" })), is(RangeError, BAD_SPREAD), label(spreadBps));
    const { adapter, seen } = recorder();
    await assert.rejects(deliverSpread(fired({ spreadBps }), context(), [adapter]), is(RangeError, BAD_SPREAD));
    assert.equal(seen.length, 0, label(spreadBps));
  }
});

test("a firing spread must be a positive number of bps", () => {
  for (const spreadBps of [0, -0, -0.5, -108.7, "108.7", 108n, null, undefined]) {
    assert.throws(() => spreadDelivery(fired({ spreadBps }), context()),
      is(RangeError, BAD_SPREAD), label(spreadBps));
  }
});

test("blank, missing or non-string text is refused in the context locale", () => {
  for (const text of [null, undefined, "", " ", "\n\t ", 42, ["text"]]) {
    assert.throws(() => spreadDelivery(fired({ text }), context()),
      is(TypeError, NO_TEXT_EN), label(text));
    assert.throws(() => spreadDelivery(fired({ text }), context({ locale: "sv" })), is(TypeError, NO_TEXT_SV), label(text));
  }
});

test("a blank, padded or non-string pair is refused", () => {
  for (const pair of ["", "   ", " SOL/USDC", "SOL/USDC ", "SOL/USDC\n", 7, null, undefined]) {
    for (const signal of [fired(), quiet()]) {
      assert.throws(() => spreadDelivery(signal, context({ pair })),
        is(TypeError, BAD_PAIR), label(pair));
    }
  }
});

test("the alert time must be nonnegative safe-integer unix seconds", () => {
  const bad = [-1, -1_700_000_000, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, "1700000000", 1_700_000_000n, null, undefined];
  for (const at of bad) {
    for (const signal of [fired(), quiet()]) {
      assert.throws(() => spreadDelivery(signal, context({ at })),
        is(RangeError, BAD_TIME), label(at));
    }
  }
  assert.equal(spreadDelivery(fired(), context({ at: 0 }))?.at, 0);
  assert.equal(spreadDelivery(fired(), context({ at: Number.MAX_SAFE_INTEGER }))?.at, Number.MAX_SAFE_INTEGER);
});

test("an unsupported locale is refused instead of crashing inside translate", () => {
  for (const locale of ["de", "EN", "sv-SE", "", "__proto__", "toString", null, 5]) {
    for (const signal of [fired(), fired({ text: null }), quiet()]) {
      assert.throws(() => spreadDelivery(signal, context({ locale })),
        is(RangeError, BAD_LOCALE), label(locale));
    }
  }
});

test("a custom ruleId must be nonempty and trimmed, and the default stays venue-spread", () => {
  for (const ruleId of ["", "  ", " spread", "spread ", 5, null]) {
    assert.throws(() => spreadDelivery(fired(), context({ ruleId })),
      is(TypeError, BAD_RULE), label(ruleId));
  }
  assert.equal(spreadDelivery(fired(), context())?.ruleId, "venue-spread");
  assert.equal(spreadDelivery(fired(), context({ ruleId: "sol-usdc-wide" }))?.ruleId, "sol-usdc-wide");
});

test("context channels must be a nonempty dense array of known channels", () => {
  const notArrays = ["webhook", null, undefined, 1, { 0: "webhook", length: 1 }];
  for (const channels of notArrays) {
    assert.throws(() => spreadDelivery(fired(), context({ channels })),
      is(TypeError, CHANNELS_NOT_ARRAY), label(channels));
  }
  assert.throws(() => spreadDelivery(fired(), context({ channels: [] })),
    is(RangeError, CHANNELS_EMPTY));

  const trailingHole: string[] = ["webhook"];
  trailingHole.length = 2;
  const leadingHole: string[] = [];
  leadingHole[1] = "webhook";
  const huge: string[] = [];
  huge.length = 2 ** 32 - 1;
  for (const channels of [leadingHole, trailingHole, huge]) {
    assert.throws(() => spreadDelivery(fired(), context({ channels })),
      is(TypeError, CHANNELS_HOLED));
  }

  for (const name of ["Webhook", "sms", "", "__proto__", "toString", 3, null, undefined]) {
    assert.throws(() => spreadDelivery(fired(), context({ channels: ["webhook", name] })),
      is(RangeError, CHANNEL_UNKNOWN), label(name));
  }
});

test("a hole is refused even when Array.prototype supplies a value", () => {
  const holed: string[] = [];
  holed.length = 1;
  const prototype = Array.prototype as unknown as Record<string, unknown>;
  let outcome: unknown = "returned";
  prototype["0"] = "webhook";
  try {
    spreadDelivery(fired(), context({ channels: holed }));
  } catch (error) {
    outcome = error;
  } finally {
    delete prototype["0"];
  }
  assert.equal(Object.hasOwn(Array.prototype, "0"), false);
  assert.ok(outcome instanceof TypeError && CHANNELS_HOLED.test(outcome.message), String(outcome));
});

test("a misconfigured context is refused on a quiet tick too", async () => {
  const { adapter, seen } = recorder();
  assert.throws(() => spreadDelivery(quiet(), context({ channels: [] })), is(RangeError, CHANNELS_EMPTY));
  assert.throws(() => spreadDelivery(quiet(), context({ at: -1 })), is(RangeError, BAD_TIME));
  await assert.rejects(deliverSpread(quiet(), context({ channels: ["sms"] }), [adapter]), is(RangeError, CHANNEL_UNKNOWN));
  assert.equal(seen.length, 0);
});

test("a quiet signal is not rendered, so its spread and text are not inspected", async () => {
  const unrendered = quiet({ spreadBps: Number.NaN, text: null });
  assert.equal(spreadDelivery(unrendered, context()), null);
  const { adapter, seen } = recorder();
  assert.deepEqual(await deliverSpread(unrendered, context(), [adapter]), { attempted: false, results: [], sent: 0, failed: 0 });
  assert.equal(seen.length, 0);
});

test("the delivery owns its channel list, apart from the caller's array", async () => {
  const requested: Channel[] = ["webhook", "telegram"];
  const delivery = spreadDelivery(fired(), context({ channels: requested }));
  assert.ok(delivery !== null);
  assert.notEqual(delivery.channels, requested);
  requested.push("discord");
  requested[0] = "app";
  assert.deepEqual(delivery.channels, ["webhook", "telegram"]);
  delivery.channels.length = 0;
  assert.deepEqual(requested, ["app", "telegram", "discord"]);

  const { adapter, seen } = recorder("telegram");
  const shared: Channel[] = ["telegram"];
  const dispatch = await deliverSpread(fired(), context({ channels: shared }), [adapter]);
  assert.equal(dispatch.sent, 1);
  assert.notEqual(seen[0]?.channels, shared);
  assert.deepEqual(seen[0]?.channels, ["telegram"]);
});

test("deliverSpread refuses a malformed adapter list before filtering or sending", async () => {
  const { adapter, seen } = recorder();
  for (const adapters of [null, undefined, "webhook", adapter, { 0: adapter, length: 1 }]) {
    for (const signal of [fired(), quiet()]) {
      await assert.rejects(deliverSpread(signal, context(), adapters as unknown as AlertChannel[]),
        is(TypeError, ADAPTERS_NOT_ARRAY));
    }
  }

  const leadingHole: AlertChannel[] = [];
  leadingHole[1] = adapter;
  const trailingHole: AlertChannel[] = [adapter];
  trailingHole.length = 2;
  for (const adapters of [leadingHole, trailingHole]) {
    for (const signal of [fired(), quiet()]) {
      await assert.rejects(deliverSpread(signal, context(), adapters),
        is(TypeError, ADAPTERS_HOLED));
    }
  }

  const shapeless = [null, undefined, "webhook", [adapter], { channel: "webhook" }, { channel: "webhook", send: "post" }];
  for (const entry of shapeless) {
    await assert.rejects(deliverSpread(fired(), context(), [adapter, entry as unknown as AlertChannel]),
      is(TypeError, ADAPTER_SHAPE), label(entry));
  }

  for (const channel of ["sms", "Webhook", "", undefined]) {
    const stray = { channel, send: adapter.send } as unknown as AlertChannel;
    await assert.rejects(deliverSpread(fired(), context(), [adapter, stray]),
      is(RangeError, ADAPTER_CHANNEL), label(channel));
  }
  assert.equal(seen.length, 0);
});

test("valid boundary inputs still deliver the exact message to each matching adapter once", async () => {
  const delivery = spreadDelivery(fired({ spreadBps: 0.04 }), context({ at: 0, ruleId: "sol-usdc-wide" }));
  assert.deepEqual(delivery, {
    ruleId: "sol-usdc-wide",
    mint: "SOL/USDC",
    channels: ["webhook"],
    message: "SOL/USDC 0.0 bps across venues: " + TEXT,
    at: 0,
  });
  const swedish = fired({ spreadBps: 108.75 });
  assert.equal(spreadDelivery(swedish, context({ locale: "sv" }))?.message,
    "SOL/USDC 108,8 bps mellan handelsplatser: " + TEXT);
  assert.equal(swedish.spreadBps, 108.75);
  assert.equal(spreadDelivery(fired(), context({ locale: undefined }))?.message, "SOL/USDC 108.7 bps across venues: " + TEXT);
  const everyChannel: Channel[] = ["app", "telegram", "discord", "webhook"];
  assert.deepEqual(spreadDelivery(fired(), context({ channels: everyChannel }))?.channels, everyChannel);

  const first = recorder("webhook");
  const second = recorder("webhook");
  const unrequested = recorder("discord");
  const dispatch = await deliverSpread(fired(), context(), [first.adapter, unrequested.adapter, second.adapter]);
  assert.deepEqual({ attempted: dispatch.attempted, sent: dispatch.sent, failed: dispatch.failed }, { attempted: true, sent: 2, failed: 0 });
  assert.equal(first.seen.length, 1);
  assert.equal(second.seen.length, 1);
  assert.equal(unrequested.seen.length, 0);
  assert.equal(first.seen[0]?.message, "SOL/USDC 108.7 bps across venues: " + TEXT);

  await assert.rejects(deliverSpread(fired(), context({ locale: "sv" }), []), is(Error, /^ingen konfigurerad kanal matchar de begärda kanalerna$/));
});
