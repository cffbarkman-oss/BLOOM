import assert from "node:assert/strict";
import { test } from "node:test";
import type { Delivery } from "../src/delivery.js";
import {
  clampMessage, DISCORD_MAX, discordRequest, escapeTelegramMarkdownV2, TELEGRAM_MAX, telegramRequest, webhookPreviewOrigin, webhookRequest,
} from "../src/network-channels.js";

// Synthetic and offline: every URL below is parsed only, never fetched.
const delivery: Delivery = { ruleId: "r1", mint: "Mint1", channels: ["webhook"], message: "BONK jumped 12% (1.02 -> 1.14)", at: 1_700_000_000_000 };

/** Callers outside TypeScript (CLI flags, JSON rules) can pass anything; the cast models that. */
const loose = <T>(value: unknown): T => value as T;

const nonStrings: unknown[] = [undefined, null, 42, 0n, true, {}, ["text"], new String("boxed"), Symbol("s"), () => "text"];

test("Telegram escaping refuses every non-string input with a TypeError", () => {
  for (const value of nonStrings) {
    assert.throws(() => escapeTelegramMarkdownV2(loose<string>(value)), TypeError, String(typeof value));
  }
  assert.equal(escapeTelegramMarkdownV2(""), "");
  assert.equal(escapeTelegramMarkdownV2("a.b"), "a\\.b");
});

test("clampMessage refuses non-string text before it looks at the limit", () => {
  for (const value of nonStrings) {
    assert.throws(() => clampMessage(loose<string>(value), 10), TypeError);
    // The type error wins over the limit error, so the caller learns the actual underlying fault.
    assert.throws(() => clampMessage(loose<string>(value), -1), TypeError);
  }
  assert.throws(() => clampMessage("text", -1), (error: unknown) => error instanceof Error && !(error instanceof TypeError));
  assert.equal(clampMessage("", 5), "");
  assert.equal(clampMessage("x".repeat(DISCORD_MAX + 1), DISCORD_MAX).length, DISCORD_MAX);
});

test("a Telegram request needs a non-blank string chat id and a delivery with a string message", () => {
  for (const chatId of [undefined, null, 123, 0, {}, ["123"]]) {
    assert.throws(() => telegramRequest(loose<string>(chatId), delivery), TypeError);
  }
  for (const chatId of ["", " ", "\t\n"]) assert.throws(() => telegramRequest(chatId, delivery), /chat id/);
  for (const bad of [undefined, null, "message", 7, {}, { ...delivery, message: undefined }, { ...delivery, message: 12 }, { ...delivery, message: null }]) {
    assert.throws(() => telegramRequest("123", loose<Delivery>(bad)), TypeError);
  }
  const request = telegramRequest("-100123", delivery);
  assert.equal(request.body.chat_id, "-100123");
  assert.ok(request.body.text.length <= TELEGRAM_MAX);
  assert.ok(request.body.text.includes("\\("));
});

test("a webhook refuses an https URL with no host, which the old prefix check let through", () => {
  for (const url of ["https://", "https://?q", "https://#frag", "https://:443/hook"]) {
    assert.throws(() => webhookRequest(url, delivery), /https/, url);
  }
});

test("a webhook refuses embedded credentials in any spelling", () => {
  for (const url of ["https://user:pass@example.org/hook", "https://user@example.org/hook", "https://:pass@example.org/hook", "https://user:@example.org/hook"]) {
    assert.throws(() => webhookRequest(url, delivery), /https/, url);
  }
});

test("a webhook refuses other schemes, unparsable text and non-string URLs", () => {
  for (const url of ["", "hook", "http://example.org/hook", "ftp://example.org/hook", "wss://example.org/hook", "javascript:alert(1)", "https://exa mple.org/hook", "https://[::1/hook"]) {
    assert.throws(() => webhookRequest(url, delivery), /https/, url);
  }
  for (const url of [undefined, null, 42, {}, new URL("https://example.org/hook")]) {
    assert.throws(() => webhookRequest(loose<string>(url), delivery), TypeError);
  }
});

test("a refused webhook error never echoes the URL it was given", () => {
  for (const url of ["https://user:pass@example.org/marker-path", "http://example.org/marker-path", "https://exa mple.org/marker-path"]) {
    assert.throws(() => webhookRequest(url, delivery), (error: unknown) => error instanceof Error && !error.message.includes("marker") && !error.message.includes("example"));
  }
});

