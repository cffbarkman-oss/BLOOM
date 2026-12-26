import { LogsSubscriber, programDataLines, type LogsNotification, type LogsSubscriberOptions, type WebSocketLike } from "@bark/solana";
import { PUMP_PROGRAM_ID, PUMP_ROUTER_PROGRAM_ID } from "./programs.js";
import { decodePumpEvent } from "./events.js";
import { toCreate, type PumpCreate } from "./parse.js";

/**
 * Live launch watcher.
 *
 * Subscribes to pump program logs and yields a decoded create the moment one
 * lands. This is the cheapest credible discovery feed a terminal can run: no
 * indexer, no polling, no third-party API - one websocket and the decoders in
 * this package.
 *
 * Measured on mainnet: ~340 log notifications in 100 seconds produced a launch
 * in under a minute, which became the fixture this repo tests against.
 *
 * One subscription per program, deliberately. Public endpoints reject a
 * multi-address subscription outright ("Only 1 address supported"), and a
 * silently half-working feed is worse than two explicit ones.
 *
 * A subscription that mentions the pump program delivers the logs of the whole
 * transaction, and any program in it can print CreateEvent bytes. Only a data
 * line emitted while the pump program itself is the active invocation counts
 * as a launch. The router is a caller, not an emitter: watching it widens the
 * subscription, never the set of programs whose events are believed. This is
 * attribution within the delivered trace; it does not authenticate the RPC
 * endpoint that delivered it.
 */

const EVENT_PROGRAM = PUMP_PROGRAM_ID.toBase58();

export interface LaunchWatcherOptions {
  /**
   * Websocket endpoint, required: there is no default cluster (CLAUDE-decoders-013). The host picks
   * devnet or localnet, or mainnet only behind its own BARK_MAINNET_READ=1 opt-in (public read-only data).
   */
  url: string;
  socketFactory?: (url: string) => WebSocketLike;
  onLaunch: (launch: PumpCreate) => void;
  /** Stream errors, and once per silence: no log for 15 s or more, so logs may be missing. */
  onError?: (error: Error) => void;
  /** The first connection of a program closed. After a silence a second one may deliver, so launches can arrive out of slot order. */
  onReconnect?: (attempt: number) => void;
  /** Also watch the router program. Default false. */
  includeRouter?: boolean;
}

/** Silence before a second connection is tried. Each vain try doubles it, at most MAX_DOUBLINGS times. */
const SILENT_MS = 15_000, MAX_DOUBLINGS = 4;
/** While the first connection reconnects by itself: its longest pause between tries (30 s) comes on top. */
const RECONNECTING_MS = 45_000;

/**
 * A LogsSubscriber with a spare. A websocket can go silent without closing, and
 * from this side that looks the same as a quiet program. So nothing is sent to
 * the first connection, and it is never closed for being silent. After a
 * silence a second connection is opened next to it, and logs of both are
 * delivered. The spare goes away when the first connection delivers again, or
 * closes: its own reconnect must never compete with a spare.
 *
 * A log can therefore arrive on both: the consumer must ignore a signature it
 * has seen, as PumpLaunchWatcher does.
 */
class SparedSubscriber {
  private readonly first: LogsSubscriber;
  /** A closure, not the options: the endpoint may carry a credential (CLAUDE-decoders-016). */
  private readonly newSpare: () => LogsSubscriber;
  private readonly report: (error: Error) => void;
  private spare: LogsSubscriber | null = null;
  private spareDelivered = false;
  private running = false;
  /** The endpoint dropped the first connection when a spare opened: no more spares until connect(). */
  private oneOnly = false;
  /** The first connection closed and has not delivered a log since. */
  private reconnecting = false;
  /** Silent waits since the last log, and spares that were not needed. Both lengthen the wait. */
  private waits = 0;
  private needless = 0;
  /** A # field: a Timeout is circular, and JSON.stringify(watcher) must keep working. */
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(mentions: string[], options: LogsSubscriberOptions) {
    this.report = (error) => { try { options.onError?.(error); } catch { /* as in LogsSubscriber */ } };
    const deliver = (own: boolean) => (notification: LogsNotification): void => {
      this.heard(own);
      options.onLogs?.(notification);
    };
    this.first = new LogsSubscriber(mentions, {
      ...options,
      onLogs: deliver(true),
      onReconnect: (attempt) => {
        if (this.spare !== null && !this.spareDelivered) this.oneOnly = true;
        this.closeSpare();
        this.reconnecting = true;
        this.wait();
        options.onReconnect?.(attempt);
      },
    });
    this.newSpare = () => new LogsSubscriber(mentions, {
      ...options,
      onLogs: deliver(false),
      onError: (error) => this.report(new Error("second connection: " + error.message, { cause: error })),
      onReconnect: () => this.closeSpare(),   // one try each; the next silence opens another
    });
  }

