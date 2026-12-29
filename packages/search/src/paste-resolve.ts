/**
 * Resolve pasted search text (a bare Solana mint or a venue link) to a base58
 * address, or to a typed "not recognised" refusal.
 *
 * Offline and pure: no network, no lookup, no account read. A resolved address
 * is only syntactically valid (base58 that decodes to exactly 32 bytes); it is
 * not evidence that the account exists or is a token mint. DexScreener page
 * links usually carry a pair (pool) address, so they resolve as
 * `pair-or-mint` and the caller must confirm the role on chain.
 *
 * Links are parsed with the WHATWG URL parser; the host is compared exactly
 * against `PASTE_HOSTS` (lookalikes, subdomains, credentials, explicit ports
 * and non-http(s) schemes are refused).
 */

import { MAX_QUERY_LENGTH } from "./tokenizer.js";

/** Upper bound on pasted text, in UTF-16 code units. Venue links with tracking queries stay well below it. */
export const MAX_PASTE_LENGTH = 2048;

export type PasteSource = "raw" | "pump.fun" | "dexscreener" | "birdeye" | "jupiter";

/** What a route's address slot holds. */
export type PasteAddressRole = "mint" | "pair-or-mint";

export type PasteRefusal =
  | "empty"
  | "too-long"
  | "not-a-url"
  | "unsupported-scheme"
  | "credentials"
  | "port"
  | "unsupported-host"
  | "unsupported-chain"
  | "unsupported-path"
  | "invalid-address"
  | "ambiguous";

export type PasteResolution =
  | { readonly kind: "mint"; readonly mint: string; readonly source: PasteSource }
  | { readonly kind: "pair-or-mint"; readonly address: string; readonly source: PasteSource }
  | { readonly kind: "not-recognised"; readonly reason: PasteRefusal; readonly source?: PasteSource };

/**
 * How a route finds its address: `slot` reads the path segment marked `*`;
 * `swap-path` reads a Jupiter `<input>-<output>` segment marked `*`;
 * `swap-query` reads Jupiter's `sell` / `buy` query parameters.
 */
export type PasteTake = "slot" | "swap-path" | "swap-query";

export interface PasteRoute {
  /** Literal path segments (case-insensitive) and at most one `*` slot. */
  readonly path: readonly string[];
  readonly take: PasteTake;
  readonly role: PasteAddressRole;
}

export interface PasteHost {
  readonly source: Exclude<PasteSource, "raw">;
  /** Exact lower-case host names. Nothing else on the same domain matches. */
  readonly hosts: readonly string[];
  /** Optional query parameter naming the chain; when present it must be `solana`. */
  readonly chainParam?: string;
  readonly routes: readonly PasteRoute[];
}

/** The only hosts a pasted link resolves from. Every other host is not recognised. */
export const PASTE_HOSTS: readonly PasteHost[] = Object.freeze([
  {
    source: "pump.fun",
    hosts: ["pump.fun", "www.pump.fun"],
    routes: [
      { path: ["coin", "*"], take: "slot", role: "mint" },
      { path: ["*"], take: "slot", role: "mint" },
    ],
  },
  {
    source: "dexscreener",
    hosts: ["dexscreener.com", "www.dexscreener.com"],
    routes: [{ path: ["solana", "*"], take: "slot", role: "pair-or-mint" }],
  },
  {
    source: "birdeye",
    hosts: ["birdeye.so", "www.birdeye.so"],
    chainParam: "chain",
    routes: [
      { path: ["token", "*"], take: "slot", role: "mint" },
      { path: ["solana", "token", "*"], take: "slot", role: "mint" },
    ],
  },
  {
    source: "jupiter",
    hosts: ["jup.ag", "www.jup.ag"],
    routes: [
      { path: ["tokens", "*"], take: "slot", role: "mint" },
      { path: ["swap", "*"], take: "swap-path", role: "mint" },
      { path: ["swap"], take: "swap-query", role: "mint" },
      { path: [], take: "swap-query", role: "mint" },
    ],
  },
] satisfies PasteHost[]);

/**
 * Quote-side mints of a Jupiter swap link (wrapped SOL, USDC, USDT). When one
 * side of a swap is one of these and the other side is a mint, the other side
 * is the token the user is looking up.
 */
const QUOTE_MINTS: readonly string[] = [
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMt4ffy7zM4wuxJXmBK4N9Ce5cMXqqZiPBbAkyLC3",
];

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/**
 * True when `text` is base58 (Bitcoin / Solana alphabet) for exactly 32 bytes.
 * A base58 string that decodes to 32 bytes is that value's only encoding, so
 * the accepted text is canonical.
 */
