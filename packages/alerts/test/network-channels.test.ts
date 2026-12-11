import assert from "node:assert/strict";
import { test } from "node:test";
import type { Delivery } from "../src/delivery.js";
import { clampMessage, DISCORD_MAX, discordRequest, escapeTelegramMarkdownV2, httpChannel, TELEGRAM_MAX, telegramRequest, webhookRequest } from "../src/network-channels.js";

const delivery: Delivery = { ruleId: "r1", mint: "Mint1", channels: ["telegram"], message: "BONK jumped 12% (1.02 -> 1.14)", at: 1_700_000_000_000 };

test("Telegram MarkdownV2 escaping covers the sixteen reserved characters", () => {
  const escaped = escapeTelegramMarkdownV2("a_b*c[d]e(f)g~h`i>j#k+l-m=n|o{p}q.r!s");
  assert.equal(escaped.includes("\\_"), true);
  assert.equal(escaped.includes("\\."), true);
  assert.equal(escapeTelegramMarkdownV2("plain"), "plain");
});

test("a Telegram request carries chat id, escaped text and no link preview", () => {
  const request = telegramRequest("123", delivery);
  assert.equal(request.method, "sendMessage");
  assert.equal(request.body.chat_id, "123");
  assert.equal(request.body.disable_web_page_preview, true);
  assert.equal(request.body.text.includes("\\("), true);
  assert.throws(() => telegramRequest("  ", delivery), /chat id/);
});

test("messages are clamped to each platform limit rather than rejected", () => {
  const long = "x".repeat(5000);
  assert.equal(clampMessage(long, 2000).length, 2000);
  assert.equal(clampMessage("short", 2000), "short");
});

test("AUD-118: truncation keeps complete surrogate pairs and combining sequences", () => {
  assert.equal(clampMessage("a😀more", 4), "a😀…");
  assert.equal(clampMessage("a😀more", 3), "a…");
  assert.equal(clampMessage("ae\u0301more", 4), "ae\u0301…");
  assert.equal(clampMessage("ae\u0301more", 3), "a…");
  const content = discordRequest("https://discord.com/api/webhooks/1/abc", {
    ...delivery, message: "x".repeat(DISCORD_MAX - 3) + "😀more",
  }).body.content;
  assert.equal(content.length, DISCORD_MAX);
  assert.ok(content.endsWith("😀…"));
});

test("AUD-118: Telegram truncates whole escaped tokens", () => {
  const prefix = "x".repeat(TELEGRAM_MAX - 2);
  const request = telegramRequest("123", { ...delivery, message: prefix + ".more" });
  assert.equal(request.body.text, prefix + "…");
  assert.ok(request.body.text.length <= TELEGRAM_MAX);
});

test("a Discord request suppresses mentions and refuses a non-webhook URL", () => {
  const request = discordRequest("https://discord.com/api/webhooks/1/abc", delivery);
  assert.deepEqual(request.body.allowed_mentions, { parse: [] });
  assert.throws(() => discordRequest("https://example.com/hook", delivery), /Discord webhook/);
});

test("a webhook body carries the rule, mint and time, and needs https", () => {
  const request = webhookRequest("https://example.com/hook", delivery);
  assert.deepEqual(request.body, { ruleId: "r1", mint: "Mint1", message: delivery.message, at: delivery.at, channels: ["telegram"] });
  assert.throws(() => webhookRequest("http://example.com/hook", delivery), /https/);
});

test("the HTTP channel reports success, failure with the platform text, and network errors", async () => {
  const ok = httpChannel("webhook", { url: "https://example.com/h", fetch: async () => ({ status: 204, text: async () => "" }) });
  assert.deepEqual(await ok.send(delivery), { channel: "webhook", ok: true, error: null });
  const denied = httpChannel("webhook", { url: "https://example.com/h", fetch: async () => ({ status: 403, text: async () => "blocked" }) });
  assert.deepEqual(await denied.send(delivery), { channel: "webhook", ok: false, error: "HTTP 403: blocked" });
  const broken = httpChannel("webhook", { url: "https://example.com/h", fetch: async () => { throw new Error("ECONNREFUSED"); } });
  assert.equal((await broken.send(delivery)).error, "ECONNREFUSED");
});

test("a payload that cannot be built is reported, not thrown at the caller", async () => {
  const channel = httpChannel("telegram", { url: "", build: () => { throw new Error("no chat id"); }, fetch: async () => ({ status: 200, text: async () => "" }) });
  assert.deepEqual(await channel.send(delivery), { channel: "telegram", ok: false, error: "no chat id" });
});
