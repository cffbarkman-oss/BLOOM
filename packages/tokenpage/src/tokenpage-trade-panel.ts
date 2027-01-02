/**
 * The marketplace panel of a token page: the latest test-network price, the liquidity, recent trades,
 * Bark's fee, whether buying and selling are available, and the links to a trade preview.
 *
 * The builder is pure. It takes one reading that the host already holds, fetches nothing and renders
 * nothing. Its strings are plain text for the renderer to escape. A bad reading never makes it throw, so a
 * broken feed cannot take the rest of the page down. What fails a check is unknown, never 0.
 *
 * - The reading and each trade must name the page's own mint and network. Nothing else is ever shown.
 * - A link works only while every fact is current. A single stale or unknown one turns both off.
 * - With the launch's graduation readings, the figures and links are those of the market that the token
 *   trades in now: its curve, or after a verified graduation its pool. Until that is known the links are off.
 * - Bark's fee is the constant 0 of the zero-fee policy. No input can change it.
 * - Amounts are bigint base units. Only a price can be rounded, and then it says "about".
 */
import {
  buildGraduationSection, decimalText, isDecimals, isId, isLine, isSecond, isSignature, isTestNetwork, isUnits, MAX_TEXT, own, readFact, readQuote,
  shortSignature, type GraduationProgressInput, type GraduationReadings, type GraduationSection, type QuoteAsset,
} from "./tokenpage-graduation-progress.js";
import { BARK_POOL_FEE_BPS, type PoolFact, type PoolLiquidity } from "./venues-section.js";

/** Test networks only. Any other network is refused. */
export type TradePanelNetwork = "devnet" | "localnet";
export type TradePanelSide = "buy" | "sell";

/** An exact price: this many base units of the payment asset for this many base units of the token. */
export interface TradePanelPrice {
  quoteUnits: bigint;
  tokenUnits: bigint;
}

export interface TradePanelTrade {
  network: TradePanelNetwork;
  mint: string;
  /** What the trader did. Absent when the source could not tell. */
  side?: TradePanelSide;
  tokenUnits: bigint;
  quoteUnits: bigint;
  /** Block time in Unix seconds. */
  at: number;
  signature: string;
}

/** One read of the marketplace for one token. Each fact keeps its own source and time. */
export interface TradePanelReading {
  network: TradePanelNetwork;
  mint: string;
  /** The account that was read: the curve or the pool. Required once the panel gets graduation readings. */
  market?: string;
  tokenDecimals: number;
  /** The asset that pays for a buy and comes back from a sell. */
  quote: { mint: string; symbol: string; decimals: number };
  price: PoolFact<TradePanelPrice>;
  /** The payment asset held by the pool, which is what a seller can be paid from. */
  liquidity: PoolFact<PoolLiquidity>;
  /** One complete list. An empty one means that the source was read and held no trade. */
  trades: PoolFact<readonly TradePanelTrade[]>;
  buying: PoolFact<boolean>;
  selling: PoolFact<boolean>;
}

export interface TradePanelInput {
  /** The network that the page is about. */
  network: TradePanelNetwork;
  /** The host's last reading, or null while it has none. */
  reading: TradePanelReading | null;
  /**
   * The path of the site's own trade preview, such as "/market/preview". The panel itself adds the
   * network, the mint and the side. So a link can only open a preview of the page's own token.
   * Absent while the host has no preview, and the links then show as disabled.
   */
  previewPath?: string;
  /**
   * What the host knows about the launch's graduation on the panel's own network. A link then also names the
   * market and its address. Absent when the token was not launched on a curve that the host reads.
   */
  graduation?: GraduationReadings;
}

/** What the page itself knows. It comes from the renderer, never from the reading. */
export interface TradePanelPage {
  mint: string;
  /** When the page is read, in Unix milliseconds. Null when that time is unknown. */
  atMs: number | null;
  staleAfterSeconds: number;
}

/** "age-unknown" is a value whose age cannot be measured. A link needs "current". */
export type TradePanelStatus = "current" | "stale" | "age-unknown" | "unknown" | "unavailable";

export interface TradePanelFact<T> {
  status: TradePanelStatus;
  /** Null exactly when the status is "unknown" or "unavailable". */
  value: T | null;
  /** Why there is no value, when that is known. */
  reason: string | null;
  source: string | null;
  /** Whole seconds, rounded up. Null when there is no measurable age. */
  ageSeconds: number | null;
}

export interface TradePanelPriceText {
  perToken: string;
  /** The exact amounts that the price was worked out from. */
  from: string;
}

export interface TradePanelTradeLine {
  /** Block time in UTC, such as "2026-12-30 09:00:00". */
  time: string;
  /** Null when the source could not tell. */
  side: TradePanelSide | null;
  amounts: string;
  /** Shortened: enough to recognise the transaction in a wallet's own history. */
  signature: string;
}

