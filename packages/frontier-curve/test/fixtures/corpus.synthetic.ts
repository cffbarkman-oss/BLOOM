import { readFileSync } from "node:fs";
import { ScriptedMockProvider } from "@bark/harness";
import { modes, Q, U } from "../../src/model.synthetic.js";
import type { State, Path, Instruction, Effect } from "../../src/model.synthetic.js";
import type { SyntheticEntry } from "../../src/corpus.js";

const unknown = { status: "unknown" } as const;
const evidence = { id: "synthetic-f2", source: "scripted model", observedAt: "2026-12-05T00:00:00Z" };
function opening(n: bigint): State {
  return { base: 6n * n, quote: 6n * n, liquidity: 6n * n * Q, sqrt: Q, raised: 0n, threshold: 3n * n,
    inventory: 2n * n, migrationBase: n, migrated: false };
}
function effect(pre: State, status: Effect["status"], cap = 0n): Effect {
  return { status, post: { ...pre }, debit: 0n, receipt: 0n, unused: cap,
    successorBase: 0n, successorQuote: 0n, baseFee: 0n, quoteFee: 0n };
}

export async function generate(path: Path) {
  const rows: SyntheticEntry[] = [];
  // `basis` carries the calibration of a state whose migration base has already been spent.
  function add(pre: State, instruction: Instruction, observed: Effect,
      sale = 2n * pre.migrationBase, source: SyntheticEntry["source"] = "scripted-mock", basis: State = pre) {
    rows.push({ synthetic: true, profile: "test", lane: "synthetic", path, id: path + "-" + rows.length,
      ideal: { sale,
        netBase: basis.migrationBase, netQuote: basis.threshold }, pre, instruction, observed, source });
  }
  // Choose integral endpoints. Buying 2n base from (6n,6n) costs exactly 3n quote.
  // The reverse exchange restores both reserves. Observations never call either predictor.
  for (const seed of [20261203, 1, 42, 314159, 2147483647]) {
    for (let i = 0; i < 8; i++) {
      const n = BigInt(seed) * 10n + BigInt(i + 1);
      const pre = opening(n);
      const terminal = { ...pre, base: 4n * n, quote: 9n * n, raised: 3n * n, inventory: 0n,
        sqrt: path === "dbc-damm" ? 3n * Q / 2n : Q };
      for (const mode of modes) {
        const unused = mode === "bounded-exact-in" ? 0n : 1n;
        const cap = 3n * n + unused;
        add(pre, { kind: "trade", side: "buy", mode, cap, target: 2n * n }, {
          ...effect(pre, "fill"), unused, debit: 3n * n, receipt: 2n * n, post: terminal });
      }
      const reverse = { ...terminal, threshold: 4n * n, inventory: n };
      add(reverse, { kind: "trade", side: "sell", mode: "bounded-exact-in", cap: 2n * n, target: 3n * n },
        { ...effect(reverse, "fill"), debit: 2n * n, receipt: 3n * n, post: { ...pre, threshold: 4n * n, inventory: 3n * n } }, 3n * n);
      const baseFee = path === "dbc-damm" ? n / 500n : 0n;
      const quoteFee = path === "dbc-damm" ? 3n * n / 500n : 0n;
      add(terminal, { kind: "migrate", permission: true }, { ...effect(terminal, "migration"), baseFee, quoteFee,
        successorBase: n - baseFee, successorQuote: 3n * n - quoteFee,
        post: { ...terminal, migrationBase: 0n, raised: 0n, migrated: true } });
      for (const state of [{ ...terminal, inventory: 1n }, { ...terminal, raised: terminal.raised - 1n }]) {
        add(state, { kind: "migrate", permission: true }, effect(state, "threshold"));
      }
      add(terminal, { kind: "migrate", permission: false }, effect(terminal, "permission"));
      for (const cap of [0n, 1n, 3n * n - 1n, 3n * n + 1n, U - 1n, U, U + 1n]) {
        add(pre, { kind: "trade", side: "buy", mode: "bounded-exact-in", cap, target: 2n * n },
          effect(pre, cap > U ? "width" : "limit", cap));
      }
    }
  }
  // At reserves 2/2 a two-unit input buys one base unit on either venue.
  // Exercise an intermediate dust balance and a separately backed terminal state.
  for (const inventory of [2n, 1n]) {
    const pre = { ...opening(1n), base: 2n, quote: 2n, liquidity: 2n * Q, inventory, raised: 2n - inventory };
    add(pre, { kind: "trade", side: "buy", mode: "bounded-exact-in", cap: 2n, target: 1n }, {
      ...effect(pre, "fill"), debit: 2n, receipt: 1n,
      post: { ...pre, base: 1n, quote: 4n, sqrt: path === "dbc-damm" ? 2n * Q : Q,
        raised: pre.raised + 2n, inventory: inventory - 1n },
    });
  }
  // Scale 42, venue reserves 252/252. Ten base costs ceil(2520/242)
  // quote. The DBC segment ends at ceil(252 * Q / 242).
  const pre = { ...opening(42n), threshold: 252n, inventory: 210n };
  const sqrt = path === "dbc-damm" ? (252n * Q + 241n) / 242n : Q;
  add(pre, { kind: "trade", side: "buy", mode: "exact-out", cap: 11n, target: 10n }, {
    ...effect(pre, "fill"), debit: 11n, receipt: 10n,
    post: { ...pre, base: 242n, quote: 263n, raised: 11n, inventory: 200n, sqrt },
  }, pre.inventory);
  if (path === "dbc-damm") {
    const sdk = JSON.parse(readFileSync(new URL("../../../test/fixtures/sdk.synthetic.json", import.meta.url), "utf8"));
    if (sdk.synthetic !== true || sdk.profile !== "test" || sdk.source !== "synthetic-sdk-model") throw Error("SDK evidence labels");
    for (const row of sdk.rows) {
      const n = BigInt(row.n);
      const pre = { ...opening(n), threshold: 6n * n, inventory: 5n * n };
      const debit = BigInt(row.debit), receipt = BigInt(row.receipt);
      add(pre, { kind: "trade", side: "buy", mode: "bounded-exact-in", cap: debit, target: 0n }, {
        ...effect(pre, "fill"), debit, receipt, post: { ...pre, base: pre.base-receipt, quote: pre.quote+debit,
          raised: debit, inventory: pre.inventory-receipt, sqrt: BigInt(row.sqrt) } }, pre.inventory, sdk.source);
      // Independent successor compounding quote for the same two reserves.
      if (pre.base * debit / (pre.quote + debit) !== BigInt(row.successorReceipt)) throw Error("DAMM SDK model discrepancy");
    }
  }
  // Conflicting migration replays: a second migrate, permitted or not, against each finished
  // migration's post. The latch closes both with no fee, successor credit or state change.
  // Appended last so earlier row ids and positions stay stable for the F2/F15 scripts.
  for (const done of rows.filter(row => row.observed.status === "migration")) {
    for (const permission of [true, false]) {
      const post = { ...done.observed.post };
      add(post, { kind: "migrate", permission }, effect(post, "closed"), done.ideal.sale, done.source, done.pre);
    }
  }
  const provider = new ScriptedMockProvider({ providerId: "synthetic-f2", policy: { synthetic: true, providerPolicies: unknown },
    receipts: rows.filter(row => row.source === "scripted-mock").map(row => ({
      synthetic: true, launchId: row.id, step: { status: "observed", evidence, value: {
        stepId: row.id, actualStage: unknown, confirmation: unknown, finality: unknown, ownership: unknown,
        amountsSpent: { status: "observed", evidence, value: [{ units: row.observed.debit, asset: {
          kind: "chainAsset", chain: "simulation", assetId: row.instruction.kind === "trade" && row.instruction.side === "sell" ? "base" : "quote", decimals: 0 } }] },
        unusedReserves: unknown, permittedNextActions: unknown,
        receipts: { sourceDebit: unknown, destinationSpendability: unknown, inTransit: unknown },
      } },
    })) });
  for (const row of rows.filter(row => row.source === "scripted-mock")) {
    const result = await provider.observe(row.id);
    if (!result.synthetic || result.step.status !== "observed" || result.step.value.amountsSpent.status !== "observed")
      throw Error("Missing scripted debit");
    row.observed.debit = result.step.value.amountsSpent.value[0].units;
  }
  return rows;
}
