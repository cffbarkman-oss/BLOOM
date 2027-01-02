// Synthetic and offline: a stub transport holds each request open until the test itself answers it.
// Reading ahead may change when a request is sent, never what a poll reports.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  createRpcFetcher, RpcError,
  type FetchLike, type RpcFetchBatch, type RpcFetcher, type RpcFetcherOptions, type RpcHistoryGap,
} from "../src/fetcher.js";

const url = "https://rpc.example.invalid";
const LIMIT = 5;

type Kind = "list" | "transaction" | "sample" | "block";
type Listed = { signature: string; slot: number };
type Reply = "error" | { result: unknown };

interface Request {
  kind: Kind;
  target: string;
  signal: AbortSignal | undefined;
  /** Requests already open when this one was sent. */
  beside: number;
  open: boolean;
  answer(reply: Reply): void;
}

/** Hold each request open until it is answered. Like fetch, an abort ends it, unless `deaf`. */
function createWire({ deaf = false, onSend }: { deaf?: boolean; onSend?: (request: Request) => void } = {}) {
  const sent: Request[] = [];
  const open = () => sent.filter((request) => request.open);
  const fetchImpl: FetchLike = (_url, init) => new Promise((resolve, reject) => {
    const { method, params } = JSON.parse(init.body) as { method: string; params: [string | number, { encoding?: string }] };
    const request: Request = {
      kind: method === "getSignaturesForAddress" ? "list" : method === "getBlock" ? "block"
        : params[1].encoding === "base64" ? "sample" : "transaction",
      target: String(params[0]),
      signal: init.signal,
      beside: open().length,
      open: true,
      answer(reply) {
        assert.ok(request.open, "a request is answered once");
        request.open = false;
        if (reply === "error") reject(new TypeError("synthetic connection reset"));
        else resolve({ ok: true, status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: 1, ...reply }) });
      },
    };
    if (!deaf) {
      init.signal?.addEventListener("abort", () => {
        request.open = false;
        reject(init.signal?.reason);
      }, { once: true });
    }
    sent.push(request);
    onSend?.(request);
  });
  return {
    fetchImpl,
    sent,
    open,
    /** What is on the wire now, in sending order. */
    targets: () => open().map((request) => request.kind + ":" + request.target),
    of: (kind: Kind) => sent.filter((request) => request.kind === kind),
    find(target: string): Request {
      const match = open().find((request) => request.kind + ":" + request.target === target);
      assert.ok(match, target + " is not on the wire");
      return match;
    },
  };
}
type Wire = ReturnType<typeof createWire>;

/** Everything already possible has happened: no timer or network is involved. */
const turn = () => new Promise<void>((resolve) => { setImmediate(resolve); });

const create = (wire: Wire, options: Partial<RpcFetcherOptions> = {}): RpcFetcher => createRpcFetcher({
  // Far beyond any test run, so a slow machine cannot reach the optional deadline.
  url, address: "ADDR", fetchImpl: wire.fetchImpl, metadataTimeoutMs: 60_000, ...options,
});

/** `count` signatures in ascending slots, each in its own slot, starting at `from`. */
const chain = (count: number, from = 1): Listed[] =>
  Array.from({ length: count }, (_, index) => ({ signature: "s" + (from + index), slot: from + index }));
const names = (listed: readonly Listed[]) => listed.map(({ signature }) => signature);

/** A listing arrives newest first. */
const listing = (listed: readonly Listed[]): Reply =>
  ({ result: [...listed].reverse().map((entry) => ({ ...entry, blockTime: 100, err: null })) });
const record = (slot: number): Reply => ({
  result: { slot, blockTime: 100, transaction: { message: { accountKeys: ["A"] } }, meta: { err: null } },
});
const missing: Reply = { result: null };
/** A one-signature v1 transaction. */
const wireBytes: Reply = { result: { transaction: [Buffer.from([0x81, 1, 0, 16]).toString("base64"), "base64"] } };
/** Position 1 in its block for the first signature listed in a slot, then 2 and so on. */
const block = (listed: readonly Listed[], slot: number): Reply =>
  ({ result: { signatures: ["other", ...names(listed.filter((entry) => entry.slot === slot))] } });

