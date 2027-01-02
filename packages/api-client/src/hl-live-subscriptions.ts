/** Live, read-only market data for Hyperliquid perpetuals: mark prices, order books and recent trades.
 *
 * One WebSocket serves every followed coin. The caller opens it. Only the testnet is allowed (owner
 * decision PERP4, 29 Dec 2026). Every reading names it, also one without data. The client can only
 * send `ping`, `subscribe` and `unsubscribe` for three public channels, so an order, a cancel or an
 * account read cannot be expressed.
 *
 * All data belongs to the connection that delivered it. When the connection ends, the data is gone.
 * Each read is then `unknown` until the next connection has delivered its snapshot. Marks and books
 * are checked by the polling client itself, so both accept exactly the same data.
 *
 * A connection can run behind while messages still arrive. Books and trades carry a time of the venue,
 * marks and pongs do not. So marks and trades are only current while the newest venue time on the
 * connection is. A pong proves nothing about them.
 *
 * The polling client also supplies the market list. The venue drops the whole connection when a
 * book or the trades of an unlisted coin are asked for, and it keeps pushing the frozen mark of a
 * delisted one. So a coin is only subscribed while the list says that it trades.
 *
 * Memory holds one mark, one book and the last trades of each followed coin. The venue also names both
 * wallets of a trade. Those addresses are dropped.
 *
 * Known limits: the list is read every five minutes, and a delisting stays unnoticed until then. When
 * that read fails once, the old list serves until the next check. When a lag ends, the last late mark
 * counts as current until the next one, about a second later. No message names its network, so nothing
 * here notices when `connect` opens another one. */
import {
  createHyperliquidMarketData,
  type HyperliquidBook, type HyperliquidMark, type HyperliquidMarket, type HyperliquidMarketData,
  type HyperliquidNetwork, type HyperliquidTimeProblem,
} from "./hyperliquid-market-data.js";
import { failuresAfter, reconnectDelayMs } from "./reconnect-delay.js";

/** The part of a WebSocket that is used here. The global `WebSocket` fits. */
export interface HyperliquidSocket {
  send(text: string): void;
  close(): void;
  addEventListener(type: "open" | "message" | "close" | "error",
    listener: (event: { readonly data?: unknown }) => void): void;
}

export interface HyperliquidLiveOptions {
  /** The network that `connect` opens. Every reading repeats it. */
  readonly network: HyperliquidNetwork;
  /** Opens a new connection to the venue's public WebSocket. Example: `() => new WebSocket(url)`. */
  readonly connect: () => HyperliquidSocket;
  /** The polling client of the same network. One of another network is refused, and so is its list. */
  readonly polling: Pick<HyperliquidMarketData, "network" | "markets">;
  /** The coins to follow at first, see `follow`. */
  readonly coins: readonly string[];
  /** Called after each change, when the reads already answer with the new data. With a coin, only that
   * market changed. Data that only grows too old causes no call for up to 20 seconds, so a screen
   * must also read on a timer. Must not throw. */
  readonly changed?: (coin?: string) => void;
  /** Data older than this is unknown. Default: 10 seconds. Even a quiet book is pushed about every 5 seconds,
   * and with a shorter limit the marks and trades of a quiet market are unknown in between. */
  readonly maxAgeMs?: number;
  /** Retries in a row before the client gives up. Default: 20. */
  readonly maxRetries?: number;
  readonly nowMs?: () => number;
  readonly random?: () => number;
}

/** Why a connection ended.
 * closed: it could not be opened, or it was lost.
 * silent: nothing arrived any more, though the socket still looked open.
 * refused: a message could not be tied to a market, so any market could have missed it.
 * no-market-list: the polling client did not deliver the first list, or failed twice in a row later. */
export type HyperliquidLiveProblem = "closed" | "silent" | "refused" | "no-market-list";

export type HyperliquidLiveStatus =
  /** live: connected and subscribed. A single market can still wait for its snapshot. */
  | { readonly kind: "connecting" | "live" | "closed" }
  /** Connected and subscribed, but the newest venue time is too old or lies in the future. Until there is
   * one, the opening of the connection counts. Marks and trades are unknown until a current one arrives. */
  | { readonly kind: "not-current"; readonly reason: HyperliquidTimeProblem }
  | { readonly kind: "waiting"; readonly problem: HyperliquidLiveProblem; readonly retryInMs: number }
  /** Gave up. Close this client and create a new one to try again. */
  | { readonly kind: "failed"; readonly problem: HyperliquidLiveProblem };

