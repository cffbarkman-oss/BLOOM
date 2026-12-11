import assert from "node:assert/strict";
import test from "node:test";
import {
  createVenueRegistry, discover, FixtureReplaySource, projectEvents,
  type FixtureEvent, type Observation, type Observed, type VenueDefinition,
} from "../src/index.js";
import {
  blockTime, DAMM_PROGRAM, DBC_PROGRAM, fixture, key, LAUNCHLAB, launchLabCurve,
  METEORA_CURVE, METEORA_MINT, METEORA_POOL, meteoraCurve, meteoraEvents,
  PUMP, PUMP_CURVE, PUMP_MINT, PUMP_POOL, PUMP_SWAP, pumpCurve, pumpEvents,
  pumpGlobal, pumpPool, pumpTrade, time,
} from "./fixtures/replay.synthetic.js";

function replay(events: readonly FixtureEvent[]) {
  return projectEvents(new FixtureReplaySource(events));
}

function expectObserved<T>(fact: Observation<T>, event: FixtureEvent): Observed<T> {
  assert.equal(fact.status, "observed");
  if (fact.status !== "observed") assert.fail("expected observed fact");
  assert.equal(fact.source, event.source);
  assert.equal(fact.programId, event.programId);
  assert.equal(fact.slot, event.slot);
  assert.equal(fact.observedAt, event.observedAt);
  assert.equal(fact.commitment, event.commitment);
  assert.deepEqual(fact.evidence, {id: event.id, source: event.source, observedAt: event.observedAt});
  assert.notEqual(fact.coverage, "unknown");
  return fact;
}

function expectRawOnlyUnavailable(fact: Observation<unknown>, event: FixtureEvent): void {
  assert.equal(fact.status, "unavailable");
  if (fact.status !== "unavailable") assert.fail("expected uninterpreted evidence");
  assert.equal(fact.coverage, "unknown");
  assert.equal("value" in fact, false);
  assert.match(fact.reason, /raw-only/);
  assert.equal(fact.source, event.source);
  assert.equal(fact.programId, event.programId);
  assert.equal(fact.slot, event.slot);
  assert.equal(fact.observedAt, event.observedAt);
  assert.equal(fact.commitment, event.commitment);
  assert.deepEqual(fact.evidence, {id: event.id, source: event.source, observedAt: event.observedAt});
}