/** A node that has every record and every block. */
function healthy(listed: readonly Listed[]): (request: Request) => Reply {
  return ({ kind, target }) => kind === "list" ? listing(listed)
    : kind === "sample" ? wireBytes
      : kind === "block" ? block(listed, Number(target))
        : record(listed.find((entry) => entry.signature === target)!.slot);
}

type Result = { batch: RpcFetchBatch } | { error: unknown };

/** Follow one poll without waiting for it. */
function follow(poll: Promise<RpcFetchBatch>) {
  const seen: { result?: Result } = {};
  void poll.then((batch) => { seen.result = { batch }; }, (error: unknown) => { seen.result = { error }; });
  return seen;
}

/** Answer one open request per turn, the one `pick` chooses, until the poll ends. */
async function drive(
  poll: Promise<RpcFetchBatch>, wire: Wire, reply: (request: Request) => Reply, pick: (open: number) => number,
): Promise<Result> {
  const seen = follow(poll);
  for (;;) {
    await turn();
    if (seen.result !== undefined) return seen.result;
    const open = wire.open();
    assert.ok(open.length > 0, "an unfinished poll always waits for a request");
    const request = open[pick(open.length)]!;
    request.answer(reply(request));
  }
}
const oldest = () => 0;
const newest = (open: number) => open - 1;

function delivered(result: Result | undefined): RpcFetchBatch {
  assert.ok(result !== undefined, "the poll has ended");
  if ("error" in result) throw result.error;
  return result.batch;
}
function failure(result: Result | undefined): unknown {
  assert.ok(result !== undefined, "the poll has ended");
  assert.ok("error" in result, "the poll was rejected");
  return result.error;
}
const gapsOf = (value: unknown): readonly RpcHistoryGap[] => ((value as RpcFetchBatch).historyGaps ?? []).filter((g): g is RpcHistoryGap => "signature" in g);
const attemptsOf = (value: unknown) => gapsOf(value).map(({ signature, reason, attempts }) => [signature, reason, attempts]);
const widest = (requests: readonly Request[]) => Math.max(...requests.map(({ beside }) => beside + 1));

function watchRejections(t: TestContext): unknown[] {
  const unhandled: unknown[] = [];
  const listener = (reason: unknown) => { unhandled.push(reason); };
  process.on("unhandledRejection", listener);
  t.after(() => { process.off("unhandledRejection", listener); });
  return unhandled;
}

test("a probe goes alone, then five reads stay in flight and never a sixth", async () => {
  const listed = chain(12);
  const wire = createWire();
  const reply = healthy(listed);
  const answer = async (target: string) => {
    const request = wire.find(target);
    request.answer(reply(request));
    await turn();
  };
  const controller = new AbortController();
  const poll = follow(create(wire).fetchBatch(controller.signal));
  await turn();
  assert.deepEqual(wire.targets(), ["list:ADDR"]);
  await answer("list:ADDR");
  assert.deepEqual(wire.targets(), ["transaction:s1"], "the first read is a probe");
  assert.equal(wire.find("transaction:s1").signal, controller.signal, "with the caller's own signal");

  await answer("transaction:s1");
  const first = ["s2", "s3", "s4", "s5", "s6"].map((signature) => "transaction:" + signature);
  assert.deepEqual(wire.targets(), first);
  for (const request of wire.open()) assert.notEqual(request.signal, controller.signal);
  await answer("transaction:s4");
  assert.deepEqual(wire.targets(), first.filter((target) => target !== "transaction:s4"),
    "a reply out of turn frees no place: its result is still unused");
  await answer("transaction:s2");
  assert.deepEqual(wire.targets(), ["transaction:s3", "transaction:s5", "transaction:s6", "transaction:s7"]);
  await answer("transaction:s3");
  assert.deepEqual(wire.targets(), ["s5", "s6", "s7", "s8", "s9"].map((signature) => "transaction:" + signature),
    "two results are used at once, so two reads follow");
  for (const signature of names(listed).slice(4)) await answer("transaction:" + signature);

  assert.deepEqual(wire.targets(), ["block:1"], "blocks start with their own probe");
  await answer("block:1");
  assert.deepEqual(wire.targets(), [2, 3, 4, 5, 6].map((slot) => "block:" + slot));
  for (const { slot } of listed.slice(1)) await answer("block:" + slot);

  const batch = delivered(poll.result);
  assert.deepEqual(names(batch), names(listed));
  assert.deepEqual(batch.map(({ transactionIndex }) => transactionIndex), listed.map(() => 1));
  assert.equal(widest(wire.sent), LIMIT);
  assert.equal(wire.sent.length, 1 + 12 + 12, "every record and block is read exactly once");
  assert.ok(wire.sent.every(({ open }) => !open));
});

