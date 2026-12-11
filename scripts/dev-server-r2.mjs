/** Local-only R2 source composition for the contract development server.
 * The HTTP handlers select and serialize these stored fictional observations.
 * No route quote, simulator, order creation, fill, computation or write port
 * is supplied. In-memory journals are seeded before the read capability exists.
 */
import { CompliancePendingError } from "@bark/compliance";
import { createHash } from "node:crypto";
import { evidence, createEvidenceBundle } from "@bark/evidence";
import { MarketService, ListingService, PrivateWatchlistStore } from "@bark/market";
import { InMemoryRepository } from "@bark/project";
import { discover, FixtureReplaySource, projectEvents, createVenueRegistry } from "@bark/projection";
import { CommunityQueries, InMemoryCommunityRepository, PreferenceStore, SocialService, SocialModerationService, sanitize } from "@bark/community";

export const R2_PROFILE_ID = "synthetic-other";
export const R2_EMBED_ORIGIN = "https://synthetic-partner.invalid";
export const R2_PAPER_RECEIPT_ID = "paper:receipt:synthetic-order";
const fault = () => { throw new Error("synthetic source unavailable"); };
const pending = category => () => { throw new CompliancePendingError(category); };

function marketPorts(seed, projectId, now, at, clock) {
  const observedAt = seed.observedAt;
  const fields = seed.market;
  const source = { source: "synthetic-fixture", observedAt, coverage: { examined: 1, total: null }, confidence: null };
  const observe = (method, value) => evidence("fact", method, { state: "observed", value }, source);
  const observation = (method, value) => value === undefined ? undefined : observe(method, value);
  const programId = "synthetic-program";
  const event = {
    synthetic: true, id: "synthetic-r2-event:0", signature: "synthetic-r2-event", index: 0,
    slot: 1, blockTime: observedAt, kind: "launch", source: "bark", projectId,
    chain: "solana-localnet", mint: fields.mint, programId, commitment: "confirmed", observedAt: at,
    payload: { type: "stage", stage: "published" },
  };
  const events = [event];
  if (fields.trade != null) {
    if (fields.trade.synthetic !== true) throw new TypeError("Only explicitly synthetic trade observations");
    // Captured fictional read record, not an executed fill or a computed price.
    const { baseSize, quoteSize, price, side, quoteMint } = fields.trade;
    events.push({
      ...event, id: "synthetic-r2-trade:0", signature: "synthetic-r2-trade",
      slot: 2, kind: "trade", payload: {
        type: "trade", baseSize: BigInt(baseSize), quoteSize: BigInt(quoteSize), price, side,
        ...(quoteMint === undefined ? {} : { quoteMint }),
      },
    });
  }
  const projection = projectEvents(new FixtureReplaySource(events), createVenueRegistry([
    { programId, name: "Synthetic venue", role: "curve", accounts: {} },
  ]));
  const listingJournal = new InMemoryRepository(clock);
  const reference = { id: "synthetic-origin", source: "synthetic-fixture", observedAt: at };
  // This is a pre-recorded synthetic listing history, not a new admission,
  // nor does it override the handlers' ambient compliance check.
  if (fields.listed !== undefined) {
    const admission = fields.listed === true
      ? { state: "admitted", reason: "bark-origin-observed", evidenceReferences: [reference] }
      : { state: "pending", reason: "origin-not-established", evidenceReferences: [] };
    const status = fields.listed === true ? "listed" : "pending";
    listingJournal.append({
      synthetic: true, id: projectId, status, admission,
      originState: fields.listed === true ? "observed" : "unknown", delistReason: null,
      audit: { action: "admission", actorId: "synthetic-administrator", at, reason: admission.reason, status },
    }, 0);
  }
  const inputs = {
    ...(fields.name === undefined || fields.symbol === undefined ? {} : {
      identity: observe("synthetic.identity", { name: fields.name, symbol: fields.symbol }),
    }),
    ranking: Object.fromEntries(Object.entries(fields.ranking ?? {}).map(([field, value]) => [
      field, observe("synthetic." + field, value),
    ])),
  };
  for (const field of ["priceUsd", "liquidityUsd"]) {
    const observed = observation("synthetic." + field, fields[field]);
    if (observed !== undefined) inputs[field] = observed;
  }
  if (fields.chart !== undefined) {
    // Required raw volumes are stored decimal strings; restore exact bigint
    // values before the real MarketService copies the captured candle shape.
    // The R2 serializer never exposes those volumes as computed trade amounts.
    const chart = { ...fields.chart, candles: fields.chart.candles.map(candle => ({
      ...candle, volumeBase: BigInt(candle.volumeBase), volumeQuote: BigInt(candle.volumeQuote),
    })) };
    inputs.chart = observe("synthetic.chart", chart);
  }

  const service = new MarketService({
    projection, discover, tools: { evidence, createEvidenceBundle }, listings: new ListingService(listingJournal),
    commitment: "confirmed", inputs: new Map([[projectId, inputs]]),
    clock: () => now, freshnessLimitSeconds: 300,
  });
  // The terminal's optional quote read has no captured quote and no provider.
  // The real handler's optional-panel recovery preserves the project observation.
  const readService = {
    discovery: seed.error ? fault : seed.compliancePending ? pending("promotion") : service.discovery.bind(service),
    search: seed.error ? fault : seed.compliancePending ? pending("promotion") : service.search.bind(service),
    project: seed.error ? fault : service.project.bind(service),
    holders: seed.error ? fault : service.holders.bind(service),
    evidence: seed.error ? fault : service.evidence.bind(service),
    quote: fault,
  };
  return { service: readService };
}