test("pump.fun curve keeps its project identity, evidence and trades on graduation to PumpSwap", () => {
  const before = replay(pumpEvents.slice(0, 5));
  assert.equal(before.projects.size, 1);
  const oldProject = before.projects.get("project-pump")!;
  assert.equal(oldProject.confirmed.stage.status, "observed");
  assert.equal(oldProject.confirmed.poolId.status, "unknown");
  assert.equal(oldProject.confirmed.migrationTime.status, "unknown");

  const after = replay(pumpEvents);
  assert.equal(after.projects.size, 1);
  const project = after.projects.get(oldProject.id)!;
  assert.equal(project.id, "project-pump");
  const track = project.confirmed;
  assert.deepEqual(expectObserved(track.tokenId, pumpEvents[7]!).value, {chain: "solana-localnet", address: PUMP_MINT});
  assert.deepEqual(track.curveState, oldProject.confirmed.curveState);
  const curve = expectObserved(track.curveState, pumpEvents[1]!).value;
  assert.equal(curve.venue, "pumpfun");
  if (curve.venue !== "pumpfun") assert.fail("expected a Pump curve");
  assert.equal(curve.virtualTokenReserves, 9_007_199_254_740_993n);
  assert.equal(curve.realQuoteReserves, 42n);
  assert.equal(expectObserved(track.curveId, pumpEvents[5]!).value, PUMP_CURVE);
  assert.deepEqual(expectObserved(track.poolId, pumpEvents[6]!).value, {chain: "solana-localnet", address: PUMP_POOL});
  assert.equal(expectObserved(track.curveProgramId, pumpEvents[1]!).value, PUMP);
  assert.equal(expectObserved(track.poolProgramId, pumpEvents[6]!).value, PUMP_SWAP);
  assert.deepEqual(expectObserved(track.poolState, pumpEvents[6]!).value,
    {venue: "pumpswap", baseMint: PUMP_MINT, quoteMint: key(30), lpSupply: 123n});
  assert.equal(expectObserved(track.stage, pumpEvents[5]!).value, "graduated");
  assert.equal(expectObserved(track.migrationTime, pumpEvents[5]!).value, time(blockTime(106)));
  const history = expectObserved(track.tradeHistory, pumpEvents[7]!);
  assert.equal(history.coverage, "partial");
  assert.deepEqual(history.value.map(entry => entry.value.id), [pumpEvents[3]!.id, pumpEvents[7]!.id]);
  assert.equal(expectObserved(history.value[0]!, pumpEvents[3]!).value.baseSize, 17n);
  assert.equal(history.value[0]!.value.quoteSize, 13n);
  assert.equal(expectObserved(history.value[1]!, pumpEvents[7]!).value.baseSize, 9_007_199_254_740_993n);
  assert.equal(expectObserved(history.value[1]!.value.pool, pumpEvents[7]!).value, PUMP_POOL);
  assert.equal(expectObserved(history.value[1]!.value.price, pumpEvents[7]!).value, 1.2);
  assert.equal(expectObserved(history.value[1]!.value.side, pumpEvents[7]!).value, "sell");
  assert.equal(history.value[0]!.value.price.status, "unknown");
  assert.equal(history.value[0]!.value.pool.status, "unknown");
  assert.equal(history.value[1]!.value.block0Fee.status, "unknown");
  assert.equal(expectObserved(track.lastObservedActivity, pumpEvents[7]!).value, time(blockTime(108)));
  assert.deepEqual(track.evidenceReferences.map(ref => ref.value.id), pumpEvents.map(event => event.id));
  assert.equal(track.risk.status, "unknown");
  assert.equal(project.finalized.stage.status, "unknown");
});

test("extended pump.fun Block 0 bytes do not become interpreted fees, tax predicates or safety", () => {
  const track = replay(pumpEvents).projects.get("project-pump")!.confirmed;
  const trade = expectObserved(track.tradeHistory, pumpEvents[7]!).value[0]!.value;
  for (const [fact, event] of [
    [track.createdAtSlot, pumpEvents[1]!],
    [track.taxExemptCreator, pumpEvents[1]!],
    [track.globalMinConfigurableCreatorFeeBps, pumpEvents[2]!],
    [track.globalBlock0TaxBps, pumpEvents[2]!],
    [trade.block0Fee, pumpEvents[3]!],
  ] as const) {
    expectRawOnlyUnavailable(fact, event);
  }
  assert.equal(track.risk.status, "unknown");
});

test("historical pump layouts do not turn absent Block 0 fields into zero or false", () => {
  const currentTrade = pumpTrade();
  if (currentTrade.type !== "pump-trade") assert.fail("expected a pump trade payload");
  const input = [
    fixture("historical-curve", 101, pumpCurve(false)),
    fixture("historical-global", 102, pumpGlobal(false)),
    // Historical v2 trade has neither appended u64. This is not the legacy v1 layout.
    fixture("historical-v2-trade", 103, {...currentTrade, dataHex: currentTrade.dataHex.slice(0, -32)}),
  ];
  const track = replay(input).projects.get("project-pump")!.confirmed;
  const curve = expectObserved(track.curveState, input[0]!).value;
  assert.equal(curve.venue, "pumpfun");
  if (curve.venue !== "pumpfun") assert.fail("expected a Pump curve");
  assert.equal(curve.layout, "v1");
  assert.equal(curve.complete, false); // This boolean is present in the historical layout.
  assert.equal(track.createdAtSlot.status, "unavailable");
  assert.equal(track.taxExemptCreator.status, "unavailable");
  assert.equal(track.globalBlock0TaxBps.status, "unavailable");
  assert.equal(track.globalMinConfigurableCreatorFeeBps.status, "unavailable");
  const fee = expectObserved(track.tradeHistory, input[2]!).value[0]!.value.block0Fee;
  assert.equal(fee.status, "unavailable");
  assert.equal(fee.coverage, "unknown");
  assert.deepEqual(fee.evidence, {id: input[2]!.id, source: input[2]!.source, observedAt: input[2]!.observedAt});
});

