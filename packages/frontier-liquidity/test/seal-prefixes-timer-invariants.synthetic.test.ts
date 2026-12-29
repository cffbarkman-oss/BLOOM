import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { PublicKey, SPL_TOKEN_PROGRAM, decodeBase58, encodeBase58, findProgramAddress } from "@bark/solana";
import {
  timerBuckets, verifyPrefixes, verifySealedProgram, type Account, type Binding, type Checkpoint, type Prefix,
} from "../src/controller.synthetic.js";

const labels = { synthetic: true, profile: "test", cluster: "localnet" } as const;
const refusal = { name: "Error", message: "Incomplete synthetic principal evidence" };
const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const token = SPL_TOKEN_PROGRAM.toString();
const key = (tag: number, size = 32) => encodeBase58(Buffer.alloc(size, tag));
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const derived = (program: string, ...seeds: Uint8Array[]) => findProgramAddress(seeds, new PublicKey(program));
const programDataOf = (program: string) => derived(loader, decodeBase58(program)).address.toString();

const payload = Buffer.from("synthetic sealed controller");
const cliff = 90_000n;
const [vaultA, vaultB] = [key(9), key(10)];
// 11% of the principal needs more than 32 bits, so reading half a word is caught.
// Program key 16 with state key 3 derives every address on the first try, which keeps the byte sweep quick.
const base: Binding = {
  ...labels, genesis: key(1), program: key(16), binaryHash: digest(payload), state: key(3),
  principalMint: key(4), feeMint: key(5), fees: key(6), intake: key(7), source: key(8),
  principal: 100_000_000_001n, accrued: 10n, initialFeeBalance: 12n,
};

function deployment(program: string, binary: Uint8Array = payload): [Account, Account] {
  const address = programDataOf(program);
  const header = Buffer.alloc(45);
  header.writeUInt32LE(3);
  return [
    { address: program, owner: loader, executable: true, data: Buffer.concat([Buffer.from([2, 0, 0, 0]), decodeBase58(address)]) },
    { address, owner: loader, executable: false, data: Buffer.concat([header, binary]) },
  ];
}

function tokenRow(address: string, mint: string, owner: string, units: bigint): Account {
  const data = Buffer.alloc(165);
  data.set(decodeBase58(mint));
  data.set(decodeBase58(owner), 32);
  data.writeBigUInt64LE(units, 64);
  data[108] = 1;
  return { address, owner: token, executable: false, data };
}

// One bank read at a checkpoint. A replacement has already moved the whole principal.
function bankAt(b: Binding, step: Checkpoint, binary?: Uint8Array): Account[] {
  const custody = derived(b.program, decodeBase58(b.state));
  const owner = custody.address.toString();
  const receiver = derived(b.program, Buffer.from("intake"), decodeBase58(b.state)).address.toString();
  const state = Buffer.alloc(288);
  state.writeBigUInt64LE(1n);
  state.writeBigUInt64LE(b.accrued - step.claimed, 8);
  state.writeBigUInt64LE(b.principal, 16);
  [step.position, b.principalMint, b.fees, b.feeMint, b.intake, receiver]
    .forEach((value, i) => state.set(decodeBase58(value), 24 + 32 * i));
  state.set([custody.bump, 1, 1, 1], 216);
  state.set(decodeBase58(b.source), 220);
  state.writeBigUInt64LE(b.principal * 11n / 100n, 256);
  state.writeBigUInt64LE(cliff, 264);
  state.writeBigInt64LE(1_700_000_000n, 272);
  state.writeBigUInt64LE(b.accrued, 280);
  return [
    ...deployment(b.program, binary),
    { address: b.state, owner: b.program, executable: false, data: state },
    ...[b.principalMint, b.feeMint].map(address => {
      const data = Buffer.alloc(82);
      data.writeBigUInt64LE((address === b.principalMint ? b.principal : b.initialFeeBalance) + 1_000n, 36);
      data[45] = 1;
      return { address, owner: token, executable: false, data };
    }),
    ...[vaultA, vaultB].map(vault => tokenRow(vault, b.principalMint, owner, vault === step.position ? b.principal : 0n)),
    tokenRow(b.fees, b.feeMint, owner, b.initialFeeBalance - step.claimed),
    tokenRow(b.intake, b.feeMint, receiver, step.claimed),
  ];
}

