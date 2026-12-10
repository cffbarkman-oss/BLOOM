import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { DAMM_V2_POOL_OFFSETS as DAMM, DBC_VIRTUAL_POOL_OFFSETS as DBC } from "@bark/bags";
import { decodeBase58 } from "@bark/solana";
import { CPMM_POOL_DISCRIMINATOR, CPMM_POOL_SIZE, RAYDIUM_CPMM_PROGRAM_ID } from "@bark/venues";
import {
  createProgramRegistry, decodePipelineEvent, emptyPipelineState, FixtureReplaySource, parseProgramRegistry, projectEvents, readPipeline,
  runPipeline, validatePipelineState, type Commitment, type FixtureEvent, type FixturePayload,
  type PipelineState, type PipelineStore,
} from "../src/index.js";
import { DAMM_PROGRAM, DBC_PROGRAM, LAUNCHLAB, fixture, key, launchLabCurve, meteoraCurve, meteoraEvents, meteoraPool } from "./fixtures/replay.synthetic.js";

interface PinnedCase {
  readonly kind?: "migration" | "pool-initialization";
  readonly programId: string;
  readonly slot: number;
  readonly signature: string;
  readonly dataHex: string;
  readonly accounts: readonly string[];
  readonly expected: {
    readonly curveId?: string;
    readonly poolId: string;
    readonly baseMint: string;
    readonly quoteMint: string;
  };
}
const meteoraFixture = JSON.parse(readFileSync(new URL(
  "../../../bags/test/fixtures/migration-initialization.synthetic.json", import.meta.url), "utf8")) as {
    synthetic: true;
    cases: PinnedCase[];
  };
const raydiumFixture = JSON.parse(readFileSync(new URL(
  "../../../venues/test/fixtures/raydium-migration-events.synthetic.json", import.meta.url), "utf8")) as {
    synthetic: true;
    migration: PinnedCase;
    permissionInitialization: PinnedCase;
  };
assert.equal(meteoraFixture.synthetic, true);
assert.equal(raydiumFixture.synthetic, true);
const routes = [
  {
    venue: "meteora", curveProgram: DBC_PROGRAM, poolProgram: DAMM_PROGRAM,
    migration: meteoraFixture.cases.find(row => row.kind === "migration")!,
    init: meteoraFixture.cases.find(row => row.kind === "pool-initialization")!,
    roles: {curve: 0, pool: 4, base: 13, quote: 14, initPool: 5},
  },
  {
    venue: "raydium", curveProgram: LAUNCHLAB, poolProgram: RAYDIUM_CPMM_PROGRAM_ID,
    migration: raydiumFixture.migration, init: raydiumFixture.permissionInitialization,
    roles: {curve: 17, pool: 5, base: 1, quote: 2, initPool: 4},
  },
] as const;
type Route = typeof routes[number];
type InstructionPayload = Extract<FixturePayload, {type: "venue-instruction"}>;
type AccountPayload = Extract<FixturePayload, {type: "account"}>;

