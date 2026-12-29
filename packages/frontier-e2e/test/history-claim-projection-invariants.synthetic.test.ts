import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { balanceHistory, boundaries, checkHistory, importHistory, lane, projectClaim, serializeHistory, type Frame } from "./history.synthetic.js";

// Recording, wire format and claim projection of the synthetic history.
// The replay checks have their own file, history-replay-tamper-invariants.
// Expected balances are written by hand or come from the small model below.
type Scope = Parameters<typeof checkHistory>[2];
type Balance = Frame["balances"][number];
type Movement = Frame["movements"][number];

const scope: Scope = { ...lane, project: "synthetic-orchard", path: "dbc-damm", column: "adapter" };
function projectOrchard(genesis: Balance[], frames: Frame[], sink: Scope) {
  return projectClaim(genesis, frames, { ...sink, expectedClaim: { asset: "quote", source: "vault", recipient: "holder" } });
}
const pairs = [["payer", "quote"], ["payer", "base"], ["curve", "quote"], ["curve", "base"], ["vault", "quote"], ["holder", "quote"]] as const;
const start = [1000n, 0n, 0n, 800n, 0n, 0n];
const move = (from: string, to: string, amount: bigint, asset = "quote"): Movement => ({ asset, from, to, amount });
// Per stage: movements, then closing balances in pair order.
const story: readonly (readonly [readonly Movement[], readonly bigint[]])[] = [
  [[], start],
  [[], start],
  [[move("payer", "curve", 40n)], [960n, 0n, 40n, 800n, 0n, 0n]],
  [[], [960n, 0n, 40n, 800n, 0n, 0n]],
  [[], [960n, 0n, 40n, 800n, 0n, 0n]],
  [[move("payer", "curve", 500n), move("curve", "payer", 300n, "base")], [460n, 300n, 540n, 500n, 0n, 0n]],
  [[move("curve", "vault", 9n)], [460n, 300n, 531n, 500n, 9n, 0n]],
  [[move("curve", "payer", 31n)], [491n, 300n, 500n, 500n, 9n, 0n]],
  [[move("vault", "holder", 7n)], [491n, 300n, 500n, 500n, 2n, 7n]],
];
const last = boundaries.length - 1;

// Every call returns fresh objects, so a test may tamper with them freely.
const fundedGenesis = (): Balance[] => pairs.map(([account, asset], j) => ({ account, asset, opening: 0n, closing: start[j] }));
const fullHistory = (tags: Scope = scope): Frame[] => story.map(([movements, closing], i) => ({
  ...tags, ...lane, stage: boundaries[i], movements: structuredClone(movements),
  balances: pairs.map(([account, asset], j) => ({ account, asset, opening: i === 0 ? start[j] : story[i - 1][1][j], closing: closing[j] })),
}));
function recorded(length: number, genesis = fundedGenesis()) {
  const history = balanceHistory(genesis, scope);
  for (let i = 0; i < length; i++) history.record(boundaries[i], structuredClone(story[i][0]));
  return history;
}

// This encoder checks nothing, so it can also write forged histories.
const rawWire = (frames: unknown) => JSON.stringify(frames, (_, value) => typeof value === "bigint" ? String(value) : value);
type Reader = (genesis: Balance[], frames: Frame[], sink: Scope) => unknown;
const readers: Readonly<Record<string, Reader>> = {
  check: (genesis, frames, sink) => checkHistory(genesis, frames, sink, false),
  serialize: serializeHistory,
  import: (genesis, frames, sink) => importHistory(genesis, rawWire(frames), sink),
  resume: (genesis, frames, sink) => balanceHistory(genesis, sink, rawWire(frames)),
  project: projectOrchard,
};
type Refusal = { message?: RegExp | string; actual?: unknown; expected?: unknown };
// Every reader must refuse by itself, whatever ran before it.
function refusedEverywhere(genesis: Balance[], frames: Frame[], sink: Scope, refusal: Refusal, label = "") {
  for (const [name, read] of Object.entries(readers)) {
    assert.throws(() => read(genesis, frames, sink), { name: "AssertionError", ...refusal }, name + " " + label);
  }
}
function freezeDeep<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(freezeDeep);
    Object.freeze(value);
  }
  return value;
}

const badFlags = [{ synthetic: false }, { synthetic: 1 }, { synthetic: "true" }, { synthetic: undefined },
  { profile: "devnet" }, { profile: "localnet" }, { profile: "mainnet" }, { profile: undefined },
  { lane: "rpc" }, { lane: "recorded" }, { lane: "Synthetic" }, { lane: undefined }];