test("pool existence and a complete curve are not evidence of explicit migration", () => {
  const input = [
    fixture("completed-curve", 101, pumpCurve(true, true)),
    fixture("unlinked-pool", 102, pumpPool(), {source: "pumpswap", programId: PUMP_SWAP, pool: PUMP_POOL}),
  ];
  const model = replay(input);
  const project = model.projects.get("project-pump")!;
  const curve = expectObserved(project.confirmed.curveState, input[0]!).value;
  assert.equal(curve.venue, "pumpfun");
  if (curve.venue !== "pumpfun") assert.fail("expected a Pump curve");
  assert.equal(curve.complete, true);
  assert.equal(project.confirmed.poolId.status, "observed");
  assert.equal(project.confirmed.stage.status, "unknown");
  assert.equal(project.confirmed.migrationTime.status, "unknown");
  assert.equal(discover(model, {commitment: "confirmed", groups: ["graduated"]}).items.length, 0);
});

test("Meteora DBC graduation preserves identity across DAMM v2 and leaves undocumented pause evidence unavailable", () => {
  const before = replay(meteoraEvents.slice(0, 4));
  const prior = before.projects.get("project-meteora")!;
  const projection = replay(meteoraEvents);
  assert.equal(projection.projects.size, 1);
  const project = projection.projects.get(prior.id)!;
  const track = project.confirmed;
  assert.equal(project.id, "project-meteora");
  assert.deepEqual(expectObserved(track.tokenId, meteoraEvents[6]!).value, {chain: "solana-localnet", address: METEORA_MINT});
  assert.deepEqual(track.curveState, prior.confirmed.curveState);
  assert.equal(expectObserved(track.curveId, meteoraEvents[4]!).value, METEORA_CURVE);
  assert.equal(expectObserved(track.curveProgramId, meteoraEvents[1]!).value, DBC_PROGRAM);
  const curve = expectObserved(track.curveState, meteoraEvents[1]!).value;
  assert.equal(curve.venue, "meteora-dbc");
  if (curve.venue !== "meteora-dbc") assert.fail("expected a DBC curve");
  assert.equal(curve.baseReserve, 21n);
  assert.equal(curve.quoteReserve, 32n);
  assert.equal(curve.isMigrated, false); // Historical curve observation, not overwritten by migration.
  assert.equal(curve.migrationProgress, 7); // Raw decoder value, not a percentage.
  assert.deepEqual(expectObserved(track.poolId, meteoraEvents[5]!).value, {chain: "solana-localnet", address: METEORA_POOL});
  assert.equal(expectObserved(track.poolProgramId, meteoraEvents[5]!).value, DAMM_PROGRAM);
  const pool = expectObserved(track.poolState, meteoraEvents[5]!).value;
  assert.equal(pool.venue, "meteora-damm-v2");
  if (pool.venue !== "meteora-damm-v2") assert.fail("expected a DAMM v2 pool");
  assert.equal(pool.tokenAAmount, 78n);
  assert.equal(pool.tokenBAmount, 90n);
  assert.equal(expectObserved(track.stage, meteoraEvents[4]!).value, "graduated");
  assert.equal(expectObserved(track.migrationTime, meteoraEvents[4]!).value, time(blockTime(205)));
  assert.deepEqual(expectObserved(track.tradeHistory, meteoraEvents[6]!).value.map(entry => entry.value.id),
    [meteoraEvents[2]!.id, meteoraEvents[6]!.id]);
  const swapState = track.swapState;
  assert.equal(swapState.status, "unavailable");
  if (swapState.status !== "unavailable") assert.fail("circuit-breaker bitmask not decoded");
  assert.match(swapState.reason, /circuit-breaker bitmask/);
  assert.ok(swapState.reason.includes("TODO(frontier: F15)"));
  assert.equal(swapState.coverage, "unknown");
  assert.equal(swapState.evidence.id, meteoraEvents[5]!.id);
  assert.equal(track.risk.status, "unknown");
});