function setMint(bytes: Buffer, offset: number, address: string): void {
  const keyBytes = decodeBase58(address);
  assert.equal(keyBytes.length, 32);
  bytes.set(keyBytes, offset);
}
function rawAccount(payload: FixturePayload, address: string, write: (bytes: Buffer) => void): AccountPayload {
  if (payload.type !== "account") assert.fail("expected a synthetic account fixture");
  const bytes = Buffer.from(payload.dataHex, "hex");
  write(bytes);
  return {...payload, address, dataHex: bytes.toString("hex")};
}
function curvePayload(route: Route): AccountPayload {
  const {curveId, baseMint, quoteMint} = route.migration.expected;
  assert.ok(curveId);
  return route.venue === "meteora"
    ? rawAccount(meteoraCurve(true), curveId, bytes => setMint(bytes, DBC.base_mint, baseMint))
    : rawAccount(launchLabCurve(), curveId, bytes => {
      setMint(bytes, 205, baseMint); setMint(bytes, 237, quoteMint);
    });
}
function poolPayload(route: Route): AccountPayload {
  const {poolId, baseMint, quoteMint} = route.migration.expected;
  if (route.venue === "meteora") {
    return rawAccount(meteoraPool(), poolId, bytes => {
      // Native token A/B order is not the project's base/quote orientation.
      setMint(bytes, DAMM.token_a_mint, quoteMint);
      setMint(bytes, DAMM.token_b_mint, baseMint);
    });
  }
  const bytes = Buffer.alloc(CPMM_POOL_SIZE);
  bytes.set(Buffer.from(CPMM_POOL_DISCRIMINATOR, "hex"));
  setMint(bytes, 168, route.init.expected.baseMint);
  setMint(bytes, 200, route.init.expected.quoteMint);
  return {type: "account", accountKind: "pool", address: poolId, dataHex: bytes.toString("hex")};
}
function payload(row: PinnedCase): InstructionPayload {
  return {type: "venue-instruction", dataHex: row.dataHex, accounts: [...row.accounts]};
}
function changeRole(event: FixtureEvent, role: number, address: string, pool?: string): FixtureEvent {
  if (event.payload.type !== "venue-instruction") assert.fail("expected instruction observation");
  const accounts = [...event.payload.accounts];
  accounts[role] = address;
  return {...event, ...(pool === undefined ? {} : {pool}), payload: {...event.payload, accounts}};
}
function newObservation(event: FixtureEvent, signature: string, slot: number): FixtureEvent {
  return fixture(signature, slot, event.payload, {source: event.source, kind: event.kind,
    projectId: event.projectId, mint: event.mint, programId: event.programId, commitment: event.commitment,
    pool: event.pool, index: event.index});
}
function observations(route: Route, commitment: Commitment = "confirmed") {
  const common = {
    source: route.venue,
    projectId: "project-" + route.venue + "-migration",
    mint: route.migration.expected.baseMint,
    commitment,
  };
  const pool = route.migration.expected.poolId;
  const curve = fixture(route.venue + "-curve", 100, curvePayload(route), {...common, programId: route.curveProgram});
  const trade = fixture(route.venue + "-curve-trade", 101, {type: "trade", baseSize: 9_007_199_254_740_993n, quoteSize: 42n},
    {...common, programId: route.curveProgram});
  // Both program-level observations can be present within one transaction. No signature is made
  // or checked here: this is a synthetic observation identity only, not a transaction builder.
  const migration = fixture(route.migration.signature, 102, payload(route.migration), {
    ...common, programId: route.curveProgram, pool, kind: "graduation", index: 0,
  });
  const init = fixture(route.migration.signature, 102, payload(route.init), {
    ...common, programId: route.poolProgram, pool, kind: "launch", index: 1,
  });
  const account = fixture(route.venue + "-pool-account", 103, poolPayload(route), {
    ...common, programId: route.poolProgram, pool,
  });
  return {curve, trade, migration, init, account};
}
function projected(events: readonly FixtureEvent[], commitment: Commitment = "confirmed") {
  assert.ok(events.length);
  return projectEvents(new FixtureReplaySource(events)).projects.get(events[0]!.projectId)![commitment];
}