export function isMintAddress(text: string): boolean {
  if (text.length < 32 || text.length > 44) return false;
  let zeros = 0;
  while (zeros < text.length && text[zeros] === "1") zeros += 1;
  // Little-endian base-256 digits of the value after the leading "1"s.
  const bytes: number[] = [];
  for (let i = zeros; i < text.length; i += 1) {
    let carry = BASE58_ALPHABET.indexOf(text[i] as string);
    if (carry < 0) return false;
    for (let j = 0; j < bytes.length; j += 1) {
      carry += (bytes[j] as number) * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  return zeros + bytes.length === 32;
}

const SCHEME_PREFIX = /^[A-Za-z][A-Za-z0-9+.-]*:(?!\d)/;

/** Resolve pasted text to a mint, a pair-or-mint address, or a typed refusal. */
export function resolvePaste(pasted: string): PasteResolution {
  if (typeof pasted !== "string") return refuse("not-a-url");
  if (pasted.length > MAX_PASTE_LENGTH) return refuse("too-long");
  const text = pasted.trim();
  if (text.length === 0) return refuse("empty");
  if (isMintAddress(text)) return { kind: "mint", mint: text, source: "raw" };
  if (/\s/.test(text)) return refuse("not-a-url");

  // A link pasted without a scheme ("pump.fun/coin/...") is read as https.
  // Any other explicit scheme (javascript:, solana:, ftp://) is refused.
  const hasScheme = text.includes("://") || SCHEME_PREFIX.test(text);
  let url: URL;
  try {
    url = new URL(hasScheme ? text : "https://" + text);
  } catch {
    return refuse("not-a-url");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return refuse("unsupported-scheme");
  if (url.username !== "" || url.password !== "") return refuse("credentials");
  if (url.port !== "") return refuse("port");

  const host = PASTE_HOSTS.find(entry => entry.hosts.includes(url.hostname));
  if (host === undefined) return refuse("unsupported-host");
  return resolveOnHost(host, url);
}

function resolveOnHost(host: PasteHost, url: URL): PasteResolution {
  const source = host.source;
  if (host.chainParam !== undefined) {
    const chains = url.searchParams.getAll(host.chainParam);
    if (chains.length > 1) return refuse("ambiguous", source);
    if (chains.length === 1 && chains[0]?.toLowerCase() !== "solana") return refuse("unsupported-chain", source);
  }

  const segments = url.pathname.split("/").slice(1);
  if (segments.length > 0 && segments[segments.length - 1] === "") segments.pop();

  let refusal: PasteRefusal = "unsupported-path";
  for (const route of host.routes) {
    if (route.path.length !== segments.length) continue;
    let slot: string | undefined;
    let literalsMatch = true;
    route.path.forEach((part, i) => {
      const segment = segments[i] as string;
      if (part === "*") slot = segment;
      else if (part !== segment.toLowerCase()) literalsMatch = false;
    });
    if (!literalsMatch) continue;

    const found = route.take === "slot"
      ? slotAddress(slot)
      : route.take === "swap-path"
        ? swapPathAddress(slot)
        : swapQueryAddress(url.searchParams);
    if (typeof found === "string") {
      return route.role === "mint"
        ? { kind: "mint", mint: found, source }
        : { kind: "pair-or-mint", address: found, source };
    }
    // Keep the most specific refusal: a matched route beats a path mismatch.
    if (found.reason !== "unsupported-path" || refusal === "unsupported-path") refusal = found.reason;
  }
  return refuse(refusal, source);
}

type Found = string | { readonly reason: PasteRefusal };

function slotAddress(slot: string | undefined): Found {
  return slot !== undefined && isMintAddress(slot) ? slot : { reason: "invalid-address" };
}

/** Jupiter `/swap/<input>-<output>`; sides may be symbols ("SOL") or mints. */
function swapPathAddress(slot: string | undefined): Found {
  const sides = slot === undefined ? [] : slot.split("-");
  if (sides.length !== 2) return { reason: "invalid-address" };
  return pickSwapMint(sides[1] as string, sides[0] as string);
}

/** Jupiter `?sell=<mint>&buy=<mint>`. */
function swapQueryAddress(params: URLSearchParams): Found {
  const sell = params.getAll("sell");
  const buy = params.getAll("buy");
  if (sell.length > 1 || buy.length > 1) return { reason: "ambiguous" };
  if (sell.length === 0 && buy.length === 0) return { reason: "unsupported-path" };
  return pickSwapMint(buy[0], sell[0]);
}

/**
 * The output side wins unless it is a quote mint and the input side is a
 * non-quote mint; a side that is not a mint (a symbol) never wins.
 */
function pickSwapMint(output: string | undefined, input: string | undefined): Found {
  const candidates = [output, input].filter((side): side is string => side !== undefined && isMintAddress(side));
  const token = candidates.find(side => !QUOTE_MINTS.includes(side)) ?? candidates[0];
  return token ?? { reason: "invalid-address" };
}

function refuse(reason: PasteRefusal, source?: PasteSource): PasteResolution {
  return source === undefined ? { kind: "not-recognised", reason } : { kind: "not-recognised", reason, source };
}

/** Asset search input: an address, a refused link, or words to look up. */
export type AssetQuery = PasteResolution | { readonly kind: "text"; readonly text: string };

/**
 * Read one search box value. A mint or a venue link becomes an address. A link
 * that gives no address keeps its refusal, because its host and path words are
 * not a name. Anything else, also a bare "pump.fun" or "AC/DC", is text.
 */
export function resolveAssetQuery(input: string): AssetQuery {
  if (typeof input !== "string" || input.length > MAX_PASTE_LENGTH) throw new RangeError("invalid search query");
  const pasted = resolvePaste(input);
  if (pasted.kind !== "not-recognised" || input.includes("://") ||
      (pasted.source !== undefined && input.includes("/"))) return pasted;
  const text = input.trim();
  if (text.length === 0 || text.length > MAX_QUERY_LENGTH) throw new RangeError("invalid search query");
  return { kind: "text", text };
}
