import assert from "node:assert/strict";
import test from "node:test";
import { BarkApiClient } from "../src/index.js";

const paper = {
  synthetic: true, simulated: true, mode: "paper", simulator: "reference-naive",
  statement: "Simulated results only; not live or verified performance.",
  metric: "distinct-completed-paper-trades", period: "day", startsAtMs: 0, endsAtMs: 1000,
  minimumTrades: 3, rows: [{ synthetic: true, simulated: true,
    handle: "paper-trader-00000000-0000-4000-8000-000000000000", rank: 1, completedTrades: 3 }],
};
const creator = {
  synthetic: true, observed: true, status: "ranked", startsAtMs: 0, endsAtMs: 1000,
  rows: [{ synthetic: true, observed: true, creatorPublicId: "creator:public:synthetic",
    rank: 1, projectsLaunched: 1, holderGrowth: -2, moderationStatus: "no-active-restriction" }],
};
const origin = "http://synthetic.invalid";
const paperPath = "GET /v1/paper/leaderboard";
const creatorPath = "GET /v1/creators/rankings";
const query = { period: "day" as const };
function response(value: unknown): Response {
  return new Response(JSON.stringify(value), { status: 200, headers: {
    "Content-Type": "application/json", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
  } });
}

test("ranking client preserves separate provenance and closed reporting shapes", async () => {
  const urls: string[] = [];
  const client = new BarkApiClient(origin, async input => {
    urls.push(String(input));
    return response(urls.length === 1 ? paper : creator);
  });
  assert.deepEqual(await client.request(paperPath, { query }), paper);
  assert.deepEqual(await client.request(creatorPath, {}), creator);
  assert.deepEqual(urls, [origin + "/v1/paper/leaderboard?period=day", origin + "/v1/creators/rankings"]);
  await assert.rejects(client.request(paperPath, { query: { period: "day", accountId: "private" } } as never));
  assert.equal(urls.length, 2);
});

test("ranking client rejects missing provenance, private identities and economic fields", async () => {
  for (const value of [
    { ...paper, simulated: false },
    { ...paper, synthetic: false },
    { ...paper, rows: [{ ...paper.rows[0], simulated: false }] },
    { ...paper, rows: [{ ...paper.rows[0], completedTrades: 1 }] },
    { ...paper, rows: [{ ...paper.rows[0], creatorId: "not-public" }] },
    { ...paper, rows: [{ ...paper.rows[0], handle: "paper:account:private" }] },
  ]) {
    const client = new BarkApiClient(origin, async () => response(value));
    await assert.rejects(client.request(paperPath, { query }));
  }
  for (const value of [
    { ...creator, status: "unavailable" },
    { ...creator, status: "unavailable", startsAtMs: null, endsAtMs: null },
    { ...creator, observed: false },
    { ...creator, synthetic: false },
    { ...creator, rows: [{ ...creator.rows[0], observed: false }] },
    { ...creator, rows: [{ ...creator.rows[0], projectsLaunched: null }] },
    { ...creator, rows: [{ ...creator.rows[0], fee: "123" }] },
    { ...creator, rows: [{ ...creator.rows[0], revenue: "1" }] },
  ]) {
    const client = new BarkApiClient(origin, async () => response(value));
    await assert.rejects(client.request(creatorPath, {}));
  }
});