test("DBC isMigrated flag alone does not invent successor or migration time", () => {
  const migratedCurve = fixture("dbc-migrated-flag", 201, meteoraCurve(true), {
    projectId: "project-meteora", source: "meteora", programId: DBC_PROGRAM, mint: METEORA_MINT,
  });
  const track = replay([migratedCurve]).projects.get("project-meteora")!.confirmed;
  const curve = expectObserved(track.curveState, migratedCurve).value;
  assert.equal(curve.venue, "meteora-dbc");
  if (curve.venue !== "meteora-dbc") assert.fail("expected a DBC curve");
  assert.equal(curve.isMigrated, true);
  assert.equal(track.poolId.status, "unknown");
  assert.equal(track.migrationTime.status, "unknown");
  assert.equal(track.stage.status, "unknown");
});

test("registry uses program ids and delegates venue account decoding to @bark/venues", () => {
  const launch = fixture("launchlab-curve", 301, launchLabCurve(), {
    projectId: "project-launchlab", mint: key(41), source: "raydium", programId: LAUNCHLAB,
  });
  const track = replay([launch]).projects.get("project-launchlab")!.confirmed;
  const curve = expectObserved(track.curveState, launch).value;
  assert.equal(curve.venue, "raydium-launchlab");
  if (curve.venue !== "raydium-launchlab") assert.fail("expected LaunchLab curve");
  assert.equal(curve.totalQuoteFundRaising, 55n);
  assert.equal(track.stage.status, "unknown");
  assert.equal(track.poolId.status, "unknown");

  const withoutDamm = createVenueRegistry([...createVenueRegistry().values()].filter(venue => venue.programId !== DAMM_PROGRAM));
  const dropped = projectEvents(new FixtureReplaySource(meteoraEvents), withoutDamm).projects.get("project-meteora")!.confirmed;
  assert.equal(expectObserved(dropped.stage, meteoraEvents[3]!).value, "migrating");
  assert.equal(dropped.migrationTime.status, "unknown");
  assert.equal(dropped.poolState.status, "unknown");
  assert.equal(dropped.unavailableEvents.length, 3);
  assert.ok(dropped.unavailableEvents.every(entry => entry.status === "unavailable"));
  assert.ok(createVenueRegistry().has(DAMM_PROGRAM));
});

test("adding a synthetic venue exposes paused swaps as a distinct observed state, not a lock or risk label", () => {
  const programId = key(79);
  const venue: VenueDefinition = {
    programId, name: "Synthetic paused pool", role: "pool",
    accounts: {pool: () => ({kind: "pool", value: {venue: "other", fields: {synthetic: true}}, swapState: "swaps paused"})},
  };
  const paused = fixture("synthetic-pause", 110, {type: "account", accountKind: "pool", address: PUMP_POOL, dataHex: "ff"},
    {source: "bark", programId, pool: PUMP_POOL});
  const registry = createVenueRegistry([...createVenueRegistry().values(), venue]);
  const projection = projectEvents(new FixtureReplaySource([paused]), registry);
  const row = discover(projection, {commitment: "confirmed"}).items[0]!;
  assert.equal(expectObserved(row.facts.swapState, paused).value, "swaps paused");
  assert.equal(row.risk.status, "unknown");
  assert.equal(row.interpretation.group, "unknown");
  assert.equal(row.facts.migrationTime.status, "unknown");
  assert.equal(createVenueRegistry().has(programId), false);
  assert.throws(() => createVenueRegistry([venue, venue]), /Duplicate or empty venue program id/);
});

