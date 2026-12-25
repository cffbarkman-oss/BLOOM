/**
 * Minimal Solana websocket client.
 *
 * Only one subscription is implemented - logsSubscribe - because that is the one the
 * product needs: it is how you see a launch the moment it happens instead of
 * polling getSignaturesForAddress and discovering it a block late.
 *
 * Verified against wss://api.mainnet-beta.solana.com: a subscription on the
 * pump.fun program delivered ~340 notifications in 100 seconds and surfaced a
 * live token creation, which is now a committed fixture.
 *
 * Public endpoints accept exactly one mention address per subscription and
 * reject anything else with "Only 1 address supported". Watching two programs
 * means two subscriptions; the client is built to be instantiated per address.
 */

import { isReadRecord, safeEndpointHost } from "./read-transport-error.js";

/**
 * Longest silence before a connection counts as dead, as in the trade stream
 * client of packages/api-client: any frame proves life. A quiet program sends
 * none, so after PROBE_AFTER_MS of silence the subscriber asks for a sign of
 * life and the endpoint has the rest of the time to answer.
 */
const SILENT_MS = 15_000, PROBE_AFTER_MS = 10_000;

/** Id of every heartbeat request. The other ids count up from 1 and never reach it. */
const HEARTBEAT_ID = Number.MAX_SAFE_INTEGER;

export interface LogsNotification {
  signature: string;
  /** Raw program log lines, in order. */
  logs: string[];
  /** Null when the transaction succeeded. */
  err: unknown;
  /** Slot the notification was observed at, when the node reports it. */
  slot: number | null;
}

export interface LogsSubscriberOptions {
  url: string;
  /** Injected for tests; defaults to the global WebSocket. */
  socketFactory?: (url: string) => WebSocketLike;
  /** Reconnect backoff base in ms. Default 500. */
  reconnectBaseMs?: number;
  /** Reconnect backoff ceiling in ms. Default 30_000. */
  reconnectMaxMs?: number;
  /** An exception thrown here is reported through onError; later frames are still delivered. */
  onLogs?: (notification: LogsNotification) => void;
  /**
   * Socket errors (host only), subscription errors, dropped malformed frames,
   * a connection that went silent or whose silence cannot be detected, and
   * exceptions from the other callbacks. An exception thrown here is discarded.
   */
  onError?: (error: Error) => void;
  /** An exception thrown here is reported through onError; the reconnect still happens. */
  onReconnect?: (attempt: number) => void;
}

/** The subset of the WebSocket API this client relies on. */
export interface WebSocketLike {
  send(data: string): void;
  close(): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
}

/**
 * Subscribes to logs mentioning one or more accounts and re-emits them.
 *
 * Reconnection is deliberate: public websockets drop connections regularly, and
 * a discovery feed that silently stops receiving is worse than one that
 * reports the drop. onReconnect fires with the attempt number so the caller can
 * decide whether to resubscribe or alert. The attempt number, and with it the
 * backoff, starts again at 1 after a connection whose subscription was
 * acknowledged.
 *
 * A connection can also die without closing (a NAT timeout, a sleeping laptop,
 * a stalled provider). Silence alone does not show that, because the watched
 * program may simply be quiet. So a silent connection gets a heartbeat: one
 * `getHealth` request on the same socket. Any answer proves life, "method not
 * found" included. No answer means a reconnect, but only once this endpoint
 * has answered a heartbeat before. An endpoint that never did is reported
 * through onError and otherwise left alone: its silence stays undetected.
 */
export class LogsSubscriber {
  private readonly options: LogsSubscriberOptions;
  private socket: WebSocketLike | null = null;
  private nextId = 1;
  private subscriptionId: number | null = null;
  private wantsSubscription = false;
  private closed = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** A # field: a Timeout is circular, and JSON.stringify(subscriber) must keep working. */
  #livenessTimer: ReturnType<typeof setTimeout> | null = null;
  /** What this endpoint does with heartbeats. "refused" sends no more until connect(). */
  private heartbeat: "untested" | "answered" | "refused" = "untested";
  private readonly mentions: string[];

  constructor(mentions: string[], options: LogsSubscriberOptions) {
    if (mentions.length === 0) {
      throw new Error("LogsSubscriber requires at least one account to mention");
    }
    this.mentions = mentions;
    const endpoint = options.url;
    const factory =
      options.socketFactory ??
      ((url: string) => new WebSocket(url) as unknown as WebSocketLike);
    // CLAUDE-decoders-016: the endpoint may carry a credential (`?api-key=`).
    // `options.url` keeps only its host, for socket errors. The full endpoint
    // lives only in the closure below, so no field, serialization
    // (JSON.stringify, util.inspect) or error message can reveal it. It gets
    // no field of its own because this file's instance fields are
    // fingerprinted by the reviewed privacy data map.
    this.options = {
      ...options,
      url: safeEndpointHost(endpoint.replace(/^ws(s?):/iu, "http$1:")) ?? "unknown",
      socketFactory: () => factory(endpoint),
    };
  }