describe("balanceHistory records", () => {
  test("movements alone reproduce the hand-written history", () => {
    const history = balanceHistory(fundedGenesis(), scope);
    for (const [i, stage] of boundaries.entries()) {
      assert.equal(history.coverage(), "unknown", stage);
      history.record(stage, structuredClone(story[i][0]));
      assert.deepEqual(history.snapshot(), fullHistory().slice(0, i + 1), stage);
    }
    assert.equal(history.coverage(), "complete");
  });

  test("a stage waits for its predecessor and leaves no trace", () => {
    let checked = 0;
    for (let length = 0; length < boundaries.length; length++) {
      const history = recorded(length);
      const early = [...boundaries.slice(length + 1), "settled", "Curve", ""] as Frame["stage"][];
      for (const stage of early) {
        assert.throws(() => history.record(stage), { name: "AssertionError", message: "unknown predecessor" }, length + " " + stage);
        checked++;
      }
      assert.deepEqual(history.snapshot(), fullHistory().slice(0, length));
      assert.equal(history.coverage(), "unknown");
    }
    assert.equal(checked, 63);
  });

  test("an equal replay changes nothing and a changed one is refused", () => {
    const history = recorded(boundaries.length);
    let checked = 0;
    for (const [i, stage] of boundaries.entries()) {
      history.record(stage, structuredClone(story[i][0]));
      const changes: Movement[][] = [[...story[i][0], move("payer", "curve", 0n)], [...story[i][0], move("payer", "curve", 1n)]];
      if (story[i][0].length > 0) {
        const [head, ...rest] = story[i][0];
        changes.push([], [{ ...head, amount: head.amount + 1n }, ...rest], [{ ...head, amount: head.amount - 1n }, ...rest],
          [{ ...head, from: head.to, to: head.from }, ...rest], [{ ...head, to: head.from }, ...rest]);
      }
      for (const movements of changes) {
        assert.throws(() => history.record(stage, movements), { name: "AssertionError", message: /^changed replay/ }, stage);
        checked++;
      }
    }
    assert.equal(checked, 43);
    assert.deepEqual(history.snapshot(), fullHistory());
    assert.equal(history.coverage(), "complete");
  });

  test("a refused movement leaves no trace and allows a retry", () => {
    const history = recorded(5);
    for (const [movement, name, message] of [
      [move("payer", "curve", 961n), "AssertionError", /^unfunded movement/],
      [move("vault", "curve", 1n), "AssertionError", /^unfunded movement/],
      [move("payer", "stranger", 1n), "AssertionError", /^unknown account/],
      [move("payer", "vault", 1n, "gas"), "AssertionError", /^unknown account/],
      [move("payer", "curve", -1n), "AssertionError", /m\.amount/],
      [move("payer", "curve", 1 as unknown as bigint), "TypeError", /BigInt/],
    ] as const) {
      assert.throws(() => history.record("matched", [movement]), { name, message }, String(message));
      assert.deepEqual(history.snapshot(), fullHistory().slice(0, 5));
    }
    history.record("matched", structuredClone(story[5][0]));
    assert.deepEqual(history.snapshot(), fullHistory().slice(0, 6));
  });

  test("observed rows must be the touched pairs with exact values", () => {
    // The matched stage touches the first four pairs.
    const observed = () => fullHistory()[5].balances.slice(0, 4);
    const attempt = (rows: Balance[]) => {
      const history = recorded(5);
      history.record("matched", structuredClone(story[5][0]), rows);
      return history.snapshot();
    };
    assert.deepEqual(attempt(observed()), fullHistory().slice(0, 6));
    assert.deepEqual(attempt(observed().reverse()), fullHistory().slice(0, 6));
    const untouched = fullHistory()[5].balances[4];
    assert.throws(() => attempt([]), { message: /^incomplete observation/ });
    assert.throws(() => attempt([...observed(), untouched]), { message: /^incomplete observation/ });
    for (let j = 0; j < 4; j++) {
      const others = observed().filter((_, i) => i !== j);
      assert.throws(() => attempt(others), { message: /^incomplete observation/ });
      assert.throws(() => attempt([...others, untouched]), { message: /^unexpected observation/ });
      assert.throws(() => attempt([...others, { ...others[0] }]), { message: /^unexpected observation/ });
      for (const delta of [-1n, 1n]) {
        const opening = observed(), closing = observed();
        opening[j].opening += delta;
        closing[j].closing += delta;
        assert.throws(() => attempt(opening), { message: /^discontinuous opening/ });
        assert.throws(() => attempt(closing), { message: /^unexplained closing/ });
      }
    }
  });

  test("later changes to caller objects cannot rewrite the history", () => {
    const genesis = fundedGenesis(), history = recorded(5, genesis);
    const movements = structuredClone(story[5][0]) as Movement[];
    const observed = fullHistory()[5].balances.slice(0, 4);
    history.record("matched", movements, observed);
    movements[0].amount = 1n;
    movements.pop();
    observed[0].closing = 1n;
    const copy = history.snapshot();
    copy[5].balances[0].closing = 1n;
    copy.pop();
    assert.deepEqual(history.snapshot(), fullHistory().slice(0, 6));
    // The genesis stays shared, so a changed one stops the recording.
    genesis[0].closing += 1n;
    assert.throws(() => history.record("ledger", structuredClone(story[6][0])), { message: /^discontinuous opening/ });
    genesis[0].closing -= 1n;
    history.record("ledger", structuredClone(story[6][0]));
    assert.deepEqual(history.snapshot(), fullHistory().slice(0, 7));
  });

  test("a restart from any wire cut gives the same bytes", () => {
    const uninterrupted = serializeHistory(fundedGenesis(), recorded(boundaries.length).snapshot(), scope);
    for (let cut = 0; cut <= boundaries.length; cut++) {
      const wire = serializeHistory(fundedGenesis(), recorded(cut).snapshot(), scope);
      const resumed = balanceHistory(fundedGenesis(), scope, wire);
      assert.equal(resumed.coverage(), cut === boundaries.length ? "complete" : "unknown");
      assert.deepEqual(resumed.snapshot(), fullHistory().slice(0, cut));
      // The restarted run repeats earlier stages before it continues.
      for (const [i, stage] of boundaries.entries()) resumed.record(stage, structuredClone(story[i][0]));
      assert.equal(serializeHistory(fundedGenesis(), resumed.snapshot(), scope), uninterrupted, "cut " + cut);
    }
  });
});

