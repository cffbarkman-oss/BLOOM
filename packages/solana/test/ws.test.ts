import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { LogsSubscriber, type WebSocketLike } from "../src/ws.js";

class FakeSocket implements WebSocketLike {
  public readonly sent: string[] = [];
  public closed = false;
  public onopen: ((event: unknown) => void) | null = null;
  public onmessage: ((event: { data: unknown }) => void) | null = null;
  public onerror: ((event: unknown) => void) | null = null;
  public onclose: ((event: unknown) => void) | null = null;

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
  }

  open(): void {
    this.onopen?.({});
  }

  emit(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }

  drop(): void {
    this.onclose?.({});
  }

  fail(): void {
    this.onerror?.({});
  }

  receive(data: unknown): void {
    this.onmessage?.({ data });
  }
}

function logsFrame(value: unknown, context: unknown = { slot: 9 }): unknown {
  return { jsonrpc: "2.0", method: "logsNotification", params: { result: { context, value }, subscription: 42 } };
}

test("subscribes to the requested accounts on open", async (t) => {
  const socket = new FakeSocket();
  const subscriber = new LogsSubscriber(["program-a"], {
    url: "wss://example.invalid",
    socketFactory: () => socket,
  });
  subscriber.connect();
  socket.open();

  assert.equal(socket.sent.length, 1);
  const frame = JSON.parse(socket.sent[0] as string) as {
    method: string;
    params: [{ mentions: string[] }, { commitment: string }];
  };
  assert.equal(frame.method, "logsSubscribe");
  assert.deepEqual(frame.params[0].mentions, ["program-a"]);

  await t.test("CLAUDE-decoders-016: a keyed endpoint never leaves the subscriber", () => {
    const marker = "synthetic-ws-marker";
    const keyed = "wss://synthetic-user:" + marker + "@example.invalid:8900/v1/" + marker + "?api-key=" + marker;
    const urls: string[] = [];
    const errors: Error[] = [];
    const keyedSocket = new FakeSocket();
    const keyedSubscriber = new LogsSubscriber(["program-a"], {
      url: keyed,
      socketFactory: (url) => {
        urls.push(url);
        return keyedSocket;
      },
      onError: (error) => errors.push(error),
    });
    keyedSubscriber.connect();
    assert.deepEqual(urls, [keyed], "the socket still connects to the full endpoint");
    keyedSocket.fail();
    // Before: "websocket error from " followed by the whole keyed endpoint.
    assert.deepEqual(errors.map((error) => error.message), ["websocket error (host=example.invalid:8900)"]);
    assert.ok(!errors.some((error) => String(error.stack).includes(marker)));
    assert.ok(!JSON.stringify(keyedSubscriber).includes(marker));
    assert.ok(!inspect(keyedSubscriber, { depth: Infinity, showHidden: true }).includes(marker));

    const unparsed = new FakeSocket();
    const unparsedErrors: string[] = [];
    new LogsSubscriber(["program-a"], {
      url: "not a url " + marker,
      socketFactory: () => unparsed,
      onError: (error) => unparsedErrors.push(error.message),
    }).connect();
    unparsed.fail();
    assert.deepEqual(unparsedErrors, ["websocket error (host=unknown)"]);
  });

  await t.test("secrets-03: a socket constructor that names the endpoint cannot leak it", () => {
    const marker = "synthetic-ws-ctor-marker";
    const keyed = "wss://synthetic-user:" + marker + "@example.invalid:8900/v1/" + marker + "?api-key=" + marker;
    const urls: string[] = [];
    const errors: Error[] = [];
    const refused = new LogsSubscriber(["program-a"], {
      url: keyed,
      // Like the `ws` package or a browser: the refusal names the URL it was given.
      socketFactory: (url) => {
        urls.push(url);
        throw new SyntaxError("Invalid URL: " + url);
      },
      onError: (error) => errors.push(error),
    });
    assert.throws(() => refused.connect(), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, "websocket could not be opened (host=example.invalid:8900)");
      assert.equal(error.cause, undefined);
      assert.ok(!inspect(error, { depth: Infinity, showHidden: true }).includes(marker));
      return true;
    });
    assert.deepEqual(urls, [keyed], "the socket is still asked for the full endpoint");
    assert.deepEqual(errors, [], "a refused socket is thrown, as before, not reported");
    assert.equal(refused.isSubscribed, false);
  });
});