type History = { b: Binding; steps: Checkpoint[]; prefixes: Prefix[] };
// Deposit, a replacement with a partial claim, then the final claim. The first two share a slot.
const journey: Checkpoint[] = [
  { position: vaultA, claimed: 0n }, { position: vaultB, claimed: 4n }, { position: vaultB, claimed: 10n },
];
const slots = [20, 20, 23];
function historyOf(changes: Partial<Binding> = {}, steps = journey, binary?: Uint8Array): History {
  const b = { ...base, ...changes };
  return { b, steps, prefixes: steps.map((step, index) => (
    { ...labels, index, genesis: b.genesis, slot: slots[index], accounts: bankAt(b, step, binary) })) };
}
const verify = ({ b, steps, prefixes }: History) => verifyPrefixes(b, steps, prefixes);
const noSurplus = { position: 0n, feeReserve: 0n, intake: 0n, retired: 0n };

// Both helpers return a changed copy, so one clean history serves every case in a test.
function withPrefix(history: History, index: number, change: (prefix: Prefix) => Partial<Prefix>): History {
  return { ...history, prefixes: history.prefixes.map((prefix, i) => i === index ? { ...prefix, ...change(prefix) } : prefix) };
}
function withBytes(history: History, index: number, address: string, change: (data: Buffer) => unknown): History {
  return withPrefix(history, index, ({ accounts }) => ({ accounts: accounts.map(row => {
    if (row.address !== address) return row;
    const data = Buffer.from(row.data);
    change(data);
    return { ...row, data };
  }) }));
}
const addUnits = (history: History, index: number, address: string, units: bigint) =>
  withBytes(history, index, address, data => data.writeBigUInt64LE(data.readBigUInt64LE(64) + units, 64));

test("two programs in one bank seal only under their own id and digest", () => {
  const other = Buffer.from("another synthetic controller");
  const bindings = [{ ...labels, program: key(2), binaryHash: digest(payload) }, { ...labels, program: key(40), binaryHash: digest(other) }];
  const [[programA, dataA], [programB, dataB]] = [deployment(key(2)), deployment(key(40), other)];
  for (const binding of bindings) {
    assert.equal(verifySealedProgram(binding, [programA, programB, dataB, dataA]), binding.binaryHash);
  }
  const crossed = [{ ...bindings[0], binaryHash: bindings[1].binaryHash }, { ...bindings[1], binaryHash: bindings[0].binaryHash }];
  for (const binding of crossed) assert.throws(() => verifySealedProgram(binding, [programA, programB, dataB, dataA]), refusal);
  // Swapping either the links or the payloads between the two deployments breaks both seals.
  const links = [{ ...programA, data: programB.data }, { ...programB, data: programA.data }, dataA, dataB];
  const payloads = [programA, programB, { ...dataA, data: dataB.data }, { ...dataB, data: dataA.data }];
  for (const accounts of [links, payloads]) {
    for (const binding of bindings) assert.throws(() => verifySealedProgram(binding, accounts), refusal);
  }
});