describe("history wire", () => {
  test("the wire text is exact and keeps amounts above 64 bits", () => {
    const genesis: Balance[] = [{ account: "a", asset: "q", opening: 0n, closing: 18446744073709551617n }, { account: "b", asset: "q", opening: 0n, closing: 0n }];
    const history = balanceHistory(genesis, { ...lane, project: "p", path: "r", column: "c" });
    history.record("curve", [{ asset: "q", from: "a", to: "b", amount: 9007199254740993n }]);
    const wire = '[{"synthetic":true,"profile":"test","lane":"synthetic","project":"p","path":"r","column":"c","stage":"curve",'
      + '"balances":[{"account":"a","asset":"q","opening":"18446744073709551617","closing":"18437736874454810624"},'
      + '{"account":"b","asset":"q","opening":"0","closing":"9007199254740993"}],'
      + '"movements":[{"asset":"q","from":"a","to":"b","amount":"9007199254740993"}]}]';
    const sink = { ...lane, project: "p", path: "r", column: "c" };
    assert.equal(serializeHistory(genesis, history.snapshot(), sink), wire);
    const [frame] = importHistory(genesis, wire, sink);
    assert.deepEqual(frame.balances.map(b => [b.opening, b.closing]), [[18446744073709551617n, 18437736874454810624n], [0n, 9007199254740993n]]);
    assert.deepEqual(frame.movements.map(m => m.amount), [9007199254740993n]);
  });

  test("every prefix round trips to equal frames and equal bytes", () => {
    for (let length = 0; length <= boundaries.length; length++) {
      const genesis = freezeDeep(fundedGenesis()), frames = freezeDeep(fullHistory().slice(0, length));
      const wire = serializeHistory(genesis, frames, scope);
      assert.equal(wire, rawWire(frames));
      const restored = importHistory(genesis, wire, scope);
      assert.deepEqual(restored, fullHistory().slice(0, length));
      assert.equal(serializeHistory(genesis, restored, scope), wire);
      // Spacing carries no meaning.
      assert.deepEqual(importHistory(genesis, JSON.stringify(JSON.parse(wire), null, 2), scope), restored);
      if (length < boundaries.length) assert.throws(() => projectOrchard(genesis, restored, scope), { message: /^unknown stage/ });
    }
  });

  test("a wire cut short at any character is refused", () => {
    const genesis = fundedGenesis(), wire = serializeHistory(genesis, fullHistory(), scope);
    assert.ok(wire.length > 3000);
    for (let cut = 0; cut < wire.length; cut++) {
      assert.throws(() => importHistory(genesis, wire.slice(0, cut), scope), { name: "SyntaxError" }, "cut " + cut);
    }
  });

  test("malformed text and wrong shapes are refused", () => {
    const genesis = fundedGenesis(), wire = serializeHistory(genesis, fullHistory(), scope);
    for (const text of ["[] []", "[,]", "['curve']", "[NaN]", "undefined", "\ufeff" + wire, wire + wire, wire + "]", "x" + wire, wire.replace("}]", "},]")]) {
      assert.throws(() => importHistory(genesis, text, scope), { name: "SyntaxError" }, text.slice(0, 12));
    }
    for (const root of ["null", "true", "9", '"[]"', "{}", '{"length":0}', '{"0":{"stage":"curve"},"length":1}', JSON.stringify(wire)]) {
      assert.throws(() => importHistory(genesis, root, scope), { name: "AssertionError", message: "invalid snapshot" }, root.slice(0, 12));
    }
    for (const entry of ["1", "[]", "{}", '"curve"']) {
      assert.throws(() => importHistory(genesis, "[" + entry + "]", scope), { name: "AssertionError", expected: "curve" }, entry);
    }
    assert.throws(() => importHistory(genesis, "[null]", scope), { name: "TypeError" });
    // A frame, row or movement without one of its fields is refused too.
    const pristine = (): Record<string, any>[] => JSON.parse(wire);
    let checked = 0;
    for (let index = 0; index < boundaries.length; index++) {
      const targets: ((frames: Record<string, any>[]) => Record<string, unknown>)[] = [frames => frames[index], frames => frames[index].balances[0]];
      if (story[index][0].length > 0) targets.push(frames => frames[index].movements[0]);
      for (const target of targets) for (const field of Object.keys(target(pristine()))) {
        const forged = pristine();
        delete target(forged)[field];
        const name = ["balances", "movements"].includes(field) ? "TypeError" : "AssertionError";
        assert.throws(() => importHistory(genesis, JSON.stringify(forged), scope), { name }, index + " " + field);
        checked++;
      }
    }
    assert.equal(checked, 9 * 9 + 9 * 4 + 5 * 4);
  });

  test("only canonical decimal strings are read as amounts", () => {
    const genesis = fundedGenesis(), wire = serializeHistory(genesis, fullHistory(), scope);
    const spellings = ["+7", " 7", "7 ", "7\n", "7n", "7.", "7e0", "0x7", "07", "-0", "-7", "1_0", "\u0667", "\uff17", "",
      7, 0, true, false, null, [], ["7"], {}, { amount: "7" }];
    let checked = 0;
    for (const spelling of spellings) for (const field of ["opening", "closing", "amount"]) {
      const forged = JSON.parse(wire);
      const row = field === "amount" ? forged[last].movements[0] : forged[last].balances[5];
      assert.ok(typeof row[field] === "string");
      row[field] = spelling;
      assert.throws(() => importHistory(genesis, JSON.stringify(forged), scope),
        { name: "AssertionError", message: "invalid wire amount" }, field + " " + JSON.stringify(spelling));
      checked++;
    }
    assert.equal(checked, 72);
  });

  test("a repeated wire key cannot smuggle in a second amount", () => {
    const genesis = fundedGenesis(), wire = serializeHistory(genesis, fullHistory(), scope);
    const only = '"amount":"7"';
    assert.equal(wire.split(only).length, 2);
    // JSON keeps the last value, and the replay checks that one.
    // The first value is lost.
    assert.throws(() => importHistory(genesis, wire.replace(only, only + ',"amount":"8"'), scope), { message: /^unexplained closing/ });
    const restored = importHistory(genesis, wire.replace(only, '"amount":"8",' + only), scope);
    assert.deepEqual(restored, fullHistory());
    assert.equal(serializeHistory(genesis, restored, scope), wire);
  });

  test("genesis values no wire can carry are never restored", () => {
    for (const closing of [-5n, 5 as unknown as bigint]) {
      const genesis: Balance[] = [{ account: "a", asset: "q", opening: 0n, closing }];
      const history = balanceHistory(genesis, scope);
      assert.throws(() => history.record("curve"), { name: "AssertionError", message: "invalid genesis closing" });
      assert.deepEqual(history.snapshot(), []);
      const wire = rawWire([{ ...scope, stage: "curve", balances: [{ ...genesis[0], opening: closing }], movements: [] }]);
      assert.throws(() => importHistory(genesis, wire, scope), { name: "AssertionError", message: "invalid wire amount" });
    }
  });
});