test("emits notifications with signature, logs, error and slot", async (t) => {
  const socket = new FakeSocket();
  const seen: Array<{ signature: string; slot: number | null; count: number }> = [];
  const subscriber = new LogsSubscriber(["program-a"], {
    url: "wss://example.invalid",
    socketFactory: () => socket,
    onLogs: (notification) => {
      seen.push({
        signature: notification.signature,
        slot: notification.slot,
        count: notification.logs.length,
      });
    },
  });
  subscriber.connect();
  socket.open();
  socket.emit({ id: 1, result: 42 });
  assert.equal(subscriber.isSubscribed, true);

  socket.emit({
    jsonrpc: "2.0",
    method: "logsNotification",
    params: {
      result: {
        context: { slot: 466_959_237 },
        value: { signature: "sig-1", logs: ["a", "b"], err: null },
      },
    },
  });

  assert.deepEqual(seen, [{ signature: "sig-1", slot: 466_959_237, count: 2 }]);

  await t.test("CLAUDE-decoders-015: malformed frames are dropped and counted; valid frames still arrive", () => {
    const frames = new FakeSocket();
    const delivered: string[] = [];
    const errors: string[] = [];
    const checked = new LogsSubscriber(["program-a"], {
      url: "wss://example.invalid",
      socketFactory: () => frames,
      onLogs: (notification) => delivered.push(notification.signature + "@" + String(notification.slot)),
      onError: (error) => errors.push(error.message),
    });
    checked.connect();
    frames.open();
    frames.emit({ id: 1, result: 42 });
    const malformed: unknown[] = [
      null, [], "text", 7, {},
      { id: 1, result: -1 }, { id: 1, result: 1.5 }, { id: 1, result: "43" }, { result: 43 }, { id: 1, error: null },
      { method: "accountNotification", params: { result: {} } },
      logsFrame(null),
      logsFrame({ logs: [], err: null }),
      logsFrame({ signature: "", logs: [], err: null }),
      logsFrame({ signature: "sig-x", logs: [] }),
      logsFrame({ signature: "sig-x", logs: null, err: null }),
      logsFrame({ signature: "sig-x", logs: ["ok", 3], err: null }),
      logsFrame({ signature: "sig-x", logs: [], err: null }, { slot: "9" }),
      logsFrame({ signature: "sig-x", logs: [], err: null }, null),
    ];
    // Before: a null frame threw "Cannot read properties of null (reading 'id')" out of onmessage.
    for (const frame of malformed) {
      assert.doesNotThrow(() => frames.emit(frame));
    }
    assert.doesNotThrow(() => frames.receive("{not json"));
    frames.emit({ id: 2, result: true });
    frames.emit(logsFrame({ signature: "sig-2", logs: ["a"], err: null }));
    frames.emit({ method: "logsNotification", params: { result: { value: { signature: "sig-3", logs: [], err: { InstructionError: [0, "x"] } } } } });

    assert.equal(checked.isSubscribed, true, "a malformed acknowledgement does not replace the subscription id");
    assert.deepEqual(delivered, ["sig-2@9", "sig-3@null"]);
    assert.deepEqual(errors, Array.from({ length: malformed.length + 1 },
      (_, index) => "malformed websocket frame dropped (" + (index + 1) + " on this connection)"));
    checked.close();
  });
});

