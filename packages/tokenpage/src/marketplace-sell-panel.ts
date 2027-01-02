/**
 * The sell side of a token page: whether selling is available, and whether the link to the sell preview works.
 *
 * The function is pure. It takes what the host already holds for the trade panel. It fetches, signs and sends nothing.
 * `buildTradePanel` checks the reading and builds the link, so both panels of a page follow one set of rules. The
 * strings are plain text for the renderer to escape. A bad reading never makes it throw.
 *
 * - Available needs every fact of the reading to be current, also those about buying and recent trades.
 *   The trade panel turns its own sell link off for the same facts.
 * - A problem with a fact keeps the name that the trade panel gives it. Of several, the weakest one is the state.
 * - A pool that holds nothing to pay a seller with is not available, even if its venue takes sell orders.
 * - A reading of another mint, network or market is not shown. The reason does not repeat which one it was.
 * - Bark's fee is the constant 0 of the zero-fee policy. No input can change it.
 */
import { isId, isSecond, own } from "./tokenpage-graduation-progress.js";
import {
  buildTradePanel, type TradePanel, type TradePanelFact, type TradePanelInput, type TradePanelNetwork, type TradePanelPage, type TradePanelStatus,
} from "./tokenpage-trade-panel.js";
import { BARK_POOL_FEE_BPS } from "./venues-section.js";

/** The link to the site's own sell preview. `href` is a path on this site. Following it orders nothing. */
export type SellPreviewLink =
  | { state: "on"; href: string; reason: null }
  | { state: "off"; href: null; reason: string };

export interface MarketplaceSellPanel {
  /** The page's own token, never the one that a reading names. Null when the page names no readable one. */
  mint: string | null;
  /** The page's own network. Null when this panel does not support it. */
  network: TradePanelNetwork | null;
  /**
   * - "available": every fact is current, the venue takes sell orders and the pool can pay for some.
   * - "closed": every fact is current, and the venue takes no sell orders.
   * - "no-liquidity": every fact is current, and the pool holds nothing to pay a seller with.
   * - "stale", "age-unknown", "unavailable", "unknown": what the trade panel calls the weakest fact. "unavailable"
   *   means that a source could not be read. It does not say that selling is closed.
   * - "withheld": the trade panel shows no part of the reading. It may be about another token, network or market.
   */
  state: "available" | "closed" | "no-liquidity" | "withheld" | Exclude<TradePanelStatus, "current">;
  /** Why selling is not available, or null when it is. */
  reason: string | null;
  /** Where the fact that decided the state came from. Null unless every fact is current. */
  source: string | null;
  /** The age of that fact in whole seconds, rounded up. Null unless every fact is current. */
  ageSeconds: number | null;
  /** On only in the state "available". It can still be off there, when the site has no usable preview path. */
  link: SellPreviewLink;
  barkFeeBps: typeof BARK_POOL_FEE_BPS;
}

type Verdict = Pick<MarketplaceSellPanel, "state" | "reason"> & { readonly decidedBy?: TradePanelFact<unknown> };

const WEAKEST_FIRST = ["unknown", "unavailable", "age-unknown", "stale"] as const satisfies readonly TradePanelStatus[];
const REASON = {
  malformed: "The marketplace reading is malformed and is not used.",
  limit: "The page does not say after how many seconds a reading is stale.",
  market: "Where this token trades now is not known. ",
  closed: "The venue takes no sell orders now.",
  empty: "The pool holds nothing to pay a seller with.",
} as const;

function judge(panel: TradePanel, reading: unknown, page: TradePanelPage): Verdict {
  // Against a limit that is not a number, every age would pass for current.
  if (!isSecond(page.staleAfterSeconds)) return { state: "unknown", reason: REASON.limit };
  const { withheld, graduation, price, liquidity, buying, selling, trades } = panel;
  if (withheld !== null) {
    // Without any reading there is nothing to withhold. That is unknown, if the page itself is in order.
    const none = (reading === null || reading === undefined) && panel.network !== null && isId(page.mint);
    return { state: none ? "unknown" : "withheld", reason: withheld };
  }
  if (graduation !== null && graduation.market === null) {
    return graduation.state === "refused" ? { state: "withheld", reason: graduation.reason }
      : { state: "unknown", reason: REASON.market + String(graduation.reason) };
  }

  const weak = ([["latest price", price], ["available liquidity", liquidity], ["buying", buying], ["selling", selling],
    ["recent trades", trades]] as const).filter(([, fact]) => fact.status !== "current");
  if (weak.length > 0) {
    return {
      state: WEAKEST_FIRST.find((status) => weak.some(([, fact]) => fact.status === status)) ?? "unknown",
      reason: "Not current: " + weak.map(([name, fact]) => name + " (" + fact.status.replace("-", " ") + ")").join(", ") + ".",
    };
  }
  if (selling.value !== true) return { state: "closed", reason: REASON.closed, decidedBy: selling };
  // The panel holds the amount as text only. This is the copied reading, so it is the amount that the panel checked.
  if (own(own(own(reading, "liquidity"), "value"), "quoteAtomic") === 0n) return { state: "no-liquidity", reason: REASON.empty, decidedBy: liquidity };
  return { state: "available", reason: null, decidedBy: selling };
}

/**
 * Builds the sell panel for one page. The mint, the time and the age limit come from the page, never from the
 * reading. Pass the same limit as for the page's trade panel. The HTML page uses 60 seconds.
 *
 * The input must be plain data. It is copied once, so that a getter or a proxy cannot answer two checks differently.
 */
export function marketplaceSellPanel(input: TradePanelInput, page: TradePanelPage): MarketplaceSellPanel {
  try {
    const held = structuredClone(input);
    const { mint, atMs, staleAfterSeconds } = page;
    const at = { mint, atMs, staleAfterSeconds };
    const panel = buildTradePanel(held, at);
    const { state, reason, decidedBy } = judge(panel, own(held, "reading"), at);
    const href = state === "available" ? panel.sellHref : null;
    return {
      mint: isId(mint) ? mint : null, network: panel.network, state, reason,
      source: decidedBy?.source ?? null, ageSeconds: decidedBy?.ageSeconds ?? null,
      link: href === null ? { state: "off", href, reason: reason ?? String(panel.linksOff) } : { state: "on", href, reason: null },
      barkFeeBps: BARK_POOL_FEE_BPS,
    };
  } catch {
    // The input is no plain data, or a getter threw. The rest of the page still stands.
    return {
      mint: null, network: null, state: "unknown", reason: REASON.malformed, source: null, ageSeconds: null,
      link: { state: "off", href: null, reason: REASON.malformed }, barkFeeBps: BARK_POOL_FEE_BPS,
    };
  }
}
