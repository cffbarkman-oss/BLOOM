/**
 * Spare copies of a read whose answer has gone quiet, for a provider that was fast until then.
 *
 * A spare is an extra request, and a slow or limited provider can pay for it with other reads. So one
 * is sent only while the provider has answered its last reads quickly. After a slow answer or any
 * failure there are none: every read then waits for its transport, as it does without spares.
 *
 * The first complete answer wins and the other copy is closed. A spare that fails, stays silent or
 * brings an incomplete answer never replaces the answer of the read itself.
 *
 * A provider that turns slow from one read to the next gets a spare or two before that shows. That can
 * cost it time, and a spare list is newer than the one it replaces. So the caller can miss rows and has
 * to look back once the provider is fast again: `sent` and `recovering` tell it when.
 */

/** Below this many bytes per quiet period a body is not moving. */
const MOVING_BYTES = 1_024;
const MAX_TIMER_MS = 2_147_483_647;
/** Answers in a row that must have been fast before a spare may be sent. A failure starts the count again. */
const FAST_ANSWERS = 10;
/** An answer is fast when it was never quiet for this part of the period after which a read gets a spare. */
const FAST_PART = 1 / 5;

/** Sends one copy of a read. It reports the body bytes it receives. */
export type SendRead<T> = (signal?: AbortSignal, onBytes?: (count: number) => void) => Promise<T>;

export interface SpareReads {
  /** Send a read, and a spare if it goes quiet. `complete` says whether an answer of a spare may win. */
  read<T>(signal: AbortSignal | undefined, send: SendRead<T>, complete: (value: T) => boolean): Promise<T>;
  /** The provider refused some request. No spares until it has been fast again. */
  refused(): void;
  /** 1 while the provider may be working on a request beside those the reads themselves have sent. */
  extra(): number;
  /** How many spares were sent so far. */
  sent(): number;
  /** The provider was not fast in its last ten answers, or a spare was sent since. */
  recovering(): boolean;
}

/** One copy under way, and when it last made progress. */
interface Copy { heardAt: number; longestQuietMs: number; stop(): void }

/** All reads of one provider: they share one spare at a time and one opinion of how fast it is. */
export function createSpareReads(quietMs: number): SpareReads {
  let fastAnswers = 0;
  let sent = 0;
  /** The same count, but a spare starts it again as well. */
  let fastSinceSpare = 0;
  let spareInUse = false;
  let closedUntil = 0;
  const waiting = new Set<() => void>();
  /** One slow or failed answer is enough to doubt the provider. */
  const judge = (fast: boolean) => {
    fastAnswers = fast ? fastAnswers + 1 : 0;
    fastSinceSpare = fast ? fastSinceSpare + 1 : 0;
  };

  const read = <T>(signal: AbortSignal | undefined, send: SendRead<T>, complete: (value: T) => boolean) =>
    new Promise<T>((resolve, reject) => {
      signal?.throwIfAborted();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let spare: Copy | undefined;
      const startedAt = performance.now();
      let spareSentAt = startedAt;
      /** Each spare gets longer than the one before: the provider may need the time. */
      const spareWaitMs = () => Math.max(2 * quietMs, spareSentAt - startedAt);

      const start = (onValue: (value: T) => void, onError: (error: unknown) => void, onMoving?: () => void): Copy => {
        const controller = new AbortController();
        const cancel = () => controller.abort(signal?.reason);
        let stopped = false;
        signal?.addEventListener("abort", cancel, { once: true });
        let unheardBytes = 0;
        const copy: Copy = {
          heardAt: performance.now(), longestQuietMs: 0,
          stop() {
            stopped = true;
            signal?.removeEventListener("abort", cancel);
            controller.abort();
          },
        };
        const heard = () => {
          const now = performance.now();
          copy.longestQuietMs = Math.max(copy.longestQuietMs, now - copy.heardAt);
          copy.heardAt = now;
        };
        send(controller.signal, (count) => {
          unheardBytes += count;
          if (unheardBytes < MOVING_BYTES) return;
          unheardBytes = 0;
          heard();
          onMoving?.();
        }).then((value) => {
          if (stopped) return;
          heard();
          judge(copy.longestQuietMs <= quietMs * FAST_PART);
          onValue(value);
        }, (error: unknown) => {
          if (stopped) return;
          if (!signal?.aborted) judge(false);
          onError(error);
        });
        return copy;
      };

      const dropSpare = (unanswered = true) => {
        if (spare === undefined) return;
        spare.stop();
        spare = undefined;
        spareInUse = false;
        // The provider may go on working on a closed copy: assume for as long as this read has taken.
        const now = performance.now();
        if (unanswered) closedUntil = Math.max(closedUntil, now + (now - startedAt));
        for (const next of [...waiting]) next();
      };
      /** No more spares for this read. The request itself is left alone. */
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        signal?.removeEventListener("abort", release);
        clearTimeout(timer);
        waiting.delete(check);
        dropSpare();
      };
      const check = () => {
        clearTimeout(timer);
        if (released || signal?.aborted) return;
        const now = performance.now();
        const dueAt = spare !== undefined ? spare.heardAt + spareWaitMs()
          : Math.max(original.heardAt, spareSentAt) + quietMs;
        if (dueAt > now) {
          timer = setTimeout(check, Math.min(MAX_TIMER_MS, Math.ceil(dueAt - now)));
        } else if (spare !== undefined) {
          dropSpare();
        } else if (!spareInUse && fastAnswers >= FAST_ANSWERS) {
          spareInUse = true;
          sent += 1;
          fastSinceSpare = 0;
          spareSentAt = now;
          spare = start((value) => {
            if (complete(value)) return settle(() => resolve(value));
            // A provider that is behind now may be behind for the next spare too.
            judge(false);
            dropSpare(false);
          }, () => dropSpare(false));
          timer = setTimeout(check, Math.min(MAX_TIMER_MS, Math.ceil(spareWaitMs())));
        }
        // Otherwise there is no spare to have. When another read lets go of it, that calls check().
      };

      const settle = (how: () => void) => {
        release();
        original.stop();
        how();
      };
      const original = start((value) => settle(() => resolve(value)), (error) => settle(() => reject(error)), () => dropSpare());
      waiting.add(check);
      signal?.addEventListener("abort", release, { once: true });
      check();
    });

  return {
    read,
    refused: () => judge(false),
    extra: () => spareInUse || performance.now() < closedUntil ? 1 : 0,
    sent: () => sent,
    recovering: () => fastSinceSpare < FAST_ANSWERS,
  };
}