test("surfaces subscription errors instead of hanging", async (t) => {
  const socket = new FakeSocket();
  const errors: string[] = [];
  const subscriber = new LogsSubscriber(["program-a"], {
    url: "wss://example.invalid",
    socketFactory: () => socket,
    onError: (error) => errors.push(error.message),
  });
  subscriber.connect();
  socket.open();
  socket.emit({ id: 1, error: { message: "too many subscriptions" } });

  assert.deepEqual(errors, ["too many subscriptions"]);
  assert.equal(subscriber.isSubscribed, false);

  await t.test("CLAUDE-decoders-015: callback exceptions are reported and cannot break the receive loop", () => {
    const sockets: FakeSocket[] = [];
    const reported: Error[] = [];
    let delivered = 0;
    const guarded = new LogsSubscriber(["program-a"], {
      url: "wss://example.invalid",
      socketFactory: () => {
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket;
      },
      onLogs: () => {
        delivered += 1;
        throw new Error("synthetic subscriber failure");
      },
      onReconnect: () => {
        throw new Error("synthetic reconnect failure");
      },
      onError: (error) => {
        reported.push(error);
        throw new Error("synthetic error callback failure");
      },
    });
    guarded.connect();
    const socket = sockets[0]!;
    socket.open();
    socket.emit({ id: 1, result: 42 });
    const notification = logsFrame({ signature: "sig-1", logs: [], err: null });
    // Before: the subscriber's exception escaped onmessage ("synthetic subscriber failure").
    assert.doesNotThrow(() => socket.emit(notification));
    assert.doesNotThrow(() => socket.emit(notification));
    assert.equal(delivered, 2, "the frame after a throwing callback is still delivered");
    assert.doesNotThrow(() => socket.emit({ id: 1, error: {} }));
    assert.doesNotThrow(() => socket.drop());
    guarded.close();
    assert.deepEqual(reported.map((error) => error.message),
      ["onLogs callback failed", "onLogs callback failed", "subscription failed", "onReconnect callback failed"]);
    assert.equal((reported[0]!.cause as Error).message, "synthetic subscriber failure");
    assert.equal((reported[3]!.cause as Error).message, "synthetic reconnect failure");
  });
});

test("unsubscribes before closing", () => {
  const socket = new FakeSocket();
  const subscriber = new LogsSubscriber(["program-a"], {
    url: "wss://example.invalid",
    socketFactory: () => socket,
  });
  subscriber.connect();
  socket.open();
  socket.emit({ id: 1, result: 7 });
  subscriber.close();

  const frames = socket.sent.map((frame) => JSON.parse(frame) as { method: string; params?: unknown[] });
  assert.equal(frames[0]?.method, "logsSubscribe");
  assert.equal(frames[1]?.method, "logsUnsubscribe");
  assert.deepEqual(frames[1]?.params, [7]);
  assert.equal(socket.closed, true);
});

test("rejects an empty mention list", () => {
  assert.throws(
    () => new LogsSubscriber([], { url: "wss://example.invalid", socketFactory: () => new FakeSocket() }),
    /at least one account/,
  );
});

test("AUD-071: subscription reporting follows the requested lifecycle", () => {
  type Step = readonly [action: "connect" | "open" | "subscribe-ack" | "unsubscribe" | "unsubscribe-ack" | "close", subscribed: boolean, sent: number];
  const scenarios: readonly (readonly Step[])[] = [
    [
      ["connect", false, 0], ["open", false, 1], ["subscribe-ack", true, 1],
      ["unsubscribe", false, 2], ["unsubscribe-ack", false, 2], ["unsubscribe", false, 2],
    ],
    [
      ["connect", false, 0], ["open", false, 1], ["unsubscribe", false, 1],
      ["subscribe-ack", false, 1], ["unsubscribe", false, 1],
    ],
    [
      ["connect", false, 0], ["open", false, 1], ["subscribe-ack", true, 1],
      ["close", false, 2], ["unsubscribe-ack", false, 2],
    ],
    [
      ["connect", false, 0], ["unsubscribe", false, 0], ["open", false, 0],
    ],
    [
      ["connect", false, 0], ["open", false, 1], ["subscribe-ack", true, 1],
    ],
  ];
  for (const steps of scenarios) {
    const socket = new FakeSocket();
    const subscriber = new LogsSubscriber(["program-a"], {
      url: "wss://example.invalid",
      socketFactory: () => socket,
    });
    for (const [action, subscribed, sent] of steps) {
      switch (action) {
        case "connect": subscriber.connect(); break;
        case "open": socket.open(); break;
        case "subscribe-ack": socket.emit({ id: 1, result: 42 }); break;
        case "unsubscribe": subscriber.unsubscribe(); break;
        case "unsubscribe-ack": socket.emit({ id: 2, result: true }); break;
        case "close": subscriber.close(); break;
      }
      assert.equal(subscriber.isSubscribed, subscribed, action);
      assert.equal(socket.sent.length, sent, action);
    }
  }
});

