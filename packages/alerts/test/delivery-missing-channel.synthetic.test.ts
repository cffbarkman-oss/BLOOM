/**
 * Requested channels that no adapter serves (synthetic, offline).
 *
 * deliverGraduation and deliverSpread share one contract here, so each test runs both through the
 * same table. Every adapter is an in-memory stub. No network, file, environment or clock is touched.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Locale } from "@bark/i18n";
import type { Channel } from "../src/alerts.js";
import type { AlertChannel, Delivery, DeliveryResult } from "../src/delivery.js";
import { deliverGraduation, type GraduationDispatch } from "../src/graduation-delivery.js";
import { deliverSpread, type SpreadDispatch } from "../src/spread-delivery.js";

const AT = 1_700_000_000;
const MISSING_EN = "requested channel is not configured";
const MISSING_SV = "den begärda kanalen är inte konfigurerad";
const NO_MATCH_EN = "no configured channel matches the requested channels";
const NO_MATCH_SV = "ingen konfigurerad kanal matchar de begärda kanalerna";
const QUIET = { attempted: false, results: [], sent: 0, failed: 0 };

interface Request {
  fire?: boolean;
  requested: Channel[];
  adapters: AlertChannel[];
  locale?: Locale;
}

interface Subject {
  name: string;
  dispatch(request: Request): Promise<GraduationDispatch | SpreadDispatch>;
}

const SUBJECTS: Subject[] = [
  {
    name: "graduation",
    dispatch: ({ fire = true, requested, adapters, locale }) => deliverGraduation(
      { fire, state: fire ? "imminent" : "open", text: fire ? "funding 99.4%" : null, reason: "synthetic" },
      { pool: "SyntheticPool", mint: "SyntheticMint", at: AT, channels: requested, ...(locale === undefined ? {} : { locale }) },
      adapters,
    ),
  },
  {
    name: "spread",
    dispatch: ({ fire = true, requested, adapters, locale }) => deliverSpread(
      { fire, spreadBps: fire ? 108.7 : 12, above: fire, reason: "synthetic", text: fire ? "venue spread 108.7 bps" : null },
      { pair: "SOL/USDC", at: AT, channels: requested, ...(locale === undefined ? {} : { locale }) },
      adapters,
    ),
  },
];

/** A stub adapter that records its deliveries and answers with success. */
function stub(channel: Channel) {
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

function sentOn(channel: Channel): DeliveryResult {
  return { channel, ok: true, error: null };
}

function failedOn(channel: Channel, error: string): DeliveryResult {
  return { channel, ok: false, error };
}

test("a dispatch with every requested channel served reports none missing", async () => {
  for (const { name, dispatch } of SUBJECTS) {
    const telegram = stub("telegram");
    const webhook = stub("webhook");
    const unrequested = stub("discord");
    const outcome = await dispatch({
      requested: ["telegram", "webhook"], adapters: [telegram.adapter, unrequested.adapter, webhook.adapter],
    });
    assert.deepEqual(outcome, { attempted: true, results: [sentOn("telegram"), sentOn("webhook")], sent: 2, failed: 0 }, name);
    assert.deepEqual([telegram.seen.length, webhook.seen.length, unrequested.seen.length], [1, 1, 0], name);
  }
});

test("one missing channel of two is a counted failure listed after the send", async () => {
  for (const { name, dispatch } of SUBJECTS) {
    // The missing channel is requested first, so its place after the sent one is the rule and not luck.
    const { adapter, seen } = stub("webhook");
    const outcome = await dispatch({ requested: ["telegram", "webhook"], adapters: [adapter] });
    assert.deepEqual(outcome, {
      attempted: true, results: [sentOn("webhook"), failedOn("telegram", MISSING_EN)], sent: 1, failed: 1,
    }, name);
    assert.equal(seen.length, 1, name);
    assert.deepEqual(seen[0]?.channels, ["telegram", "webhook"], name);
  }
});

test("several missing channels keep the order requested, not an alphabetical one", async () => {
  for (const { name, dispatch } of SUBJECTS) {
    for (const order of [["telegram", "app", "discord"], ["discord", "telegram", "app"]] satisfies Channel[][]) {
      const outcome = await dispatch({ requested: ["webhook", ...order], adapters: [stub("webhook").adapter] });
      assert.deepEqual(outcome.results, [sentOn("webhook"), ...order.map((channel) => failedOn(channel, MISSING_EN))], name);
      assert.deepEqual([outcome.sent, outcome.failed], [1, 3], name);
    }
  }
});

test("a missing channel listed twice or more is reported once, in first-requested order", async () => {
  for (const { name, dispatch } of SUBJECTS) {
    const { adapter, seen } = stub("webhook");
    const outcome = await dispatch({
      requested: ["telegram", "webhook", "discord", "telegram", "webhook", "discord", "telegram"], adapters: [adapter],
    });
    assert.deepEqual(outcome, {
      attempted: true,
      results: [sentOn("webhook"), failedOn("telegram", MISSING_EN), failedOn("discord", MISSING_EN)],
      sent: 1,
      failed: 2,
    }, name);
    assert.equal(seen.length, 1, name);
  }
});

test("a throwing or refusing adapter keeps its own error beside the missing channel", async () => {
  const throwing: AlertChannel = { channel: "webhook", send: async () => { throw new Error("ECONNREFUSED"); } };
  const refusing: AlertChannel = { channel: "webhook", send: async () => failedOn("webhook", "HTTP 429") };
  for (const { name, dispatch } of SUBJECTS) {
    for (const [adapter, error] of [[throwing, "ECONNREFUSED"], [refusing, "HTTP 429"]] satisfies [AlertChannel, string][]) {
      const alone = await dispatch({ requested: ["telegram", "webhook"], adapters: [adapter] });
      // A served channel that failed is not missing: it appears once, with its adapter's own error.
      assert.deepEqual(alone, {
        attempted: true, results: [failedOn("webhook", error), failedOn("telegram", MISSING_EN)], sent: 0, failed: 2,
      }, name + " " + error);

      const app = stub("app");
      const mixed = await dispatch({ requested: ["telegram", "webhook", "app"], adapters: [adapter, app.adapter] });
      assert.deepEqual(mixed, {
        attempted: true,
        results: [failedOn("webhook", error), sentOn("app"), failedOn("telegram", MISSING_EN)],
        sent: 1,
        failed: 2,
      }, name + " " + error);
      assert.equal(app.seen.length, 1, name);
    }
  }
});

test("two adapters for one channel both send when another is missing", async () => {
  for (const { name, dispatch } of SUBJECTS) {
    const first = stub("webhook");
    const second = stub("webhook");
    const outcome = await dispatch({ requested: ["webhook", "app"], adapters: [first.adapter, second.adapter] });
    assert.deepEqual(outcome, {
      attempted: true, results: [sentOn("webhook"), sentOn("webhook"), failedOn("app", MISSING_EN)], sent: 2, failed: 1,
    }, name);
    assert.deepEqual([first.seen.length, second.seen.length], [1, 1], name);
  }
});

test("an adapter that edits the delivery's channels cannot hide or invent a missing one", async () => {
  for (const { name, dispatch } of SUBJECTS) {
    const editing: AlertChannel = {
      channel: "webhook",
      send: async (delivery) => {
        delivery.channels.splice(0, delivery.channels.length, "discord");
        return sentOn("webhook");
      },
    };
    const outcome = await dispatch({ requested: ["telegram", "webhook"], adapters: [editing] });
    assert.deepEqual(outcome.results, [sentOn("webhook"), failedOn("telegram", MISSING_EN)], name);
    assert.deepEqual([outcome.sent, outcome.failed], [1, 1], name);
  }
});

test("a dispatch no adapter can serve still throws and sends nothing", async () => {
  for (const { name, dispatch } of SUBJECTS) {
    const { adapter, seen } = stub("discord");
    for (const adapters of [[], [adapter]]) {
      await assert.rejects(dispatch({ requested: ["telegram", "webhook"], adapters }), { name: "Error", message: NO_MATCH_EN }, name);
      await assert.rejects(dispatch({ requested: ["telegram", "webhook"], adapters, locale: "sv" }),
        { name: "Error", message: NO_MATCH_SV }, name);
    }
    assert.equal(seen.length, 0, name);
  }
});

test("a quiet signal sends nothing and reports no missing channel", async () => {
  for (const { name, dispatch } of SUBJECTS) {
    const { adapter, seen } = stub("webhook");
    for (const adapters of [[adapter], []]) {
      assert.deepEqual(await dispatch({ fire: false, requested: ["telegram", "webhook"], adapters }), QUIET, name);
    }
    assert.equal(seen.length, 0, name);
  }
});

test("the missing-channel error is in the alert's language, with English as the default", async () => {
  const expected: [Locale | undefined, string][] = [[undefined, MISSING_EN], ["en", MISSING_EN], ["sv", MISSING_SV]];
  for (const { name, dispatch } of SUBJECTS) {
    for (const [locale, error] of expected) {
      const outcome = await dispatch({
        requested: ["webhook", "telegram"], adapters: [stub("webhook").adapter], ...(locale === undefined ? {} : { locale }),
      });
      assert.deepEqual(outcome.results, [sentOn("webhook"), failedOn("telegram", error)], name + " " + String(locale));
    }
  }
});
