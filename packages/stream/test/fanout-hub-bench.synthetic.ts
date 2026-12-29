/**
 * Throughput and latency of the fan-out hub, with synthetic events in one process. Not a test: nothing here judges
 * a time. It does check its own counts, so a hub that loses an event fails instead of reporting a fast number.
 *
 *   npm run build && node packages/stream/dist/test/fanout-hub-bench.synthetic.js [subscribers] [events]
 *
 * paced  One event per event-loop turn, every subscriber waiting in ready(). Lag is the time from the call of
 *        publish() until the last subscriber holds the event.
 * burst  Batches of maxQueueDepth events, each published back to back and then drained. One more subscriber never
 *        reads. The hub evicts it on the first event of the second batch, and the others lose nothing.
 *
 * The payload is a number and nothing is sent anywhere. So these are the costs of the hub on this host, and no
 * capacity promise for a server with sockets.
 */

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { summarizeStream, type ArrivalSample, type StreamBenchmark } from "../src/benchmark.js";
import { createFanoutHub, type FanoutHub, type FanoutSubscription } from "../src/fanout-hub.js";

export interface FanoutBenchOptions {
  subscribers: number;
  /** Events per phase. */
  events: number;
  maxQueueDepth: number;
  /** Milliseconds, never falling. */
  now: () => number;
}

export interface FanoutBenchReport {
  subscribers: number;
  maxQueueDepth: number;
  paced: StreamBenchmark & { deliveries: number };
  burst: {
    events: number;
    deliveries: number;
    evicted: number;
    /** Time inside publish(), draining left out. */
    publishMs: number;
    /** Publishing and draining. */
    totalMs: number;
    /** Null when the clock did not move. */
    deliveriesPerSecond: number | null;
  };
}

const TOPIC = "synthetic:bench";

function subscribe(hub: FanoutHub<number>): FanoutSubscription<number> {
  const result = hub.subscribe(TOPIC);
  if (result.status !== "subscribed") throw new Error("bench subscriber refused: " + result.reason);
  return result.subscription;
}

function expectCount(what: string, actual: number, expected: number): void {
  if (actual !== expected) throw new Error(what + ": expected " + expected + ", got " + actual);
}

const nextTurn = (): Promise<void> => new Promise((done) => { setImmediate(done); });

async function paced(options: FanoutBenchOptions): Promise<FanoutBenchReport["paced"]> {
  const { subscribers, events, maxQueueDepth, now } = options;
  const hub = createFanoutHub<number>({ maxSubscribers: subscribers, maxQueueDepth });
  const samples: ArrivalSample[] = [];
  let publishedAt = 0;
  let deliveries = 0;

  async function consume(subscription: FanoutSubscription<number>): Promise<void> {
    for (;;) {
      await subscription.ready();
      const read = subscription.take();
      if (read.status === "ended") return;
      if (read.status === "idle") continue;
      deliveries += read.events.length;
      if (deliveries % subscribers === 0) samples.push({ eventTimeMs: publishedAt, receivedAtMs: now() });
    }
  }

  const consumers = Array.from({ length: subscribers }, () => consume(subscribe(hub)));
  for (let event = 1; event <= events; event += 1) {
    await nextTurn();
    expectCount("paced deliveries", deliveries, (event - 1) * subscribers);
    publishedAt = now();
    hub.publish(TOPIC, event);
  }
  await nextTurn();
  hub.close();
  await Promise.all(consumers);
  expectCount("paced deliveries", deliveries, events * subscribers);
  return { ...summarizeStream(samples), deliveries };
}

function burst(options: FanoutBenchOptions): FanoutBenchReport["burst"] {
  const { subscribers, events, maxQueueDepth, now } = options;
  const hub = createFanoutHub<number>({ maxSubscribers: subscribers + 1, maxQueueDepth });
  const readers = Array.from({ length: subscribers }, () => subscribe(hub));
  subscribe(hub);
  let deliveries = 0;
  let publishMs = 0;
  const start = now();
  for (let sent = 0; sent < events;) {
    const batchStart = now();
    const batchEnd = Math.min(events, sent + maxQueueDepth);
    for (; sent < batchEnd; sent += 1) hub.publish(TOPIC, sent);
    publishMs += now() - batchStart;
    for (const reader of readers) {
      const read = reader.take();
      if (read.status === "events") deliveries += read.events.length;
    }
  }
  const totalMs = now() - start;
  const { evicted } = hub.counts();
  hub.close();
  expectCount("burst deliveries", deliveries, events * subscribers);
  expectCount("burst evictions", evicted, events > maxQueueDepth ? 1 : 0);
  return {
    events, deliveries, evicted, publishMs, totalMs,
    deliveriesPerSecond: totalMs > 0 ? (deliveries / totalMs) * 1_000 : null,
  };
}

export async function runFanoutBench(options: FanoutBenchOptions): Promise<FanoutBenchReport> {
  return {
    subscribers: options.subscribers,
    maxQueueDepth: options.maxQueueDepth,
    paced: await paced(options),
    burst: burst(options),
  };
}

function countArgument(name: string, text: string | undefined, fallback: number): number {
  if (text === undefined) return fallback;
  const value = /^[1-9][0-9]{0,6}$/.test(text) ? Number(text) : 0;
  if (value === 0) throw new RangeError(name + " must be a whole number from 1 to 9999999, got " + text);
  return value;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  const report = await runFanoutBench({
    subscribers: countArgument("subscribers", process.argv[2], 1_000),
    events: countArgument("events", process.argv[3], 5_000),
    maxQueueDepth: 256,
    now: () => performance.now(),
  });
  console.log(JSON.stringify(report, null, 2));
}
