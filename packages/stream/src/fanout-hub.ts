/**
 * Bounded in-process fan-out for live updates: one publisher side, many subscribers, one queue each.
 *
 * Publishing never waits and never runs subscriber code. publish() appends the event to the queue of every
 * subscriber of the topic and resolves the ready() promise of those that were waiting, so their code runs only
 * after publish() has returned. A consumer that throws or stalls cannot reach the publisher or a neighbour.
 *
 *   void subscription.ended.then(() => socket.destroy());      // reaches a consumer that is stuck in send()
 *   for (;;) {
 *     await subscription.ready();
 *     const read = subscription.take(1);
 *     if (read.status === "ended") break;            // "overflow": reload a snapshot, then subscribe again
 *     if (read.status === "events") await send(read.events);   // waits for the socket to drain
 *   }
 *
 * Bounds. There are at most maxSubscribers subscribers, and at most maxQueueDepth events wait for any one of them. A
 * subscriber above the first bound is refused; nobody is displaced to make room. A subscriber whose queue is full
 * when the next event arrives is evicted: skipping one event would leave it with a wrong picture that looks
 * complete, so its queue is dropped, `ended` resolves with "overflow" and every later take() reports the same. A
 * topic exists only while it has a subscriber, so topics need no bound of their own. The bounds count events, not
 * bytes: the publisher bounds the payload size. There is no clock here, so a stalled subscriber on a silent topic
 * stays.
 *
 * Order and sequence ids. All subscribers of a topic receive its events in publish order. Within one subscription
 * the ids rise by exactly 1, starting at afterSeq + 1. Ids of one topic never repeat or fall for the life of the
 * hub. Nothing is remembered about a topic without subscribers; its next life starts above every id the hub has
 * used, with one id left out. So a consumer that comes back compares the last id it saw (or its old afterSeq) with
 * the new afterSeq. Equal means it missed nothing; anything else means it must reload. Ids of two topics may be
 * equal. Ids say nothing across two hubs, so a host that sends them to clients must also send an id for the hub.
 *
 * Release. The hub refers to an event only from the queues that still hold it. take(), unsubscribe(), an eviction
 * and close() drop those references before they return, even if the caller keeps the subscription object.
 *
 * One event object is shared by all its subscribers. It is frozen, but its payload is not: publish values that
 * nobody changes afterwards, such as an encoded frame.
 *
 * Process memory only; no I/O, no clock, no network, no replay. Queued events may carry wallet addresses. The
 * privacy data map gate finds in-memory stores by constructs such as Map, Set and class fields. It does not
 * list this file, which uses a plain record and arrays like the other live modules here.
 */

export interface FanoutLimits {
  /** Most subscribers at once, over all topics. A positive safe integer. */
  maxSubscribers: number;
  /** Most events waiting for one subscriber. A positive safe integer. */
  maxQueueDepth: number;
}

/** Longest topic name, in UTF-16 code units. */
export const MAX_TOPIC_LENGTH = 256;

export interface FanoutEvent<T> {
  readonly topic: string;
  /** One more than the previous event of this subscription. */
  readonly seq: number;
  readonly payload: T;
}

/** Why a subscription ended. The first cause stays. */
export type FanoutEnd = "unsubscribed" | "overflow" | "closed";

export type FanoutRead<T> =
  /** At least one event, oldest first. The array belongs to the caller. */
  | { readonly status: "events"; readonly events: FanoutEvent<T>[] }
  | { readonly status: "idle" }
  | { readonly status: "ended"; readonly reason: FanoutEnd };

export interface FanoutSubscription<T> {
  readonly topic: string;
  /** The topic's last id before this subscription. Every later event is queued for it. */
  readonly afterSeq: number;
  /** Resolves with the reason when the subscription ends, whatever its consumer is doing. Never rejects. */
  readonly ended: Promise<FanoutEnd>;
  /** Resolves once take() has something to report: an event or the end. Never rejects. */
  ready(): Promise<void>;
  /** Removes and returns up to max waiting events, by default all of them. */
  take(max?: number): FanoutRead<T>;
  /** Ends the subscription. False when it had already ended. */
  unsubscribe(): boolean;
}

export type FanoutSubscribe<T> =
  | { readonly status: "subscribed"; readonly subscription: FanoutSubscription<T> }
  | { readonly status: "refused"; readonly reason: "closed" | "bad-topic" | "full" };

export type FanoutPublish =
  /** queued: subscribers that now hold the event. evicted: subscribers this event ended with "overflow". */
  | { readonly status: "published"; readonly seq: number; readonly queued: number; readonly evicted: number }
  /** Nobody listens to the topic: the event is dropped and gets no id. */
  | { readonly status: "no-subscribers" }
  | { readonly status: "refused"; readonly reason: "closed" | "bad-topic" };

export interface FanoutCounts {
  /** Held now. */
  topics: number;
  subscribers: number;
  /** Events waiting now, summed over all queues. */
  queued: number;
  /** Since the hub was created. */
  published: number;
  evicted: number;
}

export interface FanoutHub<T> {
  subscribe(topic: string): FanoutSubscribe<T>;
  publish(topic: string, payload: T): FanoutPublish;
  /** Ends every subscription with "closed" and refuses all later calls. False when already closed. */
  close(): boolean;
  /** A fresh copy. Costs O(subscribers). */
  counts(): FanoutCounts;
}

interface Deferred<V> {
  readonly promise: Promise<V>;
  readonly resolve: (value: V) => void;
}

