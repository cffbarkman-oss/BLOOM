import test, { describe, it } from "node:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";
import { balanceHistory, checkHistory, lane, serializeHistory, importHistory, projectClaim } from "./history.synthetic.js";
import { createTestEngine, ExactRationalPolicy, ConservativeIntegerPolicy, adapters, digest, fees, Journal, ledger, migration, minimumGross, paths, Q, reconciliation as f4 } from "#ports";

if (profile !== "test") requireDecision(requireAssumption("DECISION-Q01-CURVE-R").question);
const label = { synthetic: true, profile: "test" } as const;
const quoteAsset = { chain: "synthetic-localnet", assetId: "quote", decimals: 0 };
const denomination = (id: string, chain = quoteAsset.chain) => JSON.stringify([chain, id, 0]);
const quote = denomination("quote"), base = denomination("base"), gas = denomination("G", "synthetic-chain");
const feeClasses = ["service", "creator", "restrictedSupport", "venueOrLp"] as const;
type Path = keyof typeof adapters;
const stages = ["curve", "quote", "consent", "matched", "ledger", "migration", "claim"] as const;
type Stage = typeof stages[number];

interface Options {
  createBook?: typeof ledger.openSimulation;
  mismatch?: boolean;
  planningCut?: "curve" | "quote";
  split?: { time: bigint; effective?: bigint };
}
const columns = [ExactRationalPolicy, ConservativeIntegerPolicy, "adapter"] as const;
type Column = typeof columns[number];
function simulation(path: Path, column: Column, options: Options = {}) {
  const successor = migration(path === "dbc-damm" ? "dbc-damm-v2" : path);
  const project = successor.binding.rights.project;
  const state = {
    ...label, base: 9920n, quote: 9920n, sqrt: Q, liquidity: 9920n * Q,
    inventory: 4960n, raised: 0n, threshold: 9920n, migrationBase: 4960n, migrated: false
  };
  const x = denomination("X", "synthetic-chain");
  const networkCost = denomination("network");
  const genesis: { account: string; asset: string; opening: bigint; closing: bigint }[] = [];
  function fund(asset: string, accounts: Record<string, bigint>) {
    for (const [account, units] of Object.entries(accounts)) genesis.push({ asset, account, opening: units, closing: units });
  }
  fund(x, { payer: 30000n, recipient: 0n, service: 0n, creator: 0n, restricted: 0n, lp: 0n });
  fund(gas, { payer: 120n, network: 0n });
  fund(base, { payer: 0n, curve: 9920n, pool: 0n, "base-fee": 0n });
  fund(quote, { payer: 10000n, curve: 0n, service: 0n, creator: 0n, restricted: 0n, lp: 0n, "fee-vault": 0n,
    pool: 0n, "quote-fee": 0n, "dest-Alice": 0n, "dest-Bob": 0n });
  fund(networkCost, { operator: 8n, network: 0n });
  const scope = { ...lane, project, path, column: column === "adapter" ? column : column.name };
  const history = balanceHistory(genesis, scope);
  function predict() {
    if (column === "adapter") {
      const result = adapters[path].predict(state, { kind: "trade", side: "buy", mode: "exact-out", cap: state.threshold, target: state.inventory });
      assert.equal(result.status, "fill");
      return { ...result, ...label, project, path, deviation: 0n };
    }
    const engine = createTestEngine({
      saleInventory: state.inventory, netQuoteTarget: state.threshold, maxSupply: 9920n,
      grossPoolTokens: state.migrationBase, netPoolTokens: 2480n, teamTokens: 0n,
      tokenDecimals: 0, quoteAsset, openingPrice: { numerator: 1n, denominator: 1n },
      terminalPrice: { numerator: 4n, denominator: 1n },
      feeRates: { serviceBps: 0, creatorBps: 0, restrictedSupportBps: 0, poolBps: 0 }
    }, column, "exact-out");
    const result = engine.quote(engine.opening, "buy", "exact-out", state.inventory);
    assert.deepEqual([result.synthetic, result.profile, result.stateAfter.policy], [true, "test", column.name]);
    return { synthetic: result.synthetic, profile: result.profile, project, path, debit: result.amountIn, receipt: result.amountOut, deviation: engine.opening.deviation.principalOvershoot,
      post: { ...state, raised: result.stateAfter.actualQuoteReserve, inventory: state.inventory - result.stateAfter.tokensSold } };
  }
  const fill = predict();
  assert.deepEqual([fill.synthetic, fill.profile, fill.project, fill.path], [true, "test", project, path]);
  history.record("curve");
  if (options.planningCut === "curve") throw Error("synthetic power cut");
  const gross = minimumGross(fill.debit, fees.sheet());
  const consent = fees.grant("synthetic-buy-" + (options.split?.time ?? 0n), project, gross, 40n, gross, quoteAsset, successor.binding.rights.predecessor);
  const review = consent.review;
  assert.equal(review.quote.minimumReceipt.units, fill.debit);
  history.record("quote");
  if (options.planningCut === "quote") throw Error("synthetic power cut");
  const command = fees.request(consent);
  // Two completed setup transfers already touched the common gas resource.
  const req = { ...command, resources: command.resources.map((row, i) => ({ ...row, version: i === 1 ? 4n : 0n })) };
  const leg = (index: number, from: string, to: string, asset: string, amount: bigint) =>
    ({ index: String(index), from, to, asset, amount });
  const full = [leg(0, "payer", review.quote.recipient, quote, fill.debit),
  ...feeClasses.map((k, i) => {
    const row = review.quote.waterfall[k];
    assert.notEqual(row, "unknown");
    if (row === "unknown") throw Error("missing fee");
    return leg(i + 1, "payer", review.terms.recipients[k], quote, row.amount.units);
  }), leg(5, "payer", "network", gas, review.terms.messageFee.units),
  leg(6, "curve", "payer", base, fill.receipt)];
  full.push(leg(7, "creator", "fee-vault", quote, full[2].amount));
  const { partial: _partial, ...template } = f4.plan;
  const intent = { ...template, step: "final-fill", path: successor.binding.route, project, full, request: req };
  // Independently specified cash flows for the fixed 10,000-unit worksheet.
  const movements = [leg(0, "payer", "curve", quote, 9920n), leg(1, "payer", "service", quote, 60n),
  leg(2, "payer", "creator", quote, options.mismatch ? 2n : 3n), leg(3, "payer", "restricted", quote, 5n),
  leg(4, "payer", "lp", quote, 12n), leg(5, "payer", "network", gas, 10n), leg(6, "curve", "payer", base, 4960n),
  leg(7, "creator", "fee-vault", quote, options.mismatch ? 2n : 3n)];
  const balances = [{ account: "payer", asset: quote, opening: 10000n, closing: 0n },
  { account: "payer", asset: gas, opening: 100n, closing: 90n }, { account: "curve", asset: base, opening: 9920n, closing: 4960n },
  ...movements.map(m => ({ account: m.to, asset: m.asset, opening: m.asset === gas ? 20n : 0n, closing: m.to === "creator" ? 0n : m.asset === gas ? 30n : m.amount }))];
  const witness = { ...f4.evidence, tx: "synthetic-fill-" + (options.split?.time ?? 0n), movements, balances };
  const other = fees.grant("synthetic-other", "other", gross, 40n, gross, quoteAsset);
  const setupClosing = new Map(genesis.map(b => [JSON.stringify([b.account, b.asset]), b.closing]));
  const setup = ["initial-funding", "publish-curve"].map((step, i) => {
    const g = fees.grant(step, step, 10000n, 40n, 10000n);
    const command = fees.request(g);
    const request = { ...command, resources: command.resources.map(row => ({ ...row, version: BigInt(2 * i) })) };
    const legs = full.slice(0, 6).map(m => ({ ...m, to: m.index === "0" ? g.review.quote.recipient : m.to, asset: m.asset === quote ? denomination("X", "synthetic-chain") : m.asset }));
    const plan = { ...intent, id: step, step, message: step, full: legs, request };
    const transfers = [leg(0, "payer", "recipient", x, 9920n), leg(1, "payer", "service", x, 60n),
      leg(2, "payer", "creator", x, 3n), leg(3, "payer", "restricted", x, 5n),
      leg(4, "payer", "lp", x, 12n), leg(5, "payer", "network", gas, 10n)];
    function change(account: string, asset: string, units: bigint) {
      const key = JSON.stringify([account, asset]);
      const opening = setupClosing.get(key);
      assert.ok(opening !== undefined, "unknown setup account");
      const closing = opening + units;
      setupClosing.set(key, closing);
      return { account, asset, opening, closing };
    }
    const observation = {
      ...witness, ref: step, tx: "synthetic-" + step, message: step, movements: transfers,
      balances: [change("payer", x, -10000n), change("payer", gas, -10n),
        ...transfers.map(m => change(m.to, m.asset, m.amount))]
    };
    return { plan, observation, grant: { ...g, effectDigest: digest(plan) } };
  });
  const store = new fees.InMemorySerializableStore([...setup.map(x => x.grant), { ...consent, effectDigest: digest(intent) }, other],
    [...review.caps.slice(0, 1), ...setup[0].grant.review.caps.map(row => ({ ...row, units: row.units * 3n }))], fees.clock);
  const proofs: (typeof f4.proof)[] = [];
  let journal = Journal.create({ plans: [...setup.map(x => x.plan), intent], observations: [...setup.map(x => x.observation), witness] },
    store, () => true, ref => proofs[Number(ref)]);
  function transition(guard: Exclude<typeof f4.proof.guard, "restore">) {
    const supply = state.inventory + state.migrationBase;
    const row = {
      ...f4.proof, project, path: intent.path, predecessor: journal.revision(), guard,
      mint: { ...f4.proof.mint!, mint: "base", supply },
      policy: { ...f4.proof.policy!, mint: "base", maxSupply: supply, allocations: [state.inventory, state.migrationBase] },
      curve: { ...f4.proof.curve!, mint: "base" },
      receipts: { source: 10000n, reviewedDebit: 10000n, spendable: 9920n, reviewedCredit: 9920n },
      fill: {
        finalized: journal.status(intent.id).outcome === "matched", sold: fill.receipt, target: state.inventory,
        requiredReserve: state.threshold, netReserve: fill.post.raised
      },
      funding: { ...f4.proof.funding!, consent: setup[0].plan.request.idempotencyKey }
    };
    const ref = String(proofs.push(row) - 1);
    assert.equal(journal.transition(intent.id, guard, ref).allowed, true);
  }
  const asset = { ...quoteAsset, kind: "chainAsset" as const };
  // F5 checks each creator leg against the sheet the fill was reviewed with (rev12-w-010).
  const policy = { ...ledger.policy(), ...label, project, asset, vault: "fee-vault", holderMint: successor.binding.mint,
    feeSheets: [{ effective: 0n, sheet: review.terms.sheet }] };
  const revision = { id: "v2", effective: options.split?.effective ?? 691200n, notice: 3600n, directions: [ledger.direction("Bob", 1000000n)] };
  const book = (options.createBook ?? ledger.openSimulation)({ ...policy, versions: options.split ? [...policy.versions, revision] : policy.versions }, () => 700000n);
  function receipt() {
    const r = journal.receipt(intent.id);
    assert.ok(r?.synthetic && r.profile === profile && r.project === project, "matched receipt required");
    return r;
  }
  function account() {
    const r = receipt();
    const earned = r.movements.find(m => m.to === "creator" && m.asset === quote)!;
    const credit = r.movements.find(m => m.from === earned.to && m.to === policy.vault && m.asset === quote)!;
    assert.equal(earned.amount, credit.amount);
    const fact = { ...label, project, asset, ...ledger.occurrence(r.tx, earned.index) };
    // The matched fill's creator-leg witness: the payer's reconciled quote debit, which the fees were priced
    // on, and the reviewed sheet's creator rate. F5 recomputes the creator leg by the trunk rule.
    const notional = r.movements.filter(m => m.from === "payer" && m.asset === quote).reduce((sum, m) => sum + m.amount, 0n);
    assert.equal(notional, review.terms.grossInput.units);
    const creatorBps = review.terms.sheet.stages.flat().find(row => row.category === "creator")!.bps;
    // Distinct reconciled leg indices identify earning and fee-only collection.
    book.accrue({ ...ledger.earning(credit.amount), ...fact, occurrence: options.split?.time ?? 5000n,
      trade: { notional, creatorBps } });
    book.collect({ ...ledger.collection(credit.amount), ...fact, ...ledger.occurrence(r.tx, credit.index), vault: policy.vault });
    history.record("ledger");
    return credit.amount;
  }
  function graduate() {
    const r = receipt();
    if (journal.state(project) === "curve-trading") transition("observeGraduationPending");
    assert.equal(journal.state(project), "graduation-pending");
    const output = r.movements.find(m => m.asset === base && m.to === "payer")!;
    const reserve = r.movements.find(m => m.asset === quote && m.to === successor.binding.rights.predecessor)!;
    const deposits = adapters[path].predict(fill.post, { kind: "migrate", permission: true });
    assert.equal(deposits.status, "migration");
    Object.assign(successor.fill, {
      finalizedMatched: true, ready: fill.post.inventory === 0n, sold: output.amount,
      target: state.inventory, reserve: reserve.amount, threshold: state.threshold, debit: reserve.amount,
      cap: review.quote.minimumReceipt.units, output: output.amount, expectedOutput: fill.receipt
    });
    const partition = (i: 0 | 1, total: bigint, net: bigint, fee: bigint) => {
      const row = successor.plan.reserves[i];
      Object.assign(row, { gross: total, net, residual: 0n, deductions: [{ ...row.deductions[0], units: fee }] });
    };
    partition(0, state.migrationBase, deposits.successorBase, deposits.baseFee);
    partition(1, reserve.amount, deposits.successorQuote, deposits.quoteFee);
    successor.plan.fixedSupply = state.inventory + state.migrationBase;
    successor.plan.terminalPrice = [deposits.successorQuote, deposits.successorBase];
    Object.assign(successor.proof, {
      initial: [deposits.successorBase, deposits.successorQuote],
      nativeSpot: successor.plan.terminalPrice, deductions: successor.plan.reserves.flatMap(v => v.deductions)
    });
    for (const node of successor.plan.nodes) {
      if (successor.journal.checkpoint().some(e => e.node === node && e.phase === "close")) continue;
      for (const phase of ["reserve", "sign", "simulation", "send"]) assert.equal(successor.step(), phase);
      successor.observe(node);
      assert.equal(successor.step(), "close");
      successor.clear();
    }
    assert.ok(["graduate", "graduated"].includes(successor.step()));
    const transfers = successor.plan.reserves.flatMap((row, i) => {
      const asset = i === 0 ? base : quote;
      return [{ from: "curve", to: "pool", asset, amount: successor.proof.initial[i] },
        ...row.deductions.map(d => ({ from: "curve", to: d.recipient, asset, amount: d.units }))];
    });
    for (const entry of successor.journal.checkpoint()) {
      if (entry.phase !== "close") continue;
      assert.ok(entry.receipt?.outcome === "matched" && entry.receipt.costAsset === "network");
      transfers.push({ from: entry.receipt.payer, to: "network", asset: networkCost, amount: entry.receipt.cost });
    }
    history.record("migration", transfers);
  }
  function claimContext() {
    const r = receipt();
    const earning = r.movements.find(m => m.to === "creator" && m.asset === quote)!;
    const source = ledger.occurrence(r.tx, earning.index).effectId;
    const lot = book.snapshot().lots.find(l => l.source === source);
    assert.ok(lot, "matched ledger earning required");
    const instruction = policy.instructions.find(item => item.id === lot.instruction);
    assert.ok(instruction, "unknown claim instruction");
    const expectedClaim = { asset: quote, source: policy.vault, recipient: instruction.destination };
    return { r, earning, lot, claimKey: "claim-" + source, sink: { ...scope, expectedClaim } };
  }
  function claim() {
    const { r, earning, lot, claimKey, sink } = claimContext();
    assert.ok(successor.journal.deliver(marker => {
      assert.equal(marker.project, r.project);
      assert.equal(marker.mint, policy.holderMint);
      const amount = earning.amount;
      const request = {
        ...ledger.claim(amount, lot.instruction), ...label, projectId: marker.project,
        assetOwed: asset, idempotencyKey: claimKey
      };
      const price = { ...ledger.price, ...label, asset };
      const grant = { ...ledger.grant(request), ...label };
      book.reserve(request, price, grant);
      if (!book.snapshot().handedOff.includes(claimKey)) book.handoff(request, price, grant);
      book.settle({
        ...ledger.delivery(amount, lot.instruction), ...label, ...ledger.occurrence("delivery-" + r.tx),
        claimKey, project, asset, source: policy.vault
      });
    }));
    const settled = book.snapshot().receipts.find(item => item.claimKey === claimKey);
    assert.ok(settled?.synthetic && settled.project === project && settled.spendableCredit === earning.amount);
    assert.equal(settled.sourceDebit, settled.spendableCredit);
    assert.deepEqual(settled.asset, policy.asset);
    assert.equal(settled.source, sink.expectedClaim.source);
    assert.equal(settled.destination, sink.expectedClaim.recipient);
    history.record("claim", [{ from: settled.source, to: settled.destination, asset: quote, amount: settled.sourceDebit }]);
    return projectClaim(genesis, history.snapshot(), sink);
  }
  async function consentStage() {
    if (journal.state(project) !== "draft") return;
    transition("validateDraft");
    for (const { plan, observation } of setup) {
      assert.ok(await journal.reserve(plan.id));
      if (plan.step === "initial-funding") transition("beginFunding");
      journal.expose(plan.id, "sign");
      assert.equal(journal.observe(plan.id, observation.ref).outcome, "matched");
      history.record(plan.step === "initial-funding" ? "initial-funding" : "publish-curve", observation.movements, observation.balances);
    }
    transition("observePublication");
    transition("observeCurveTrading");
    assert.ok(await journal.reserve(intent.id));
    journal.expose(intent.id, "sign");
    history.record("consent");
  }
  function observe(ref = witness.ref) {
    const result = journal.observe(intent.id, ref);
    if (result.outcome === "matched") {
      const matched = receipt();
      const principal = matched.movements.find(m => m.asset === quote && m.to === "curve")!;
      const output = matched.movements.find(m => m.asset === base && m.to === "payer")!;
      assert.equal(fill.debit - principal.amount, fill.deviation);
      assert.equal(fill.receipt, output.amount);
      history.record("matched", matched.movements, witness.balances);
    }
    return result;
  }
  async function run(cut?: Stage) {
    for (const stage of ["consent", "matched", "ledger", "migration", "claim"] as const) {
      switch (stage) {
        case "consent": await consentStage(); break;
        case "matched": assert.equal(observe().outcome, "matched"); break;
        case "ledger": account(); break;
        case "migration": graduate(); break;
        case "claim": {
          const status = claim();
          if (cut === stage) throw Error("synthetic power cut");
          return status;
        }
      }
      if (cut === stage) throw Error("synthetic power cut");
    }
    throw Error("incomplete synthetic flow");
  }
  return {
    history, genesis, scope, run, consentStage, observe, account, graduate, claim, req, other, store, book, review,
    claimScope: () => claimContext().sink,
    restart() { journal = journal.restart(journal.checkpoint().entries); successor.restart(); },
    migrationEntries: () => successor.journal.checkpoint()
  };
}