  get isSubscribed(): boolean {
    // TODO(frontier: F16) AUD-071: protected message handling must still
    // correlate acknowledgements with pending requests and socket identity.
    // Local cancellation cannot be reversed by a late acknowledgement.
    return this.wantsSubscription && this.subscriptionId !== null &&
      Number.isSafeInteger(this.subscriptionId) && this.subscriptionId >= 0;
  }

  connect(): void {
    this.cancelReconnect();
    this.closed = false;
    this.wantsSubscription = true;
    this.subscriptionId = null;
    this.heartbeat = "untested";
    this.open(0);
  }

  private open(attempt: number): void {
    if (this.closed) {
      return;
    }
    // CLAUDE-decoders-015 (c): a reconnect or a repeated connect() first
    // detaches and closes the previous socket, so it can neither deliver
    // frames nor schedule another reconnect.
    this.retireSocket();
    // The constructor always installs the endpoint-bound factory; it ignores
    // its argument, and `url` holds only the host.
    const factory = this.options.socketFactory;
    if (factory === undefined) {
      throw new Error("LogsSubscriber has no socket factory");
    }
    let socket: WebSocketLike;
    try {
      socket = factory(this.options.url);
    } catch {
      // secrets-03: a socket constructor may name the endpoint it refused
      // (the `ws` package and browsers do, credentials and query included).
      // It is still thrown, with the host only and no cause.
      throw new Error("websocket could not be opened (host=" + this.options.url + ")");
    }
    this.socket = socket;
    // CLAUDE-decoders-015 (b): an acknowledged subscription proves the
    // endpoint works, so the next reconnect starts the backoff again.
    let nextAttempt = attempt + 1;
    // CLAUDE-decoders-015 (a): frames dropped on this connection for their shape.
    let dropped = 0;

    // Liveness of this connection. The wait restarts with every frame.
    let heard = false;       // a frame has arrived, so the first heartbeat is due
    let probed = false;      // the first heartbeat has gone out
    let awaiting = false;    // a heartbeat has had no answer yet
    let unwatched = false;   // this endpoint ignored a heartbeat and has never answered one
    const wait = (ms: number, then: () => void): void => {
      this.cancelLiveness();
      if (!this.wantsSubscription) {
        return;
      }
      this.#livenessTimer = setTimeout(then, ms);
      this.#livenessTimer.unref?.();   // the socket keeps the process alive, not this check
    };
    const silent = (): void => {
      this.retireSocket();
      this.subscriptionId = null;
      this.scheduleReconnect(nextAttempt);
      this.report(new Error("websocket went silent, reconnecting; logs may be missing (host=" + this.options.url + ")"));
    };
    const probe = (): void => {
      probed = true;
      awaiting = true;
      try {
        socket.send(JSON.stringify({ jsonrpc: "2.0", id: HEARTBEAT_ID, method: "getHealth" }));
      } catch {
        // A heartbeat that could not be sent is one without an answer.
      }
      wait(SILENT_MS - PROBE_AFTER_MS, () => {
        if (this.heartbeat === "answered") {
          silent();
        } else {
          unwatched = true;
          this.report(new Error("endpoint does not answer heartbeats; a silent websocket cannot be detected (host=" + this.options.url + ")"));
        }
      });
    };
    const alive = (answered: boolean): void => {
      if (answered) {
        this.heartbeat = "answered";
        awaiting = false;
        unwatched = false;
      }
      if (!heard) {
        heard = true;
        this.cancelLiveness();
        // The first heartbeat goes out at once, to learn whether this endpoint answers them.
        if (this.heartbeat !== "refused") wait(0, probe);
      } else if (probed && !unwatched) {
        wait(PROBE_AFTER_MS, probe);
      }
    };
    // The handshake, and then the subscription, are owed an answer whatever the program does.
    wait(SILENT_MS, silent);

    socket.onopen = () => {
      wait(SILENT_MS, silent);
      this.subscribe();
    };

    socket.onmessage = (event) => {
      const outcome = this.handleMessage(event.data);
      if (this.socket === socket) {   // unless a callback closed or replaced it
        alive(outcome === "heartbeat");
      }
      if (outcome === "acknowledged") {
        nextAttempt = 1;
      } else if (outcome === "dropped") {
        dropped += 1;
        this.report(new Error("malformed websocket frame dropped (" + dropped + " on this connection)"));
      }
    };

    socket.onerror = () => {
      // CLAUDE-decoders-016: the host only, never the path, query or credentials.
      this.report(new Error("websocket error (host=" + this.options.url + ")"));
    };

    socket.onclose = () => {
      if (this.closed) {
        return;
      }
      this.subscriptionId = null;
      this.cancelLiveness();
      if (awaiting && this.heartbeat === "untested") {
        // The endpoint may close on a request it does not know. Never risk that twice.
        this.heartbeat = "refused";
        this.report(new Error("connection closed on a heartbeat, no more are sent; a silent websocket cannot be detected (host=" + this.options.url + ")"));
      }
      this.scheduleReconnect(nextAttempt);
    };
  }

