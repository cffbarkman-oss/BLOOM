import test from "node:test";
import assert from "node:assert/strict";
import { boundaries, checkHistory, importHistory, lane, projectClaim, serializeHistory, type Frame } from "./history.synthetic.js";

// Class C2 invariants for the synthetic history checker. Devnet and synthetic data only.
// The fixture below is written by hand. It never derives balances from the checker.
type Scope = Parameters<typeof checkHistory>[2];
type Balance = Frame["balances"][number];
type Movement = Frame["movements"][number];

const scope = { ...lane, project: "synthetic-project", path: "dbc-damm", column: "adapter" } as const;
const pairs = [["payer", "quote"], ["payer", "base"], ["pool", "quote"], ["pool", "base"],
  ["owed", "quote"], ["creator", "quote"], ["successor", "quote"]] as const;
const start = [1000n, 0n, 0n, 800n, 0n, 0n, 0n];
const move = (from: string, to: string, amount: bigint, asset = "quote"): Movement => ({ asset, from, to, amount });
// Per stage: movements, then closing balances in pair order.
// Sources keep spare funds, so small tampers stay funded.
const story: readonly (readonly [readonly Movement[], readonly bigint[]])[] = [
  [[], start],
  [[], start],
  [[move("payer", "pool", 100n)], [900n, 0n, 100n, 800n, 0n, 0n, 0n]],
  [[], [900n, 0n, 100n, 800n, 0n, 0n, 0n]],
  [[], [900n, 0n, 100n, 800n, 0n, 0n, 0n]],
  [[move("payer", "pool", 300n), move("pool", "payer", 240n, "base")], [600n, 240n, 400n, 560n, 0n, 0n, 0n]],
  [[move("pool", "owed", 10n)], [600n, 240n, 390n, 560n, 10n, 0n, 0n]],
  [[move("pool", "successor", 150n)], [600n, 240n, 240n, 560n, 10n, 0n, 150n]],
  [[move("owed", "creator", 4n)], [600n, 240n, 240n, 560n, 6n, 4n, 150n]],
];

// Every call returns fresh objects, so a test may tamper with them freely.
const fundedGenesis = (): Balance[] => pairs.map(([account, asset], j) => ({ account, asset, opening: 0n, closing: start[j] }));
const fullHistory = (): Frame[] => story.map(([movements, closing], i) => ({
  ...scope, stage: boundaries[i], movements: structuredClone(movements),
  balances: pairs.map(([account, asset], j) => ({ account, asset, opening: i === 0 ? start[j] : story[i - 1][1][j], closing: closing[j] })),
}));

// Small cases use one quote asset.
// Rows are [account, opening, closing].
const holdings = (...rows: [string, bigint][]): Balance[] => rows.map(([account, closing]) => ({ account, asset: "quote", opening: closing, closing }));
const rowsOf = (...rows: [string, bigint, bigint][]): Balance[] => rows.map(([account, opening, closing]) => ({ account, asset: "quote", opening, closing }));
const first = (balances: Balance[], movements: readonly Movement[] = []): Frame[] => [{ ...scope, stage: boundaries[0], balances, movements }];
const idle = (genesis: Balance[]): Frame[] => boundaries.map(stage => ({ ...scope, stage, balances: structuredClone(genesis), movements: [] }));

const partial = (genesis: Balance[], frames: Frame[]) => checkHistory(genesis, frames, scope, false);
const refused = (genesis: Balance[], frames: Frame[], message: RegExp, label?: string) =>
  assert.throws(() => partial(genesis, frames), { name: "AssertionError", message }, label);

function freezeDeep<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(freezeDeep);
    Object.freeze(value);
  }
  return value;
}

test("the hand-built history passes whole and at every prefix", () => {
  const genesis = fundedGenesis(), frames = fullHistory();
  assert.equal(frames.length, 9);
  assert.doesNotThrow(() => checkHistory(genesis, frames, scope));
  for (let length = 0; length <= 9; length++) {
    assert.doesNotThrow(() => partial(genesis, frames.slice(0, length)), "prefix " + length);
    if (length < 9) assert.throws(() => checkHistory(genesis, frames.slice(0, length), scope), /^AssertionError.*: unknown stage/);
  }
  // Conservation: no stage creates or destroys a unit of either asset.
  for (const frame of frames) for (const [asset, supply] of [["quote", 1000n], ["base", 800n]] as const) {
    assert.equal(frame.balances.filter(b => b.asset === asset).reduce((sum, b) => sum + b.closing, 0n), supply, frame.stage);
  }
  // Row order is irrelevant. Only the pair matters.
  assert.doesNotThrow(() => checkHistory([...genesis].reverse(),
    frames.map(frame => ({ ...frame, balances: [...frame.balances].reverse() })), scope));
});