test("decoded migration links preserve project, curve history, pool and both evidence references for both routes", () => {
  for (const route of routes) {
    const {curve, trade, migration, init} = observations(route);
    const before = projected([curve, trade]);
    const input = [curve, trade, migration, init];
    const model = projectEvents(new FixtureReplaySource([...input].reverse()));
    assert.equal(model.projects.size, 1);
    const project = model.projects.get(curve.projectId)!;
    assert.equal(project.id, curve.projectId);
    const track = project.confirmed;
    assert.deepEqual(track.curveState, before.curveState);
    assert.deepEqual(track.curveId, before.curveId);
    assert.deepEqual(track.tradeHistory, before.tradeHistory);
    assert.equal(track.migrationObservations.length, 1);
    const migrationFact = track.migrationObservations[0]!;
    assert.equal(migrationFact.value.kind, "migration");
    assert.equal(migrationFact.value.curveId, route.migration.expected.curveId);
    assert.equal(migrationFact.value.poolId, route.migration.expected.poolId);
    assert.equal(migrationFact.value.baseMint, route.migration.expected.baseMint);
    assert.equal(migrationFact.value.quoteMint, route.migration.expected.quoteMint);
    assert.equal(migrationFact.value.slot, migration.slot);
    assert.equal(migrationFact.value.signature, migration.signature);
    assert.equal(migrationFact.value.programId, route.curveProgram);
    assert.ok(migrationFact.value.layoutVersion);
    assert.equal(migrationFact.evidence.id, migration.id);
    assert.equal(track.poolLinks.length, 1);
    const link = track.poolLinks[0]!;
    assert.equal(link.status, "linked");
    assert.equal(link.poolId, route.migration.expected.poolId);
    assert.equal(link.poolProgramId, route.poolProgram);
    assert.equal(link.poolEvidence.evidence.id, init.id);
    assert.equal(link.migrationEvidence?.evidence.id, migration.id);
    assert.equal(track.stage.status, "unknown"); // Link is not a proof of completed graduation.
    assert.equal(track.risk.status, "unknown");
    assert.equal(project.finalized.poolLinks.length, 0);
    assert.deepEqual(projectEvents(new FixtureReplaySource([...input, ...input])), model);
  }
});

test("a pool initialization or pool account with the right mint pair stays unlinked without a matching migration", () => {
  for (const route of routes) {
    const {curve, init, account} = observations(route);
    for (const observation of [init, account]) {
      const track = projected([curve, observation]);
      assert.equal(track.poolLinks.length, 1);
      const link = track.poolLinks[0]!;
      assert.equal(link.poolId, route.migration.expected.poolId);
      assert.equal(link.poolProgramId, route.poolProgram);
      assert.equal(link.status, "unlinked");
      assert.equal(link.poolEvidence.evidence.id, observation.id);
      assert.equal(link.migrationEvidence, null);
      assert.deepEqual(track.migrationObservations, []);
      assert.equal(track.migrationTime.status, "unknown");
      assert.equal(track.stage.status, "unknown");
    }
  }
});

test("decoded migration alone is retained as evidence, but does not invent a successor pool observation", () => {
  for (const route of routes) {
    const {curve, migration} = observations(route);
    const track = projected([curve, migration]);
    assert.equal(track.migrationObservations.length, 1);
    assert.equal(track.migrationObservations[0]!.evidence.id, migration.id);
    assert.deepEqual(track.poolLinks, []);
    assert.equal(track.stage.status, "unknown");
    assert.equal(track.poolState.status, "unknown");
  }
});

test("matching pool-account identity can support a migration link independently of token A/B ordering", () => {
  for (const route of routes) {
    const {curve, migration, account} = observations(route);
    const track = projected([curve, migration, account]);
    assert.equal(track.poolLinks.length, 1);
    const link = track.poolLinks[0]!;
    assert.equal(link.status, "linked");
    assert.equal(link.poolEvidence.evidence.id, account.id);
    assert.equal(link.migrationEvidence?.evidence.id, migration.id);
    assert.equal(track.stage.status, "unknown");
    assert.equal(track.poolState.status, "observed");
    assert.equal(track.risk.status, "unknown");
  }
});

