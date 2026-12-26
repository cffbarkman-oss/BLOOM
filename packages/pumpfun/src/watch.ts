import { LogsSubscriber, programDataLines, type WebSocketLike } from "@bark/solana";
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
  onReconnect?: (attempt: number) => void;
  /** Also watch the router program. Default false. */
  includeRouter?: boolean;
}

/** Silence before a notice. It doubles whenever a log follows a notice, up to the longest. */
const SILENT_MS = 15_000, LONGEST_SILENT_MS = 240_000;

/**
 * Says once per silence that a program's logs stopped. A websocket can go silent
 * without closing, and from this side that looks the same as a quiet program,
 * so the notice names both. "Down" also covers a refused connection or a
 * rejected subscription, whose own error came first. It only watches: it never touches the connection.
 */
class SilenceNotice {
  private limitMs = SILENT_MS;
  private noticed = false;
  /** A # field: a Timeout is circular, and JSON.stringify(watcher) must keep working. */
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly program: string, private readonly onError?: (error: Error) => void) {}

  start(): void {
    this.limitMs = SILENT_MS;
    this.wait();
  }

  stop(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** A log arrived. */
  heard(): void {
    if (this.noticed) this.limitMs = Math.min(this.limitMs * 2, LONGEST_SILENT_MS);
    this.wait();
  }

  private wait(): void {
    this.stop();
    this.noticed = false;
    this.#timer = setTimeout(() => {
      this.noticed = true;
      try {
        this.onError?.(new Error("no logs of program " + this.program + " for " + this.limitMs / 1000 +
          " s: the program may be quiet or the feed may be down; logs may be missing"));
      } catch {
        // The error callback itself failed; there is nowhere left to report it.
      }
    }, this.limitMs);
    this.#timer.unref?.();   // the socket keeps the process alive, not this notice
  }
}

export class PumpLaunchWatcher {
  private readonly subscribers: LogsSubscriber[] = [];
  private readonly notices: SilenceNotice[] = [];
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
      const notice = new SilenceNotice(program, options.onError);
      this.notices.push(notice);
      this.subscribers.push(
        new LogsSubscriber([program], {
          url: options.url,
          ...(options.socketFactory === undefined ? {} : { socketFactory: options.socketFactory }),
          ...(options.onError === undefined ? {} : { onError: options.onError }),
          ...(options.onReconnect === undefined ? {} : { onReconnect: options.onReconnect }),
          onLogs: (notification) => {
            notice.heard();
            this.handle(
              notification.signature,
              notification.logs,
              notification.err,
              notification.slot,
            );
          },
        }),
      );
    }
  }

  connect(): void {
    for (const subscriber of this.subscribers) {
      subscriber.connect();
    }
    for (const notice of this.notices) {
      notice.start();
    }
  }

  close(): void {
    for (const subscriber of this.subscribers) {
      subscriber.close();
    }
    for (const notice of this.notices) {
      notice.stop();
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