export interface HyperliquidLiveGap {
  readonly state: "unknown";
  readonly network: HyperliquidNetwork;
  readonly coin: string;
  /** no-snapshot: this connection has not delivered the data yet, or there is no connection. For marks
   * and trades also: no venue time has arrived yet.
   * refused: the last push was malformed. A new snapshot is asked for.
   * delisted, not-listed: according to the market list of the venue. */
  readonly reason: "not-followed" | "no-snapshot" | "refused" | "delisted" | "not-listed";
}
/** stale, clock-skew: also when the connection runs behind, even if the mark itself has just arrived. */
export type HyperliquidLiveMark = HyperliquidMark | HyperliquidLiveGap;
export type HyperliquidLiveBook = HyperliquidBook | HyperliquidLiveGap;

export interface HyperliquidTrade {
  /** Unique within the coin. */
  readonly id: string;
  readonly price: string;
  readonly size: string;
  /** The side of the taker. */
  readonly side: "buy" | "sell";
  readonly timeMs: number;
}
export type HyperliquidLiveTrades =
  | {
    readonly state: "observed"; readonly network: HyperliquidNetwork; readonly coin: string;
    /** Newest first, at most 100. No trade is missing between two of them. Empty means that the venue has none. */
    readonly trades: readonly HyperliquidTrade[];
    /** When the last message of any kind arrived. The connection can run behind it by up to `maxAgeMs`.
     * Trades from that last stretch can still be missing. */
    readonly receivedAtMs: number;
  }
  | {
    readonly state: "unknown"; readonly network: HyperliquidNetwork; readonly coin: string;
    readonly reason: HyperliquidTimeProblem; readonly receivedAtMs: number;
  }
  | HyperliquidLiveGap;

export interface HyperliquidLiveData {
  /** Replaces the followed coins. Throws when there are more than 50. Coins that stay keep their data. */
  follow(coins: readonly string[]): void;
  mark(coin: string): HyperliquidLiveMark;
  /** At most 20 levels per side, the venue's own limit. */
  book(coin: string): HyperliquidLiveBook;
  trades(coin: string): HyperliquidLiveTrades;
  status(): HyperliquidLiveStatus;
  /** Ends the connection for good. Nothing is called or kept afterwards. */
  close(): void;
}

/** One IP address may hold 1000 subscriptions at the venue and send 2000 messages per minute. Asking
 * again for every stream of 50 coins at each check stays below both. */
const MAX_COINS = 50;
const STREAMS = ["activeAssetCtx", "l2Book", "trades"] as const;
/** In characters. The largest message seen had 8,500, a snapshot of 30 trades. */
const MAX_MESSAGE_LENGTH = 1_048_576;
const TRADES_KEPT = 100;
/** Each check needs a sign of life since the one before, and asks for the next one with a ping. */
const CHECK_MS = 10_000;
/** The market list is read again after this many checks. */
const LIST_CHECKS = 30;
/** The same allowance for two clocks that disagree as in the polling client. */
const AHEAD_MS = 2_000;

type Stream = typeof STREAMS[number];
/** Everything this client can send. */
type Message =
  | { readonly method: "ping" }
  | {
    readonly method: "subscribe" | "unsubscribe";
    readonly subscription: { readonly type: Stream; readonly coin: string };
  };

interface Feed {
  readonly coin: string;
  /** null: not in the market list. undefined: the list is not known yet. */
  market: HyperliquidMarket | null | undefined;
  subscribed: boolean;
  mark: HyperliquidMark | "refused" | undefined;
  book: HyperliquidBook | "refused" | undefined;
  /** Newest first. After a refused batch, later ones are ignored until a snapshot replaces the list. */
  trades: readonly HyperliquidTrade[] | "refused" | undefined;
  /** Streams that have delivered nothing useful since the last check. */
  late: readonly Stream[];
}
interface Link {
  /** Ends the newest read of the market list. */
  abort: AbortController;
  socket: HyperliquidSocket | undefined;
  feeds: readonly Feed[];
  openedAtMs: number | undefined;
  /** When the last message arrived. */
  heardAtMs: number;
  /** The newest time that the venue has put on a book or a trade. */
  venueAtMs: number | undefined;
  /** Whether the socket has opened or a message has arrived since the last check. */
  heard: boolean;
  checks: number;
  list: readonly HyperliquidMarket[] | undefined;
  readingList: boolean;
  /** Whether the last read failed. Then `list` is an older one. */
  listFailed: boolean;
  /** The market whose trades were subscribed last. */
  acknowledged: Feed | undefined;
  /** Settles when every message so far has been handled. */
  handled: Promise<void>;
}