test("pool evidence is not linked across unrelated initialization transactions or older account observations", () => {
  for (const route of routes) {
    const {curve, migration, init, account} = observations(route);
    for (const uncorrelated of [
      newObservation(init, route.venue + "-unrelated-init", migration.slot),
      newObservation(init, migration.signature, migration.slot + 1),
      newObservation(account, route.venue + "-account-before-migration", migration.slot - 1),
    ]) {
      const track = projected([curve, migration, uncorrelated]);
      assert.equal(track.migrationObservations.length, 1);
      assert.equal(track.poolLinks.length, 1);
      assert.equal(track.poolLinks[0]?.status, "unlinked");
      assert.equal(track.poolLinks[0]?.migrationEvidence, null);
      assert.equal(track.poolLinks[0]?.poolEvidence.evidence.id, uncorrelated.id);
    }
  }
});

test("migration requires the observed curve identity and exact successor pool and mint pair", () => {
  for (const route of routes) {
    const {curve, migration, init} = observations(route);
    assert.equal(projected([migration, init]).poolLinks[0]?.status, "unlinked");
    for (const mismatch of [
      changeRole(migration, route.roles.curve, key(201)),
      changeRole(migration, route.roles.pool, key(202), key(202)),
      changeRole(migration, route.roles.quote, key(203)),
    ]) {
      const track = projected([curve, mismatch, init]);
      assert.equal(track.poolLinks.length, 1);
      assert.equal(track.poolLinks[0]!.status, "unlinked");
      assert.equal(track.poolLinks[0]!.migrationEvidence, null);
      assert.equal(track.stage.status, "unknown");
    }
  }
});

test("LaunchLab observed quote mint must match even when migration and successor agree with each other", () => {
  const {curve, migration, init} = observations(routes[1]);
  const payload = curve.payload;
  if (payload.type !== "account") assert.fail("expected curve account");
  const mismatchedCurve = {...curve, payload: rawAccount(payload, payload.address, bytes =>
    setMint(bytes, 237, key(207)))};
  const track = projected([mismatchedCurve, migration, init]);
  assert.equal(track.migrationObservations.length, 1);
  assert.equal(track.poolLinks[0]?.status, "unlinked");
  assert.equal(track.poolLinks[0]?.migrationEvidence, null);
});

test("two competing decoded migrations leave observed pools unlinked instead of choosing a successor", () => {
  for (const route of routes) {
    const {curve, migration, init} = observations(route);
    const otherPool = key(205);
    const otherMigration = newObservation(changeRole(migration, route.roles.pool, otherPool, otherPool),
      route.venue + "-competing-migration", 103);
    const otherInit = newObservation(changeRole(init, route.roles.initPool, otherPool, otherPool),
      route.venue + "-competing-migration", 103);
    const track = projected([curve, migration, init, otherMigration, otherInit]);
    assert.equal(track.migrationObservations.length, 2);
    assert.deepEqual(track.migrationObservations.map(observation => observation.evidence.id),
      [migration.id, otherMigration.id]);
    assert.equal(track.poolLinks.length, 2);
    assert.ok(track.poolLinks.every(link => link.status === "unlinked" && link.migrationEvidence === null));
    assert.equal(track.poolId.status, "unknown");
    assert.equal(track.stage.status, "unknown");
  }
});

test("pool observations disagreeing on the mint pair cannot overwrite identity evidence", () => {
  for (const route of routes) {
    const {curve, migration, init, account} = observations(route);
    const payload = account.payload;
    if (payload.type !== "account") assert.fail("expected pool account");
    const contradictory = {...account, payload: rawAccount(payload, payload.address, bytes => {
      // Both native fixture orders put quote first; retain the project's base token, but
      // change the other token. Matching just one mint is insufficient for identity.
      setMint(bytes, route.venue === "meteora" ? DAMM.token_a_mint : 168, key(206));
    })};
    assert.throws(() => projected([curve, migration, init, contradictory]), /Conflicting decoded pool mint pair/);
  }
});