test("missing, coerced or reformatted seal fields never verify", () => {
  const binding = { ...labels, program: base.program, binaryHash: base.binaryHash };
  const [program, data] = deployment(base.program);
  assert.equal(verifySealedProgram(binding, [program, data]), base.binaryHash);
  const upper = base.binaryHash.toUpperCase();
  assert.notEqual(upper, base.binaryHash);
  const bindings: Record<string, unknown>[] = [
    { binaryHash: undefined }, { binaryHash: "" }, { binaryHash: upper }, { binaryHash: `0x${base.binaryHash}` },
    { synthetic: undefined }, { synthetic: 1 }, { synthetic: "true" }, { profile: undefined }, { cluster: undefined },
  ];
  for (const change of bindings) {
    assert.throws(() => verifySealedProgram({ ...binding, ...change } as typeof binding, [program, data]), refusal, JSON.stringify(change));
  }
  const rows: [Record<string, unknown>, Record<string, unknown>][] = [
    [{ address: undefined }, {}], [{ owner: undefined }, {}], [{ executable: undefined }, {}], [{ executable: 1 }, {}],
    [{}, { address: undefined }], [{}, { owner: undefined }], [{}, { executable: undefined }], [{}, { executable: 0 }],
  ];
  for (const [first, second] of rows) {
    const accounts = [{ ...program, ...first }, { ...data, ...second }] as Account[];
    assert.throws(() => verifySealedProgram(binding, accounts), refusal, JSON.stringify([first, second]));
  }
  // A missing id or missing account bytes still fails closed, but as a TypeError from the conversion.
  assert.throws(() => verifySealedProgram({ ...binding, program: undefined } as unknown as typeof binding, [program, data]), TypeError);
  for (const accounts of [[{ ...program, data: undefined }, data], [program, { ...data, data: undefined }]]) {
    assert.throws(() => verifySealedProgram(binding, accounts as Account[]), TypeError);
  }
});

test("the seal and state require full 32-byte addresses", () => {
  // Matching loader links and custody PDAs cannot legitimize short seeds.
  const history = historyOf();
  for (const size of [0, 31]) {
    const program = key(2, size);
    assert.throws(() => verifySealedProgram({ ...base, program }, deployment(program)), refusal, String(size));
    assert.throws(() => verify({ ...history, b: { ...history.b, program } }), /Invalid public key/, String(size));
    assert.throws(() => verify(historyOf({ state: key(3, size) })), refusal, String(size));
  }
  for (const invalid of [key(0, 33), key(2, 33), "0".repeat(32)]) {
    assert.throws(() => verifySealedProgram({ ...base, program: invalid }, deployment(base.program)), refusal);
    assert.throws(() => verify({ ...history, b: { ...history.b, state: invalid } }), refusal);
  }
  const program = key(0);
  assert.equal(verifySealedProgram({ ...base, program }, deployment(program)), base.binaryHash);
  assert.equal(verify(historyOf({ state: key(0) })).pool.address, key(0));
  assert.throws(() => verify(historyOf({ genesis: key(1, 33) })), refusal);
});

// Fixed evidence fields. Token balances and mint supplies have separate boundary tests.
type Ranges = [from: number, to: number][];
const tokenRanges: Ranges = [[0, 64], [72, 76], [108, 113], [129, 133]];
const mintRanges: Ranges = [[0, 4], [45, 50]];
const evidence: [name: string, address: string, ranges: Ranges][] = [
  ["program", base.program, [[0, 36]]],
  ["ProgramData", programDataOf(base.program), [[0, 4], [12, 13], [45, 45 + payload.length]]],
  ["state", base.state, [[0, 253], [256, 288]]],
  ["principal mint", base.principalMint, mintRanges], ["fee mint", base.feeMint, mintRanges],
  ["retired vault", vaultA, tokenRanges], ["position", vaultB, tokenRanges],
  ["fee reserve", base.fees, tokenRanges], ["intake", base.intake, tokenRanges],
];
const replaced = () => historyOf({}, [journey[0], journey[2]]);

test("flipping the top bit of any evidence byte refuses the bank", () => {
  const history = replaced();
  assert.deepEqual(verify(history).quarantinedSurplus, [noSurplus, noSurplus]);
  for (const [name, address, ranges] of evidence) {
    for (const [from, to] of ranges) {
      for (let offset = from; offset < to; offset++) {
        const changed = withBytes(history, 1, address, data => { data[offset] ^= 0x80; });
        assert.throws(() => verify(changed), refusal, `${name} byte ${offset}`);
      }
    }
  }
});