test("accepted and refused checks leave caller arrays untouched", () => {
  const genesis = fundedGenesis(), frames = fullHistory(), destination = { ...scope };
  // A slice is a new outer array, so it needs its own freeze and comparison.
  const prefix = frames.slice(0, 4);
  const tampered = fullHistory();
  tampered[8].balances[5].closing += 1n;
  const before = structuredClone({ genesis, frames, prefix, destination, tampered });
  freezeDeep({ genesis, frames, prefix, destination, tampered });
  // A write to a frozen row or array would throw a TypeError here.
  checkHistory(genesis, frames, destination);
  checkHistory(genesis, prefix, destination, false);
  checkHistory(genesis, frames, destination);
  assert.throws(() => checkHistory(genesis, tampered, destination), { name: "AssertionError", message: /^unexplained closing/ });
  assert.deepEqual({ genesis, frames, prefix, destination, tampered }, before);
});

test("the destination flags must be exact and are checked first", () => {
  const patches = [{ synthetic: false }, { synthetic: "true" }, { synthetic: 1 }, { synthetic: undefined },
    { profile: "devnet" }, { profile: "localnet" }, { profile: "mainnet" }, { profile: "TEST" }, { profile: undefined },
    { lane: "rpc" }, { lane: "recorded" }, { lane: "Synthetic" }, { lane: undefined }];
  const duplicated = [...fundedGenesis(), ...fundedGenesis()];
  const destinations: unknown[] = [...patches.map(patch => ({ ...scope, ...patch })), {}, null, undefined];
  assert.equal(destinations.length, 16);
  for (const [index, destination] of destinations.entries()) {
    // The genesis is also broken, so the sink refusal must come before any replay.
    for (const complete of [true, false]) {
      assert.throws(() => checkHistory(duplicated, [], destination as Scope, complete),
        { name: "AssertionError", message: /^synthetic sink required/ }, "destination " + index);
    }
  }
});

test("each frame must repeat the three synthetic flags exactly", () => {
  const patches = [{ synthetic: false }, { synthetic: 1 }, { synthetic: "true" }, { synthetic: undefined },
    { profile: "devnet" }, { profile: "localnet" }, { profile: "mainnet" }, { profile: undefined },
    { lane: "rpc" }, { lane: "recorded" }, { lane: undefined }];
  let checked = 0;
  for (let index = 0; index < boundaries.length; index++) for (const patch of patches) {
    const frames = fullHistory();
    Object.assign(frames[index], patch);
    assert.throws(() => checkHistory(fundedGenesis(), frames, scope),
      { name: "AssertionError", operator: "deepStrictEqual", expected: [true, "test", "synthetic"] });
    checked++;
  }
  assert.equal(checked, 99);
});

test("frames from another project, path or column are foreign", () => {
  const patches = [{ project: "other-project" }, { path: "other-path" }, { column: "other-column" }, { project: undefined }];
  let checked = 0;
  for (let index = 0; index < boundaries.length; index++) for (const patch of patches) {
    const frames = fullHistory();
    Object.assign(frames[index], patch);
    refused(fundedGenesis(), frames, /^foreign history/);
    checked++;
  }
  assert.equal(checked, 36);
});

test("only the fixed stage label is accepted at each position", () => {
  // Idle frames differ only in their labels.
  const genesis = holdings(["payer", 5n]);
  let checked = 0;
  for (const [index, expected] of boundaries.entries()) {
    for (const label of [...boundaries, "settled", undefined]) {
      if (label === expected) continue;
      const frames = idle(genesis);
      Object.assign(frames[index], { stage: label });
      assert.throws(() => checkHistory(genesis, frames, scope), { name: "AssertionError", actual: label, expected });
      checked++;
    }
  }
  assert.equal(checked, 90);
});