type Fields = Readonly<Record<string, unknown>>;
const isRecord = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isWhole = (value: unknown, least: number): value is number => Number.isSafeInteger(value) && (value as number) >= least;
/** A plain decimal above zero, by the rule of the polling client for a book level. */
const isAmount = (value: unknown): value is string =>
  typeof value === "string" && /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(value) && /[1-9]/.test(value);

function readMessage(text: unknown): Fields | undefined {
  if (typeof text !== "string" || text.length > MAX_MESSAGE_LENGTH) return undefined;
  try {
    const message: unknown = JSON.parse(text);
    return isRecord(message) ? message : undefined;
  } catch { return undefined; }
}

function toTrade({ side, px, sz, time, tid }: Fields): HyperliquidTrade | undefined {
  if ((side !== "A" && side !== "B") || !isAmount(px) || !isAmount(sz) || !isWhole(time, 1) || !isWhole(tid, 0)) return undefined;
  // The venue calls a trade unique by its block time, its coin and this number together.
  return { id: `${time}-${tid}`, price: px, size: sz, side: side === "B" ? "buy" : "sell", timeMs: time };
}

/** A copy of the list without repeats. */
function toCoins(value: readonly string[]): readonly string[] {
  if (Array.isArray(value) && value.every((coin: unknown) => typeof coin === "string" && coin !== "")) {
    const coins: readonly string[] = value.filter((coin, at) => value.indexOf(coin) === at);
    if (coins.length <= MAX_COINS) return coins;
  }
  throw new TypeError(`expected at most ${MAX_COINS} coin names`);
}

const newFeed = (coin: string): Feed => ({
  coin, market: undefined, subscribed: false, mark: undefined, book: undefined, trades: undefined, late: [],
});

/** Connects on the next turn, when the caller already has the client, and runs until `close()`.
 * Throws a `TypeError` for another network or bad options, before anything is opened. */
