/**
 * ci-30: splits one `node --test` file list over several machines.
 *
 * BARK_TEST_SHARD=<index>/<total> (for example 2/4) makes scripts/with-tmpdir.mjs run only its part of the test
 * files on its command line. Every file is in exactly one part: partition() places each file once, and the parts
 * depend only on the list and the total, never on the machine. Unset: the whole list, as before.
 * An unusable value, or a command that is not `node --test` with files, is refused; it never means "all" or "none".
 *
 * Usage: imported by scripts/with-tmpdir.mjs and scripts/gate-shards.mjs; not a CLI.
 */
import { createHash } from "node:crypto";

/** Seconds of the slowest files on a GitHub runner (run 51823507186, 25 Dec 2026). They only balance the parts.
 * A missing, stale or wrong entry can make one part slower; it can never drop or repeat a file. */
export const FILE_SECONDS = Object.freeze({
  "scripts/registers-fragments.synthetic.test.mjs": 34,
  "packages/integration/dist/test/scope-rate-contract.synthetic.test.js": 31,
  "scripts/gate-mutations.synthetic.test.mjs": 25,
  "packages/frontier-ledger/dist/test/oracle.synthetic.test.js": 23,
  "packages/eval/dist/test/tree-hygiene.synthetic.test.js": 22,
  "packages/market/dist/test/domain-hardening.synthetic.test.js": 16,
  "packages/cli/dist/test/read-cmd.synthetic.test.js": 13,
  "scripts/check-all.synthetic.test.mjs": 10,
  "packages/frontier-gates/dist/test/guards.test.js": 10,
  "packages/harness/dist/test/seed.test.js": 10,
  "packages/frontier-reconcile/dist/test/reference-model.synthetic.test.js": 9,
  "packages/community/dist/test/social-hardening.synthetic.test.js": 9,
  "packages/market/dist/test/search-top-hits-parity.synthetic.test.js": 8,
  "packages/frontier-e2e/dist/test/flow.synthetic.test.js": 8,
  "scripts/frontier-ledger-properties.synthetic.test.mjs": 8,
  "packages/cli/dist/test/label-export.test.js": 8,
  "packages/launch/dist/test/launch.test.js": 8,
  "packages/frontier-reconcile/dist/test/kits.synthetic.test.js": 7,
  "packages/frontier-ledger/dist/test/history.synthetic.test.js": 7,
  "packages/server/dist/test/observability.synthetic.test.js": 7,
  "packages/cli/dist/test/output-contract.synthetic.test.js": 7,
  "packages/cli/dist/test/liquidity-state-preservation.synthetic.test.js": 7,
});
const DEFAULT_SECONDS = 0.4;
export const MAX_TEST_SHARDS = 16;

/** The parsed BARK_TEST_SHARD: undefined when unset, else { index, total }. Any other value throws. */
export function testShard(env = process.env) {
  const value = env.BARK_TEST_SHARD;
  if (value === undefined) return undefined;
  const match = /^([1-9]\d?)\/([1-9]\d?)$/u.exec(value);
  const index = Number(match?.[1]);
  const total = Number(match?.[2]);
  if (!match || index > total || total > MAX_TEST_SHARDS) {
    throw new Error("invalid BARK_TEST_SHARD: expected <index>/<total> with 1 <= index <= total <= " + MAX_TEST_SHARDS);
  }
  return { index, total };
}

/** `total` disjoint lists that together hold every file once: the longest file first, each to the part with the
 * least time so far (the lowest part on a tie). Each list is slowest first: `node --test` starts files in this order,
 * and a slow file that starts last would run alone at the end. */
export function partition(files, total, seconds = FILE_SECONDS) {
  if (new Set(files).size !== files.length) throw new Error("a test file is listed twice");
  const cost = file => Object.hasOwn(seconds, file) ? seconds[file] : DEFAULT_SECONDS;
  const byCost = [...files].sort((a, b) => cost(b) - cost(a) || (a < b ? -1 : 1));
  const load = Array(total).fill(0);
  const part = new Map();
  for (const file of byCost) {
    const at = load.indexOf(Math.min(...load));
    load[at] += cost(file);
    part.set(file, at);
  }
  return load.map((_, at) => byCost.filter(file => part.get(file) === at));
}

/** One number for the whole file list. */
export const listDigest = files => createHash("sha256").update([...files].sort().join("\n")).digest("hex");

/** One number for the complete partition assignment, so two different partition plans cannot be mixed even when
 * they have the same input list and matching per-shard file counts. */
export const partitionDigest = parts => createHash("sha256").update(parts.map(part => [...part].sort().join("\n")).join("\0")).digest("hex");

const NOTE = /^# bark-test-shard (\d+)\/(\d+) files=(\d+) listed=(\d+) list=([0-9a-f]{64})$/mu;

/** Applies BARK_TEST_SHARD to a command: { args, note } with this part's files, and the line that states them. */
export function applyTestShard(command, args, env = process.env) {
  const shard = testShard(env);
  if (shard === undefined) return { args };
  const at = args.findIndex((arg, index) => index > 0 && !arg.startsWith("-"));
  if (command !== "node" || args[0] !== "--test" || at < 0 || args.slice(at).some(arg => arg.startsWith("-"))) {
    throw new Error("BARK_TEST_SHARD needs a `node --test [options] <files>` command");
  }
  const files = args.slice(at);
  const parts = partition(files, shard.total);
  const mine = parts[shard.index - 1];
  // `node --test` without files would search the tree by itself.
  if (mine.length === 0) throw new Error("BARK_TEST_SHARD " + shard.index + "/" + shard.total + " has no test file");
  return {
    args: [...args.slice(0, at), ...mine],
    note: "# bark-test-shard " + shard.index + "/" + shard.total + " files=" + mine.length + " listed=" + files.length + " list=" + partitionDigest(parts),
  };
}

/** The part a run reported in its output, or null. */
export function readShardNote(output) {
  const match = NOTE.exec(output ?? "");
  return match === null ? null
    : { index: Number(match[1]), total: Number(match[2]), files: Number(match[3]), listed: Number(match[4]), list: match[5] };
}