interface Subscriber<T> {
  readonly topic: Topic<T>;
  /** Position in topic.subscribers. */
  at: number;
  readonly queue: FanoutEvent<T>[];
  /** Set while a ready() promise is open. */
  waiting: Deferred<void> | undefined;
  readonly ended: Deferred<FanoutEnd>;
  end: FanoutEnd | undefined;
}

interface Topic<T> {
  readonly name: string;
  lastSeq: number;
  readonly subscribers: Subscriber<T>[];
}

function checkPositive(name: string, value: unknown): void {
  if (!Number.isSafeInteger(value) || (value as number) < 1) {
    throw new RangeError(name + " must be a positive safe integer, got " + String(value));
  }
}

function isTopicName(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_TOPIC_LENGTH;
}

function defer<V>(): Deferred<V> {
  let resolve!: (value: V) => void;
  const promise = new Promise<V>((done) => { resolve = done; });
  return { promise, resolve };
}

function wake<T>(subscriber: Subscriber<T>): void {
  const { waiting } = subscriber;
  if (waiting === undefined) return;
  subscriber.waiting = undefined;
  waiting.resolve();
}

/** Throws RangeError when a limit is not a positive safe integer. The limits are read once, here. */
export function createFanoutHub<T>(limits: FanoutLimits): FanoutHub<T> {
  const { maxSubscribers, maxQueueDepth } = limits;
  checkPositive("maxSubscribers", maxSubscribers);
  checkPositive("maxQueueDepth", maxQueueDepth);
  // Null-prototype record: no topic name can reach Object.prototype.
  const topics: Record<string, Topic<T>> = Object.create(null);
  let topicCount = 0;
  let subscriberCount = 0;
  let published = 0;
  let evictedCount = 0;
  let closed = false;
  // Highest id used by any topic. With it a topic can be forgotten and still never repeat an id.
  let highestSeq = 0;

  function join(name: string): Subscriber<T> {
    let topic = topics[name];
    if (topic === undefined) {
      // This id is never given to an event. The gap keeps two lives of a topic apart.
      highestSeq += 1;
      topic = { name, lastSeq: highestSeq, subscribers: [] };
      topics[name] = topic;
      topicCount += 1;
    }
    const subscriber: Subscriber<T> = {
      topic, at: topic.subscribers.length, queue: [], waiting: undefined, ended: defer(), end: undefined,
    };
    topic.subscribers.push(subscriber);
    subscriberCount += 1;
    return subscriber;
  }

  /** The only way out, whatever the cause. The topic's last subscriber moves into the free position. */
  function leave(subscriber: Subscriber<T>, reason: FanoutEnd): boolean {
    if (subscriber.end !== undefined) return false;
    subscriber.end = reason;
    subscriber.queue.length = 0;
    const { topic, at } = subscriber;
    const last = topic.subscribers.pop()!;
    if (last !== subscriber) {
      topic.subscribers[at] = last;
      last.at = at;
    }
    subscriberCount -= 1;
    if (topic.subscribers.length === 0) {
      delete topics[topic.name];
      topicCount -= 1;
    }
    wake(subscriber);
    subscriber.ended.resolve(reason);
    return true;
  }

  return {
    subscribe(name) {
      if (closed) return { status: "refused", reason: "closed" };
      if (!isTopicName(name)) return { status: "refused", reason: "bad-topic" };
      if (subscriberCount >= maxSubscribers) return { status: "refused", reason: "full" };
      const subscriber = join(name);
      return {
        status: "subscribed",
        subscription: {
          topic: name,
          afterSeq: subscriber.topic.lastSeq,
          ended: subscriber.ended.promise,

          ready() {
            if (subscriber.end !== undefined || subscriber.queue.length > 0) return Promise.resolve();
            subscriber.waiting ??= defer();
            return subscriber.waiting.promise;
          },

          take(max = maxQueueDepth) {
            checkPositive("max", max);
            if (subscriber.end !== undefined) return { status: "ended", reason: subscriber.end };
            if (subscriber.queue.length === 0) return { status: "idle" };
            return { status: "events", events: subscriber.queue.splice(0, max) };
          },

          unsubscribe() {
            return leave(subscriber, "unsubscribed");
          },
        },
      };
    },

    publish(name, payload) {
      if (closed) return { status: "refused", reason: "closed" };
      if (!isTopicName(name)) return { status: "refused", reason: "bad-topic" };
      const topic = topics[name];
      if (topic === undefined) return { status: "no-subscribers" };
      const seq = topic.lastSeq + 1;
      topic.lastSeq = seq;
      highestSeq = Math.max(highestSeq, seq);
      published += 1;
      const event: FanoutEvent<T> = Object.freeze({ topic: name, seq, payload });
      const { subscribers } = topic;
      let evicted = 0;
      let at = 0;
      while (at < subscribers.length) {
        const subscriber = subscribers[at]!;
        if (subscriber.queue.length >= maxQueueDepth) {
          // Puts a subscriber that has not had this event yet at the same position, so `at` stays.
          leave(subscriber, "overflow");
          evicted += 1;
        } else {
          subscriber.queue.push(event);
          wake(subscriber);
          at += 1;
        }
      }
      evictedCount += evicted;
      return { status: "published", seq, queued: at, evicted };
    },

    close() {
      if (closed) return false;
      closed = true;
      for (const { subscribers } of Object.values(topics)) {
        while (subscribers.length > 0) leave(subscribers[subscribers.length - 1]!, "closed");
      }
      return true;
    },

    counts() {
      let queued = 0;
      for (const { subscribers } of Object.values(topics)) {
        for (const subscriber of subscribers) queued += subscriber.queue.length;
      }
      return { topics: topicCount, subscribers: subscriberCount, queued, published, evicted: evictedCount };
    },
  };
}
