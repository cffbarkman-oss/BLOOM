import { createHash } from "node:crypto";

/** Byte evidence only; does not establish ABI identity or economic meaning. */
export interface UnknownTail {
  readonly length: number;
  readonly sha256: string;
}

export function describeUnknownTail(data: Uint8Array): UnknownTail {
  return { length: data.length, sha256: createHash("sha256").update(data).digest("hex") };
}

/** Exact-prefix decodes retain their existing shape; unqualified extensions are explicit. */
export interface ExtendedLayout {
  readonly layout?: "extended-unknown";
  readonly unknownTail?: UnknownTail;
}

export function extensionMetadata(data: Uint8Array): ExtendedLayout {
  return data.length === 0 ? {} : {
    layout: "extended-unknown",
    unknownTail: describeUnknownTail(data),
  };
}

/**
 * A venue paused because a decoder met a layout it does not know, which most likely means the venue
 * program changed (owner decisions 6 Dec 2026 #4 and 8 Dec 2026 A8). The same shape as the
 * indexer's, so one host-owned object serves both. A state, never a price or a 0.
 */
export interface VenuePause {
  readonly state: "unavailable";
  readonly reason: "venue-program-changed";
  readonly message: "unavailable: venue program changed";
  /** The first observation that showed the unknown layout. */
  readonly evidence:
    | { readonly kind: "transaction"; readonly signature: string; readonly slot: number }
    | { readonly kind: "account"; readonly address: string };
}

/**
 * Where account bytes were read, for the layout-drift rule. Mirrors the indexer's `network` and
 * `pausedVenues` options, so a host can pass one object to both.
 */
export interface LayoutRead {
  /**
   * "mainnet" is the public read-only path a host opens only behind its BARK_MAINNET_READ=1 opt-in;
   * this package reads no environment. Only an explicit "mainnet" takes the mainnet path. A network
   * that is not stated, or any other value (also one from untyped input), is never mainnet: it gets
   * the devnet treatment and never refuses an account or pauses the venue.
   */
  readonly network?: "mainnet" | "devnet" | "localnet" | "synthetic";
  /**
   * Paused mainnet venues keyed by venue, one object for the life of the process. Entries are only
   * ever added. This package reads and writes "pumpfun" and leaves every other venue alone.
   */
  readonly pausedVenues?: { [venue: string]: VenuePause | undefined };
}

/**
 * Applies the A8 rule to one decoded account. On the mainnet path a paused pump.fun venue, or an
 * account longer than its decoder knows (which pauses the venue), is refused so that nothing prices
 * or quotes from it. Devnet, localnet and synthetic reads, and reads whose network is not stated or is
 * any value other than "mainnet", keep the decoded prefix and its layout flag.
 * Without a read context nothing changes: callers that state no read path keep today's decode.
 */
export function refuseChangedProgram(
  read: LayoutRead | undefined,
  layout: string,
  address: string,
  refusal: (message: string) => Error,
): void {
  if (read?.network !== "mainnet") return;
  const paused = read.pausedVenues;
  let pause = paused?.pumpfun;
  if (pause === undefined && layout === "extended-unknown") {
    pause = {
      state: "unavailable",
      reason: "venue-program-changed",
      message: "unavailable: venue program changed",
      evidence: { kind: "account", address },
    };
    if (paused !== undefined) paused.pumpfun = pause;
  }
  if (pause !== undefined) throw refusal("pump.fun " + pause.message);
}