test("both candidate paths conserve each asset through a synthetic claim and retain project identity", async () => {
  for (const column of columns) for (const path of paths) {
    const s = simulation(path, column);
    await s.consentStage();
    assert.equal(s.observe().outcome, "matched");
    const spent = s.store.projection(s.req.operation).spent;
    assert.deepEqual(spent.map(v => v.units), [10000n, 10n]);
    s.account();
    const liability = s.book.balance("beneficiary-liabilities", "available");
    assert.equal(liability, 3n);
    assert.equal(spent[0].units, 9920n + 60n + 12n + 5n + liability);
    const final = await s.run();
    assert.ok(!["paid", "qualified"].includes(final.status));
    assert.deepEqual(final, { ...label, project: "project", amount: liability, status: "synthetic" });
    assert.equal(s.book.balance("beneficiary-liabilities", "reserved"), 0n);
  }
});

test("consent replay returns the first reservation and a second command cannot spend the grant", async () => {
  for (const column of columns) {
    const s = simulation("dbc-damm", column);
    await s.consentStage();
    assert.equal((await s.store.commitReservation(s.req)).kind, "replayed");
    await assert.rejects(s.store.commitReservation({ ...s.req, idempotencyKey: "second" }), /grant unavailable/);
  }
});

test("a candidate identifier cannot post, advance migration, or unlock a second effect", async () => {
  for (const column of columns) for (const path of paths) {
    const s = simulation(path, column);
    await s.consentStage();
    assert.equal(s.observe("synthetic-candidate").outcome, "unresolved");
    assert.equal(s.history.coverage(), "unknown");
    assert.deepEqual(s.store.projection(s.req.operation).spent, []);
    assert.throws(s.account, /matched receipt/);
    assert.throws(s.graduate, /matched receipt/);
    assert.throws(s.claim, /matched receipt/);
    assert.equal(s.migrationEntries().length, 0);
    await assert.rejects(s.store.commitReservation(fees.request(s.other)), /unresolved shared funds/);
  }
});

