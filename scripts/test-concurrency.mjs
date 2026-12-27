/**
 * Optional unit-test worker count. GitHub CI and unset environments stay at 4.
 *
 * BARK_TEST_CONCURRENCY: integer in 1..8. Unset, empty or non-integer values
 * fall back to 4. Integers outside 1..8 clamp to the nearest bound.
 *
 * Usage: imported by scripts/with-tmpdir.mjs; not a CLI.
 */

export const DEFAULT_TEST_CONCURRENCY = 4;
export const MIN_TEST_CONCURRENCY = 1;
export const MAX_TEST_CONCURRENCY = 8;

export function resolveTestConcurrency(env = process.env) {
  const raw = env.BARK_TEST_CONCURRENCY;
  if (raw === undefined || raw === "") return DEFAULT_TEST_CONCURRENCY;
  const text = String(raw).trim();
  if (!/^[+-]?\d+$/.test(text)) return DEFAULT_TEST_CONCURRENCY;
  const value = Number(text);
  if (!Number.isInteger(value)) return DEFAULT_TEST_CONCURRENCY;
  if (value < MIN_TEST_CONCURRENCY) return MIN_TEST_CONCURRENCY;
  if (value > MAX_TEST_CONCURRENCY) return MAX_TEST_CONCURRENCY;
  return value;
}

/** Rewrite `--test-concurrency=N` / `--test-concurrency N` using the resolved count. */
export function applyTestConcurrency(args, env = process.env) {
  const next = [...args];
  const value = String(resolveTestConcurrency(env));
  for (let i = 0; i < next.length; i += 1) {
    const arg = next[i];
    if (typeof arg !== "string") continue;
    if (arg.startsWith("--test-concurrency=")) {
      next[i] = "--test-concurrency=" + value;
    } else if (arg === "--test-concurrency" && i + 1 < next.length) {
      next[i + 1] = value;
      i += 1;
    }
  }
  return next;
}