test("stable project identity cannot be rebound to a different mint or project id", () => {
  const first = fixture("identity-first", 100, {type: "stage", stage: "published"});
  const rebind = fixture("identity-mint-conflict", 101, {type: "stage", stage: "published"}, {mint: key(99)});
  const alias = fixture("identity-project-conflict", 101, {type: "stage", stage: "published"}, {projectId: "different-project"});
  assert.throws(() => replay([first, rebind]), /Conflicting stable project identity/);
  assert.throws(() => replay([first, alias]), /Conflicting stable project identity/);
});

test("conflicting migration curve, pool identity and decoded mint fail closed", () => {
  const conflictingCurve = fixture("wrong-migration-curve", 110, {type: "migration", fromCurve: key(99)},
    {source: "pumpswap", programId: PUMP_SWAP, pool: PUMP_POOL});
  assert.throws(() => replay([pumpEvents[1]!, conflictingCurve]), /Conflicting curve\/pool identity/);

  const conflictingPool = fixture("wrong-successor-pool", 111, {type: "migration", fromCurve: PUMP_CURVE},
    {source: "pumpswap", programId: PUMP_SWAP, pool: key(99)});
  assert.throws(() => replay([...pumpEvents, conflictingPool]), /Conflicting pool identity/);

  const wrongMint = fixture("unrelated-mint-pool", 111, pumpPool(false),
    {source: "pumpswap", programId: PUMP_SWAP, pool: PUMP_POOL});
  assert.throws(() => replay([wrongMint]), /Decoded mint does not match project binding/);
});

test("zero-valued Block 0 bytes do not become a zero tax claim or safety label", () => {
  const global = pumpGlobal();
  if (global.type !== "account") assert.fail("Expected account fixture");
  const bytes = Buffer.from(global.dataHex, "hex");
  bytes.writeBigUInt64LE(0n, 1096);
  const event = fixture("zero-block0", 103, {...global, dataHex: bytes.toString("hex")});
  const track = replay([event]).projects.get(event.projectId)!.confirmed;
  expectRawOnlyUnavailable(track.globalBlock0TaxBps, event);
  assert.equal(track.risk.status, "unknown");
});

test("stable project binding spans commitments and chains, but identical mint strings on distinct chains are independent", () => {
  const stage = {type: "stage", stage: "published"} as const;
  const confirmed = fixture("confirmed-binding", 100, stage);
  const finalized = fixture("finalized-binding", 101, stage, {commitment: "finalized"});
  const devnet = fixture("devnet-binding", 102, stage, {chain: "solana-devnet", projectId: "project-devnet"});
  const model = replay([devnet, finalized, confirmed]);
  assert.equal(model.projects.size, 2);
  const main = model.projects.get(confirmed.projectId)!;
  assert.deepEqual(expectObserved(main.confirmed.tokenId, confirmed).value,
    {chain: confirmed.chain, address: confirmed.mint});
  assert.deepEqual(expectObserved(main.finalized.tokenId, finalized).value,
    {chain: finalized.chain, address: finalized.mint});
  assert.deepEqual(expectObserved(model.projects.get(devnet.projectId)!.confirmed.tokenId, devnet).value,
    {chain: devnet.chain, address: devnet.mint});
  for (const conflict of [
    {...finalized, mint: key(99)},
    {...finalized, chain: devnet.chain},
    {...finalized, projectId: devnet.projectId},
  ]) {
    assert.throws(() => replay([confirmed, conflict]), /Conflicting stable project identity/);
  }
});