test("legacy explicit synthetic migration links retain provenance distinct from decoded instruction observations", () => {
  const track = projected(meteoraEvents);
  assert.equal(track.poolLinks.length, 1);
  assert.equal(track.poolLinks[0]?.status, "linked");
  const migration = track.poolLinks[0]?.migrationEvidence;
  assert.equal(migration?.value.layoutVersion, "synthetic-supplied");
  assert.equal(migration?.value.quoteMint, null);
  assert.equal(migration?.evidence.id, meteoraEvents[4]!.id);
  assert.equal(track.stage.status, "observed");
  assert.equal(track.stage.value, "graduated");
});

test("migration evidence never crosses commitment tracks", () => {
  for (const route of routes) {
    const confirmed = observations(route, "confirmed");
    const finalized = observations(route, "finalized");
    const events = [confirmed.curve, confirmed.migration, finalized.curve, finalized.init];
    const projection = projectEvents(new FixtureReplaySource(events));
    const project = projection.projects.get(confirmed.curve.projectId)!;
    assert.equal(project.confirmed.migrationObservations.length, 1);
    assert.deepEqual(project.confirmed.poolLinks, []);
    assert.deepEqual(project.finalized.migrationObservations, []);
    assert.equal(project.finalized.poolLinks[0]?.status, "unlinked");
    assert.equal(project.finalized.poolLinks[0]?.migrationEvidence, null);
    assert.equal(project.finalized.stage.status, "unknown");
  }
});

test("unsupported raw discriminators, mismatched project mint and event kind never provide migration evidence", () => {
  for (const route of routes) {
    const {curve, migration, init} = observations(route);
    if (migration.payload.type !== "venue-instruction") assert.fail("expected instruction observation");
    const invalid = {
      ...migration,
      payload: {...migration.payload, dataHex: "0000000000000000" + migration.payload.dataHex.slice(16)},
    };
    const wrongMint = changeRole(migration, route.roles.base, key(204));
    const wrongKind = fixture(route.venue + "-wrong-migration-kind", migration.slot, migration.payload, {
      source: route.venue, programId: migration.programId, projectId: migration.projectId, mint: migration.mint,
      pool: migration.pool, kind: "launch",
    });
    for (const rejected of [invalid, wrongMint, wrongKind]) {
      const track = projected([curve, rejected, init]);
      assert.equal(track.poolLinks[0]?.status, "unlinked");
      assert.deepEqual(track.migrationObservations, []);
      assert.ok(track.unavailableEvents.some(event => event.evidence?.id === rejected.id));
      const record = decodePipelineEvent("evidence-only", rejected, createProgramRegistry());
      assert.equal(record.status, "quarantined");
    }
  }
});

test("mismatched venue source is not admitted as raw migration evidence in either replay path", () => {
  for (const route of routes) {
    const {curve, migration, init} = observations(route);
    const wrongSource = fixture(route.venue + "-wrong-source", migration.slot, migration.payload, {
      source: route.venue === "meteora" ? "raydium" : "meteora", programId: migration.programId,
      projectId: migration.projectId, mint: migration.mint, pool: migration.pool, kind: migration.kind,
    });
    const track = projected([curve, wrongSource, init]);
    assert.equal(track.poolLinks[0]?.status, "unlinked");
    assert.deepEqual(track.migrationObservations, []);
    assert.ok(track.unavailableEvents.some(event => event.evidence?.id === wrongSource.id));
    const record = decodePipelineEvent("evidence-only", wrongSource, createProgramRegistry());
    assert.equal(record.status, "quarantined");
  }
});

test("DAMM pool_status is projected as pool-wide read evidence without claiming swap availability", () => {
  const {account} = observations(routes[0]);
  const payload = account.payload;
  if (payload.type !== "account") assert.fail("expected pool account");
  for (const [raw, expected] of [[0, "enabled"], [1, "disabled"], [2, null]] as const) {
    const replaced = rawAccount(payload, payload.address, bytes => {
      bytes[DAMM.pool_status] = raw;
      bytes[DAMM.layout_version] = 1;
    });
    const event = {...account, payload: replaced};
    const track = projected([event]);
    assert.equal(track.poolState.status, "observed");
    if (track.poolState.value.venue !== "meteora-damm-v2") assert.fail("expected DAMM pool");
    const status = track.poolState.value.poolStatus;
    assert.equal(status.raw, raw);
    if (expected === null) {
      assert.equal(status.status, "unsupported");
      assert.equal("value" in status, false);
    } else {
      assert.deepEqual(status, {status: "observed", raw, value: expected});
    }
    assert.equal(track.poolState.evidence.id, event.id);
    assert.equal(track.swapState.status, "unavailable");
    assert.equal(track.risk.status, "unknown");
  }
});

