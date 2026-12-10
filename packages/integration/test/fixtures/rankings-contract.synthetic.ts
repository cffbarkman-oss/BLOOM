/** Local synthetic ranking sources, no provider acquisition or actual participant. */
import { PaperRecords, SyntheticPaperLeaderboard } from "@bark/paper";
import type { RankingOptions } from "@bark/server";
import { now, token } from "./launchpad.synthetic.js";

export const rankingCases = [
  { path: "/v1/paper/leaderboard", query: { period: "day" }, token },
  { path: "/v1/creators/rankings", token },
];

export function rankingFixture() {
  const records = new PaperRecords(17);
  const paper = new SyntheticPaperLeaderboard({ profile: "test", synthetic: true, records });
  const account = records.createAccount("synthetic-ranking-owner", now * 1000 - 5000);
  paper.setVisibility(account.creatorId, true);
  for (let i = 0; i < 3; i++) {
    const createdAtMs = account.openedAtMs + i * 1000 + 1;
    const order = records.createOrder({
      mode: "paper", simulator: "reference-naive", accountId: account.id, kind: "market",
      side: "buy", baseAssetId: "synthetic-ranking-asset", baseUnits: 1n,
      quoteRequestId: "synthetic-ranking-quote-" + i, createdAtMs, limitQuoteUnits: null,
    });
    const filled = records.simulate(account.id, order.id, { status: "observed", value: {
      mode: "paper", accountId: account.id, orderId: order.id, requestId: order.quoteRequestId,
      baseAssetId: order.baseAssetId, side: order.side, baseUnits: order.baseUnits,
      allInQuoteUnits: 1n, quotedAtMs: createdAtMs,
    } });
    if (filled.status !== "filled") throw new Error("Synthetic paper fixture could not fill");
  }
  const source = (id: string, observedAtMs: number) => ({
    synthetic: true as const, observed: true as const, source: "synthetic-public-observations", id, observedAtMs,
  });
  const startsAtMs = now * 1000 - 10_000;
  const endsAtMs = now * 1000;
  const holders = (id: string, count: number, observedAtMs: number) => ({
    synthetic: true as const, observed: true as const, status: "observed" as const, coverage: "complete" as const,
    method: "distinct-nonzero-token-owners" as const, count, evidence: source(id, observedAtMs),
  });
  return { synthetic: true as const, options(credentialId: string, principal: string | null = "synthetic-ranking-reader"): RankingOptions {
    return { synthetic: true, bind: id => id === credentialId ? principal : null, paper,
      creator: () => ({ synthetic: true, observed: true, coverage: "complete", startsAtMs, endsAtMs, projects: [{
        synthetic: true, observed: true, visibility: "public", projectId: "synthetic-ranking-project",
        creatorPublicId: "creator:public:synthetic-ranking", canonicalTokenId: "synthetic-chain:token-ranking",
        launchedAtMs: startsAtMs, launchEvidence: source("synthetic-launch", startsAtMs),
        holdersStart: holders("synthetic-holder-start", 2, startsAtMs), holdersEnd: holders("synthetic-holder-end", 4, endsAtMs),
        moderation: { synthetic: true, observed: true, status: "observed", value: "no-active-restriction", evidence: source("synthetic-mod", endsAtMs) },
      }] }) };
  } };
}