test("curve and pool identities are pinned within a commitment, not copied between commitments", () => {
  const firstCurve = pumpEvents[1]!;
  const firstPool = pumpEvents[6]!;
  const curve = pumpCurve();
  const pool = pumpPool();
  if (curve.type !== "account" || pool.type !== "account") assert.fail("Expected account fixtures");
  const differentCurve = fixture("different-curve", 110, {...curve, address: key(77)});
  const differentPool = fixture("different-pool", 111, {...pool, address: key(78)},
    {programId: PUMP_SWAP, source: "pumpswap", pool: key(78)});
  assert.throws(() => replay([firstCurve, differentCurve]), /Conflicting curve\/pool identity/);
  assert.throws(() => replay([firstPool, differentPool]), /Conflicting pool identity/);
  assert.throws(() => replay([{...firstPool, pool: key(79)}]), /Pool account\/address mismatch/);
  const finalCurve = {...differentCurve, commitment: "finalized"} as const;
  const finalPool = {...differentPool, commitment: "finalized"} as const;
  const project = replay([firstPool, finalCurve, firstCurve, finalPool]).projects.get(firstCurve.projectId)!;
  assert.equal(expectObserved(project.confirmed.curveId, firstCurve).value, PUMP_CURVE);
  assert.equal(expectObserved(project.finalized.curveId, finalCurve).value, key(77));
  assert.deepEqual(expectObserved(project.confirmed.poolId, firstPool).value,
    {chain: firstPool.chain, address: PUMP_POOL});
  assert.deepEqual(expectObserved(project.finalized.poolId, finalPool).value,
    {chain: finalPool.chain, address: key(78)});
  assert.equal(project.confirmed.migrationTime.status, "unknown");
  assert.equal(project.finalized.migrationTime.status, "unknown");
});

test("last observed trade follows chain slot/index, retaining exact quantities and per-trade optional evidence", () => {
  const amounts = [0n, 1n, 2n ** 53n + 1n, 2n ** 64n - 1n];
  const trades = amounts.map((baseSize, i) => fixture("trade-" + i, 120 + Math.min(i, 2),
    i === 0 ? {type: "trade", baseSize, quoteSize: 0n, price: 0, side: "buy"}
      : {type: "trade", baseSize, quoteSize: amounts[amounts.length - 1 - i]!},
    // Timestamps need not increase with chain order or replay order.
    {blockTime: blockTime(140 - i), observedAt: time(blockTime(150 - i)),
      ...(i === 0 ? {pool: PUMP_POOL} : {}), ...(i === 3 ? {index: 1} : {})}));
  const model = replay([...trades].reverse());
  const track = model.projects.get(trades[0]!.projectId)!.confirmed;
  const history = expectObserved(track.tradeHistory, trades[3]!).value;
  assert.equal(history.length, amounts.length);
  for (let i = 0; i < history.length; i++) {
    const trade = expectObserved(history[i]!, trades[i]!).value;
    assert.equal(trade.id, trades[i]!.id);
    assert.equal(trade.baseSize, amounts[i]);
    assert.equal(trade.quoteSize, i === 0 ? 0n : amounts[amounts.length - 1 - i]);
    assert.equal(trade.blockTime, trades[i]!.blockTime);
    assert.equal(trade.block0Fee.status, "unknown");
    if (i === 0) {
      assert.equal(expectObserved(trade.price, trades[i]!).value, 0);
      assert.equal(expectObserved(trade.side, trades[i]!).value, "buy");
      assert.equal(expectObserved(trade.pool, trades[i]!).value, PUMP_POOL);
    } else {
      for (const field of [trade.price, trade.side, trade.pool]) {
        assert.equal(field.status, "unknown");
        assert.equal(field.evidence, null);
        assert.equal(field.commitment, "confirmed");
      }
    }
  }
  assert.equal(expectObserved(track.lastObservedActivity, trades[3]!).value, time(trades[3]!.blockTime));
  assert.equal(track.lastObservedActivity.coverage, "partial");
  assert.equal(track.poolId.status, "unknown");
  assert.equal(track.stage.status, "unknown");
  assert.equal(track.risk.status, "unknown");
});