test("checkpointed replay uses the same migration evidence and quarantines unsupported raw observations", () => {
  for (const route of routes) {
    const {curve, migration, init} = observations(route, "finalized");
    if (init.payload.type !== "venue-instruction") assert.fail("expected instruction observation");
    const bad = fixture(route.venue + "-unknown-variant", 104, {
      ...init.payload, dataHex: "0000000000000000" + init.payload.dataHex.slice(16),
    }, {
      source: route.venue, projectId: curve.projectId, mint: curve.mint, programId: route.poolProgram,
      commitment: "finalized",
    });
    let state = emptyPipelineState();
    const store: PipelineStore = {
      load: () => structuredClone(state),
      save: (value: PipelineState) => { validatePipelineState(value); state = structuredClone(value); },
    };
    const input = [curve, migration, init, bad];
    const result = runPipeline(new FixtureReplaySource(input), store, createProgramRegistry(),
      {sourceId: "evidence-only", from: 100, to: 104});
    assert.equal(result.lifecycleFinality, null);
    assert.equal(result.records.filter(row => row.status === "decoded").length, 3);
    assert.equal(result.records.filter(row => row.status === "quarantined").length, 1);
    const quarantine = result.records.find(row => row.event.id === bad.id);
    assert.equal(quarantine?.status, "quarantined");
    assert.equal(quarantine.reason, "unsupported-venue-instruction");
    const coverage = result.coverage.get(curve.projectId);
    assert.equal(coverage?.state, "observed");
    assert.equal(coverage.value.decoderFailures["unsupported-venue-instruction"], 1);
    const project = result.projection.projects.get(curve.projectId)!;
    assert.equal(project.finalized.poolLinks[0]?.status, "linked");
    assert.equal(project.finalized.poolLinks[0]?.poolEvidence.evidence.id, init.id);
    assert.equal(project.finalized.poolLinks[0]?.migrationEvidence?.evidence.id, migration.id);
    assert.equal(project.finalized.stage.status, "unknown");
    assert.deepEqual(project.confirmed.poolLinks, []);
    assert.deepEqual(readPipeline(store, createProgramRegistry()), result);
  }
});

test("disabled migration source in pipeline cannot link a valid pool initialization", () => {
  for (const route of routes) {
    const {curve, migration, init} = observations(route, "finalized");
    const registry = parseProgramRegistry([...createProgramRegistry().values()].map(row =>
      ({...row, enabled: row.programId !== route.curveProgram})));
    let state = emptyPipelineState();
    const store: PipelineStore = {
      load: () => structuredClone(state),
      save: (value: PipelineState) => { validatePipelineState(value); state = structuredClone(value); },
    };
    const result = runPipeline(new FixtureReplaySource([curve, migration, init]), store, registry,
      {sourceId: "evidence-only", from: 100, to: 103});
    assert.equal(result.records.filter(row => row.status === "disabled-program").length, 2);
    const track = result.projection.projects.get(curve.projectId)!.finalized;
    assert.deepEqual(track.migrationObservations, []);
    assert.equal(track.poolLinks[0]?.status, "unlinked");
    assert.equal(track.poolLinks[0]?.poolEvidence.evidence.id, init.id);
    assert.equal(track.poolLinks[0]?.migrationEvidence, null);
    assert.equal(result.lifecycleFinality, null);
  }
});