test("replies in reverse order give the same batch as ordered replies", async () => {
  // Three transactions share a slot, so a block lookup also covers a group.
  const listed = [...chain(9), { signature: "s9b", slot: 9 }, { signature: "s9c", slot: 9 }, ...chain(8, 10)];
  const batches: RpcFetchBatch[] = [];
  for (const pick of [oldest, newest]) {
    const wire = createWire();
    batches.push(delivered(await drive(create(wire, { versionSampleEvery: 4 }).fetchBatch(), wire, healthy(listed), pick)));
    assert.equal(widest(wire.of("transaction")), LIMIT);
    assert.equal(widest(wire.of("block")), LIMIT);
  }
  const [inOrder, reversed] = batches;
  // The three in slot 9 keep their listed order.
  assert.deepEqual(names(inOrder!), names(listed));
  assert.deepEqual(inOrder!.filter(({ slot }) => slot === 9).map(({ transactionIndex }) => transactionIndex), [1, 2, 3]);
  assert.deepEqual(inOrder!.filter(({ version }) => version === 1).map(({ signature }) => signature), ["s1", "s5", "s9", "s11", "s15"]);
  assert.deepEqual(reversed, inOrder);
});

type Fate = "record" | "null" | "error";
type Limits = { maxReadAttempts: number; maxUnresolved: number; versionSampleEvery: number };
type Report = { rejected: boolean; batch: unknown[]; gaps: unknown[]; status: unknown; seen: number };