describe("history scope and genesis binding", () => {
  test("a history belongs to exactly one genesis", () => {
    const alter = (change: (genesis: Balance[]) => void) => {
      const genesis = fundedGenesis();
      change(genesis);
      return genesis;
    };
    let checked = 0;
    const refused = (genesis: Balance[], refusal: Refusal) => {
      refusedEverywhere(genesis, fullHistory(), scope, refusal, "genesis " + checked);
      checked++;
    };
    for (let j = 0; j < pairs.length; j++) {
      for (const delta of [-1n, 1n]) {
        const message = start[j] + delta < 0n ? /^invalid genesis closing/ : /^discontinuous opening/;
        refused(alter(g => { g[j].closing += delta; }), { message });
      }
      refused(alter(g => { g.splice(j, 1); }), { message: /^unknown or duplicate balance/ });
      refused(alter(g => { g[j].account += "-2"; }), { message: /^unknown or duplicate balance/ });
      refused(alter(g => { g[j].asset += "-2"; }), { message: /^unknown or duplicate balance/ });
      refused(alter(g => { g.push({ ...g[j] }); }), { actual: 6, expected: 7 });
    }
    refused(alter(g => { g.push({ account: "stranger", asset: "quote", opening: 0n, closing: 0n }); }), { message: /^unknown balance/ });
    // The totals still agree here, but the owners do not.
    refused(alter(g => { [g[0].closing, g[2].closing] = [g[2].closing, g[0].closing]; }), { message: /^discontinuous opening/ });
    refused([], { message: /^unknown or duplicate balance/ });
    assert.equal(checked, 39);
    for (const read of Object.values(readers)) assert.doesNotThrow(() => read(fundedGenesis(), fullHistory(), scope));
  });

  test("a history is read back only under its own three tags", () => {
    const tags = [["orchard", "dbc", "adapter"], ["orchard-2", "dbc", "adapter"], ["orchard", "raydium", "adapter"], ["orchard", "dbc", "exact"],
      // Lookalikes: swapped, recased, padded, same when joined, and decomposed.
      ["dbc", "orchard", "adapter"], ["Orchard", "dbc", "adapter"], ["orchard ", "dbc", "adapter"], ["orchard:dbc", "", "adapter"],
      ["orchard", "dbc:", "adapter"], ["caf\u00e9", "dbc", "adapter"], ["cafe\u0301", "dbc", "adapter"]];
    const scopes: Scope[] = tags.map(([project, path, column]) => ({ ...lane, project, path, column }));
    let foreign = 0;
    for (const owner of scopes) for (const sink of scopes) {
      const frames = fullHistory(owner);
      if (owner === sink) {
        for (const read of Object.values(readers)) assert.doesNotThrow(() => read(fundedGenesis(), frames, sink));
        assert.equal(projectOrchard(fundedGenesis(), frames, sink).project, owner.project);
        continue;
      }
      refusedEverywhere(fundedGenesis(), frames, sink, { message: /^foreign history/ }, JSON.stringify([owner.project, sink.project]));
      foreign++;
    }
    assert.equal(foreign, 110);
  });

  test("one foreign or non-synthetic frame spoils the whole history", () => {
    let checked = 0;
    for (let index = 0; index < boundaries.length; index++) {
      for (const patch of [{ project: "other" }, { path: "other" }, { column: "other" }, { project: undefined }, { path: null }, { column: 0 }]) {
        const frames = fullHistory();
        Object.assign(frames[index], patch);
        refusedEverywhere(fundedGenesis(), frames, scope, { message: /^foreign history/ }, index + " " + JSON.stringify(patch));
        checked++;
      }
      for (const patch of badFlags) {
        const frames = fullHistory();
        Object.assign(frames[index], patch);
        refusedEverywhere(fundedGenesis(), frames, scope, { expected: [true, "test", "synthetic"] }, index + " " + JSON.stringify(patch));
        checked++;
      }
    }
    assert.equal(checked, 162);
  });

  test("a non-synthetic sink is refused before anything is read", () => {
    const sinks = [...badFlags.map(patch => ({ ...scope, ...patch })), {}, null, undefined] as unknown as Scope[];
    assert.equal(sinks.length, 15);
    for (const [index, sink] of sinks.entries()) {
      const label = "sink " + index;
      const required = { name: "AssertionError", message: "synthetic sink required" };
      refusedEverywhere(fundedGenesis(), fullHistory(), sink, required, label);
      // Broken input would give another error if it were read first.
      assert.throws(() => importHistory(fundedGenesis(), "not json", sink), required, label);
      assert.throws(() => serializeHistory([], fullHistory(), sink), required, label);
      assert.throws(() => projectOrchard(fundedGenesis(), [], sink), required, label);
      const history = balanceHistory(fundedGenesis(), sink);
      assert.throws(() => history.record("curve"), required, label);
      assert.deepEqual(history.snapshot(), []);
    }
  });
});