test("a one-unit mismatch fences the shared scope across restart", async () => {
  for (const column of columns) for (const path of paths) {
    const s = simulation(path, column, { mismatch: true });
    await s.consentStage();
    const result = s.observe();
    assert.ok(["mismatch", "incident"].includes(result.outcome));
    assert.equal(result.incidentOwner, "unassigned");
    s.restart();
    assert.throws(s.graduate, /matched receipt/);
    await assert.rejects(s.store.commitReservation(fees.request(s.other)), /shared funds/);
    assert.equal(s.book.snapshot().lots.length, 0);
  }
});

test("in-process stage interruption resumes from the journals and produces one claim", async () => {
  for (const column of columns) for (const path of paths) {
    const uninterrupted = simulation(path, column);
    await uninterrupted.run();
    for (const stage of stages) {
      const planning = stage === "curve" || stage === "quote";
      if (planning) assert.throws(() => simulation(path, column, { planningCut: stage }), /synthetic power cut/);
      const s = simulation(path, column);
      if (!planning) await assert.rejects(s.run(stage), /synthetic power cut/);
      s.restart();
      assert.equal((await s.run()).status, "synthetic");
      const recovered = structuredClone(s.history.snapshot());
      checkHistory(s.genesis, recovered, s.scope);
      assert.throws(() => checkHistory(s.genesis, recovered, { ...s.scope, project: "other" }), /foreign history/);
      assert.deepEqual(recovered, uninterrupted.history.snapshot());
      assert.equal(s.book.snapshot().receipts.length, 1);
      assert.equal(s.migrationEntries().filter(e => e.phase === "reserve").length, 2);
      assert.equal(s.migrationEntries().filter(e => e.phase === "graduate").length, 1);
      assert.equal(s.book.snapshot().lots.length, 1);
    }
  }
});