function socialPorts(seed, projectId, principalId, clock, allowModerationRead) {
  const fields = seed.social;
  const observedAt = seed.observedAt;
  const creatorId = "synthetic-creator";
  const viewer = { principalId, credential: { id: principalId, scopes: ["read"] }, chatProjects: [projectId], roles: [] };
  const journal = new InMemoryCommunityRepository(clock);
  // Replay fictional history into the same query service used by the handler.
  // No PostingService or effectful moderation/publication entry point.
  for (const [kind, original, authorId] of [
    ["announcement", fields.announcement, creatorId], ["chat", fields.discussion, principalId],
  ]) {
    if (typeof original !== "string") continue;
    // Opaque local post identifiers have the same shape as the real journal,
    // without a generated credential, signature or provider reference.
    const id = "post-" + createHash("sha256").update(JSON.stringify([authorId, projectId, "synthetic-" + kind])).digest("hex");
    const post = {
      id, kind, projectId, authorId, createdAt: observedAt, content: sanitize(original),
      attribution: {
        origin: "bark", verification: { state: "unknown" },
        statement: kind === "announcement" ? "creator-statement" : "user-statement", endorsement: "not-implied",
      },
      ...(kind === "announcement" ? { authorRole: "creator" } : {}),
    };
    journal.append({ id, kind: "post", post, original });
  }
  if (typeof fields.caseReason === "string") {
    const id = "synthetic-moderation-case";
    journal.append({ id, kind: "moderation", action: {
      id, projectId, actorId: creatorId, role: "creator", action: "restrict",
      target: { kind: "participant", principalId }, ground: "spam", reason: fields.caseReason, createdAt: observedAt,
    } });
    if (typeof fields.appealReason === "string") {
      const appeal = { id: "synthetic-appeal", actionId: id, appellantId: principalId, reason: fields.appealReason, createdAt: observedAt };
      journal.append({ id: appeal.id, kind: "appeal", appeal });
    }
  }
  const preferences = PreferenceStore.memory(clock);
  const queries = new CommunityQueries(journal, preferences);
  const community = {
    // An omitted field is unavailable, not evidence of an observed empty page.
    announcements: fields.announcement === undefined ? fault : queries.announcements.bind(queries),
    chat: fields.discussion === undefined ? fault : queries.chat.bind(queries),
    feed: fields.announcement === undefined || fields.discussion === undefined ? fault : queries.feed.bind(queries),
    ownModeration: fields.caseReason === undefined ? fault : queries.ownModeration.bind(queries),
    ownAppeals: fields.appealReason === undefined ? fault : queries.ownAppeals.bind(queries),
  };
  const socialJournal = new InMemoryCommunityRepository(clock);
  if (fields.profile != null) {
    const { handle, displayName, bio } = fields.profile;
    socialJournal.append({
      id: "synthetic-profile-observation", at: observedAt, kind: "profile", originalBio: bio,
      profile: { id: R2_PROFILE_ID, handle, displayName, bio: sanitize(bio), links: [],
        privacy: { visibility: "public", allowTranscription: false, allowTranslation: false } },
    });
  }
  const moderationJournal = new InMemoryCommunityRepository(clock);
  const social = new SocialService(socialJournal, () => observedAt);
  const moderation = new SocialModerationService(moderationJournal, target => social.ownerOf(target), () => observedAt);
  return { bind: (credentialId, mode) => {
    if (credentialId !== principalId || mode !== "demo") return null;
    if (seed.error) return fault();
    // This scenario represents an unavailable scoped synthetic social grant.
    // Public community/profile share a scoped host binding. A separate
    // moderation-only dispatch retains its unrestricted affected-user reads.
    // Ambient non-test compliance is independently checked by the real
    // handlers and services, never switched by a fixture.
    if (seed.compliancePending && !allowModerationRead) return pending("publication")();
    return {
      synthetic: true, credentialId, mode, viewer, projectIds: [projectId], profileIds: [R2_PROFILE_ID], observedAt,
      community, preferences: { get: preferences.get.bind(preferences) },
      social: {
        service: { profile: fields.profile === undefined ? fault : social.profile.bind(social), ownRelations: social.ownRelations.bind(social) },
        moderation: { ownActions: moderation.ownActions.bind(moderation), ownAppeals: moderation.ownAppeals.bind(moderation) },
      },
    };
  } };
}