test("AUD-071: reconnect scheduling follows active subscription intent", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sockets: FakeSocket[] = [];
  const attempts: number[] = [];
  const subscriber = new LogsSubscriber(["program-a"], {
    url: "wss://example.invalid",
    socketFactory: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
    reconnectBaseMs: 10,
    onReconnect: (attempt) => attempts.push(attempt),
  });
  subscriber.connect();
  sockets[0]!.open();
  sockets[0]!.drop();
  t.mock.timers.tick(10);
  assert.equal(sockets.length, 2);
  sockets[1]!.open();
  assert.equal(JSON.parse(sockets[1]!.sent[0]!).method, "logsSubscribe");
  sockets[1]!.drop();
  subscriber.unsubscribe();
  t.mock.timers.tick(100);
  assert.equal(sockets.length, 2, "canceling intent also cancels a scheduled reconnect");
  assert.equal(subscriber.isSubscribed, false);
  assert.deepEqual(attempts, [1, 2]);
  subscriber.connect();
  sockets[2]!.open();
  subscriber.unsubscribe();
  sockets[2]!.drop();
  t.mock.timers.tick(100);
  assert.equal(sockets.length, 3, "an inactive subscription does not start another reconnect");
  assert.deepEqual(attempts, [1, 2]);
  subscriber.close();

  await t.test("CLAUDE-decoders-015: an acknowledgement restarts the backoff; a reconnect retires the old socket", () => {
    const fresh: FakeSocket[] = [];
    const tries: number[] = [];
    const delivered: string[] = [];
    const retrying = new LogsSubscriber(["program-a"], {
      url: "wss://example.invalid",
      socketFactory: () => {
        const socket = new FakeSocket();
        fresh.push(socket);
        return socket;
      },
      reconnectBaseMs: 10,
      onReconnect: (attempt) => tries.push(attempt),
      onLogs: (notification) => delivered.push(notification.signature),
    });
    retrying.connect();
    // Before: attempts 1, 2, 3 (10, 20, 40 ms) although every connection subscribed.
    for (let cycle = 0; cycle < 3; cycle += 1) {
      fresh[cycle]!.open();
      fresh[cycle]!.emit({ id: cycle + 1, result: 40 + cycle });
      fresh[cycle]!.drop();
      t.mock.timers.tick(10);
      assert.equal(fresh.length, cycle + 2, "the base delay is enough after an acknowledged subscription");
    }
    fresh[3]!.open();
    fresh[3]!.drop();
    t.mock.timers.tick(10);
    assert.equal(fresh.length, 4, "without an acknowledgement the backoff still grows");
    t.mock.timers.tick(10);
    assert.equal(fresh.length, 5);
    assert.deepEqual(tries, [1, 1, 1, 2]);
    assert.ok(fresh.slice(0, 4).every((socket) => socket.closed && socket.onmessage === null));

    const previous = fresh[4]!;
    previous.open();
    previous.emit({ id: 5, result: 50 });
    // Before: a second connect() left the first socket open and attached.
    retrying.connect();
    assert.equal(fresh.length, 6);
    assert.equal(previous.closed, true, "the previous socket is closed");
    assert.deepEqual([previous.onopen, previous.onmessage, previous.onerror, previous.onclose], [null, null, null, null]);
    previous.emit(logsFrame({ signature: "sig-retired", logs: [], err: null }));
    previous.drop();
    t.mock.timers.tick(1_000);
    assert.equal(fresh.length, 6, "a retired socket cannot schedule a reconnect");
    fresh[5]!.open();
    fresh[5]!.emit(logsFrame({ signature: "sig-current", logs: [], err: null }));
    assert.deepEqual(delivered, ["sig-current"]);
    assert.deepEqual(tries, [1, 1, 1, 2]);
    retrying.close();
    assert.equal(fresh[5]!.closed, true);
    assert.equal(fresh[5]!.onclose, null);
  });
});

test.todo("TODO(frontier: F16) AUD-071: correlate subscription acknowledgements with pending operation IDs and isolate retired sockets in protected message handling");