/** The rules of a poll that reads one record after another, restated without any I/O. */
function sequentialReference({ maxReadAttempts, maxUnresolved, versionSampleEvery }: Limits) {
  let waiting: Array<{ signature: string; slot: number; attempts: number }> = [];
  let expired: RpcHistoryGap[] = [];
  const done = new Set<string>();
  /** Slots that already have a delivered record without a position. */
  const unordered = new Set<number>();
  let samplesSoFar = 0;
  let afterRejection = false;

  return (listed: readonly Listed[], fate: (signature: string) => Fate, hasBlock: (slot: number) => boolean): Report => {
    const known = new Set([...done, ...names(waiting), ...names(expired)]);
    const fresh = listed.filter(({ signature }) => !known.has(signature)).map((entry) => ({ ...entry, attempts: 0 }));
    const candidates = [...waiting, ...fresh].sort((a, b) => a.slot - b.slot);
    const attempts = new Map(candidates.map((entry) => [entry.signature, entry.attempts]));
    const lost: RpcHistoryGap[] = [];
    const batch: Array<{ signature: string; slot: number; version: number | undefined; transactionIndex: number | undefined }> = [];
    let samples = samplesSoFar;
    let rejected = false;
    for (const { signature, slot } of candidates) {
      const outcome = fate(signature);
      if (outcome === "record") {
        const isSample = versionSampleEvery > 0 && samples % versionSampleEvery === 0;
        samples += 1;
        const inBlock = names(listed.filter((entry) => entry.slot === slot)).indexOf(signature);
        batch.push({ signature, slot, version: isSample ? 1 : undefined, transactionIndex: hasBlock(slot) && !unordered.has(slot) ? inBlock + 1 : undefined });
        continue;
      }
      const used = attempts.get(signature)! + 1;
      attempts.set(signature, used);
      if (used >= maxReadAttempts) {
        lost.push({ signature, slot, reason: "fetch-expired", attempts: used });
      } else if (outcome === "error" && used === 1 && !afterRejection) {
        rejected = true;
        break;
      }
    }
    afterRejection = rejected;
    if (!rejected) {
      samplesSoFar = samples;
      for (const signature of names(batch)) done.add(signature);
      for (const { slot, transactionIndex } of batch) if (transactionIndex === undefined) unordered.add(slot);
    }
    // A rejected poll delivers nothing, so the records it did read wait again.
    const settled = new Set([...names(lost), ...(rejected ? [] : names(batch))]);
    const left = candidates.filter(({ signature }) => !settled.has(signature))
      .map(({ signature, slot }) => ({ signature, slot, attempts: attempts.get(signature)! }));
    waiting = left.slice(0, maxUnresolved);
    for (const entry of left.slice(maxUnresolved)) lost.push({ ...entry, reason: "fetch-expired" });
    expired = [...expired, ...lost];

    const unknownIntervals: Array<{ from: number; to: number; status: string }> = [];
    for (const slot of [...new Set([...waiting, ...expired].map((entry) => entry.slot))].sort((a, b) => a - b)) {
      const last = unknownIntervals.at(-1);
      if (last !== undefined && slot === last.to + 1) last.to = slot;
      else unknownIntervals.push({ from: slot, to: slot, status: "unknown" });
    }
    return {
      rejected,
      batch: rejected ? [] : batch,
      gaps: [...waiting.map((entry) => ({ ...entry, reason: "fetch-unavailable" })), ...lost],
      status: { unresolved: waiting.length, expired: expired.length, unknownIntervals, unknownExtent: true },
      seen: done.size,
    };
  };
}

/** What the real fetcher reported, in the reference's terms. */
function report(result: Result, fetcher: RpcFetcher): Report {
  const rejected = "error" in result;
  if (rejected) assert.ok(result.error instanceof RpcError);
  return {
    rejected,
    batch: rejected ? [] : result.batch.map(({ signature, slot, version, transactionIndex }) => ({ signature, slot, version, transactionIndex })),
    gaps: [...gapsOf(rejected ? result.error : result.batch)],
    status: fetcher.status(),
    seen: fetcher.seen(),
  };
}

test("null, error and mixed replies leave the gaps and attempts of a sequential read", async () => {
  const listed = chain(9);
  const pattern = (...fates: Fate[]) => (signature: string) => fates[Number(signature.slice(1)) - 1] ?? "record";
  const cases: Array<[string, (signature: string) => Fate, boolean, Array<[string, string, number]>]> = [
    ["null inside the window", pattern("record", "record", "null", "null", "record", "null"), false,
      [["s3", "fetch-unavailable", 1], ["s4", "fetch-unavailable", 1], ["s6", "fetch-unavailable", 1]]],
    ["one error inside the window", pattern("record", "record", "record", "error"), true,
      names(listed).map((signature) => [signature, "fetch-unavailable", signature === "s4" ? 1 : 0])],
    ["a whole window of errors", pattern("record", "error", "error", "error", "error", "error"), true,
      names(listed).map((signature) => [signature, "fetch-unavailable", signature === "s2" ? 1 : 0])],
    ["a null before the first error", pattern("record", "null", "record", "error", "null", "error"), true,
      names(listed).map((signature) => [signature, "fetch-unavailable", ["s2", "s4"].includes(signature) ? 1 : 0])],
  ];
  for (const [label, fate, rejected, expectedGaps] of cases) {
    for (const pick of [oldest, newest]) {
      const wire = createWire();
      const fetcher = create(wire);
      const node = healthy(listed);
      const reply = (request: Request): Reply => {
        const outcome = request.kind === "transaction" ? fate(request.target) : "record";
        return outcome === "error" ? "error" : outcome === "null" ? missing : node(request);
      };
      const result = await drive(fetcher.fetchBatch(), wire, reply, pick);
      const limits = { maxReadAttempts: 3, maxUnresolved: 1_000, versionSampleEvery: 0 };
      assert.deepEqual(report(result, fetcher), sequentialReference(limits)(listed, fate, () => true), label);
      assert.equal("error" in result, rejected, label);
      assert.deepEqual(attemptsOf("error" in result ? result.error : result.batch), expectedGaps, label);
      assert.equal(fetcher.status().expired, 0, label);
      assert.equal(widest(wire.sent), LIMIT, label);
    }
  }
});

