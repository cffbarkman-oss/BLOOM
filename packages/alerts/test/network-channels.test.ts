import assert from "node:assert/strict";
import { test } from "node:test";
import { createQuietHours, releaseDue } from "../src/quiet-hours.js";
import type { Delivery } from "../src/delivery.js";
import { createDevSellAlerts } from "../src/dev-sell-alert.js";
import { createDigestBatcher, type Digest } from "../src/digest.js";
import { type FetchLike, clampMessage, DISCORD_MAX, discordRequest, escapeTelegramMarkdownV2, httpChannel, TELEGRAM_MAX, telegramRequest, webhookRequest } from "../src/network-channels.js";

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

// R3-G10-006: the Q05 publication hook in front of every outbound POST.
// reconCompliance reads the profile on each call. Each case therefore sets
// the process environment and always restores it.
const DENIED = "compliance-pending (Q05)";

async function withEnv<T>(env: { profile?: string; testContext?: string }, body: () => Promise<T>): Promise<T> {
  const saved = { profile: process.env.BARK_FRONTIER_PROFILE, testContext: process.env.NODE_TEST_CONTEXT };
  const put = (name: "BARK_FRONTIER_PROFILE" | "NODE_TEST_CONTEXT", value: string | undefined) => {
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  };
  try {
    put("BARK_FRONTIER_PROFILE", env.profile);
    put("NODE_TEST_CONTEXT", "testContext" in env ? env.testContext : saved.testContext);
    return await body();
  } finally {
    put("BARK_FRONTIER_PROFILE", saved.profile);
    put("NODE_TEST_CONTEXT", saved.testContext);
  }
}

/** A fetch and a payload builder that record every call they get. */
function recorder(status = 204) {
  const posts: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = [];
  const builds: Delivery[] = [];
  const fetch: FetchLike = async (url, init) => {
    posts.push({ url, method: init.method, headers: init.headers, body: JSON.parse(init.body) });
    return { status, text: async () => "" };
  };
  const build = (item: Delivery) => {
    builds.push(item);
    return webhookRequest("https://example.com/hook", item);
  };
  return { posts, builds, fetch, build };
}

test("R3-G10-006: the test profile still posts the exact payload once", async () => {
  for (const env of [{ profile: "test" }, {}]) {
    const sink = recorder();
    const result = await withEnv(env, () => httpChannel("webhook", { url: "", build: sink.build, fetch: sink.fetch }).send(delivery));
    assert.deepEqual(result, { channel: "webhook", ok: true, error: null });
    assert.deepEqual(sink.builds, [delivery]);
    assert.deepEqual(sink.posts, [{
      url: "https://example.com/hook", method: "POST", headers: { "content-type": "application/json" },
      body: { ruleId: "r1", mint: "Mint1", message: delivery.message, at: delivery.at, channels: ["telegram"] },
    }]);
  }
});

test("R3-G10-006: a non-test profile refuses before any build or fetch and names Q05", async () => {
  // "TEST" and "" are not the test profile: only the exact spelling is, and an explicit profile wins inside the test runner.
  for (const profile of ["devnet", "localnet", "simulation", "production", "TEST", ""]) {
    for (const channel of ["webhook", "telegram", "discord", "app"] as const) {
      const sink = recorder();
      const result = await withEnv({ profile }, () => httpChannel(channel, { url: "https://example.com/h", build: sink.build, fetch: sink.fetch }).send(delivery));
      assert.deepEqual(result, { channel, ok: false, error: DENIED }, profile + "/" + channel);
      assert.equal(sink.posts.length, 0, "no fetch under " + JSON.stringify(profile));
      assert.equal(sink.builds.length, 0, "no payload is built under " + JSON.stringify(profile));
    }
  }
  // The default body path (no build) is refused the same way.
  const sink = recorder();
  assert.deepEqual(await withEnv({ profile: "devnet" }, () => httpChannel("webhook", { url: "https://example.com/h", fetch: sink.fetch }).send(delivery)),
    { channel: "webhook", ok: false, error: DENIED });
  assert.equal(sink.posts.length, 0);
});

test("R3-G10-006: an unset profile outside the test worker posts nothing", async () => {
  for (const testContext of [undefined, "parent", "child-v8 "]) {
    const sink = recorder();
    const result = await withEnv({ testContext }, () => httpChannel("webhook", { url: "https://example.com/h", build: sink.build, fetch: sink.fetch }).send(delivery));
    assert.deepEqual(result, { channel: "webhook", ok: false, error: DENIED }, String(testContext));
    assert.equal(sink.posts.length, 0);
    assert.equal(sink.builds.length, 0);
  }
});

test("R3-G10-006: the hook runs on every send, so one channel follows the current profile", async () => {
  const sink = recorder();
  const channel = httpChannel("webhook", { url: "", build: sink.build, fetch: sink.fetch });
  assert.equal((await withEnv({ profile: "test" }, () => channel.send(delivery))).ok, true);
  assert.deepEqual(await withEnv({ profile: "devnet" }, () => channel.send(delivery)), { channel: "webhook", ok: false, error: DENIED });
  assert.equal((await withEnv({ profile: "test" }, () => channel.send(delivery))).ok, true);
  assert.equal(sink.posts.length, 2, "only the two test-profile sends reached fetch");
});