test("bytes outside the evidence ranges change only the bank reference", () => {
  // Mint decimals, state padding and keys behind unset options remain unread.
  const history = replaced();
  const clean = verify(history);
  for (const [name, address, ranges] of evidence) {
    const amount: Ranges = ranges === tokenRanges ? [[64, 72]] : ranges === mintRanges ? [[36, 44]] : [];
    let unread = 0;
    const proof = verify(withBytes(history, 1, address, data => {
      for (let offset = 0; offset < data.length; offset++) {
        if ([...ranges, ...amount].some(([from, to]) => offset >= from && offset < to)) continue;
        data[offset] = 0xff;
        unread++;
      }
    }));
    assert.deepEqual(proof.quarantinedSurplus, clean.quarantinedSurplus, name);
    assert.equal(proof.principalCustodyRefs[0], clean.principalCustodyRefs[0], name);
    assert.equal(proof.principalCustodyRefs[1] === clean.principalCustodyRefs[1], unread === 0, name);
  }
});

test("every fixed-size account refuses one byte more or less", () => {
  const history = replaced();
  for (const [name, address] of evidence.filter(([name]) => name !== "ProgramData")) {
    for (const extra of [-1, 1]) {
      const changed = withPrefix(history, 1, ({ accounts }) => ({ accounts: accounts.map(row => row.address !== address ? row
        : { ...row, data: Buffer.concat([row.data, Buffer.alloc(1)]).subarray(0, row.data.length + extra) }) }));
      assert.throws(() => verify(changed), refusal, `${name} ${extra}`);
    }
  }
});

test("of all prefix tables up to four rows only the exact history verifies", () => {
  // Each missing, repeated, overlapping or reordered table is among these selections. The disguises rewrite
  // the row metadata a forger controls, which leaves the checkpoint contents as the only reason to refuse.
  const history = historyOf();
  const disguises: [string, (prefix: Prefix, index: number) => Prefix][] = [
    ["untouched", prefix => prefix],
    ["renumbered", (prefix, index) => ({ ...prefix, index })],
    ["renumbered with fresh slots", (prefix, index) => ({ ...prefix, index, slot: 30 + index })],
  ];
  let tables: number[][] = [[]];
  let tried = 0;
  for (let length = 0; length <= 4; length++) {
    for (const table of tables) {
      for (const [name, disguise] of disguises) {
        const prefixes = table.map((row, index) => disguise(history.prefixes[row], index));
        const run = () => verify({ ...history, prefixes });
        if (table.join() === "0,1,2") assert.deepEqual(run().positionsOrLpRefs, [vaultA, vaultB, vaultB], name);
        else assert.throws(run, refusal, `${name} [${table}]`);
        tried++;
      }
    }
    tables = tables.flatMap(table => history.prefixes.map((_, row) => [...table, row]));
  }
  assert.equal(tried, 3 * (1 + 3 + 9 + 27 + 81));
});

test("only the index separates banks of a checkpoint that changed nothing", () => {
  const history = historyOf({}, [journey[0], journey[0]]);
  const [first, second] = history.prefixes;
  assert.throws(() => verify({ ...history, prefixes: [second, first] }), refusal);
  assert.throws(() => verify({ ...history, prefixes: [first, first] }), refusal);
  // Current behavior: a renumbered replay stands in for a checkpoint with no effect. The caller must therefore
  // supply one checkpoint for each admitted effect. The two references differ only because each binds its index.
  const replay = verify({ ...history, prefixes: [first, { ...first, index: 1 }] });
  assert.deepEqual(replay, verify(history));
  assert.notEqual(replay.principalCustodyRefs[0], replay.principalCustodyRefs[1]);
});

test("prefix index and slot accept exact safe integers only", () => {
  const history = historyOf();
  for (const index of ["2", 2n, [2], 2.5, null, undefined]) {
    assert.throws(() => verify(withPrefix(history, 2, () => ({ index: index as number }))), refusal, String(index));
  }
  const last = Number.MAX_SAFE_INTEGER;
  for (const slot of [last + 1, Infinity, NaN, "23", 23n, null, undefined]) {
    assert.throws(() => verify(withPrefix(history, 2, () => ({ slot: slot as number }))), refusal, String(slot));
  }
  const widest = withPrefix(withPrefix(history, 0, () => ({ slot: 0 })), 2, () => ({ slot: last }));
  assert.equal(verify(widest).principalCustodyRefs.length, 3);
  assert.throws(() => verify(withPrefix(widest, 1, () => ({ slot: -1 }))), refusal);
});