test("generated histories match the sequential reference over many polls", async () => {
  let state = 0x2006;
  const below = (bound: number) => {
    // A fixed linear congruential sequence: the same histories on every run.
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return (state >>> 8) % bound;
  };
  const met = { rejected: 0, delivered: 0, expired: 0, blockless: 0, full: 0 };
  for (let history = 0; history < 60; history += 1) {
    const limits: Limits = {
      maxReadAttempts: 1 + below(4), maxUnresolved: [3, 8, 1_000][below(3)]!, versionSampleEvery: below(4),
    };
    const wire = createWire();
    // At most 40 rows are ever listed, so this node never has to cut a listing short.
    const fetcher = create(wire, { ...limits, limit: 40 });
    const reference = sequentialReference(limits);
    const listed: Listed[] = [];
    // From a calm node to one that fails most reads.
    const trouble = [0, 10, 30, 60][history % 4]!;
    for (let poll = 0; poll < 5; poll += 1) {
      for (let added = below(9); added > 0; added -= 1) {
        // A step of zero puts two signatures in one slot.
        const slot = (listed.at(-1)?.slot ?? 1) + below(3);
        listed.push({ signature: "h" + listed.length, slot });
      }
      const fates = new Map(listed.map(({ signature }): [string, Fate] =>
        [signature, below(100) >= trouble ? "record" : below(2) === 0 ? "null" : "error"]));
      const lostBlocks = new Set(listed.filter(() => below(100) < trouble).map(({ slot }) => slot));
      const node = healthy(listed);
      const before = wire.sent.length;
      const result = await drive(fetcher.fetchBatch(), wire, (request) => {
        const outcome = request.kind === "transaction" ? fates.get(request.target)!
          : request.kind === "block" && lostBlocks.has(Number(request.target)) ? (below(2) === 0 ? "null" : "error") : "record";
        return outcome === "error" ? "error" : outcome === "null" ? missing : node(request);
      }, below);
      const label = "history " + history + ", poll " + poll;
      const expected = reference(listed, (signature) => fates.get(signature)!, (slot) => !lostBlocks.has(slot));
      assert.deepEqual(report(result, fetcher), expected, label);
      const requests = wire.sent.slice(before);
      assert.ok(widest(requests) <= LIMIT, label);
      met.rejected += Number(expected.rejected);
      met.delivered += expected.batch.length;
      met.expired += Number(expected.gaps.some((entry) => (entry as RpcHistoryGap).reason === "fetch-expired"));
      met.blockless += Number(lostBlocks.size > 0);
      met.full += Number(widest(requests) === LIMIT);
    }
  }
  for (const [what, times] of Object.entries(met)) assert.ok(times >= 20, what + " was met only " + times + " times");
});