function paperPorts(seed, principalId) {
  const fields = seed.paper;
  const binding = { accountId: "paper:account:synthetic-dev", creatorId: "synthetic-private-paper" };
  let snapshot;
  if (fields != null) {
    const atMs = seed.observedAt * 1000;
    const result = { synthetic: true, mode: "paper", disclosure: {
      simulated: true, verification: "not-verified", model: "reference-naive",
      latencyModel: { kind: "seeded-fixed", delayMs: 101 }, impactModel: "quote-only-no-additional-impact",
      seed: 1, statement: "Simulated results only; not live or verified performance.",
    } };
    const quoteAsset = "paper-usd-cent";
    const account = { ...result, id: binding.accountId, creatorId: binding.creatorId, openedAtMs: atMs, resetFrom: null, quoteAsset };
    const order = { ...result, id: "paper:order:synthetic", accountId: account.id, baseAssetId: "synthetic-asset",
      side: "buy", baseUnits: BigInt(fields.baseUnits), quoteRequestId: "synthetic-request", createdAtMs: atMs };
    // Amounts are copied from the fixture. There is no economic calculation,
    // fill, quote issuance or live/settlement transport.
    snapshot = { ...result, account, status: "active",
      balance: { ...result, accountId: account.id, quoteAsset, quoteUnits: BigInt(fields.quoteUnits), baseBalances: [] },
      orders: [order], fills: [], receipts: [
        { ...result, id: "paper:receipt:synthetic-founding", accountId: account.id, atMs, kind: "founding-allocation", account, quoteUnits: BigInt(fields.quoteUnits) },
        { ...result, id: R2_PAPER_RECEIPT_ID, accountId: account.id, atMs, kind: "order-recorded", order },
      ],
    };
  }
  return {
    bind: credentialId => {
      if (credentialId !== principalId) return null;
      if (seed.error) return fault();
      return fields === null ? { status: "not-created" } : binding;
    },
    snapshot: accountId => accountId === binding.accountId && snapshot ? structuredClone(snapshot) : null,
  };
}

export function createR2Options(scenario, { principalId, projectId, now, allowModerationRead = false }) {
  const seed = structuredClone(scenario.r2);
  if (scenario.synthetic !== true || seed.synthetic !== true || seed.market.synthetic !== true ||
      seed.social.synthetic !== true || (seed.paper != null && seed.paper.synthetic !== true))
    throw new TypeError("Only explicitly synthetic R2 fixture sources");
  const at = new Date(seed.observedAt * 1000).toISOString();
  const clock = () => at;
  const market = marketPorts(seed, projectId, now, at, clock);
  const account = { id: "synthetic-dev-watchlist", mode: "demo" };
  const lists = PrivateWatchlistStore.memory(clock);
  const scopedLists = lists.forAccount(account);
  for (const id of seed.watchlist) scopedLists.add("synthetic-watchlist", id);
  return {
    synthetic: true, market, social: socialPorts(seed, projectId, principalId, clock, allowModerationRead), paper: paperPorts(seed, principalId),
    // Enable conditional views only in this synthetic read-server composition.
    // No public framing, alert or provider ports. Production defaults unchanged.
    flags: { watchlistAlerts: true, embed: true },
    watchlist: {
      bind: credentialId => credentialId === principalId ? { synthetic: true, account } : null,
      store: { forAccount: requested => ({
        list: seed.error ? fault : () => {
          if (requested.id !== account.id || requested.mode !== account.mode) return fault();
          return scopedLists.list();
        },
      }) },
      projects: { project: market.service.project },
    },
    embed: {
      bind: credentialId => {
        if (credentialId !== principalId) return null;
        if (seed.compliancePending) return pending("promotion")();
        return { synthetic: true, projectId, origin: R2_EMBED_ORIGIN, expiresAt: now + 86400 };
      },
      projects: { project: market.service.project },
    },
  };
}