test("no surplus covers a one-unit shortfall in another custody account", () => {
  const history = historyOf();
  const accounts = { position: vaultB, feeReserve: base.fees, intake: base.intake, retired: vaultA };
  for (const [donor, from] of Object.entries(accounts)) {
    const funded = addUnits(history, 2, from, 1_000n);
    assert.deepEqual(verify(funded).quarantinedSurplus, [noSurplus, noSurplus, { ...noSurplus, [donor]: 1_000n }], donor);
    for (const [short, to] of Object.entries(accounts)) {
      // A retired vault holds nothing that is owed, so it cannot fall short.
      if (short === donor || short === "retired") continue;
      assert.throws(() => verify(addUnits(funded, 2, to, -1n)), refusal, `${donor} covers ${short}`);
    }
  }
});

test("a retired vault stays accounted for in every later bank", () => {
  const history = historyOf();
  for (const index of [1, 2]) {
    const vault = history.prefixes[index].accounts.filter(row => row.address === vaultA);
    assert.equal(vault.length, 1);
    const rest = history.prefixes[index].accounts.filter(row => row.address !== vaultA);
    for (const rows of [[], [...vault, ...vault], [{ ...vault[0], owner: base.program }]]) {
      assert.throws(() => verify(withPrefix(history, index, () => ({ accounts: [...rest, ...rows] }))), refusal, String(index));
    }
  }
  // Before the replacement, the successor vault is outside the history, so its row is optional there.
  const early = withPrefix(history, 0, ({ accounts }) => ({ accounts: accounts.filter(row => row.address !== vaultB) }));
  assert.deepEqual(verify(early).quarantinedSurplus, [noSurplus, noSurplus, noSurplus]);
});

test("a fee reserve opened at the accrued lot drains to zero", () => {
  const history = historyOf({ initialFeeBalance: base.accrued });
  const reserve = history.prefixes[2].accounts.find(row => row.address === base.fees);
  assert.equal(Buffer.from(reserve!.data).readBigUInt64LE(64), 0n);
  assert.deepEqual(verify(history).quarantinedSurplus, [noSurplus, noSurplus, noSurplus]);
  assert.throws(() => verify({ ...history, b: { ...history.b, initialFeeBalance: base.accrued - 1n } }), refusal);
});

test("migration time is a positive signed word and the same in all banks", () => {
  const max = (1n << 63n) - 1n;
  const at = (times: bigint[]) => times.reduce((history, time, index) =>
    withBytes(history, index, base.state, data => data.writeBigInt64LE(time, 272)), historyOf());
  for (const time of [1n, max]) assert.equal(verify(at([time, time, time])).principalCustodyRefs.length, 3);
  for (const time of [0n, -1n, -max - 1n]) assert.throws(() => verify(at([time, time, time])), refusal, String(time));
  for (const times of [[1n, 2n, 2n], [2n, 2n, 1n], [1n, 2n, 1n]]) assert.throws(() => verify(at(times)), refusal, String(times));
});

test("every binding field separates the digest of an otherwise valid history", () => {
  const binary = Buffer.from("replacement synthetic controller");
  const changes: Partial<Binding>[] = [
    {}, { genesis: key(21) }, { program: key(22) }, { binaryHash: digest(binary) }, { state: key(23) },
    { principalMint: key(24) }, { feeMint: key(25) }, { fees: key(26) }, { intake: key(27) }, { source: key(28) },
    { principal: base.principal + 1n }, { accrued: base.accrued + 1n }, { initialFeeBalance: base.initialFeeBalance + 1n },
  ];
  const digests = changes.map(change => verify(historyOf(change, [journey[0]], change.binaryHash ? binary : payload)).bindingDigest);
  digests.forEach((value, i) => assert.equal(digests.indexOf(value), i, Object.keys(changes[i]).join() || "unchanged"));
  // The same accounts under another binding give another reference, not just another digest.
  const history = historyOf();
  const rebound = verify({ ...history, b: { ...history.b, initialFeeBalance: base.initialFeeBalance - 1n } });
  assert.deepEqual(rebound.quarantinedSurplus.map(row => row.feeReserve), [1n, 1n, 1n]);
  const original = verify(history).principalCustodyRefs;
  rebound.principalCustodyRefs.forEach((reference, i) => assert.notEqual(reference, original[i]));
});

