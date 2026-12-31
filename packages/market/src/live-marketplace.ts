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
 * into rows again. The service keeps the rows. This module keeps nothing, and it has no network or clock.
 */
import type {
  Commitment, LiveMarketplaceRow, liveMarketRows, LiveNetwork, LiveProject, LiveProjectionFeed, LiveReadModel, ProjectId,
} from "@bark/projection";

export interface LiveMarketplace {
  readonly network: LiveNetwork;
  /** A `LiveProjectionFeed`. It gives the current model at once, and every new one after that. */
  readonly feed: Pick<LiveProjectionFeed, "subscribe">;
  /** `liveMarketRows`. The host passes it in, as it does with `discover` for a synthetic marketplace. */
  readonly rows: typeof liveMarketRows;
}

/** The row of each live project for one commitment. A project is frozen, so its row holds for as long as it exists. */
export type KnownLiveRows = Readonly<Record<Commitment, WeakMap<LiveProject, LiveMarketplaceRow>>>;

/** The source as given, with each field read once. */
export function liveSource(given: LiveMarketplace): LiveMarketplace {
  const { network, feed, rows } = given;
  if (network !== "devnet" && network !== "localnet") throw new TypeError("A live marketplace supports only devnet and localnet");
  if (typeof feed?.subscribe !== "function" || typeof rows !== "function") throw new TypeError("A live marketplace needs a feed and its row reader");
  return { network, feed, rows };
}

const inTrack = (model: LiveReadModel, commitment: Commitment) =>
  [...model.projects].filter(([, project]) => project[commitment].tokenId.status === "observed");

/** The projects to turn into rows now: those without a known row. If a track has none, its first project stands in,
 * because each read also brings the newest stream coverage. */
export function projectsToRead(model: LiveReadModel, known: KnownLiveRows): readonly (readonly [ProjectId, LiveProject])[] {
  return (["confirmed", "finalized"] as const).flatMap(commitment => {
    const track = inTrack(model, commitment), changed = track.filter(([, project]) => !known[commitment].has(project));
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

/** All rows of `model` for each commitment. Only the projects in `reading` are read; `known` has the other rows and takes
 * the new ones. It throws when the model or a row is synthetic, of another network or commitment, or missing. */
export function liveRows(
  source: LiveMarketplace, model: LiveReadModel, reading: ReadonlyMap<ProjectId, LiveProject>, known: KnownLiveRows,
): Readonly<Record<Commitment, readonly LiveMarketplaceRow[]>> {
  const { network } = source;
  const read = source.rows({ ...model, projects: reading });
  if (model.synthetic !== false || model.network !== network || read.synthetic !== false || read.network !== network)
    throw new TypeError("Only live data of the chosen network enters a live marketplace");
  const rowsAt = (commitment: Commitment): readonly LiveMarketplaceRow[] => {
    const fresh = read.discovery[commitment];
    for (const row of fresh) {
      const project = reading.get(row.id);
      if (project === undefined || !Object.isFrozen(project) || !fits(row, network, commitment)) return inconsistent();
      known[commitment].set(project, row);
    }
    // The coverage is that of the stream, so it moves on for the tokens without a new trade as well.
    const streamCoverage = fresh[0]?.streamCoverage ?? null;
    return inTrack(model, commitment).map(([, project]) => ({ ...known[commitment].get(project) ?? inconsistent(), streamCoverage }));
  };
  return { confirmed: rowsAt("confirmed"), finalized: rowsAt("finalized") };
}