test("mid-period split notice preserves the old lot and applies the revision at the boundary", async () => {
  for (const column of columns) {
    assert.throws(() => simulation("dbc-damm", column, { split: { time: 5000n, effective: 691201n } }), /invalid notice boundary/);
    for (const [time, owner] of [[5000n, "Alice"], [691200n, "Bob"]] as const) {
      const s = simulation("dbc-damm", column, { split: { time } });
      assert.equal((await s.run()).amount, 3n);
      assert.deepEqual(s.book.snapshot().lots.map(l => [l.instruction, l.remaining.numerator]), [[owner, 0n]]);
      assert.equal(s.book.snapshot().receipts[0].destination, "dest-" + owner);
    }
  }
});

test("F13-ASTRA-002 rejects a locally balanced gas reset, missing account, or missing boundary", async () => {
  const s = simulation("dbc-damm", ExactRationalPolicy);
  await s.run();
  const frames = s.history.snapshot();
  const funding = frames.find(f => f.stage === "initial-funding")!;
  const publication = frames.find(f => f.stage === "publish-curve")!;
  const sharedGas = (f: typeof funding) => f.balances.find(b => b.account === "payer" && b.asset === gas)!;
  assert.equal(sharedGas(publication).opening, sharedGas(funding).closing);
  Object.assign(sharedGas(publication), sharedGas(funding));
  assert.throws(() => checkHistory(s.genesis, frames, s.scope), /discontinuous opening/);
  const gap = s.history.snapshot();
  gap[0].balances.pop();
  assert.throws(() => checkHistory(s.genesis, gap, s.scope), /unknown balance/);
  assert.throws(() => checkHistory(s.genesis, s.history.snapshot().slice(1), s.scope), /unknown stage/);
});

