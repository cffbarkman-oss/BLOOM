/**
 * Marketplace sells of one tracked wallet.
 *
 * walletMarketplaceFills() reads the fills of every wallet on the user's own list and labels each of them. This view picks
 * the sells of one of these wallets. It hands over the same rows and changes no label. So the two views never disagree.
 *
 * - Side. A known buy is left out. A fill of unknown side may be a sell. So it is listed, and it says "unknown". The same
 *   goes for a buy whose sources contradict each other, because one of them may call it a sell.
 * - Filled. A partial sell stays partial. An unknown one stays unknown. Neither is ever called full here.
 * - Status. It is the status of this very fill. Only "finalized" is final. A rolled-back sell did not happen.
 * - Amounts. One that is not known reads "unknown". A zero is a zero that was observed.
 *
 * The list goes back as far as the tape does. A sell that left the tape is not on it. The store's history of finalized
 * trades is not repeated here: walletActivityFeed() dates it by all wallets of the user together, so a fresh trade of
 * another wallet could make this one look current.
 *
 * The tape is asked again at each call. Nothing is fetched, kept, signed or sent. The portfolio store decides who may read.
 */
import type { EventSource } from "@bark/projection";
import type { WalletFeedClock } from "./activity-feed.js";
import { walletMarketplaceFills, type MarketplaceFillReader, type MarketplaceTapeGaps, type WalletMarketplaceFill,
  type WalletMarketplaceFillPage } from "./marketplace-fill-activity.js";
import { PortfolioStore } from "./portfolio.js";
import type { TrackedWallet } from "./types.js";

/** One trade of the wallet, not the sum of its order. Count it as a sell only when its side says "sell". */
export interface WalletMarketplaceSellFill extends WalletMarketplaceFill {
  readonly side: "sell" | "unknown";
}

export interface WalletMarketplaceSellFillPage extends Pick<WalletMarketplaceFillPage, "synthetic" | "network" | "tape"> {
  readonly trackingId: string;
  readonly address: string;
  /** Latest first, in the order of the tape. An empty list means no sells only under the tape labels "live" and "empty",
   * and only while `unattributedFills` is zero. It says nothing about the time before the oldest trade on the tape. */
  readonly fills: readonly WalletMarketplaceSellFill[];
  /** Fills on the tape whose trader is not known. Buys count too. Any other one may be a sell of this wallet. */
  readonly unattributedFills: number;
}

function isPossibleSell(fill: WalletMarketplaceFill): fill is WalletMarketplaceSellFill {
  return fill.side === "sell" || fill.side === "unknown";
}

/** The wallet, if this user may read it. history() applies the privacy gate. It gives null for a wallet that is not on the
 * user's own list, and for a deleted subject. */
function readableWallet(portfolio: PortfolioStore, userId: string, trackingId: string): TrackedWallet | null {
  return portfolio.history(userId, trackingId) === null ? null : portfolio.tracking.get(userId, trackingId);
}

/** The marketplace sells on the tape by one wallet on the user's own list, latest first. Null when the wallet is not on that
 * list, and for a deleted subject. The other arguments are those of walletMarketplaceFills(), which refuses the whole
 * request for a malformed fill, for missing gaps and for a tape of another network. */
export function marketplaceSellFills(portfolio: PortfolioStore, userId: string, trackingId: string, source: EventSource,
  tape: MarketplaceFillReader, freshness: WalletFeedClock, gaps: MarketplaceTapeGaps): WalletMarketplaceSellFillPage | null {
  if (!(portfolio instanceof PortfolioStore)) throw new TypeError("Expected a portfolio store");
  if (readableWallet(portfolio, userId, trackingId) === null) return null;
  const page = walletMarketplaceFills(portfolio, userId, source, tape, freshness, gaps);
  // The source and the tape are the host's code. The wallet may have left the list while they ran.
  const wallet = readableWallet(portfolio, userId, trackingId);
  if (page === null || wallet === null) return null;
  const { synthetic, network, tape: tapeSummary, unattributedFills } = page;
  return Object.freeze({
    synthetic, network, trackingId: wallet.id, address: wallet.address, tape: tapeSummary,
    fills: Object.freeze(page.fills.filter(fill => fill.trackingId === wallet.id).filter(isPossibleSell)), unattributedFills,
  });
}
