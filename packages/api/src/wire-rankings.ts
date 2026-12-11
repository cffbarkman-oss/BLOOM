/** Read-only synthetic ranking wire contracts. No account IDs, private moderation
 * flags, revenue, prize, reward, wallet or trade authority fields. */
import { array, choices, literal, obj, query, ref, str, union, type WireRoute } from "./wire-schema.js";

export type PaperRankingPeriod = "day" | "week" | "all-time";
export const PAPER_RANKING_HANDLE_PATTERN =
  "^paper-trader-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$(?![\\s\\S])";
export const CREATOR_RANKING_PUBLIC_ID_PATTERN = "^creator:public:[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$(?![\\s\\S])";

export interface PaperLeaderboardRowDto {
  readonly synthetic: true;
  readonly simulated: true;
  readonly handle: string;
  readonly rank: number;
  readonly completedTrades: number;
}
export interface PaperLeaderboardDto {
  readonly synthetic: true;
  readonly simulated: true;
  readonly mode: "paper";
  readonly simulator: "reference-naive";
  readonly statement: "Simulated results only; not live or verified performance.";
  readonly metric: "distinct-completed-paper-trades";
  readonly period: PaperRankingPeriod;
  readonly startsAtMs: number;
  readonly endsAtMs: number;
  readonly minimumTrades: 3;
  readonly rows: readonly PaperLeaderboardRowDto[];
}
export interface CreatorRankingRowDto {
  readonly synthetic: true;
  readonly observed: true;
  readonly creatorPublicId: string;
  readonly rank: number;
  readonly projectsLaunched: number;
  readonly holderGrowth: number;
  readonly moderationStatus: "no-active-restriction";
}
export type CreatorRankingsDto = {
  readonly synthetic: true;
  readonly observed: true;
} & ({
  readonly status: "ranked";
  readonly startsAtMs: number;
  readonly endsAtMs: number;
  readonly rows: readonly CreatorRankingRowDto[];
} | {
  readonly status: "unavailable";
  readonly startsAtMs: null;
  readonly endsAtMs: null;
  readonly rows: readonly [];
});

const time = { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER } as const;
const positive = { ...time, minimum: 1 };
const simulated = { synthetic: literal(true), simulated: literal(true) };
const observed = { synthetic: literal(true), observed: literal(true) };
const period = choices("day", "week", "all-time");
export const rankingSchemas = {
  PaperLeaderboardRowDto: obj({
    ...simulated, handle: { ...str, pattern: PAPER_RANKING_HANDLE_PATTERN },
    rank: positive, completedTrades: { ...positive, minimum: 3 },
  }),
  PaperLeaderboardDto: obj({
    ...simulated, mode: literal("paper"), simulator: literal("reference-naive"),
    statement: literal("Simulated results only; not live or verified performance."),
    metric: literal("distinct-completed-paper-trades"), period,
    startsAtMs: time, endsAtMs: time, minimumTrades: literal(3),
    rows: array(ref("PaperLeaderboardRowDto")),
  }),
  CreatorRankingRowDto: obj({
    ...observed, creatorPublicId: { ...str, pattern: CREATOR_RANKING_PUBLIC_ID_PATTERN },
    rank: positive, projectsLaunched: positive, holderGrowth: { ...time, minimum: Number.MIN_SAFE_INTEGER },
    moderationStatus: literal("no-active-restriction"),
  }),
  CreatorRankingsDto: union(
    obj({ ...observed, status: literal("ranked"), startsAtMs: time, endsAtMs: time,
      rows: array(ref("CreatorRankingRowDto")) }),
    obj({ ...observed, status: literal("unavailable"), startsAtMs: literal(null), endsAtMs: literal(null),
      rows: { ...array(ref("CreatorRankingRowDto")), maxItems: 0 } }),
  ),
};

export const rankingWire: Record<string, WireRoute> = {
  "/v1/paper/leaderboard": { query: { period: query(period, true) }, response: ref("PaperLeaderboardDto") },
  "/v1/creators/rankings": { response: ref("CreatorRankingsDto") },
};