  get isSubscribed(): boolean { return this.first.isSubscribed; }

  connect(): void {
    this.stop();
    this.oneOnly = false;
    this.reconnecting = false;
    this.waits = 0;
    this.needless = 0;
    this.first.connect();
    this.running = true;
    this.wait();
  }

  close(): void {
    this.stop();
    this.first.close();
  }

  private stop(): void {
    this.running = false;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.closeSpare();
  }

  private closeSpare(): void {
    const spare = this.spare;
    this.spare = null;
    spare?.close();
  }

  private heard(first: boolean): void {
    if (first) {
      if (this.waits > 0 || this.spare !== null) this.needless += 1;
      this.closeSpare();
      this.reconnecting = false;
    } else {
      this.spareDelivered = true;
    }
    this.waits = 0;
    this.wait();
  }

  private wait(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    if (!this.running) return;
    const ms = Math.max(this.reconnecting ? RECONNECTING_MS : 0,
      SILENT_MS * 2 ** Math.min(this.waits + this.needless, MAX_DOUBLINGS));
    this.#timer = setTimeout(() => this.silent(ms), ms);
    this.#timer.unref?.();
  }

  private silent(ms: number): void {
    this.waits += 1;
    this.wait();
    const news = this.waits === 1;
    if (!this.oneOnly) {
      this.closeSpare();
      this.spareDelivered = false;
      const spare = this.newSpare();
      this.spare = spare;
      try {
        spare.connect();
      } catch (error) {
        this.closeSpare();
        this.report(new Error("second connection could not be opened", { cause: error }));
      }
    }
    if (news) {   // last: the host may call connect() or close() from it
      this.report(new Error("no logs for " + ms / 1000 + " s: a quiet program or a silent websocket" +
        (this.oneOnly ? "" : ", trying a second connection") + "; logs may be missing"));
    }
  }
}

export class PumpLaunchWatcher {
  private readonly subscribers: SparedSubscriber[] = [];
  private readonly onLaunch: (launch: PumpCreate) => void;
  private readonly onError?: (error: Error) => void;
  private readonly seen = new Set<string>();

  constructor(options: LaunchWatcherOptions) {
    // No silent mainnet default: a watcher without an endpoint is refused before any socket exists.
    if (typeof options.url !== "string" || options.url.length === 0) {
      throw new Error("PumpLaunchWatcher needs an explicit websocket endpoint (url); there is no default");
    }
    this.onError = options.onError;
    this.onLaunch = options.onLaunch;

    const programs = [PUMP_PROGRAM_ID.toBase58()];
    if (options.includeRouter === true) {
      programs.push(PUMP_ROUTER_PROGRAM_ID.toBase58());
    }

    for (const program of programs) {
      this.subscribers.push(
        new SparedSubscriber([program], {
          url: options.url,
          ...(options.socketFactory === undefined ? {} : { socketFactory: options.socketFactory }),
          ...(options.onError === undefined ? {} : { onError: options.onError }),
          ...(options.onReconnect === undefined ? {} : { onReconnect: options.onReconnect }),
          onLogs: (notification) =>
            this.handle(
              notification.signature,
              notification.logs,
              notification.err,
              notification.slot,
            ),
        }),
      );
    }
  }

  connect(): void {
    for (const subscriber of this.subscribers) {
      subscriber.connect();
    }
  }

  close(): void {
    for (const subscriber of this.subscribers) {
      subscriber.close();
    }
  }

  get isSubscribed(): boolean {
    return this.subscribers.some((subscriber) => subscriber.isSubscribed);
  }

  /** Exposed for tests: process a log batch directly. */
  handle(
    signature: string,
    logs: string[],
    err: unknown = null,
    slot: number | null = null,
  ): PumpCreate | null {
    if (err !== null) {
      return null;
    }
    for (const line of programDataLines(logs)) {
      // Unattributed and foreign lines are not pump events, whatever their bytes say.
      if (line.programId !== EVENT_PROGRAM) {
        continue;
      }
      let decoded: ReturnType<typeof decodePumpEvent>;
      try {
        decoded = decodePumpEvent(Buffer.from(line.encoded, "base64"));
      } catch {
        this.onError?.(new Error("incomplete pump event"));
        continue;
      }
      if (decoded.kind !== "create") {
        continue;
      }
      if (this.seen.has(signature)) {
        return null;
      }
      this.seen.add(signature);
      const launch = toCreate(decoded.event, {
        signature,
        slot: slot ?? 0,
        blockTime: null,
      });
      this.onLaunch(launch);
      return launch;
    }
    return null;
  }
}