test("skipped, swapped, repeated and suffix-only stages are refused", () => {
  const genesis = fundedGenesis();
  const misplaced = (frames: Frame[], index: number) => assert.throws(() => partial(genesis, frames),
    { name: "AssertionError", actual: frames[index].stage, expected: boundaries[index] });
  for (let index = 0; index < 8; index++) {
    const swapped = fullHistory();
    [swapped[index], swapped[index + 1]] = [swapped[index + 1], swapped[index]];
    misplaced(swapped, index);
    const skipped = fullHistory().filter((_, i) => i !== index);
    misplaced(skipped, index);
    assert.throws(() => checkHistory(genesis, skipped, scope), /: unknown stage/);
    const repeated = fullHistory();
    repeated.splice(index + 1, 0, structuredClone(repeated[index]));
    misplaced(repeated, index + 1);
  }
  misplaced(fullHistory().slice(1), 0);
  const overlong = [...fullHistory(), ...fullHistory().slice(8)];
  assert.throws(() => checkHistory(genesis, overlong, scope), { name: "AssertionError", message: /^unknown stage/ });
  assert.throws(() => partial(genesis, overlong), { name: "AssertionError", actual: "claim", expected: undefined });
});

test("current behaviour: partial mode accepts a stageless tenth frame", () => {
  // Known gap, kept for a follow-up fix.
  // A missing label matches the missing tenth boundary.
  // The extra frame even moves funds.
  // Complete mode and claim projection still refuse it.
  const genesis = fundedGenesis();
  const balances = fullHistory()[8].balances.map((b, j) => ({ ...b, opening: b.closing, closing: [600n, 240n, 240n, 560n, 6n, 154n, 0n][j] }));
  const extra = { ...scope, balances, movements: [move("successor", "creator", 150n)] } as unknown as Frame;
  const frames = [...fullHistory(), extra];
  assert.doesNotThrow(() => partial(genesis, frames));
  const restored = importHistory(genesis, serializeHistory(genesis, frames, scope), scope);
  assert.equal(restored.length, 10);
  assert.equal(restored[9].stage, undefined);
  assert.deepEqual(restored[9].movements, [move("successor", "creator", 150n)]);
  assert.throws(() => checkHistory(genesis, frames, scope), /: unknown stage/);
  assert.throws(() => projectClaim(genesis, frames, scope), /: unknown stage/);
});

test("a repeated genesis pair is refused, while lookalike names stay distinct", () => {
  const genesis = fundedGenesis();
  let checked = 0;
  for (const entry of genesis) for (const closing of [entry.closing, entry.closing + 1n]) {
    assert.throws(() => partial([...genesis, { ...entry, closing }], []), { name: "AssertionError", actual: 7, expected: 8 });
    checked++;
  }
  assert.equal(checked, 14);
  // Naive string joins would merge these four accounts.
  const names = [["a", "bc"], ["ab", "c"], ["a", "b:c"], ["a:b", "c"]];
  const lookalikes: Balance[] = names.map(([account, asset], i) => ({ account, asset, opening: 0n, closing: BigInt(i + 1) }));
  const balances = lookalikes.map(b => ({ ...b, opening: b.closing }));
  assert.doesNotThrow(() => partial(lookalikes, first(balances)));
});

test("movements naming an unknown account or asset are refused", () => {
  const genesis = [...holdings(["payer", 5n], ["pool", 0n]), { account: "pool", asset: "base", opening: 0n, closing: 7n }];
  const untouched = () => structuredClone(genesis);
  // Zero units keep every other guard satisfied, so only the pair lookup can refuse.
  for (const amount of [0n, 1n]) for (const movement of [
    move("ghost", "pool", amount), move("payer", "ghost", amount), move("ghost", "ghost", amount),
    move("payer", "pool", amount, "base"), move("pool", "payer", amount, "base"), move("payer", "pool", amount, "gas"),
  ]) refused(genesis, first(untouched(), [movement]), /^unknown account/, movement.from + " " + movement.to);
});

test("balance rows must cover every genesis pair exactly once", () => {
  const genesis = fundedGenesis();
  for (let index = 0; index < pairs.length; index++) {
    const missing = fullHistory().slice(0, 1);
    missing[0].balances.splice(index, 1);
    refused(genesis, missing, /^unknown balance/);
    const repeated = fullHistory().slice(0, 1);
    repeated[0].balances.push({ ...repeated[0].balances[index] });
    refused(genesis, repeated, /^unknown or duplicate balance/);
    // Same row count, but one pair is listed twice and its neighbour is gone.
    const replaced = fullHistory().slice(0, 1);
    replaced[0].balances[index] = { ...replaced[0].balances[(index + 1) % pairs.length] };
    refused(genesis, replaced, /^unknown or duplicate balance/);
  }
  for (const stranger of [{ account: "ghost", asset: "quote" }, { account: "creator", asset: "base" }]) {
    const invented = fullHistory().slice(0, 1);
    invented[0].balances.push({ ...stranger, opening: 0n, closing: 0n });
    refused(genesis, invented, /^unknown or duplicate balance/);
  }
});

