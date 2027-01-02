/**
 * The live source of a marketplace: real tokens of devnet or localnet.
 *
 *   new MarketService({
 *     live: { network: "devnet", feed, rows: liveMarketRows },   // both from @bark/projection
 *     commitment: "finalized", tools, listings, workflow,
 *   })
 *
 * The service lists these tokens with the listing checks it has for synthetic ones. A project id is the chain plus
 * the mint, and the listing of the token has the same id.
 *
 * - A service has one source, live or synthetic, and says so in `liveNetwork`. Each side refuses the data of the other.
 * - A row states one commitment. A token that only a confirmed transaction has shown has no finalized row.
 * - An unreadable model closes the service until a readable one comes. It does not go on with the tokens it had before.
 * - Candles and alert observations are synthetic by their type, so a live service answers null to both.
 * - Token accounts of a live model are those seen in trades. They never become a holder count or a list of holders.
 *
 * Every trade gives a new model, and most of its tokens are the same objects as before. Only the others are turned
 * into rows again. A token without a new trade keeps its row object. The service then reuses what it made of that row.
 * Only the coverage of the stream moves on for every token. The service has it once for each commitment, and no row
 * states it. The service keeps the rows. This module keeps nothing, and it has no network or clock.
 */
import type {
  Commitment, LiveMarketplaceRow, liveMarketRows, LiveNetwork, LiveProject, LiveProjectionFeed, LiveReadModel, ProjectId, StreamCoverage,
} from "@bark/projection";

export interface LiveMarketplace {
  readonly network: LiveNetwork;
  /** A `LiveProjectionFeed`. It gives the current model at once, and every new one after that. */
  readonly feed: Pick<LiveProjectionFeed, "subscribe">;
  /** `liveMarketRows`. The host passes it in, as it does with `discover` for a synthetic marketplace. */
  readonly rows: typeof liveMarketRows;
}

/** A frozen row, and the project it was made of. It holds only while the model has this very project object. */
export interface HeldLiveRow {
  readonly project: LiveProject;
  /** Its `streamCoverage` is null: see `LiveCoverage`. */
  readonly row: LiveMarketplaceRow;
}
/** The rows of one model, by project id. */
export type HeldLiveRows = Readonly<Record<Commitment, ReadonlyMap<ProjectId, HeldLiveRow>>>;
/** The coverage in the newest model, which goes for all of its rows. */
export type LiveCoverage = Readonly<Record<Commitment, StreamCoverage | null>>;

/** The source as given, with each field read once. */
export function liveSource(given: LiveMarketplace): LiveMarketplace {
  const { network, feed, rows } = given;
  if (network !== "devnet" && network !== "localnet") throw new TypeError("A live marketplace supports only devnet and localnet");
  if (typeof feed?.subscribe !== "function" || typeof rows !== "function") throw new TypeError("A live marketplace needs a feed and its row reader");
  return { network, feed, rows };
}

const inTrack = (model: LiveReadModel, commitment: Commitment) =>
  [...model.projects].filter(([, project]) => project[commitment].tokenId.status === "observed");

/** The projects to turn into rows now: those without a held row. If a track has none, its first project stands in,
 * because each read also brings the newest stream coverage. */
export function projectsToRead(model: LiveReadModel, held: HeldLiveRows): readonly (readonly [ProjectId, LiveProject])[] {
  return (["confirmed", "finalized"] as const).flatMap(commitment => {
    const track = inTrack(model, commitment), changed = track.filter(([id, project]) => held[commitment].get(id)?.project !== project);
    return changed.length > 0 ? changed : track.slice(0, 1);
  });
}

/** A live row of this network whose identity and facts all have the commitment of its track. */
function fits(row: LiveMarketplaceRow, network: LiveNetwork, commitment: Commitment): boolean {
  const { poolLinks, ...facts } = row.facts;
  const { tokenId, tradeHistory } = facts;
  return row.synthetic === false && row.network === network && row.commitment === commitment && tokenId.status === "observed" &&
    tokenId.value.chain === "solana-" + network && row.id === tokenId.value.chain + ":" + tokenId.value.address &&
    [...Object.values(facts).flat(), ...poolLinks.map(link => link.poolEvidence), ...(tradeHistory.status === "observed" ? tradeHistory.value : [])]
      .every(fact => fact.commitment === commitment);
}

function inconsistent(): never { throw new Error("Inconsistent live marketplace snapshot"); }

/** Freeze a value all the way down. It stops at frozen parts: they come from the feed, which does the same. */
function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const part of Object.values(value)) frozen(part);
  }
  return value;
}

/** All rows of `model` for each commitment, with the coverage that they share. Only the projects in `reading` are read; `held`
 * has the other rows. `next` is empty and takes what to hold from now on. `held` does not change, so a model that is
 * refused leaves nothing behind. It throws when the model or a row is synthetic, of another network or commitment, or missing. */
export function liveRows(
  source: LiveMarketplace, model: LiveReadModel, reading: ReadonlyMap<ProjectId, LiveProject>, held: HeldLiveRows,
  next: Readonly<Record<Commitment, Map<ProjectId, HeldLiveRow>>>,
): Readonly<Record<Commitment, readonly LiveMarketplaceRow[]>> & { readonly coverage: LiveCoverage } {
  const { network } = source;
  const read = source.rows({ ...model, projects: reading });
  if (model.synthetic !== false || model.network !== network || read.synthetic !== false || read.network !== network)
    throw new TypeError("Only live data of the chosen network enters a live marketplace");
  const rowsAt = (commitment: Commitment): readonly LiveMarketplaceRow[] => {
    const before = held[commitment], now = next[commitment];
    for (const row of read.discovery[commitment]) {
      const project = reading.get(row.id);
      if (project === undefined || !Object.isFrozen(project) || !fits(row, network, commitment)) return inconsistent();
      // One that only stood in has its row already, and that one stays.
      if (before.get(row.id)?.project !== project) now.set(row.id, { project, row: frozen({ ...row, streamCoverage: null }) });
    }
    return inTrack(model, commitment).map(([id, project]) => {
      const entry = now.get(id) ?? before.get(id);
      if (entry?.project !== project) return inconsistent();
      now.set(id, entry);
      return entry.row;
    });
  };
  const confirmed = rowsAt("confirmed"), finalized = rowsAt("finalized");
  const coverageAt = (commitment: Commitment) => frozen(read.discovery[commitment][0]?.streamCoverage ?? null);
  return { confirmed, finalized, coverage: { confirmed: coverageAt("confirmed"), finalized: coverageAt("finalized") } };
}