test("a poll after a rejected one reads one at a time, and the next reads ahead again", async () => {
  const listed = chain(12);
  const wire = createWire();
  const fetcher = create(wire);
  const node = healthy(listed);
  const failing = new Set(["s2", "s3", "s4", "s5", "s6"]);
  const reply = (request: Request): Reply =>
    request.kind === "transaction" && failing.has(request.target) ? "error" : node(request);

  const first = await drive(fetcher.fetchBatch(), wire, reply, newest);
  assert.deepEqual(attemptsOf(failure(first)), names(listed).map((signature) => [signature, "fetch-unavailable", signature === "s2" ? 1 : 0]),
    "five failures together count as one attempt");

  const mark = wire.sent.length;
  const second = delivered(await drive(fetcher.fetchBatch(), wire, reply, newest));
  const requests = wire.sent.slice(mark);
  assert.equal(widest(requests), 1, "transactions and blocks alike");
  assert.deepEqual(requests.filter(({ kind }) => kind === "transaction").map(({ target }) => target), names(listed));
  assert.deepEqual(names(second), names(listed).filter((signature) => !failing.has(signature)));
  assert.deepEqual(attemptsOf(second), [...failing].map((signature) => [signature, "fetch-unavailable", signature === "s2" ? 2 : 1]));
  assert.equal(fetcher.status().expired, 0);

  failing.clear();
  listed.push(...chain(8, 13));
  const again = wire.sent.length;
  const third = delivered(await drive(fetcher.fetchBatch(), wire, healthy(listed), newest));
  assert.deepEqual(names(third), ["s2", "s3", "s4", "s5", "s6", ...names(chain(8, 13))]);
  assert.equal(widest(wire.sent.slice(again)), LIMIT);
});

test("a last attempt is read alone, so no burst can expire a signature", async () => {
  const old = chain(4, 2);
  const wire = createWire();
  const fetcher = create(wire, { maxReadAttempts: 2 });
  const first = delivered(await drive(fetcher.fetchBatch(), wire,
    (request) => request.kind === "list" ? listing(old) : missing, oldest));
  assert.deepEqual(attemptsOf(first), old.map(({ signature }) => [signature, "fetch-unavailable", 1]));
  assert.equal(widest(wire.sent), 1, "no record was returned, so no window opened");

  // A late listing puts a good record in front, and a fresh run behind, of the four at risk.
  const listed = [...chain(1), ...old, ...chain(7, 6)];
  const mark = wire.sent.length;
  const burst = new Set(["s6", "s7", "s8", "s9", "s10"]);
  const node = healthy(listed);
  const second = await drive(fetcher.fetchBatch(), wire, (request) => burst.has(request.target) ? "error" : node(request), newest);
  const reads = wire.sent.slice(mark).filter(({ kind }) => kind === "transaction");
  assert.deepEqual(reads.map(({ target }) => target), ["s1", ...names(old), ...burst]);
  assert.deepEqual(reads.map(({ beside }) => beside), [0, 0, 0, 0, 0, 0, 1, 2, 3, 4]);
  assert.ok(failure(second) instanceof RpcError);
  assert.deepEqual(gapsOf(failure(second)).filter(({ reason }) => reason === "fetch-expired"), []);
  assert.equal(fetcher.status().expired, 0);
});