test("composition pins every participating workspace contract version", () => {
  // Pin the emitted seam declarations as well as the workspace versions.
  const contracts = [
    ["gates", "decisions", "8311fba8e5640d66eaf11f12e1493dfc6c910840b7db619c9f2d4a15fa289002"],
    ["curve", "engine", "cf959fe1bb9ae47574042f5f9af508e4d3d23946f0cac88dc3c8ac81c6d4b8bd"],
    ["curve", "policy", "10978e980fa8b79638a1ad14f344f13ef372b90a126408c87c4b603fa58a3243"],
    ["curve", "model.synthetic", "2365b391e6589ed003a02ce4ed6ce9fc0d3b48713add8d233b1bd627cadbb8be"],
    ["fees", "store", "e496b8b94903d545fa0251710e3a41ab1f6675d9bdad1337a8b5d58d9de672f7"],
    ["reconcile", "journal.synthetic", "c0062d2027b179dc14fa3715c2fd138f5debbd7ac61f25602311892a60bb14ab"],
    ["ledger", "session", "8ccce910a72d447994b8f1334e7c3c0f76fd21476881385174871ad838a1db2c"],
    ["ledger", "clock", "061e3be0bbb00e9ca154b3ab089eef968d006d4520963e414ae9ebb5b1fd9d4d"],
    ["migration", "coordinator.synthetic", "eaa698e5aea72b18876b72bdb578c372b204c716369eb4b8b8e01024c764ac81"],
    ["compliance", "hooks", "56228320bc1f3ac4a6d641cc8895457beca05ed8608833a3acf6c3a45920067c"],
  ] as const;
  for (const [name, contract, hash] of contracts) {
    const root = new URL("../../../frontier-" + name + "/", import.meta.url);
    const manifest = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
    assert.deepEqual([manifest.name, manifest.version], ["@bark/frontier-" + name, "0.1.0"]);
    const declaration = readFileSync(new URL("dist/src/" + contract + ".d.ts", root), "utf8")
      .replaceAll("\r\n", "\n").split("//# sourceMappingURL=")[0];
    assert.equal(createHash("sha256").update(declaration).digest("hex"), hash, name + " seam changed");
  }
});

