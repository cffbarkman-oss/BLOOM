import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { adapters, modes, paths, U } from "../src/model.synthetic.js";
import type { Effect, Instruction, State } from "../src/model.synthetic.js";
import { assessRecorded, runSynthetic } from "../src/corpus.js";
import { generate } from "./fixtures/corpus.synthetic.js";

test("both candidate paths exercise complete synthetic cohorts, three finishing modes and reverse trades", async t => {
  for (const path of paths) {
    const rows = await generate(path);
    const report = runSynthetic(path, rows);
    assert.deepEqual(report.failures, []);
    // 400 pre-migration negatives plus 80 closed migration replays (two per migration).
    assert.deepEqual(report.count, { finalFills: 121, migrations: 40, negatives: 480 });
    assert.deepEqual(runSynthetic(path, rows.filter(row => !row.pre.migrated)).count,
      { finalFills: 121, migrations: 40, negatives: 400 });
    const first = report.trades[0];
    // For S=2n, B=n, R=3n the ideal opening is (4n,3n). A debit
    // of 3n therefore receives exactly 2n on both models.
    assert.equal(first.idealNumerator, first.nativeReceipt * first.denominator);
    assert.equal(report.sells, 40);
    assert.deepEqual(Object.values(report.perMode), [40, 40, 41]);
    assert.equal(report.verdict, "synthetic-pass");
    if (path === "dbc-damm") assert(report.trades.some(row => row.nativeMinusIdealNumerator < 0n));
    assert.equal(report.trades.length, path === "dbc-damm" ? 168 : 163);
  }

  // test-curve-02 (research-01, curve "graduation latch and migration replay"). Synthetic adapter
  // checks only: not a qualification artefact and not localnet or devnet venue evidence.
  const closed = (post: State, ix: Instruction): Effect => ({ status: "closed", debit: 0n, receipt: 0n,
    unused: ix.kind === "trade" ? ix.cap : 0n, successorBase: 0n, successorQuote: 0n, baseFee: 0n, quoteFee: 0n, post });
  const label = (ix: Instruction) => ix.kind === "migrate" ? `migrate permission=${ix.permission}`
    : `${ix.side} ${ix.mode} cap=${ix.cap} target=${ix.target}`;

  await t.test("a finished migration's post replays migrate, buy and sell as closed with zero new effects", async () => {
    for (const path of paths) {
      const rows = await generate(path);
      const migrations = rows.filter(row => row.observed.status === "migration");
      assert.equal(migrations.length, 40);
      const replays = rows.filter(row => row.pre.migrated);
      assert.equal(replays.length, 2 * migrations.length);
      for (const migration of migrations) {
        const done = adapters[path].predict(migration.pre, migration.instruction);
        assert.equal(done.status, "migration");
        assert.deepEqual(done.post, migration.observed.post);
        assert.equal(done.post.migrated, true);
        const final = structuredClone(done.post);
        // The corpus carries exactly one closed replay of each migrate intent against this post.
        for (const permission of [true, false]) assert.equal(replays.filter(row => isDeepStrictEqual(row.pre, final) &&
          isDeepStrictEqual(row.instruction, { kind: "migrate", permission }) && row.observed.status === "closed").length, 1);
        const n = migration.pre.migrationBase;
        const instructions: Instruction[] = [{ kind: "migrate", permission: true }, { kind: "migrate", permission: false },
          ...(["buy", "sell"] as const).flatMap(side => modes.flatMap(mode => [0n, 1n, 3n * n + 1n, U].flatMap(cap =>
            [0n, 1n, 2n * n].map((target): Instruction => ({ kind: "trade", side, mode, cap, target })))))];
        // Thread each replay's post into the next, twice over the whole matrix.
        let state = done.post;
        for (const ix of [...instructions, ...instructions]) {
          const before = structuredClone(state);
          const effect = adapters[path].predict(state, ix);
          assert.deepEqual(effect, closed(final, ix), `${migration.id} ${label(ix)}`);
          assert.deepEqual(state, before);
          assert.notEqual(effect.post, state);
          state = effect.post;
        }
        assert.deepEqual(state, final);
      }
    }
  });

  await t.test("the migrated latch alone closes every corpus fill and migration replayed from a latched pre-state", async () => {
    for (const path of paths) {
      const rows = (await generate(path)).filter(row => row.observed.status === "fill" || row.observed.status === "migration");
      assert.equal(rows.length, (path === "dbc-damm" ? 168 : 163) + 40);
      for (const row of rows) {
        const latched = { ...row.pre, migrated: true };
        assert.deepEqual(adapters[path].predict(latched, row.instruction), closed(latched, row.instruction), row.id);
      }
    }
  });

  await t.test("conflicting observations of a migration replay fail and conflict with the closed replay", async () => {
    for (const path of paths) {
      const rows = await generate(path);
      const migration = rows.find(row => row.observed.status === "migration")!;
      const replay = rows.find(row => isDeepStrictEqual(row.pre, migration.observed.post) &&
        isDeepStrictEqual(row.instruction, { kind: "migrate", permission: true }))!;
      assert.equal(replay.observed.status, "closed");
      assert.deepEqual(runSynthetic(path, [replay]).failures, []);
      const { post } = replay.observed;
      const cases: [Effect, string, string, string][] = [
        // A second migration that pays the successor and the migration fees again.
        [{ ...migration.observed, post }, "status", "closed", "migration"],
        // Closed, but the spent raise reappears.
        [{ ...replay.observed, post: { ...post, raised: migration.pre.raised } }, "post.raised", "0", String(migration.pre.raised)],
        // Closed, but the latch is released.
        [{ ...replay.observed, post: { ...post, migrated: false } }, "post.migrated", "true", "false"],
        // Closed, but a successor quote credit is reported again.
        [{ ...replay.observed, successorQuote: migration.observed.successorQuote }, "successorQuote", "0",
          String(migration.observed.successorQuote)],
      ];
      for (const [observed, field, expected, got] of cases) {
        assert.notEqual(got, expected);
        const conflicting = { ...replay, observed };
        assert.deepEqual(runSynthetic(path, [conflicting]).failures, [{ id: replay.id, field, expected, observed: got }]);
        assert.equal(runSynthetic(path, [conflicting]).verdict, "synthetic-fail");
        assert.throws(() => runSynthetic(path, [replay, conflicting]), /Conflicting replay/);
        assert.throws(() => runSynthetic(path, [replay, { ...conflicting, id: replay.id + "-conflict" }]), /Conflicting replay/);
      }
    }
  });
});