describe("history stage order", () => {
  // Nothing moves here, so only the labels can cause a refusal.
  const genesis: Balance[] = [{ account: "payer", asset: "quote", opening: 5n, closing: 5n }];
  const labelled = (stages: readonly Frame["stage"][]): Frame[] =>
    stages.map(stage => ({ ...scope, ...lane, stage, balances: structuredClone(genesis), movements: [] }));
  // The first position whose label differs from the fixed order.
  const misplaced = (stages: readonly Frame["stage"][]) => {
    const at = stages.findIndex((stage, i) => stage !== boundaries[i]);
    return at < 0 ? undefined : { actual: stages[at], expected: boundaries[at] };
  };
  const partialReaders = Object.entries(readers).filter(([name]) => name !== "project");

  test("of all 512 stage selections only the ten prefixes pass", () => {
    let prefixes = 0, refusals = 0;
    for (let mask = 0; mask < 512; mask++) {
      const stages = boundaries.filter((_, i) => mask & (1 << i)), frames = labelled(stages);
      // A prefix is a run of low bits.
      const prefix = (mask & (mask + 1)) === 0, wrong = misplaced(stages);
      assert.equal(wrong === undefined, prefix);
      for (const [name, read] of partialReaders) {
        if (prefix) assert.doesNotThrow(() => read(genesis, frames, scope), name + " " + mask);
        else assert.throws(() => read(genesis, frames, scope), { name: "AssertionError", ...wrong }, name + " " + mask);
      }
      if (mask === 511) assert.doesNotThrow(() => checkHistory(genesis, frames, scope));
      else for (const complete of [() => checkHistory(genesis, frames, scope), () => projectOrchard(genesis, frames, scope)]) {
        assert.throws(complete, { name: "AssertionError", message: /^unknown stage/ }, String(mask));
      }
      if (prefix) prefixes++;
      else refusals++;
    }
    assert.deepEqual([prefixes, refusals], [10, 502]);
  });

  test("any swap, repeat or move of a stage is refused", () => {
    const refused = (stages: readonly Frame["stage"][]) => {
      const frames = labelled(stages), wrong = misplaced(stages);
      assert.ok(wrong, stages.join());
      for (const [name, read] of partialReaders) assert.throws(() => read(genesis, frames, scope), { name: "AssertionError", ...wrong }, name + " " + stages.join());
      const whole = stages.length === boundaries.length ? wrong : { message: /^unknown stage/ };
      assert.throws(() => checkHistory(genesis, frames, scope), { name: "AssertionError", ...whole }, stages.join());
      assert.throws(() => projectOrchard(genesis, frames, scope), { name: "AssertionError", ...whole }, stages.join());
    };
    let swaps = 0, repeats = 0, moves = 0;
    for (let i = 0; i < boundaries.length; i++) {
      for (let j = i + 1; j < boundaries.length; j++) {
        const swapped = [...boundaries];
        [swapped[i], swapped[j]] = [swapped[j], swapped[i]];
        refused(swapped);
        swaps++;
      }
      for (let at = 0; at <= boundaries.length; at++) {
        refused([...boundaries.slice(0, at), boundaries[i], ...boundaries.slice(at)]);
        repeats++;
      }
      for (let at = 0; at < boundaries.length; at++) {
        if (at === i) continue;
        const others = boundaries.filter((_, k) => k !== i);
        refused([...others.slice(0, at), boundaries[i], ...others.slice(at)]);
        moves++;
      }
    }
    assert.deepEqual([swaps, repeats, moves], [36, 90, 72]);
  });
});