test("package root and internal synthetic ports fail closed outside test", () => {
  for (const selected of ["devnet", "localnet"]) for (const entry of ["@bark/frontier-e2e", "#ports"]) {
    const p = spawnSync(process.execPath, ["--input-type=module", "-e", "await import(" + JSON.stringify(entry) + ")"],
      { cwd: new URL("../../", import.meta.url), encoding: "utf8", env: { BARK_FRONTIER_PROFILE: selected } });
    assert.equal(p.status, 1);
    assert.match(p.stderr, /OwnerDecisionPending/);
  }
});

describe("Detached composition boundaries", () => {
  test("a detached synthetic snapshot refuses a non-synthetic import sink", async () => {
    const s = simulation("dbc-damm", ExactRationalPolicy);
    await s.run();
    const destination = { ...s.scope, synthetic: false, profile: "devnet", lane: "rpc" };
    assert.throws(() => checkHistory(s.genesis, s.history.snapshot(), destination), /synthetic sink required/);
  });

  test("every detached flow boundary retains its lane through serialization, import and status projection", async () => {
    for (const path of paths) for (const column of columns) {
      const s = simulation(path, column);
      const status = await s.run();
      const sink = s.claimScope();
      const frames = s.history.snapshot();
      for (let length = 1; length <= frames.length; length++) {
        const prefix = frames.slice(0, length);
        const wire = serializeHistory(s.genesis, prefix, s.scope);
        const restored = importHistory(s.genesis, wire, s.scope);
        assert.deepEqual(restored, prefix);
        if (length === frames.length) assert.deepEqual(projectClaim(s.genesis, restored, sink), status);
        else assert.throws(() => projectClaim(s.genesis, restored, sink), /unknown stage/);
        for (const patch of [{ synthetic: false }, { profile: "localnet" }, { profile: "devnet" },
          { profile: "mainnet" }, { lane: "recorded" }, { lane: "rpc" }, { lane: undefined }]) {
          const destination = Object.assign({}, sink, patch) as typeof sink;
          assert.throws(() => serializeHistory(s.genesis, prefix, destination), /synthetic sink required/);
          assert.throws(() => importHistory(s.genesis, wire, destination), /synthetic sink required/);
          assert.throws(() => projectClaim(s.genesis, restored, destination), /synthetic sink required/);
          const foreign = JSON.parse(wire);
          Object.assign(foreign[length - 1], patch);
          assert.throws(() => importHistory(s.genesis, JSON.stringify(foreign), s.scope));
        }
      }
    }
  });
});

it("R3-G4-004 composed balance and F5 histories survive snapshot and tail writer loss", async () => {
  const harness = await import(new URL("../../harness/recovery-harness.synthetic.mjs", import.meta.url).href);
  for (const path of paths) {
    const commands: { kind: string; args: unknown[] }[] = [];
    let policy: Parameters<typeof ledger.openSimulation>[0];
    const s = simulation(path, ExactRationalPolicy, { createBook(input, now) {
      policy = input;
      const book = ledger.openSimulation(input, now);
      return new Proxy(book, { get(target, field) {
        const method = Reflect.get(target, field);
        if (!["accrue", "collect", "reserve", "handoff", "settle"].includes(String(field))) return method;
        return (...args: unknown[]) => {
          const result = method(...args);
          commands.push(structuredClone({ kind: String(field), args }));
          return result;
        };
      } });
    } });
    await s.consentStage();
    s.observe();
    const before = s.history.snapshot();
    s.account();
    const prefix = s.history.snapshot();
    const split = commands.length;
    s.graduate();
    const status = s.claim();
    await harness.exercise({ policy: policy!, genesis: s.genesis, scope: s.claimScope(), commands, split,
      before, prefix, complete: s.history.snapshot(), ledger: s.book.snapshot(), status });
  }
});