test("a failed read sends nothing more until the next read succeeds", async () => {
  const listed = chain(9, 2);
  const wire = createWire();
  const fetcher = create(wire);
  // One earlier attempt each, so that an error no longer rejects the poll.
  delivered(await drive(fetcher.fetchBatch(), wire, (request) => request.kind === "list" ? listing(listed) : missing, oldest));
  assert.equal(widest(wire.sent), 1, "null replies open no window");

  listed.unshift(...chain(1));
  const node = healthy(listed);
  const step = async (target: string, reply?: Reply) => {
    const request = wire.find(target);
    request.answer(reply ?? node(request));
    await turn();
    return wire.targets().map((entry) => entry.replace(/^.*:/, ""));
  };
  const poll = follow(fetcher.fetchBatch());
  await turn();
  await step("list:ADDR");
  assert.deepEqual(await step("transaction:s1"), ["s2", "s3", "s4", "s5", "s6"]);
  assert.deepEqual(await step("transaction:s2", "error"), ["s3", "s4", "s5", "s6"]);
  assert.deepEqual(await step("transaction:s3", missing), ["s4", "s5", "s6"], "a null does not reopen the window");
  assert.deepEqual(await step("transaction:s4"), ["s5", "s6", "s7", "s8", "s9"]);
  for (const signature of ["s5", "s6", "s7", "s8", "s9"]) await step("transaction:" + signature);
  assert.deepEqual(await step("transaction:s10"), ["1"]);

  // Blocks follow the same rule, and there a null block is a failed read as well.
  assert.deepEqual(await step("block:1", missing), ["4"], "slots 2 and 3 have no transaction");
  assert.deepEqual(await step("block:4"), ["5", "6", "7", "8", "9"]);
  assert.deepEqual(await step("block:5", "error"), ["6", "7", "8", "9"]);
  assert.deepEqual(await step("block:6"), ["7", "8", "9", "10"]);
  for (const slot of [7, 8, 9, 10]) await step("block:" + slot);
  const batch = delivered(poll.result);
  assert.deepEqual(batch.map(({ signature, transactionIndex }) => [signature, transactionIndex]),
    [["s1", undefined], ["s4", 1], ["s5", undefined], ...["s6", "s7", "s8", "s9", "s10"].map((signature) => [signature, 1])]);
  assert.deepEqual(attemptsOf(batch), [["s2", "fetch-unavailable", 2], ["s3", "fetch-unavailable", 2]]);
});

test("version samples run one at a time and count towards the five in flight", async () => {
  const listed = chain(11);
  const wire = createWire();
  const node = healthy(listed);
  const poll = follow(create(wire, { versionSampleEvery: 1 }).fetchBatch());
  await turn();
  wire.find("list:ADDR").answer(listing(listed));
  await turn();
  wire.find("transaction:s1").answer(record(1));
  await turn();
  assert.deepEqual(wire.targets(), ["sample:s1"], "the window waits for the probe's own sample");
  while (poll.result === undefined) {
    const open = wire.open();
    assert.ok(open.length > 0 && open.length <= LIMIT);
    assert.ok(open.filter(({ kind }) => kind === "sample").length <= 1);
    const request = open.at(-1)!;
    request.answer(node(request));
    await turn();
  }
  assert.ok(delivered(poll.result).every(({ version }) => version === 1));
  assert.deepEqual(wire.of("sample").map(({ target }) => target), names(listed));
  assert.equal(widest(wire.of("sample")), LIMIT, "a sample shares the wire with four reads");
});

test("an abort during a window rejects with the caller's reason and commits nothing", async (t) => {
  const unhandled = watchRejections(t);
  for (const stage of ["transaction", "block"] as const) {
    const listed = chain(2);
    const wire = createWire();
    const fetcher = create(wire);
    // One delivered and one unresolved signature, so that unchanged is more than empty.
    delivered(await drive(fetcher.fetchBatch(), wire,
      (request) => request.target === "s2" ? missing : healthy(listed)(request), oldest));
    const before = { seen: fetcher.seen(), status: fetcher.status() };
    assert.deepEqual([before.seen, before.status.unresolved], [1, 1]);

    listed.push(...chain(9, 3));
    const node = healthy(listed);
    const controller = new AbortController();
    const poll = follow(fetcher.fetchBatch(controller.signal));
    await turn();
    while (wire.open().filter(({ kind }) => kind === stage).length < LIMIT) {
      const request = wire.open()[0]!;
      request.answer(node(request));
      await turn();
    }
    // One reply behind the front has arrived but is still unused.
    const early = wire.open()[2]!;
    early.answer(node(early));
    await turn();
    const stopped = wire.open();
    assert.equal(stopped.length, LIMIT - 1);
    const total = wire.sent.length;
    const reason = new Error("synthetic caller stop");
    controller.abort(reason);
    await turn();
    assert.equal(failure(poll.result), reason, stage);
    for (const { signal, open } of stopped) assert.deepEqual([signal?.reason, open], [reason, false]);
    assert.equal(wire.sent.length, total, "nothing is sent after the abort");
    assert.deepEqual({ seen: fetcher.seen(), status: fetcher.status() }, before, stage);

    // The cancelled poll cost no attempt, and the next one delivers what it read.
    const retry = delivered(await drive(fetcher.fetchBatch(), wire,
      (request) => request.target === "s2" ? missing : node(request), newest));
    assert.deepEqual(names(retry), names(listed).slice(2));
    assert.deepEqual(attemptsOf(retry), [["s2", "fetch-unavailable", 2]]);
  }
  await turn();
  assert.deepEqual(unhandled, []);
});

