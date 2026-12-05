import test from "node:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";
import { adapters, digest, fees, Journal, ledger, migration, minimumGross, paths, Q, reconciliation as f4 } from "#ports";

if (profile !== "test") requireDecision("Q01");
const label = { synthetic: true, profile: "test" } as const;
const quoteAsset = { chain: "synthetic-localnet", assetId: "quote", decimals: 0 };
const denomination = (id: string, chain = quoteAsset.chain) => JSON.stringify([chain, id, 0]);
const quote = denomination("quote"), base = denomination("base"), gas = denomination("G", "synthetic-chain");
const feeClasses = ["service", "creator", "restrictedSupport", "venueOrLp"] as const;
type Path = keyof typeof adapters;
const stages = ["curve", "quote", "consent", "matched", "ledger", "migration", "claim"] as const;
type Stage = typeof stages[number];

interface Options {
  mismatch?: boolean;
  planningCut?: "curve" | "quote";
  split?: { time: bigint; effective?: bigint };
}
function simulation(path: Path, options: Options = {}) {
  const successor = migration(path === "dbc-damm" ? "dbc-damm-v2" : path);
  const project = successor.binding.rights.project;
  const state = {
    ...label, base: 9920n, quote: 9920n, sqrt: Q, liquidity: 9920n * Q,
    inventory: 4960n, raised: 0n, threshold: 9920n, migrationBase: 4960n, migrated: false
  };
  const fill = { ...label, ...adapters[path].predict(state, { kind: "trade", side: "buy", mode: "exact-out", cap: 9920n, target: state.inventory }) };
  assert.equal(fill.status, "fill");
  if (options.planningCut === "curve") throw Error("synthetic power cut");
  const gross = minimumGross(fill.debit, fees.sheet());
  const consent = fees.grant("synthetic-buy-" + (options.split?.time ?? 0n), project, gross, 40n, gross, quoteAsset, successor.binding.rights.predecessor);
  const review = consent.review;
  assert.equal(review.quote.minimumReceipt.units, fill.debit);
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
  { account: "payer", asset: gas, opening: 40n, closing: 30n }, { account: "curve", asset: base, opening: 4960n, closing: 0n },
  ...movements.map(m => ({ account: m.to, asset: m.asset, opening: 0n, closing: m.to === "creator" ? 0n : m.amount }))];
  const witness = { ...f4.evidence, tx: "synthetic-fill-" + (options.split?.time ?? 0n), movements, balances };
  const other = fees.grant("synthetic-other", "other", gross, 40n, gross, quoteAsset);
  const setup = ["initial-funding", "publish-curve"].map((step, i) => {
    const g = fees.grant(step, step, 10000n, 40n, 10000n);
    const command = fees.request(g);
    const request = { ...command, resources: command.resources.map(row => ({ ...row, version: BigInt(2 * i) })) };
    const legs = full.slice(0, 6).map(m => ({ ...m, to: m.index === "0" ? g.review.quote.recipient : m.to, asset: m.asset === quote ? denomination("X", "synthetic-chain") : m.asset }));
    const plan = { ...intent, id: step, step, message: step, full: legs, request };
    const observation = {
      ...witness, ref: step, tx: "synthetic-" + step, message: step, movements: legs,
      balances: [{ account: "payer", asset: legs[0].asset, opening: 10000n, closing: 0n },
      { account: "payer", asset: gas, opening: 40n, closing: 30n },
      ...legs.map(m => ({ account: m.to, asset: m.asset, opening: 0n, closing: m.amount }))]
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
  const policy = { ...ledger.policy(), ...label, project, asset, vault: "fee-vault", holderMint: successor.binding.mint };
  const revision = { id: "v2", effective: options.split?.effective ?? 691200n, notice: 3600n, directions: [ledger.direction("Bob", 1000000n)] };
  const book = ledger.openSimulation({ ...policy, versions: options.split ? [...policy.versions, revision] : policy.versions }, () => 700000n);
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
    // Distinct reconciled leg indices identify earning and fee-only collection.
    book.accrue({ ...ledger.earning(credit.amount), ...fact, occurrence: options.split?.time ?? 5000n });
    book.collect({ ...ledger.collection(credit.amount), ...fact, ...ledger.occurrence(r.tx, credit.index), vault: policy.vault });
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
  }
  function claim() {
    const r = receipt();
    const earning = r.movements.find(m => m.to === "creator" && m.asset === quote)!;
    const source = ledger.occurrence(r.tx, earning.index).effectId;
    const claimKey = "claim-" + source;
    assert.ok(successor.journal.deliver(marker => {
      assert.equal(marker.project, r.project);
      assert.equal(marker.mint, policy.holderMint);
      const lot = book.snapshot().lots.find(l => l.source === source);
      assert.ok(lot, "matched ledger earning required");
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
    return Object.freeze({ ...label, project: settled.project, amount: settled.spendableCredit, status: "synthetic" as const });
  }
  async function consentStage() {
    if (journal.state(project) !== "draft") return;
    transition("validateDraft");
    for (const { plan, observation } of setup) {
      assert.ok(await journal.reserve(plan.id));
      if (plan.step === "initial-funding") transition("beginFunding");
      journal.expose(plan.id, "sign");
      assert.equal(journal.observe(plan.id, observation.ref).outcome, "matched");
    }
    transition("observePublication");
    transition("observeCurveTrading");
    assert.ok(await journal.reserve(intent.id));
    journal.expose(intent.id, "sign");
  }
  function observe(ref = witness.ref) { return journal.observe(intent.id, ref); }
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
    run, consentStage, observe, account, graduate, claim, req, other, store, book, review,
    restart() { journal = journal.restart(journal.checkpoint().entries); successor.restart(); },
    migrationEntries: () => successor.journal.checkpoint()
  };
}

test("both candidate paths conserve each asset through a synthetic claim and retain project identity", async () => {
  for (const path of paths) {
    const s = simulation(path);
    await s.consentStage();
    assert.equal(s.observe().outcome, "matched");
    const spent = s.store.projection(s.req.operation).spent;
    assert.deepEqual(spent.map(v => v.units), [10000n, 10n]);
    s.account();
    const liability = s.book.balance("beneficiary-liabilities", "available");
    assert.equal(liability, 3n);
    assert.equal(spent[0].units, 9920n + 60n + 12n + 5n + liability);
    assert.deepEqual(await s.run(), { ...label, project: "project", amount: liability, status: "synthetic" });
    assert.equal(s.book.balance("beneficiary-liabilities", "reserved"), 0n);
  }
});

test("consent replay returns the first reservation and a second command cannot spend the grant", async () => {
  const s = simulation("dbc-damm");
  await s.consentStage();
  assert.equal((await s.store.commitReservation(s.req)).kind, "replayed");
  await assert.rejects(s.store.commitReservation({ ...s.req, idempotencyKey: "second" }), /grant unavailable/);
});

test("a candidate identifier cannot post, advance migration, or unlock a second effect", async () => {
  const s = simulation("dbc-damm");
  await s.consentStage();
  assert.equal(s.observe("synthetic-candidate").outcome, "unresolved");
  assert.deepEqual(s.store.projection(s.req.operation).spent, []);
  assert.throws(s.account, /matched receipt/);
  assert.throws(s.graduate, /matched receipt/);
  assert.throws(s.claim, /matched receipt/);
  assert.equal(s.migrationEntries().length, 0);
  await assert.rejects(s.store.commitReservation(fees.request(s.other)), /unresolved shared funds/);
});

test("a one-unit mismatch fences the shared scope across restart", async () => {
  const s = simulation("launchlab-cpmm", { mismatch: true });
  await s.consentStage();
  const result = s.observe();
  assert.ok(["mismatch", "incident"].includes(result.outcome));
  assert.equal(result.incidentOwner, "unassigned");
  s.restart();
  assert.throws(s.graduate, /matched receipt/);
  await assert.rejects(s.store.commitReservation(fees.request(s.other)), /shared funds/);
  assert.equal(s.book.snapshot().lots.length, 0);
});

test("in-process stage interruption resumes from the journals and produces one claim", async () => {
  for (const stage of stages) {
    const planning = stage === "curve" || stage === "quote";
    if (planning) assert.throws(() => simulation("dbc-damm", { planningCut: stage }), /synthetic power cut/);
    const s = simulation("dbc-damm");
    if (!planning) await assert.rejects(s.run(stage), /synthetic power cut/);
    s.restart();
    assert.equal((await s.run()).status, "synthetic");
    assert.equal(s.book.snapshot().receipts.length, 1);
    assert.equal(s.migrationEntries().filter(e => e.phase === "reserve").length, 2);
    assert.equal(s.migrationEntries().filter(e => e.phase === "graduate").length, 1);
    assert.equal(s.book.snapshot().lots.length, 1);
  }
});

test("mid-period split notice preserves the old lot and applies the revision at the boundary", async () => {
  assert.throws(() => simulation("dbc-damm", { split: { time: 5000n, effective: 691201n } }), /invalid notice boundary/);
  for (const [time, owner] of [[5000n, "Alice"], [691200n, "Bob"]] as const) {
    const s = simulation("dbc-damm", { split: { time } });
    assert.equal((await s.run()).amount, 3n);
    assert.deepEqual(s.book.snapshot().lots.map(l => [l.instruction, l.remaining.numerator]), [[owner, 0n]]);
    assert.equal(s.book.snapshot().receipts[0].destination, "dest-" + owner);
  }
});

test("composition pins every participating workspace contract version", () => {
  // Pin the emitted seam declarations as well as the workspace versions.
  const contracts = [
    ["gates", "decisions", "8311fba8e5640d66eaf11f12e1493dfc6c910840b7db619c9f2d4a15fa289002"],
    ["curve", "model.synthetic", "2365b391e6589ed003a02ce4ed6ce9fc0d3b48713add8d233b1bd627cadbb8be"],
    ["fees", "store", "225f9056df246f6d88c000022e0fe6aef8723dc9e168414cc9d4ab5f0432445d"],
    ["reconcile", "journal.synthetic", "c0062d2027b179dc14fa3715c2fd138f5debbd7ac61f25602311892a60bb14ab"],
    ["ledger", "session", "34b190538bda3ab8fbf7d489efbc803db3f376b09f0fa26f77c0a0e01121a3d2"],
    ["migration", "coordinator.synthetic", "b88fef8d53d88d6e14b8f9e66a3083eaccd3d6eabdeb1b2de7ba78555b4104a3"],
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