export interface TradePanelTrades {
  /** Newest first, at most `MAX_TRADES_SHOWN`. */
  lines: TradePanelTradeLine[];
  /** Every readable trade of this token, the ones beyond `lines` included. */
  total: number;
  /** Supplied entries that are malformed, or of another token or network. */
  leftOut: number;
}

export interface TradePanel {
  /** Null when the caller named a network that this panel does not support. */
  network: TradePanelNetwork | null;
  /** Why no part of the reading is shown, or null when it is shown. */
  withheld: string | null;
  quote: { symbol: string; mint: string } | null;
  price: TradePanelFact<TradePanelPriceText>;
  liquidity: TradePanelFact<string>;
  buying: TradePanelFact<boolean>;
  selling: TradePanelFact<boolean>;
  trades: TradePanelFact<TradePanelTrades>;
  /** Built from the graduation readings, or null when there were none. */
  graduation: GraduationSection | null;
  barkFeeBps: typeof BARK_POOL_FEE_BPS;
  /** A path on this site. Null while the link is disabled. */
  buyHref: string | null;
  sellHref: string | null;
  /** Why both links are disabled, if one reason covers both. */
  linksOff: string | null;
}

const MAX_TRADES_SHOWN = 10;
/** A longer list is refused as a whole: a silently shortened one would pass for complete. */
const MAX_TRADES_SUPPLIED = 1_000;
/**
 * A path on this site and nothing else. Browsers read "//host" and "/\host" as another site and step up
 * on ".." and "%2e%2e", so a segment starts with a letter, a digit, "_", "~" or "-" and has no "%".
 */
const SITE_PATH = /^(?:\/[A-Za-z0-9_~-][A-Za-z0-9._~-]*)+$/;

const WITHHELD = {
  network: "This panel supports devnet and localnet only.",
  page: "This page does not name a readable token address.",
  none: "There is no marketplace reading for this token.",
  otherNetwork: "The marketplace reading is for another network.",
  otherToken: "The marketplace reading is for another token.",
  notCurve: "The marketplace reading is not of the bonding curve that this token trades on.",
  notPool: "This token has graduated, and the marketplace reading is not of the pool it trades in now.",
  assets: "The marketplace reading does not name its assets and decimals.",
} as const;
/** Stands for every fact of a withheld reading. Its own facts are never looked at. */
const NOTHING = Object.freeze({ status: "unknown", value: null, reason: null, source: null, ageSeconds: null } as const);
const LINKS_OFF = {
  noPath: "This site has no trade preview yet.",
  badPath: "The trade preview address is not a path on this site.",
  withheld: "No marketplace data is shown.",
} as const;

/**
 * The price of one whole token: exact when the division ends within six digits, else rounded to the nearest
 * and marked "about". It counts digits, not decimal places, so a tiny price never prints as 0.
 */
function priceText({ quoteUnits, tokenUnits }: TradePanelPrice, tokenDecimals: number, quoteDecimals: number): string {
  let value = quoteUnits / tokenUnits;
  let rest = quoteUnits % tokenUnits;
  let places = 0;
  while (rest > 0n && value < 100_000n) {
    rest *= 10n;
    value = value * 10n + rest / tokenUnits;
    rest %= tokenUnits;
    places += 1;
  }
  const nearest = rest * 2n >= tokenUnits ? value + 1n : value;
  return (rest > 0n ? "about " : "") + decimalText(nearest, places + quoteDecimals - tokenDecimals);
}

interface Assets extends QuoteAsset {
  readonly tokenDecimals: number;
}

/** The token's decimals and the payment asset, or null. */
function readAssets(reading: unknown, tokenMint: string): Assets | null {
  const tokenDecimals = own(reading, "tokenDecimals");
  const quote = readQuote(own(reading, "quote"), tokenMint);
  return quote === null || !isDecimals(tokenDecimals) ? null : { tokenDecimals, ...quote };
}

function exchangeText(tokenUnits: bigint, quoteUnits: bigint, assets: Assets): string {
  return decimalText(tokenUnits, assets.tokenDecimals) + " tokens for " + decimalText(quoteUnits, assets.decimals) + " " + assets.symbol;
}

// Each reader below returns null for a value that is malformed.

function readPrice(value: unknown, assets: Assets): TradePanelPriceText | null {
  const quoteUnits = own(value, "quoteUnits");
  const tokenUnits = own(value, "tokenUnits");
  if (!isUnits(quoteUnits, 1n) || !isUnits(tokenUnits, 1n)) return null;
  return {
    perToken: priceText({ quoteUnits, tokenUnits }, assets.tokenDecimals, assets.decimals) + " " + assets.symbol,
    from: exchangeText(tokenUnits, quoteUnits, assets),
  };
}

function readLiquidity(value: unknown, assets: Assets): string | null {
  const quoteAtomic = own(value, "quoteAtomic");
  return isUnits(quoteAtomic, 0n) ? decimalText(quoteAtomic, assets.decimals) + " " + assets.symbol : null;
}