export function createHyperliquidLiveData(options: HyperliquidLiveOptions): HyperliquidLiveData {
  const {
    network, connect, polling, changed, maxAgeMs = 10_000, maxRetries = 20, nowMs = Date.now, random = Math.random,
  } = options;
  if (typeof connect !== "function" || typeof polling?.markets !== "function" || typeof random !== "function"
    || (changed !== undefined && typeof changed !== "function")) {
    throw new TypeError("expected a connection, a polling client and functions");
  }
  if (!isWhole(maxRetries, 0)) throw new TypeError("expected a whole number of retries");

  /** The polling client, reading one pushed message instead of an answer. */
  const polled = (body: unknown): HyperliquidMarketData => {
    const receivedAtMs = nowMs();
    return createHyperliquidMarketData({ network, read: async () => ({ body, receivedAtMs }), maxAgeMs, nowMs });
  };
  polled(null);                                       // refuses another network and a useless age limit or clock right away
  if (polling.network !== network) throw new TypeError("expected a polling client of the same network");

  let coins = toCoins(options.coins);
  let link: Link | undefined;
  let status: HyperliquidLiveStatus = { kind: "connecting" };
  let failures = 0;
  let timer: ReturnType<typeof setTimeout>;           // the next connection, or the next check of this one

  /** Always the last step, because the caller may call back into the client. */
  const notify = (coin?: string): void => {
    // A mistake of the caller must surface, but it must not stop the feed.
    try { changed?.(coin); } catch (error) { queueMicrotask(() => { throw error; }); }
  };
  /** The time rule of the polling client, for data that is read again later. */
  const timeProblem = (atMs: number): HyperliquidTimeProblem | undefined => {
    const ageMs = nowMs() - atMs;
    if (!(ageMs >= -AHEAD_MS)) return "clock-skew";
    return ageMs <= maxAgeMs ? undefined : "stale";
  };
  /** Why nothing shows that the connection is current. */
  const lag = (at: Link): HyperliquidTimeProblem | "no-snapshot" | undefined =>
    at.venueAtMs === undefined ? "no-snapshot" : timeProblem(at.venueAtMs);
  const sawVenueTime = (at: Link, timeMs: number): void => {
    const held = at.venueAtMs;
    // A time in the future is wrong. It must neither replace a possible one nor lock out the next one.
    const ahead = timeProblem(timeMs) === "clock-skew", heldAhead = held !== undefined && timeProblem(held) === "clock-skew";
    if (held === undefined || (ahead === heldAhead ? timeMs > held : heldAhead)) at.venueAtMs = timeMs;
  };
  /** Announces a push. `before` is the lag before it. When that changes, it does so for every market. */
  const announce = (at: Link, feed: Feed, before: ReturnType<typeof lag>): void => {
    if (link !== at) return;
    if (lag(at) !== before) notify();
    else if (at.feeds.includes(feed)) notify(feed.coin);
  };
  const release = (at: Link): void => {
    link = undefined;
    clearTimeout(timer);
    at.abort.abort();
    try { at.socket?.close(); } catch { /* It is given up anyway. */ }
  };

  const drop = (at: Link, problem: HyperliquidLiveProblem): void => {
    if (link !== at) return;
    release(at);
    const streamedMs = at.openedAtMs === undefined ? 0 : nowMs() - at.openedAtMs;
    failures = failuresAfter(failures, { streamedMs, planned: false });
    if (failures > maxRetries) status = { kind: "failed", problem };
    else {
      const retryInMs = reconnectDelayMs({ failures }, random);
      status = { kind: "waiting", problem, retryInMs };
      timer = setTimeout(open, retryInMs);
    }
    notify();
  };
  const send = (at: Link, message: Message): void => {
    if (link !== at) return;
    try { at.socket?.send(JSON.stringify(message)); } catch { drop(at, "closed"); }
  };
  const ask = (at: Link, method: "subscribe" | "unsubscribe", coin: string, streams: readonly Stream[] = STREAMS): void => {
    for (const type of streams) send(at, { method, subscription: { type, coin } });
  };

  /** Matches the subscriptions to the market list. Waits for both the open socket and the list.
   * Does nothing for a connection that has ended, whose status is already set. */
  const arrange = (at: Link): void => {
    if (link !== at || at.openedAtMs === undefined || at.list === undefined) return;
    status = { kind: "live" };
    for (const feed of at.feeds) {
      feed.market = at.list.find(({ coin }) => coin === feed.coin) ?? null;
      const trading = feed.market !== null && !feed.market.delisted;
      if (trading === feed.subscribed) continue;
      feed.subscribed = trading;
      // A market that trades again starts empty. Its old trades would hide the pause.
      feed.mark = feed.book = feed.trades = undefined;
      ask(at, trading ? "subscribe" : "unsubscribe", feed.coin);
    }
  };
  /** After one failure the old list stays, and `check` reads again. A second one in a row ends the connection. */
  const missList = (at: Link): void => {
    if (at.list === undefined || at.listFailed) { drop(at, "no-market-list"); return; }
    at.listFailed = true;
    at.readingList = false;
  };
  const readList = async (at: Link): Promise<void> => {
    const abort = at.abort = new AbortController();
    at.readingList = true;
    let list: readonly HyperliquidMarket[] | undefined;
    try {
      const answer = await polling.markets(abort.signal);
      if (answer.state === "observed" && answer.network === network) list = answer.markets;
    } catch { /* No list. */ }
    if (link !== at || abort.signal.aborted) return;  // `check` can have given this read up
    if (list === undefined) { missList(at); return; }
    at.list = list;
    at.readingList = at.listFailed = false;
    arrange(at);
    if (link === at) notify();
  };

  const takeTrades = (at: Link, batch: unknown): void => {
    const before = lag(at);
    if (!Array.isArray(batch)) { drop(at, "refused"); return; }
    const fields = batch.map((trade: unknown): Fields => isRecord(trade) ? trade : {});
    // An empty snapshot names no coin, but it comes right after the answer to its subscription.
    const coin = fields.length === 0 ? at.acknowledged?.coin : fields[0]?.coin;
    if (fields.some((trade) => typeof trade.coin !== "string" || trade.coin !== coin)) { drop(at, "refused"); return; }
    const feed = at.feeds.find((one) => one.coin === coin);
    if (feed === undefined || !feed.subscribed || feed.trades === "refused") return;
    const held = feed.trades ?? [];
    const read = fields.map(toTrade).filter((trade) => trade !== undefined);
    if (read.length < fields.length) feed.trades = "refused";
    else {
      // The venue sends the oldest first. Within one block time, the later arrival counts as newer.
      const added = read.reverse().filter(({ id }) => !held.some((trade) => trade.id === id));
      feed.trades = [...added, ...held].sort((a, b) => b.timeMs - a.timeMs).slice(0, TRADES_KEPT);
      feed.late = feed.late.filter((stream) => stream !== "trades");
      for (const { timeMs } of read) sawVenueTime(at, timeMs);
    }
    announce(at, feed, before);
  };
  const takeAnswer = (at: Link, answer: unknown): void => {
    if (!isRecord(answer) || answer.method !== "subscribe" || !isRecord(answer.subscription)) return;
    const { type, coin } = answer.subscription;
    const feed = type === "trades" ? at.feeds.find((one) => one.coin === coin) : undefined;
    if (feed === undefined) return;
    at.acknowledged = feed;
    feed.trades = undefined;                          // the next batch is a snapshot
  };
  const take = async (at: Link, text: unknown): Promise<void> => {
    if (link !== at) return;
    const message = readMessage(text);
    if (message === undefined) { drop(at, "refused"); return; }
    const { channel, data } = message;
    if (channel === "subscriptionResponse") { takeAnswer(at, data); return; }
    if (channel === "trades") { takeTrades(at, data); return; }
    // The rest is a pong, or an error for a request. After an error the data stays away, and `check` asks again.
    if (channel !== "activeAssetCtx" && channel !== "l2Book") return;
    if (!isRecord(data) || typeof data.coin !== "string") { drop(at, "refused"); return; }
    const feed = at.feeds.find(({ coin }) => coin === data.coin);
    if (feed === undefined || !feed.subscribed || !feed.market) return;
    const { coin, sizeDecimals, maxLeverage } = feed.market, before = lag(at);
    try {
      if (channel === "l2Book") {
        const book = feed.book = await polled(data).book(coin);
        if ("venueTimeMs" in book) sawVenueTime(at, book.venueTimeMs);
      } else feed.mark = await polled([{ universe: [{ name: coin, szDecimals: sizeDecimals, maxLeverage }] }, [data.ctx]]).mark(coin);
      feed.late = feed.late.filter((stream) => stream !== channel);
    } catch {
      if (channel === "l2Book") feed.book = "refused";
      else feed.mark = "refused";
    }
    announce(at, feed, before);
  };

  const check = (at: Link): void => {
    if (!at.heard) { drop(at, "silent"); return; }
    if (at.readingList) {
      // It had a whole period. Whatever it still answers is too late.
      at.abort.abort();
      missList(at);
      if (link !== at) return;
    }
    timer = setTimeout(() => { check(at); }, CHECK_MS);
    at.heard = false;
    at.checks += 1;
    send(at, { method: "ping" });
    if (link !== at) return;
    if (at.listFailed || at.checks % LIST_CHECKS === 0) void readList(at);
    let silent = false;
    for (const feed of at.feeds) {
      if (!feed.subscribed) continue;
      const { late } = feed;
      // A market without trades is quiet. One without a mark or a book has lost its subscription.
      feed.late = typeof feed.trades === "object" ? STREAMS.filter((stream) => stream !== "trades") : STREAMS;
      if (late.length === 0) continue;
      silent = true;
      ask(at, "unsubscribe", feed.coin, late);
      ask(at, "subscribe", feed.coin, late);
    }
    if (silent && link === at) notify();
  };

  const open = (): void => {
    const at: Link = {
      abort: new AbortController(), socket: undefined, feeds: coins.map(newFeed), openedAtMs: undefined, heardAtMs: 0,
      venueAtMs: undefined, heard: false, checks: 0, list: undefined, readingList: false, listFailed: false,
      acknowledged: undefined, handled: Promise.resolve(),
    };
    link = at;
    status = { kind: "connecting" };
    timer = setTimeout(() => { check(at); }, CHECK_MS);
    try {
      const socket = at.socket = connect();
      if (link !== at) { socket.close(); return; }    // the caller closed the client in there
      socket.addEventListener("open", () => {
        if (link !== at) return;
        at.heard = true;
        at.openedAtMs = nowMs();
        arrange(at);
        if (link === at) notify();
      });
      socket.addEventListener("message", ({ data }) => {
        if (link !== at) return;
        at.heard = true;
        at.heardAtMs = nowMs();
        // One after the other, because the polling client checks asynchronously and the order matters.
        at.handled = at.handled.then(() => take(at, data));
      });
      socket.addEventListener("close", () => { drop(at, "closed"); });
      socket.addEventListener("error", () => { drop(at, "closed"); });
    } catch { drop(at, "closed"); }
    if (link === at) void readList(at);               // after the socket, which a failure here must close
    if (link === at) notify();
  };
  timer = setTimeout(open, 0);

  /** The data of a coin, or why there is none. */
  const look = <T>(coin: string, pick: (feed: Feed, at: Link) => T | "refused" | undefined): T | HyperliquidLiveGap => {
    const gap = (reason: HyperliquidLiveGap["reason"]): HyperliquidLiveGap => ({ state: "unknown", network, coin, reason });
    if (!coins.includes(coin)) return gap("not-followed");
    const feed = link?.feeds.find((one) => one.coin === coin);
    if (link === undefined || feed === undefined || feed.market === undefined) return gap("no-snapshot");
    if (feed.market === null) return gap("not-listed");
    if (feed.market.delisted) return gap("delisted");
    const data = pick(feed, link);
    return data === undefined ? gap("no-snapshot") : data === "refused" ? gap("refused") : data;
  };
  /** Why a mark or a list of trades cannot be shown: its own age, or that of the connection. */
  const doubt = (at: Link, receivedAtMs: number): ReturnType<typeof lag> => {
    const behind = lag(at);
    return behind === "no-snapshot" ? behind : timeProblem(receivedAtMs) ?? behind;
  };
  return {
    follow(next) {
      const wanted = toCoins(next);
      if (status.kind === "closed" || (wanted.length === coins.length && wanted.every((coin, at) => coin === coins[at]))) return;
      coins = wanted;
      const at = link;
      if (at !== undefined) {
        const { feeds } = at;
        at.feeds = wanted.map((coin) => feeds.find((feed) => feed.coin === coin) ?? newFeed(coin));
        for (const feed of feeds) if (feed.subscribed && !wanted.includes(feed.coin)) ask(at, "unsubscribe", feed.coin);
        arrange(at);
        if (link !== at) return;                      // the connection broke, which was reported
      }
      notify();
    },
    mark(coin) {
      return look<HyperliquidLiveMark>(coin, ({ mark }, at) => {
        if (typeof mark !== "object") return mark;
        const { receivedAtMs } = mark, reason = doubt(at, receivedAtMs);
        if (reason === "no-snapshot") return undefined;
        return reason === undefined ? mark : { state: "unknown", network, coin, reason, receivedAtMs };
      });
    },
    book(coin) {
      const book = look(coin, (feed) => feed.book);
      if (book.state !== "observed") return book;
      const { venueTimeMs } = book, reason = timeProblem(venueTimeMs);
      return reason === undefined ? book : { state: "unknown", network, coin, reason, venueTimeMs };
    },
    trades(coin) {
      return look<HyperliquidLiveTrades>(coin, ({ trades }, at) => {
        if (typeof trades !== "object") return trades;
        const { heardAtMs: receivedAtMs } = at, reason = doubt(at, receivedAtMs);
        if (reason === "no-snapshot") return undefined;
        return reason === undefined ? { state: "observed", network, coin, trades, receivedAtMs }
          : { state: "unknown", network, coin, reason, receivedAtMs };
      });
    },
    status() {
      // Without a subscription there is nothing that could run behind.
      if (status.kind !== "live" || link?.feeds.some(({ subscribed }) => subscribed) !== true) return status;
      const reason = timeProblem(link.venueAtMs ?? link.openedAtMs ?? Number.NaN);
      return reason === undefined ? status : { kind: "not-current", reason };
    },
    close() {
      if (status.kind === "closed") return;
      status = { kind: "closed" };
      if (link !== undefined) release(link);
      clearTimeout(timer);
      notify();
    },
  };
}