test("one-unit observation and post-state mutations produce exact field witnesses", async () => {
  const [row] = await generate("dbc-damm");
  const corrupted = structuredClone(row);
  corrupted.observed.receipt++;
  assert.deepEqual(runSynthetic(row.path, [corrupted]).failures, [{ id: row.id, field: "receipt",
    expected: String(row.observed.receipt), observed: String(corrupted.observed.receipt) }]);
  const post = structuredClone(row);
  post.observed.post.raised--;
  assert.equal(runSynthetic(row.path, [post]).failures[0].field, "post.raised");
  assert.throws(() => runSynthetic(row.path, [row, corrupted]), /Conflicting replay/);
});

test("replays cannot fill a deficit and recorded or localnet labels cannot enter synthetic comparison", async () => {
  const [row] = await generate("launchlab-cpmm");
  const report = runSynthetic(row.path, [row, { ...row, id: "copy" }]);
  assert.equal(report.verdict, "synthetic-incomplete");
  assert.equal(report.deficit.finalFills, 99);
  assert.deepEqual(assessRecorded(row.path, []).deficit, { finalFills: 100, migrations: 20, negatives: 30 });
  // @ts-expect-error a synthetic entry cannot contribute to recorded progress
  assert.throws(() => assessRecorded(row.path, [row]), /Unsupported recorded/);
  const missingPermission = (await generate(row.path)).filter(entry => entry.observed.status !== "permission");
  assert.equal(runSynthetic(row.path, missingPermission).verdict, "synthetic-incomplete");
  // @ts-expect-error recorded entries are outside this runner's input type
  assert.throws(() => runSynthetic(row.path, [{ ...row, lane: "recorded" }]), /Invalid/);
  // @ts-expect-error only test profile observations may enter
  assert.throws(() => runSynthetic(row.path, [{ ...row, profile: "localnet" }]), /Invalid/);
  const verdict: "synthetic-pass" | "synthetic-fail" | "synthetic-incomplete" = report.verdict;
  assert.equal(verdict, "synthetic-incomplete");
});

test("public entry stays behind the owner decision", async () => {
  assert.deepEqual(Object.keys(await import("@bark/frontier-curve")), []);
  for (const profile of ["test", "devnet", "localnet"]) {
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", 'await import("@bark/frontier-curve")'], {
      env: { BARK_FRONTIER_PROFILE: profile, BARK_FRONTIER_F02: profile === "test" ? "test" : "off" }, encoding: "utf8" });
    assert.equal(child.status, 1);
    assert.match(child.stderr, /OwnerDecisionPending/);
  }
});

test("F13-ASTRA-003 binds even collapsed aliases before counting semantic coverage", async () => {
  const [first, other] = await generate("dbc-damm");
  const alias = { ...first, id: "synthetic-alias" };
  const repeats = [first, alias, structuredClone(alias)];
  assert.equal(runSynthetic(first.path, repeats).count.finalFills, 1);
  for (const conflicting of [
    { ...other, id: alias.id },
    { ...alias, pre: { ...alias.pre, threshold: alias.pre.threshold + 1n } },
    { ...alias, ideal: { ...alias.ideal, netBase: alias.ideal.netBase + 1n } },
    { ...alias, source: "synthetic-sdk-model" as const },
  ]) assert.throws(() => runSynthetic(first.path, [...repeats, conflicting]), /Conflicting case identity/);
  const corrupted = structuredClone(alias);
  corrupted.observed.debit++;
  assert.throws(() => runSynthetic(first.path, [...repeats, corrupted]), /Conflicting replay/);
});