test("a webhook posts to the normalized URL that was checked", () => {
  assert.equal(webhookRequest("https://example.org/hook", delivery).url, "https://example.org/hook");
  assert.equal(webhookRequest("https://EXAMPLE.org/hook", delivery).url, "https://example.org/hook");
  assert.equal(webhookRequest("https://example.org", delivery).url, "https://example.org/");
  assert.equal(webhookRequest("https://example.org:8443/a/../hook?x=1", delivery).url, "https://example.org:8443/hook?x=1");
  assert.deepEqual(webhookRequest("https://example.org/hook", delivery).body, { ruleId: "r1", mint: "Mint1", message: delivery.message, at: delivery.at, channels: ["webhook"] });
});

test("a webhook refuses a delivery whose forwarded fields have a wrong type or value", () => {
  const url = "https://example.org/hook";
  const bad: unknown[] = [
    undefined, null, "delivery", 3,
    { ...delivery, message: undefined }, { ...delivery, message: 5 },
    { ...delivery, ruleId: 1 }, { ...delivery, ruleId: undefined },
    { ...delivery, mint: null }, { ...delivery, mint: ["Mint1"] },
    { ...delivery, at: "1700000000000" }, { ...delivery, at: Number.NaN }, { ...delivery, at: Number.POSITIVE_INFINITY }, { ...delivery, at: undefined },
    { ...delivery, channels: "webhook" }, { ...delivery, channels: undefined }, { ...delivery, channels: ["webhook", 7] },
  ];
  for (const value of bad) assert.throws(() => webhookRequest(url, loose<Delivery>(value)), TypeError);
  assert.deepEqual(webhookRequest(url, { ...delivery, channels: [] }).body.channels, []);
});

test("Discord refuses embedded credentials even on its own webhook path", () => {
  for (const url of ["https://user:pass@discord.com/api/webhooks/1", "https://user@discordapp.com/api/webhooks/1/abc", "https://:pass@discord.com/api/webhooks/1/abc"]) {
    assert.throws(() => discordRequest(url, delivery), /Discord webhook/, url);
  }
});

test("Discord refuses a webhook path with no webhook id", () => {
  for (const url of ["https://discord.com/api/webhooks/", "https://discord.com/api/webhooks//abc", "https://discordapp.com/api/webhooks/?wait=true"]) {
    assert.throws(() => discordRequest(url, delivery), /Discord webhook/, url);
  }
});

test("Discord refuses dot segments that normalize away from the webhook path", () => {
  for (const url of ["https://discord.com/api/webhooks/../../hook", "https://discord.com/api/webhooks/%2e%2e/%2E%2E/hook", "https://discord.com/api/webhooks/.."]) {
    assert.throws(() => discordRequest(url, delivery), /Discord webhook/, url);
  }
});

test("Discord refuses lookalike hosts, other ports and other schemes", () => {
  for (const url of [
    "https://discord.com.example.org/api/webhooks/1/abc",
    "https://discord.com./api/webhooks/1/abc",
    "https://discord.com@example.org/api/webhooks/1/abc",
    "https://evildiscord.com/api/webhooks/1/abc",
    "https://canary.discord.com/api/webhooks/1/abc",
    "https://discord.com:8443/api/webhooks/1/abc",
    "http://discord.com/api/webhooks/1/abc",
    "https://discord.com/api/webhooksx/1/abc",
    "https://discord.com/API/webhooks/1/abc",
    "https://",
    "discord.com/api/webhooks/1/abc",
  ]) {
    assert.throws(() => discordRequest(url, delivery), /Discord webhook/, url);
  }
  for (const url of [undefined, null, 1, {}]) assert.throws(() => discordRequest(loose<string>(url), delivery), TypeError);
});

test("Discord accepts both official hosts and returns the checked URL", () => {
  assert.equal(discordRequest("https://discord.com/api/webhooks/1/abc", delivery).url, "https://discord.com/api/webhooks/1/abc");
  assert.equal(discordRequest("https://discordapp.com/api/webhooks/1/abc", delivery).url, "https://discordapp.com/api/webhooks/1/abc");
  assert.equal(discordRequest("https://DISCORD.com:443/api/webhooks/1/abc?wait=true", delivery).url, "https://discord.com/api/webhooks/1/abc?wait=true");
  assert.equal(discordRequest("https://discord.com/api/webhooks/example", delivery).url, "https://discord.com/api/webhooks/example");
  const request = discordRequest("https://discord.com/api/webhooks/1/abc", delivery);
  assert.deepEqual(request.body, { content: delivery.message, allowed_mentions: { parse: [] } });
  assert.equal(webhookPreviewOrigin(request.url), "https://discord.com");
});

test("Discord refuses a delivery without a string message once the URL itself passes", () => {
  for (const bad of [undefined, null, {}, { ...delivery, message: 9 }]) {
    assert.throws(() => discordRequest("https://discord.com/api/webhooks/1/abc", loose<Delivery>(bad)), TypeError);
  }
});