test("a bank reference binds the slot and all fields of unrelated accounts too", () => {
  const history = historyOf();
  const extra: Account = { address: key(30), owner: key(31), executable: false, data: Buffer.from([1]) };
  const append = (...rows: Account[]) => withPrefix(history, 1, ({ accounts }) => ({ accounts: [...accounts, ...rows] }));
  const variants = [
    history, withPrefix(history, 1, () => ({ slot: 21 })), append(extra), append({ ...extra, address: key(32) }),
    append({ ...extra, owner: key(33) }), append({ ...extra, executable: true }), append({ ...extra, data: Buffer.from([2]) }),
    append(extra, extra), // Only addresses the verifier looks up must be unique.
  ].map(verify);
  assert.equal(new Set(variants.map(proof => proof.principalCustodyRefs[1])).size, variants.length);
  assert.equal(new Set(variants.map(proof => proof.evidenceSetRef)).size, variants.length);
  for (const proof of variants) {
    assert.equal(proof.bindingDigest, variants[0].bindingDigest);
    assert.equal(proof.principalCustodyRefs[0], variants[0].principalCustodyRefs[0]);
    assert.equal(proof.controlSnapshotRef, variants[0].controlSnapshotRef);
  }
});

test("each second of the first two periods falls in one bucket with one edge", () => {
  const edges: [bigint, bigint, bigint][] = [];
  let previous: { timed?: bigint; controllerOnly?: bigint } = {};
  for (let second = 0n; second <= 2n * cliff && edges.length < 5; second++) {
    const split = timerBuckets(101n, second);
    if (split.timed !== previous.timed || split.controllerOnly !== previous.controllerOnly) {
      edges.push([second, split.timed, split.controllerOnly]);
    }
    previous = split;
  }
  assert.deepEqual(edges, [[0n, 11n, 90n], [cliff, 0n, 101n]]);
});

test("offsets a machine word away never alias into the first bucket", () => {
  // Seventeen bits is the narrowest word that can hold the cliff.
  for (const bits of [17n, 32n, 53n, 63n, 64n, 128n]) {
    const word = 1n << bits;
    for (const second of [0n, 1n, cliff - 1n, cliff]) {
      const context = `${second} seconds, ${bits} bits`;
      assert.equal(timerBuckets(101n, second + word).timed, 0n, context);
      assert.throws(() => timerBuckets(101n, second - word), refusal, context);
    }
  }
});

test("each added unit joins exactly one bucket and eleven per hundred are timed", () => {
  for (const start of [1n, 1n << 32n, 1n << 53n, 1n << 64n, (1n << 128n) - 101n]) {
    let before = timerBuckets(start, cliff - 1n);
    const pattern: bigint[] = [];
    for (let units = start + 1n; units <= start + 100n; units++) {
      const after = timerBuckets(units, cliff - 1n);
      const timed = after.timed - before.timed, controllerOnly = after.controllerOnly - before.controllerOnly;
      assert.ok(timed === 0n && controllerOnly === 1n || timed === 1n && controllerOnly === 0n, String(units));
      if (timed === 1n) pattern.push(units % 100n);
      before = after;
    }
    // Under floor rounding, a unit is timed when 11 * units reaches the next multiple of 100.
    assert.deepEqual(pattern.sort((a, b) => Number(a - b)), [0n, 10n, 19n, 28n, 37n, 46n, 55n, 64n, 73n, 82n, 91n], String(start));
  }
  assert.throws(() => timerBuckets(1n << 128n, cliff - 1n), refusal);
});