test("every one-unit balance tamper is caught in every frame", () => {
  let checked = 0;
  for (let index = 0; index < 9; index++) for (let j = 0; j < pairs.length; j++) for (const delta of [-1n, 1n]) {
    for (const [field, message] of [["opening", /^discontinuous opening/], ["closing", /^unexplained closing/]] as const) {
      const frames = fullHistory();
      frames[index].balances[j][field] += delta;
      refused(fundedGenesis(), frames, message, [index, j, field, delta].join(" "));
      checked++;
    }
    // A shifted row still adds up.
    // Only the chain breaks.
    const shifted = fullHistory();
    shifted[index].balances[j].opening += delta;
    shifted[index].balances[j].closing += delta;
    refused(fundedGenesis(), shifted, /^discontinuous opening/);
  }
  assert.equal(checked, 252);
  for (let j = 0; j < pairs.length; j++) {
    const genesis = fundedGenesis();
    genesis[j].closing += 1n;
    refused(genesis, fullHistory(), /^discontinuous opening/);
  }
});

test("tampered movements leave the recorded balances unexplained", () => {
  const tampers: [string, RegExp, (movements: Movement[], at: number) => void][] = [
    ["one unit more", /^unexplained closing/, (list, at) => { list[at].amount += 1n; }],
    ["one unit less", /^unexplained closing/, (list, at) => { list[at].amount -= 1n; }],
    ["dropped", /^unexplained closing/, (list, at) => { list.splice(at, 1); }],
    ["applied twice", /^unexplained closing/, (list, at) => { list.push({ ...list[at] }); }],
    ["paid back to sender", /^unexplained closing/, (list, at) => { list[at].to = list[at].from; }],
    ["reversed", /^(unexplained closing|unfunded movement)/, (list, at) => {
      [list[at].from, list[at].to] = [list[at].to, list[at].from];
    }],
  ];
  let checked = 0;
  for (const [index, [movements]] of story.entries()) for (let at = 0; at < movements.length; at++) {
    for (const [label, message, tamper] of tampers) {
      const frames = fullHistory();
      tamper(frames[index].movements as Movement[], at);
      refused(fundedGenesis(), frames, message, index + " " + label);
      checked++;
    }
  }
  assert.equal(checked, 36);
});

test("redistribution and asset substitution fail even when totals balance", () => {
  const genesis = fundedGenesis();
  const redistributed = fullHistory();
  redistributed[8].balances[5].closing += 1n;
  redistributed[8].balances[6].closing -= 1n;
  refused(genesis, redistributed, /^unexplained closing/);
  const funded: Balance[] = ["quote", "base"].flatMap(asset => ["a", "b"].map(account => ({ account, asset, opening: 0n, closing: 10n })));
  const quoteMoved = funded.map(b => ({ ...b, opening: 10n, closing: b.asset === "quote" ? (b.account === "a" ? 7n : 13n) : 10n }));
  assert.doesNotThrow(() => partial(funded, first(quoteMoved, [move("a", "b", 3n)])));
  refused(funded, first(quoteMoved, [move("a", "b", 3n, "base")]), /^unexplained closing/);
});

test("each movement must be funded at the moment it applies", () => {
  const genesis = holdings(["a", 5n], ["b", 0n], ["c", 0n]);
  const drained = rowsOf(["a", 5n, 0n], ["b", 0n, 5n], ["c", 0n, 0n]);
  assert.doesNotThrow(() => partial(genesis, first(drained, [move("a", "b", 5n)])));
  // These rows add up exactly, so only the funding guard can refuse them.
  refused(genesis, first(rowsOf(["a", 5n, -1n], ["b", 0n, 6n], ["c", 0n, 0n]), [move("a", "b", 6n)]), /^unfunded movement/);
  // Identical movements and rows; only the order inside the frame differs.
  const relayed = rowsOf(["a", 5n, 0n], ["b", 0n, 0n], ["c", 0n, 5n]);
  const inward = move("a", "b", 5n), onward = move("b", "c", 5n);
  assert.doesNotThrow(() => partial(genesis, first(relayed, [inward, onward])));
  refused(genesis, first(relayed, [onward, inward]), /^unfunded movement/);
  // A transfer to oneself changes nothing and still needs the funds.
  assert.doesNotThrow(() => partial(genesis, first(structuredClone(genesis), [move("a", "a", 5n)])));
  refused(genesis, first(structuredClone(genesis), [move("a", "a", 6n)]), /^unfunded movement/);
});