test("unsupported observations remain evidenced without inventing stages, migration, trades or pool state", () => {
  const events = pumpEvents.map(event => ({...event, programId: key(79)}));
  const project = replay(events).projects.get(events[0]!.projectId)!;
  const track = project.confirmed;
  assert.equal(track.evidenceReferences.length, events.length);
  assert.equal(track.unavailableEvents.length, events.length);
  for (let i = 0; i < events.length; i++) {
    const event = events[i]!;
    const reference = expectObserved(track.evidenceReferences[i]!, event);
    assert.equal(reference.value.id, event.id);
    const unavailable = track.unavailableEvents[i]!;
    assert.equal(unavailable.status, "unavailable");
    assert.equal(unavailable.evidence.id, event.id);
    assert.equal(unavailable.programId, event.programId);
    assert.equal(unavailable.slot, event.slot);
    assert.equal(unavailable.observedAt, event.observedAt);
    assert.equal(unavailable.commitment, event.commitment);
    assert.equal(unavailable.coverage, "unknown");
  }
  for (const field of [track.stage, track.curveId, track.curveState, track.poolId, track.poolState,
    track.migrationTime, track.swapState, track.tradeHistory, track.lastObservedActivity, track.risk]) {
    assert.equal(field.status, "unknown");
    assert.equal(field.evidence, null);
  }
  assert.equal(project.finalized.evidenceReferences.length, 0);
  assert.equal(project.finalized.unavailableEvents.length, 0);
});

test("rebuilding a projection never shares mutable history or decoded evidence between results", () => {
  const source = new FixtureReplaySource([...pumpEvents, ...meteoraEvents]);
  const first = projectEvents(source);
  const expected = projectEvents(source);
  const track = first.projects.get("project-pump")!.confirmed;
  const history = expectObserved(track.tradeHistory, pumpEvents[7]!).value;
  Object.assign(history[0]!.value, {baseSize: 0n});
  Object.assign(track.evidenceReferences[0]!.evidence, {id: "changed"});
  Object.assign(expectObserved(track.curveState, pumpEvents[1]!).value, {complete: true});
  assert.notDeepEqual(first, expected);
  assert.deepEqual(projectEvents(source), expected);
});

test("a second registered program cannot reassign the same curve or pool address within a track", () => {
  const registry = createVenueRegistry([...createVenueRegistry().values(),
    {
      programId: key(76), name: "Synthetic curve", role: "curve",
      accounts: {curve: () => ({kind: "curve", value: {venue: "other", fields: {synthetic: true}}})},
    },
    {
      programId: key(77), name: "Synthetic pool", role: "pool",
      accounts: {pool: () => ({kind: "pool", value: {venue: "other", fields: {synthetic: true}}})},
    },
  ]);
  const otherCurve = fixture("reassigned-curve", 110, pumpCurve(), {programId: key(76)});
  const otherPool = fixture("reassigned-pool", 111, pumpPool(), {programId: key(77), pool: PUMP_POOL});
  for (const [prior, later] of [[pumpEvents[1]!, otherCurve], [pumpEvents[6]!, otherPool]] as const) {
    assert.throws(() => projectEvents(new FixtureReplaySource([prior, later]), registry), /Conflicting curve\/pool identity/);
  }
});

test("unsupported account kinds and migration destinations stay unavailable, and mismatched decoder kinds are rejected", () => {
  const poolWithCurveProgram = fixture("no-pool-decoder", 111, pumpPool(), {pool: PUMP_POOL});
  const migrationWithCurveProgram = fixture("no-destination-pool", 112, {type: "migration", fromCurve: PUMP_CURVE},
    {pool: PUMP_POOL});
  const track = replay([poolWithCurveProgram, migrationWithCurveProgram]).projects.get(poolWithCurveProgram.projectId)!.confirmed;
  assert.equal(track.poolState.status, "unavailable");
  assert.equal(track.poolState.evidence.id, poolWithCurveProgram.id);
  assert.equal(track.poolId.status, "unknown");
  assert.equal(track.stage.status, "unknown");
  assert.equal(track.migrationTime.status, "unknown");
  assert.deepEqual(track.unavailableEvents.map(event => event.evidence?.id), [poolWithCurveProgram.id, migrationWithCurveProgram.id]);
  const invalidRegistry = createVenueRegistry([{
    programId: PUMP, name: "Synthetic mismatched decoder", role: "curve",
    accounts: {curve: () => ({kind: "global", block0TaxBps: null, minConfigurableCreatorFeeBps: null})},
  }]);
  assert.throws(() => projectEvents(new FixtureReplaySource([pumpEvents[1]!]), invalidRegistry),
    /Registered decoder returned incorrect account kind/);
});