  private scheduleReconnect(attempt: number): void {
    if (this.closed || !this.wantsSubscription || this.reconnectTimer !== null) {
      return;
    }
    const base = this.options.reconnectBaseMs ?? 500;
    const max = this.options.reconnectMaxMs ?? 30_000;
    const delay = Math.min(base * 2 ** (attempt - 1), max);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closed && this.wantsSubscription) {
        this.open(attempt);
      }
    }, delay);
    try {
      this.options.onReconnect?.(attempt);
    } catch (error) {
      this.report(new Error("onReconnect callback failed", { cause: error }));
    }
  }

  private cancelReconnect(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private cancelLiveness(): void {
    if (this.#livenessTimer !== null) {
      clearTimeout(this.#livenessTimer);
      this.#livenessTimer = null;
    }
  }

  /** Detaches every listener of the current socket, then closes it. */
  private retireSocket(): void {
    this.cancelLiveness();
    const socket = this.socket;
    if (socket === null) {
      return;
    }
    this.socket = null;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    socket.close();
  }

  /** Hands an error to onError. An onError that throws cannot break the receive loop. */
  private report(error: Error): void {
    try {
      this.options.onError?.(error);
    } catch {
      // The error callback itself failed; there is nowhere left to report it.
    }
  }

  private subscribe(): void {
    if (this.closed || !this.wantsSubscription) {
      return;
    }
    this.subscriptionId = null;
    const id = this.nextId;
    this.nextId += 1;
    this.socket?.send(
      JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "logsSubscribe",
        params: [{ mentions: this.mentions }, { commitment: "confirmed" }],
      }),
    );
  }

  /**
   * Checks one frame's shape, then dispatches it. Every field is checked
   * before use: a null, array or mistyped frame from an untrusted endpoint is
   * dropped (and counted by the caller), never dereferenced
   * (CLAUDE-decoders-015 (a)).
   */
  private handleMessage(raw: unknown): "acknowledged" | "heartbeat" | "handled" | "dropped" {
    let message: unknown;
    try {
      message = JSON.parse(typeof raw === "string" ? raw : String(raw));
    } catch {
      return "dropped";
    }
    if (!isReadRecord(message)) {
      return "dropped";
    }

    if (message.method === undefined) {
      // A reply to one of this client's requests.
      if (message.id === HEARTBEAT_ID) {
        return "heartbeat";   // a result or an error: either way the endpoint is there
      }
      const failure = message.error;
      if (failure !== undefined) {
        if (!isReadRecord(failure)) {
          return "dropped";
        }
        const text = failure.message;
        this.report(new Error(typeof text === "string" && text !== "" ? text : "subscription failed"));
        return "handled";
      }
      if (!Number.isSafeInteger(message.id)) {
        return "dropped";
      }
      const reply = message.result;
      if (typeof reply === "number" && Number.isSafeInteger(reply) && reply >= 0) {
        this.subscriptionId = reply;
        return "acknowledged";
      }
      // logsUnsubscribe answers with a boolean; no other reply is valid.
      return typeof reply === "boolean" ? "handled" : "dropped";
    }

    if (message.method !== "logsNotification" || !isReadRecord(message.params)) {
      return "dropped";
    }
    const payload = message.params.result;
    if (!isReadRecord(payload) || !isReadRecord(payload.value)) {
      return "dropped";
    }
    const value = payload.value;
    const signature = value.signature;
    const lines = value.logs;
    if (typeof signature !== "string" || signature === "" || !("err" in value) ||
      !Array.isArray(lines) || !lines.every((line) => typeof line === "string")) {
      return "dropped";
    }
    // The slot is optional; when the node reports it, it must be a slot number.
    const context = payload.context;
    if (context !== undefined && !isReadRecord(context)) {
      return "dropped";
    }
    const slot = context?.slot ?? null;
    if (slot !== null && !(typeof slot === "number" && Number.isSafeInteger(slot) && slot >= 0)) {
      return "dropped";
    }

    try {
      this.options.onLogs?.({ signature, logs: lines, err: value.err, slot });
    } catch (error) {
      // CLAUDE-decoders-015: a subscriber's exception is reported and cannot
      // break the receive loop.
      this.report(new Error("onLogs callback failed", { cause: error }));
    }
    return "handled";
  }

  unsubscribe(): void {
    const subscriptionId = this.isSubscribed ? this.subscriptionId : null;
    this.wantsSubscription = false;
    this.cancelReconnect();
    this.cancelLiveness();
    this.subscriptionId = null;
    if (subscriptionId !== null && this.socket !== null) {
      const id = this.nextId;
      this.nextId += 1;
      this.socket.send(
        JSON.stringify({
          jsonrpc: "2.0",
          id,
          method: "logsUnsubscribe",
          params: [subscriptionId],
        }),
      );
    }
  }

  close(): void {
    this.closed = true;
    this.unsubscribe();
    this.retireSocket();
  }
}