test("movement amounts must be non-negative bigint values", () => {
  const genesis = holdings(["a", 5n], ["b", 5n]);
  assert.doesNotThrow(() => partial(genesis, first(structuredClone(genesis), [move("a", "b", 0n)])));
  // A negative amount with matching rows would otherwise pull funds backwards.
  const pulled = rowsOf(["a", 5n, 6n], ["b", 5n, 4n]);
  refused(genesis, first(pulled, [move("a", "b", -1n)]), /m\.amount/);
  for (const amount of [0, 1, 1.5, "1", null, undefined]) {
    refused(genesis, first(structuredClone(genesis), [move("a", "b", amount as unknown as bigint)]), /m\.amount/, String(amount));
  }
});

test("amounts far beyond 64 bits stay exact to the unit", () => {
  const huge = 1n << 200n;
  const genesis = holdings(["a", huge], ["b", 0n]);
  const sent = huge - 1n;
  assert.doesNotThrow(() => partial(genesis, first(rowsOf(["a", huge, 1n], ["b", 0n, sent]), [move("a", "b", sent)])));
  refused(genesis, first(rowsOf(["a", huge, 1n], ["b", 0n, sent - 1n]), [move("a", "b", sent)]), /^unexplained closing/);
  refused(genesis, first(rowsOf(["a", huge, 0n], ["b", 0n, sent]), [move("a", "b", sent)]), /^unexplained closing/);
  refused(genesis, first(rowsOf(["a", huge - 1n, 1n], ["b", 0n, sent]), [move("a", "b", sent)]), /^discontinuous opening/);
  refused(genesis, first(rowsOf(["a", huge, -1n], ["b", 0n, huge + 1n]), [move("a", "b", huge + 1n)]), /^unfunded movement/);
});

test("replaying a tampered wire snapshot is refused field by field", () => {
  const genesis = fundedGenesis();
  const wire = serializeHistory(genesis, fullHistory(), scope);
  assert.deepEqual(importHistory(genesis, wire, scope), fullHistory());
  type Wire = { balances: Record<"opening" | "closing", string>[]; movements: { amount: string }[] }[];
  const fields = (frames: Wire) => frames.flatMap(frame => [
    ...frame.balances.flatMap(row => [[row, "opening"], [row, "closing"]]),
    ...frame.movements.map(row => [row, "amount"]),
  ] as unknown as [Record<string, unknown>, string][]);
  const count = fields(JSON.parse(wire)).length;
  assert.equal(count, 132);
  for (let index = 0; index < count; index++) {
    const forged: Wire = JSON.parse(wire);
    const [row, field] = fields(forged)[index];
    const original = row[field] as string;
    row[field] = String(BigInt(original) + 1n);
    assert.throws(() => importHistory(genesis, JSON.stringify(forged), scope),
      field === "opening" ? /: discontinuous opening/ : /: unexplained closing/, index + " " + field);
    for (const spelling of ["0" + original, "-1", original + ".0", "0x1", "", Number(original), null]) {
      row[field] = spelling;
      assert.throws(() => importHistory(genesis, JSON.stringify(forged), scope), /: invalid wire amount/, index + " " + field);
    }
  }
});

test("current behaviour: genesis values are trusted as given", () => {
  // Known gap, kept for a follow-up fix.
  // Untouched genesis balances get no range check.
  // Their type is not checked either.
  for (const closing of [-5n, 5 as unknown as bigint]) {
    const genesis = holdings(["a", closing]);
    assert.doesNotThrow(() => checkHistory(genesis, idle(genesis), scope));
  }
  // Replay starts from genesis closing values.
  // The genesis opening field is ignored.
  const genesis: Balance[] = [{ account: "a", asset: "quote", opening: 999n, closing: 5n }];
  assert.doesNotThrow(() => checkHistory(genesis, idle(holdings(["a", 5n])), scope));
});