describe("claim projection", () => {
  const expected = { synthetic: true, profile: "test", project: "synthetic-orchard", amount: 7n, status: "synthetic" };

  test("the projection is exact, repeatable, frozen and detached", () => {
    const genesis = freezeDeep(fundedGenesis()), frozen = freezeDeep(fullHistory());
    assert.deepEqual(projectOrchard(genesis, frozen, scope), expected);
    assert.deepEqual(projectOrchard(genesis, frozen, scope), expected);
    assert.deepEqual(projectOrchard(genesis, importHistory(genesis, serializeHistory(genesis, frozen, scope), scope), scope), expected);
    assert.deepEqual(projectOrchard(genesis, recorded(boundaries.length).snapshot(), scope), expected);
    // Row order carries no meaning.
    const reordered = fullHistory().map(frame => ({ ...frame, balances: [...frame.balances].reverse() }));
    assert.deepEqual(projectOrchard([...genesis].reverse(), reordered, scope), expected);
    const frames = fullHistory(), claim = projectOrchard(genesis, frames, scope);
    assert.ok(Object.isFrozen(claim));
    assert.throws(() => Object.assign(claim, { amount: 8n }), { name: "TypeError" });
    frames[last].movements[0].amount = 8n;
    frames[last].project = "other";
    assert.deepEqual(claim, expected);
    assert.throws(() => projectOrchard(genesis, frames, scope), { message: /^foreign history/ });
  });

  test("the projected amount equals the vault debit and the holder credit", () => {
    const row = (frame: Frame, account: string) => frame.balances.find(b => b.account === account && b.asset === "quote")!;
    for (let amount = 0n; amount <= 9n; amount++) {
      const history = recorded(last);
      history.record("claim", [move("vault", "holder", amount)]);
      const frames = history.snapshot(), vault = row(frames[last], "vault"), holder = row(frames[last], "holder");
      assert.equal(projectOrchard(fundedGenesis(), frames, scope).amount, amount);
      assert.deepEqual([vault.opening, vault.closing, holder.opening, holder.closing], [9n, 9n - amount, 0n, amount]);
      for (const frame of frames) for (const [asset, supply] of [["quote", 1000n], ["base", 800n]] as const) {
        assert.equal(frame.balances.filter(b => b.asset === asset).reduce((sum, b) => sum + b.closing, 0n), supply, frame.stage);
      }
    }
    // One unit above the vault balance cannot be recorded or forged.
    assert.throws(() => recorded(last).record("claim", [move("vault", "holder", 10n)]), { message: /^unfunded movement/ });
    const forged = fullHistory();
    forged[last].movements = [move("vault", "holder", 10n)];
    row(forged[last], "vault").closing = -1n;
    row(forged[last], "holder").closing = 10n;
    assert.throws(() => projectOrchard(fundedGenesis(), forged, scope), { message: /^unfunded movement/ });
  });

  test("a claim needs exactly one delivery", () => {
    for (const amounts of [[], [3n, 4n], [7n, 0n], [2n, 2n, 3n]]) {
      const history = recorded(last);
      history.record("claim", amounts.map(amount => move("vault", "holder", amount)));
      assert.equal(history.coverage(), "complete");
      const frames = history.snapshot();
      assert.doesNotThrow(() => checkHistory(fundedGenesis(), frames, scope));
      assert.throws(() => projectOrchard(fundedGenesis(), frames, scope), { message: /^expected one claim delivery/ }, String(amounts));
    }
  });

  test("no one-unit change anywhere survives to a projection", () => {
    let checked = 0;
    const refused = (frames: Frame[], message: RegExp, label: string) => {
      refusedEverywhere(fundedGenesis(), frames, scope, { message }, label);
      checked++;
    };
    for (let index = 0; index < boundaries.length; index++) for (const delta of [-1n, 1n]) {
      for (let j = 0; j < pairs.length; j++) {
        const opening = fullHistory(), closing = fullHistory();
        opening[index].balances[j].opening += delta;
        closing[index].balances[j].closing += delta;
        // The wire refuses a balance below zero before any replay.
        const below = (value: bigint) => value < 0n ? "|^invalid wire amount" : "";
        refused(opening, new RegExp("^discontinuous opening" + below(opening[index].balances[j].opening)), [index, j, "opening", delta].join(" "));
        refused(closing, new RegExp("^unexplained closing" + below(closing[index].balances[j].closing)), [index, j, "closing", delta].join(" "));
      }
      for (let k = 0; k < story[index][0].length; k++) {
        const frames = fullHistory();
        frames[index].movements[k].amount += delta;
        refused(frames, /^unexplained closing/, [index, k, "amount", delta].join(" "));
      }
    }
    assert.equal(checked, 9 * 2 * 12 + 2 * 6);
    // A redirected delivery keeps every total and is still refused.
    const redirected = fullHistory();
    redirected[last].movements[0].to = "payer";
    refused(redirected, /^unexplained closing/, "redirected");
  });

  test("random funded histories agree with a separate balance model", () => {
    const accounts = ["a", "b", "c"], assets = ["x", "y"];
    const step = fc.record({ asset: fc.nat({ max: 1 }), from: fc.nat({ max: 2 }), to: fc.nat({ max: 2 }), share: fc.nat({ max: 100 }) });
    const funds = fc.array(fc.bigInt({ min: 0n, max: 1n << 160n }), { minLength: 6, maxLength: 6 });
    const steps = fc.array(fc.array(step, { maxLength: 4 }), { minLength: last, maxLength: last });
    const tamper = fc.record({ frame: fc.nat({ max: last }), row: fc.nat({ max: 5 }), field: fc.constantFrom("opening", "closing"), delta: fc.constantFrom(-1n, 1n) });
    let moved = 0;
    fc.assert(fc.property(funds, steps, step, tamper, (opening, early, claim, change) => {
      const held = opening.slice(), slot = (account: number, asset: number) => asset * 3 + account;
      const name = (index: number) => ({ account: accounts[index % 3], asset: assets[Math.floor(index / 3)] });
      const genesis = held.map((closing, i) => ({ ...name(i), opening: 0n, closing }));
      const history = balanceHistory(genesis, scope);
      const model = [...early, [claim]].map((plan, i) => {
        const before = held.slice();
        const movements = plan.map(({ asset, from, to, share }) => {
          const amount = held[slot(from, asset)] * BigInt(share) / 100n;
          held[slot(from, asset)] -= amount;
          held[slot(to, asset)] += amount;
          if (amount > 0n && from !== to) moved++;
          return { asset: assets[asset], from: accounts[from], to: accounts[to], amount };
        });
        history.record(boundaries[i], movements);
        return { ...scope, stage: boundaries[i], balances: held.map((closing, j) => ({ ...name(j), opening: before[j], closing })), movements };
      });
      const frames = history.snapshot();
      assert.deepEqual(frames, model);
      const wire = serializeHistory(genesis, frames, scope), restored = importHistory(genesis, wire, scope);
      assert.deepEqual(restored, model);
      const expectedClaim = { asset: assets[claim.asset], source: accounts[claim.from], recipient: accounts[claim.to] };
      const project = () => projectClaim(genesis, restored, { ...scope, expectedClaim });
      if (claim.from === claim.to) assert.throws(project, /invalid claim expectation/);
      else assert.equal(project().amount, model[last].movements[0].amount);
      const forged = JSON.parse(wire);
      const row = forged[change.frame].balances[change.row];
      row[change.field] = String(BigInt(row[change.field]) + change.delta);
      assert.throws(() => importHistory(genesis, JSON.stringify(forged), scope),
        { name: "AssertionError", message: /^(discontinuous opening|unexplained closing|invalid wire amount)/ });
    }), { seed: 2610, numRuns: 200 });
    assert.ok(moved > 1000, "the sample must move funds");
  });

  test("import rejects extra fields and requires real lists before projection", () => {
    const genesis = fundedGenesis(), wire = serializeHistory(genesis, fullHistory(), scope);
    const extended = JSON.parse(wire);
    extended[last].note = "extra";
    extended[last].movements[0].memo = "extra";
    extended[last].movements[0].index = "0";
    extended[last].balances[0].note = "extra";
    assert.throws(() => importHistory(genesis, JSON.stringify(extended), scope), /unlisted history field/);
    const hollow = JSON.parse(wire);
    hollow[0].movements = "";
    assert.throws(() => importHistory(genesis, JSON.stringify(hollow), scope), TypeError);
    const other = recorded(last);
    other.record("claim", [move("curve", "payer", 7n, "base")]);
    assert.throws(() => projectOrchard(genesis, other.snapshot(), scope), /claim delivery mismatch/);
    // An empty snapshot fits every genesis, and it proves nothing.
    assert.deepEqual(importHistory([], "[]", { ...scope, project: "other" }), []);
    assert.equal(balanceHistory([], scope, "[]").coverage(), "unknown");
  });
});