test("an abort is noticed before a result that had already arrived is used", async () => {
  const listed = chain(9);
  const controller = new AbortController();
  const reason = new Error("synthetic caller stop");
  // A transport that ignores cancellation. The caller stops while a later read is sent.
  const wire = createWire({ deaf: true, onSend: ({ target }) => { if (target === "s7") controller.abort(reason); } });
  const fetcher = create(wire);
  const node = healthy(listed);
  const poll = follow(fetcher.fetchBatch(controller.signal));
  await turn();
  for (const target of ["list:ADDR", "transaction:s1", "transaction:s3", "transaction:s2"]) {
    const request = wire.find(target);
    request.answer(node(request));
    await turn();
  }
  assert.equal(failure(poll.result), reason, "without waiting for the reads that never end");
  assert.deepEqual(wire.targets(), ["s4", "s5", "s6", "s7"].map((signature) => "transaction:" + signature));
  assert.equal(fetcher.seen(), 0);
  assert.equal(fetcher.status().unresolved, 0);
});

test("a rejected poll cancels its unused reads, and their late failures stay handled", async (t) => {
  const unhandled = watchRejections(t);
  const listed = chain(8);
  for (const deaf of [false, true]) {
    const wire = createWire({ deaf });
    const fetcher = create(wire);
    const controller = new AbortController();
    const poll = follow(fetcher.fetchBatch(controller.signal));
    await turn();
    for (const target of ["list:ADDR", "transaction:s1"]) {
      const request = wire.find(target);
      request.answer(healthy(listed)(request));
      await turn();
    }
    // The last of the window fails first, but the poll reports its oldest failure.
    wire.find("transaction:s6").answer("error");
    await turn();
    assert.equal(poll.result, undefined, "a later failure waits for its turn");
    const unused = ["s3", "s4", "s5"].map((signature) => wire.find("transaction:" + signature));
    wire.find("transaction:s2").answer("error");
    await turn();
    const error = failure(poll.result);
    assert.ok(error instanceof RpcError);
    assert.deepEqual(attemptsOf(error), names(listed).map((signature) => [signature, "fetch-unavailable", signature === "s2" ? 1 : 0]));
    for (const { signal, open } of unused) assert.deepEqual([signal?.aborted, open], [true, deaf]);
    assert.equal(controller.signal.aborted, false, "the caller's own signal is untouched");
    if (deaf) for (const request of unused) request.answer("error");
    await turn();
    assert.equal(wire.of("transaction").length, 6);
  }
  assert.deepEqual(unhandled, []);
});

test("one optional deadline ends a whole window of stalled blocks", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const listed = chain(9);
  const wire = createWire({ deaf: true });
  const node = healthy(listed);
  const poll = follow(create(wire, { metadataTimeoutMs: 2_000 }).fetchBatch());
  await turn();
  while (wire.of("block").length < 1 + LIMIT) {
    const request = wire.open()[0]!;
    request.answer(node(request));
    await turn();
  }
  t.mock.timers.tick(1_999);
  await turn();
  assert.equal(poll.result, undefined);
  t.mock.timers.tick(1);
  await turn();
  const batch = delivered(poll.result);
  assert.deepEqual(names(batch), names(listed));
  assert.deepEqual(batch.map(({ transactionIndex }) => transactionIndex), [1, ...listed.slice(1).map(() => undefined)]);
  assert.equal(wire.of("block").length, 1 + LIMIT, "the spent budget sends no further block read");
  assert.ok(wire.open().every(({ kind, signal }) => kind === "block" && signal?.aborted === true));
});
