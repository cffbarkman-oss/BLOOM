/**
 * Spare copies of a read whose answer has gone quiet.
 *
 * The request itself is never cut short. It runs, succeeds and fails exactly as it would alone, so
 * nothing it could deliver is lost. While it is quiet, one spare copy of the same read is sent, and
 * replaced when it goes quiet too. A usable answer of a spare ends the read early. A spare that
 * fails, or answers with nothing, changes nothing.
 */

/** Below this many bytes per quiet period a body is not moving: it is a trickle, not a slow link. */
const MOVING_BYTES = 1_024;
const MAX_TIMER_MS = 2_147_483_647;

/** Sends one copy of a read. It reports the body bytes it receives. */
export type SendRead<T> = (signal?: AbortSignal, onBytes?: (count: number) => void) => Promise<T>;
export type SpareRead = <T>(
  signal: AbortSignal | undefined, send: SendRead<T>, usable?: (value: T) => boolean,
) => Promise<T>;

/** One copy under way, and when it last made progress. */
interface Copy { heardAt: number; longestQuietMs: number; stop(): void }

/** Reads that share one spare at a time, so a provider in trouble sees at most one request more. */
export function createSpareRead(quietMs: number): SpareRead {
  // A provider that answers slowly is not stalled. Wait three times the quiet spell of its last answer.
  let patienceMs = quietMs;
  let spareInUse = false;
  const waiting = new Set<() => void>();

  return <T>(signal: AbortSignal | undefined, send: SendRead<T>, usable: (value: T) => boolean = () => true) =>
    new Promise<T>((resolve, reject) => {
      signal?.throwIfAborted();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let spare: Copy | undefined;
      const startedAt = performance.now();
      let spareSentAt = startedAt;
      /** The first spare waits twice as long as the read did, later ones as long as the read has waited
       * by then. The provider may just be slow, and should not get a queue of spares for it. */
      const spareWaitMs = () => Math.min(MAX_TIMER_MS, Math.max(2 * patienceMs, Math.ceil(spareSentAt - startedAt)));

      const start = (onValue: (value: T) => void, onError: (error: unknown) => void): Copy => {
        const controller = new AbortController();
        const cancel = () => controller.abort(signal?.reason);
        signal?.addEventListener("abort", cancel, { once: true });
        let unheardBytes = 0;
        const copy: Copy = {
          heardAt: performance.now(), longestQuietMs: 0,
          stop() {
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
        }).then((value) => { heard(); onValue(value); }, onError);
        return copy;
      };

      const dropSpare = () => {
        if (spare === undefined) return;
        spare.stop();
        spare = undefined;
        spareInUse = false;
        for (const next of [...waiting]) next();
      };
      /** No more spares for this read. The request itself is left alone. */
      const release = () => {
        signal?.removeEventListener("abort", release);
        clearTimeout(timer);
        waiting.delete(check);
        dropSpare();
      };
      const answer = (copy: Copy, value: T) => {
        patienceMs = Math.min(MAX_TIMER_MS, Math.max(quietMs, Math.ceil(3 * copy.longestQuietMs)));
        release();
        original.stop();
        resolve(value);
      };
      const check = () => {
        clearTimeout(timer);
        const now = performance.now();
        const dueAt = spare !== undefined ? spare.heardAt + spareWaitMs()
          : Math.max(original.heardAt, spareSentAt) + patienceMs;
        const leftMs = dueAt - now;
        if (leftMs > 0) {
          timer = setTimeout(check, Math.ceil(leftMs));
        } else if (spare !== undefined) {
          dropSpare();
        } else if (!spareInUse) {
          spareInUse = true;
          spareSentAt = now;
          const sent: Copy = spare = start((value) => {
            if (spare !== sent) return;
            if (usable(value)) answer(sent, value);
            else dropSpare();
          }, () => { if (spare === sent) dropSpare(); });
          timer = setTimeout(check, spareWaitMs());
        }
        // Otherwise another read holds the spare, and calls check() when it lets go.
      };

      const original = start((value) => {
        if (waiting.has(check)) answer(original, value);
        else resolve(value);
      }, (error) => {
        release();
        original.stop();
        reject(error);
      });
      waiting.add(check);
      signal?.addEventListener("abort", release, { once: true });
      check();
    });
}