function readOffered(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

/** One trade of `mint` on `network`. A trade of any other token or network is as good as malformed here. */
function readTrade(trade: unknown, network: unknown, mint: string, assets: Assets): { readonly at: number; readonly line: TradePanelTradeLine } | null {
  const side = own(trade, "side");
  const tokenUnits = own(trade, "tokenUnits");
  const quoteUnits = own(trade, "quoteUnits");
  const at = own(trade, "at");
  const signature = own(trade, "signature");
  if (own(trade, "network") !== network || own(trade, "mint") !== mint ||
      (side !== undefined && side !== "buy" && side !== "sell") || !isUnits(tokenUnits, 1n) || !isUnits(quoteUnits, 0n) ||
      !isSecond(at) || !isSignature(signature)) return null;
  return { at, line: {
    time: new Date(at * 1000).toISOString().slice(0, 19).replace("T", " "),
    side: side ?? null,
    amounts: exchangeText(tokenUnits, quoteUnits, assets),
    signature: shortSignature(signature),
  } };
}

/** What cannot be shown is counted, so a list with gaps never looks complete. */
function readTrades(value: unknown, network: unknown, mint: string, assets: Assets): TradePanelTrades | null {
  if (!Array.isArray(value) || value.length > MAX_TRADES_SUPPLIED) return null;
  // Every position is read by its number, so a hole in a sparse list counts as a malformed trade.
  const readable = Array.from({ length: value.length }, (_, at) => readTrade(value[at], network, mint, assets))
    .filter((trade) => trade !== null);
  const newest = readable.sort((a, b) => b.at - a.at).slice(0, MAX_TRADES_SHOWN);
  return { lines: newest.map((trade) => trade.line), total: readable.length, leftOut: value.length - readable.length };
}

/**
 * Builds the panel for one page.
 *
 * The page's mint and time come from the renderer. A reading of anything else is withheld as a whole, and
 * the panel does not repeat which token or network it was for.
 */
export function buildTradePanel(input: TradePanelInput, page: TradePanelPage): TradePanel {
  const named = own(input, "network");
  const network = isTestNetwork(named) ? named : null;
  const reading = own(input, "reading");
  const assets = readAssets(reading, page.mint);
  const launch = own(input, "graduation");
  // The panel's own network goes in, so a reading of any other network is refused there.
  const graduation = launch === undefined || launch === null ? null
    : buildGraduationSection({ network: named, curve: own(launch, "curve"), evidence: own(launch, "evidence") } as GraduationProgressInput, page);
  const market = graduation?.market ?? null;
  const withheld = network === null ? WITHHELD.network
    : !isId(page.mint) ? WITHHELD.page
    : reading === null || reading === undefined ? WITHHELD.none
    : own(reading, "network") !== network ? WITHHELD.otherNetwork
    : own(reading, "mint") !== page.mint ? WITHHELD.otherToken
    : market !== null && own(reading, "market") !== market.address ? (market.kind === "pool" ? WITHHELD.notPool : WITHHELD.notCurve)
    : assets === null ? WITHHELD.assets : null;

  const usable = withheld === null ? assets : null;
  const fact = <T>(key: string, read: (value: unknown, assets: Assets) => T | null): TradePanelFact<T> =>
    usable === null ? NOTHING : readFact(own(reading, key), (value) => read(value, usable), page);
  const price = fact("price", readPrice);
  const liquidity = fact("liquidity", readLiquidity);
  const buying = fact("buying", readOffered);
  const selling = fact("selling", readOffered);
  const trades = fact("trades", (value, known) => readTrades(value, network, page.mint, known));

  const outdated = ([["latest price", price], ["available liquidity", liquidity], ["buying", buying], ["selling", selling],
    ["recent trades", trades]] as const).filter(([, entry]) => entry.status !== "current").map(([name]) => name);
  const path = own(input, "previewPath");
  const linksOff = path === undefined || path === null ? LINKS_OFF.noPath
    : typeof path !== "string" || path.length > MAX_TEXT || !SITE_PATH.test(path) ? LINKS_OFF.badPath
    : withheld !== null ? LINKS_OFF.withheld
    : graduation !== null && market === null ? "Where this token trades now is not known. " + String(graduation.reason)
    : outdated.length > 0 ? "Stale or unknown: " + outdated.join(", ") + "." : null;
  const href = (side: TradePanelSide, offered: TradePanelFact<boolean>): string | null =>
    linksOff !== null || offered.value !== true ? null
      : String(path) + "?network=" + String(network) + "&mint=" + encodeURIComponent(page.mint) + "&side=" + side +
        (market === null ? "" : "&market=" + market.kind + "&marketAddress=" + encodeURIComponent(market.address));

  return {
    network,
    withheld,
    quote: usable === null ? null : { symbol: usable.symbol, mint: usable.mint },
    price, liquidity, buying, selling, trades,
    graduation,
    barkFeeBps: BARK_POOL_FEE_BPS,
    buyHref: href("buy", buying),
    sellHref: href("sell", selling),
    linksOff,
  };
}