test("R3-G10-006: a refusal wins over a platform that would have failed", async () => {
  // Under devnet the hook answers first: no HTTP status, no thrown builder error, no network error.
  const throwing = httpChannel("telegram", { url: "", build: () => { throw new Error("no chat id"); }, fetch: async () => { throw new Error("ECONNREFUSED"); } });
  assert.deepEqual(await withEnv({ profile: "devnet" }, () => throwing.send(delivery)), { channel: "telegram", ok: false, error: DENIED });
  const sink = recorder(500);
  assert.deepEqual(await withEnv({ profile: "devnet" }, () => httpChannel("webhook", { url: "", build: sink.build, fetch: sink.fetch }).send(delivery)),
    { channel: "webhook", ok: false, error: DENIED });
  assert.equal(sink.posts.length, 0);
});

// A host renders a flushed digest as one Delivery.
function renderDigest(digest: Digest): Delivery {
  return {
    ruleId: "digest", mint: digest.recipient, channels: digest.channels, at: digest.at,
    message: digest.lines.map(line => line.message + " x" + String(line.count)).join("; "),
  };
}

test("R3-G10-006: a digest delivery through httpChannel is refused under devnet", async () => {
  const batcher = createDigestBatcher({ periodSeconds: 3_600 });
  for (const at of [100, 400]) {
    assert.equal(batcher.add("alice", { ruleId: "whale", mint: "Mint1", channels: ["webhook"], message: "whale @" + String(at), at }).accepted, true);
  }
  const flush = batcher.flush(3_600);
  assert.equal(flush.digests.length, 1);
  const digestDelivery = renderDigest(flush.digests[0]!);
  assert.equal(digestDelivery.message, "whale @100 x2");

  const denied = recorder();
  const refused = await withEnv({ profile: "devnet" }, () => httpChannel("webhook", { url: "", build: denied.build, fetch: denied.fetch }).send(digestDelivery));
  assert.deepEqual(refused, { channel: "webhook", ok: false, error: DENIED });
  assert.equal(denied.posts.length, 0);

  const allowed = recorder();
  const sent = await withEnv({ profile: "test" }, () => httpChannel("webhook", { url: "", build: allowed.build, fetch: allowed.fetch }).send(digestDelivery));
  assert.equal(sent.ok, true);
  assert.deepEqual(allowed.posts.map(post => post.body), [{ ruleId: "digest", mint: "alice", message: "whale @100 x2", at: 3_600, channels: ["webhook"] }]);
});

test("R3-G10-006: quiet-hours releases and dev-sell alerts are refused at the sender", async () => {
  const hours = createQuietHours({ timeZone: "UTC", startMinute: 0, endMinute: 60 });
  const held = hours.schedule([{ delivery: { ...delivery, at: 600 }, alertClass: "whale" }]);
  const { due } = releaseDue(held.flatMap(entry => entry.status === "scheduled" ? [entry] : []), 3_600);
  assert.equal(due.length, 1);
  assert.equal(due[0]!.deliverAt, 3_600, "held until the window closes");

  // Synthetic base58 of 32 repeated bytes, as in the dev-sell suite; not a real wallet or mint.
  const mint = "F83muwL8bL5M9vH5ASB2oxJS2By4mHVNnHJ9BSND9dQk";
  const wallet = "FBy54Eo9BdNaJ1XabjVx6q5CGMBGSMBCLgxoEpQotxjT";
  const devSell = createDevSellAlerts({ rules: [{
    id: "dev-sell", source: { kind: "token", mint }, channels: ["webhook"], minSoldBps: 5_000, windowSeconds: 600,
    devWallets: [{ address: wallet, role: "creator", attribution: "synthetic create event" }],
  }] });
  const fired = devSell.observe({ mint, wallet, side: "sell", amount: 1_000n, balanceAfter: 1_000n, at: 1_000, source: "synthetic trade feed" }, "t1");
  assert.equal(fired.deliveries.length, 1);

  for (const [family, item] of [["quiet-hours", due[0]!.delivery], ["dev-sell", fired.deliveries[0]!]] as const) {
    const denied = recorder();
    assert.deepEqual(await withEnv({ profile: "devnet" }, () => httpChannel("webhook", { url: "", build: denied.build, fetch: denied.fetch }).send(item)),
      { channel: "webhook", ok: false, error: DENIED }, family);
    assert.equal(denied.posts.length, 0, family);
    const allowed = recorder();
    assert.equal((await withEnv({ profile: "test" }, () => httpChannel("webhook", { url: "", build: allowed.build, fetch: allowed.fetch }).send(item))).ok, true, family);
    assert.equal(allowed.posts.length, 1, family);
  }
});