test("each synthetic trade carries signed, asset-specific comparisons for both policies", async () => {
  for (const path of paths) {
    const rows = await generate(path);
    const { comparisons } = runSynthetic(path, rows);
    assert.deepEqual(comparisons.map(c => c.id), rows.filter(r => r.instruction.kind === "trade").map(r => r.id));
    for (const row of comparisons) {
      for (const engine of [row.engineR, row.engineI]) {
        if (!("rounding" in engine)) continue;
        const { numerator: n, denominator: d } = engine.rounding.residual;
        assert(engine.rounding.direction === "floor-receipt" ? -d < n && n <= 0n : 0n <= n && n < d);
      }
    }
    const reverse = comparisons[3];
    assert.equal(reverse.engineI.status, "outside-intent");
    assert.equal(reverse.receiptAsset, "quote");
    assert.deepEqual(reverse.engineIMinusEngineR?.receipt, { units: 1n, sign: "positive" });
    assert(comparisons[0].engineR.status === "fill");
    assert.equal(comparisons[0].engineR.rounding.direction, "ceil-debit");
    assert.equal(comparisons.find(c => c.adapter.status === "width")?.adapterMinusEngineR, null);
    if (path === "dbc-damm") {
      const sdk = comparisons.find(c => c.source === "synthetic-sdk-model" && c.adapter.debit === 45n)!;
      assert.deepEqual(sdk.adapterMinusEngineI?.receipt, { units: -71n, sign: "negative" });
      assert(sdk.engineI.status === "fill" && sdk.engineR.status === "fill");
      assert.deepEqual(sdk.engineI.rounding.residual, { numerator: -1n, denominator: 6n });
      assert.deepEqual(sdk.engineR.rounding.residual, { numerator: -3n, denominator: 8n });
    }
  }
});

test("an F1 snapshot without the required backing has no comparable delta", async () => {
  const rows = await generate("launchlab-cpmm");
  const sell = structuredClone(rows[3]);
  sell.pre.raised = 0n;
  const { comparisons } = runSynthetic(sell.path, [sell]);
  assert.equal(comparisons[0].engineR.status, "unrepresentable-state");
  assert.equal(comparisons[0].engineI.status, "unrepresentable-state");
  assert.equal(comparisons[0].engineIMinusEngineR, null);
  // A sold-out, unmigrated snapshot is a completed sale. The venue model reports it closed, and both
  // rebuilt F1 positions refuse the sell instead of pricing a withdrawal of the graduation backing.
  for (const path of paths) {
    const [fill] = await generate(path);
    const pre = fill.observed.post;
    assert.deepEqual([pre.inventory, pre.raised, pre.migrated], [0n, pre.threshold, false]);
    for (const mode of ["bounded-exact-in", "partial-fill", "exact-out"] as const) {
      const report = runSynthetic(path, [{ ...fill, id: "synthetic-sold-out-sell", pre,
        instruction: { kind: "trade", side: "sell", mode, cap: 1n, target: 1n },
        observed: { ...fill.observed, status: "closed", debit: 0n, receipt: 0n, unused: 1n } }]);
      assert.deepEqual(report.failures, []);
      const [closed] = report.comparisons;
      assert.equal(closed.adapter.status, "closed");
      for (const engine of [closed.engineR, closed.engineI])
        assert.deepEqual([engine.status, "reason" in engine && engine.reason], ["refused", "sale closed"]);
    }
  }
});

test("both default paths retain the scale-42 ten-base exact-output ceiling witness", async () => {
  for (const path of paths) {
    const entries = await generate(path);
    const report = runSynthetic(path, entries);
    const witness = report.comparisons.find(row => row.instruction.mode === "exact-out" && row.instruction.target === 10n);
    assert.ok(witness);
    assert.equal(runSynthetic(path, entries.filter(row => row.id !== witness.id)).verdict, "synthetic-incomplete");
    assert.equal(witness.debitAsset, "quote");
    assert.equal(witness.receiptAsset, "base");
    assert.equal(witness.adapter.status, "fill");
    for (const [engine, numerator, denominator] of [
      [witness.engineR, 51n, 101n], [witness.engineI, 1n, 2n],
    ] as const) {
      assert.equal(engine.status, "fill");
      assert.equal(engine.debit, 3n);
      assert.equal(engine.receipt, 10n);
      assert.deepEqual(engine.rounding, { direction: "ceil-debit", sign: "positive", residual: { numerator, denominator } });
    }
  }
});

test("unscanned F2 discovery carries no measured inventory count", () => {
  for (const path of paths) {
    const result = assessRecorded(path, []);
    assert.deepEqual(Reflect.get(result, "discovery"), { status: "not-scanned", count: null });
    assert.equal(result.verdict, "unqualified");
  }
});
