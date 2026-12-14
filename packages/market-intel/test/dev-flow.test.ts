import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import {
  analyseDevFlow, classifyRecipient, DevFlowError,
  type DevFlowInput, type DevFlowTransfer, type DevWallet, type DevWalletCoverage, type FlowSums, type RecipientClass,
} from "../src/dev-flow.js";

// Every address, mint and amount below is synthetic.
const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const LAUNCH = 1_000 * DAY;
const MINT = "synthetic-mint";
const CREATOR = "synthetic-creator";
const LINKED = "synthetic-linked";
const CURVE = "synthetic-curve";
const FRESH = "synthetic-fresh";
const OLDER = "synthetic-older";
const COMPLETE: DevWalletCoverage = { state: "complete" };

function token(id: string, from: string, to: string, amount: bigint | null, offsetMs: number, slot?: number): DevFlowTransfer {
  return { occurrenceId: id, asset: "token", mint: MINT, from, to, amount, blockTimeMs: LAUNCH + offsetMs,
    ...(slot === undefined ? {} : { slot }) };
}

function sol(id: string, from: string, to: string, amount: bigint | null, offsetMs: number, slot?: number): DevFlowTransfer {
  return { occurrenceId: id, asset: "sol", from, to, amount, blockTimeMs: LAUNCH + offsetMs,
    ...(slot === undefined ? {} : { slot }) };
}

function tracked(creator: DevWalletCoverage = COMPLETE, linked: DevWalletCoverage = COMPLETE): DevWallet[] {
  return [
    { wallet: LINKED, role: "linked", attribution: "funded by creator", coverage: linked },
    { wallet: CREATOR, role: "creator", attribution: "launch creator", coverage: creator },
  ];
}

function input(transfers: DevFlowTransfer[], extra: Partial<DevFlowInput> = {}): DevFlowInput {
  return { launch: { mint: MINT, createdAt: LAUNCH }, throughMs: LAUNCH + 6 * HOUR, wallets: tracked(), transfers, ...extra };
}

function flows(tokenUnits: bigint, lamports: bigint, transfers: number, amountMissing = 0): FlowSums {
  return { token: tokenUnits, sol: lamports, transfers, amountMissing };
}

const scenario: DevFlowTransfer[] = [
  token("c-buy-token", CURVE, CREATOR, 1_000_000n, 0, 10),
  sol("c-buy-sol", CREATOR, CURVE, 2_000_000_000n, 0, 10),
  sol("c-to-linked", CREATOR, LINKED, 500_000_000n, 10 * MINUTE, 20),
  token("l-buy-token", CURVE, LINKED, 200_000n, 30 * MINUTE, 30),
  sol("l-buy-sol", LINKED, CURVE, 400_000_000n, 30 * MINUTE, 30),
  token("c-to-fresh", CREATOR, FRESH, 300_000n, 2 * HOUR, 40),
  token("c-sell-token", CREATOR, CURVE, 500_000n, 3 * HOUR, 50),
  sol("c-sell-sol", CURVE, CREATOR, 1_500_000_000n, 3 * HOUR, 50),
  sol("l-to-older", LINKED, OLDER, 1_000_000_000n, 4 * HOUR, 60),
];

const scenarioRecipients = [
  { wallet: FRESH, age: { state: "observed" as const, earliestActivityMs: LAUNCH + HOUR, reachedEnd: true } },
  { wallet: OLDER, age: { state: "observed" as const, earliestActivityMs: LAUNCH - 30 * DAY, reachedEnd: true } },
];

function sumClasses(byRecipient: Record<RecipientClass, FlowSums>): FlowSums {
  const total = flows(0n, 0n, 0);
  for (const part of Object.values(byRecipient)) {
    total.token += part.token;
    total.sol += part.sol;
    total.transfers += part.transfers;
    total.amountMissing += part.amountMissing;
  }
  return total;
}

describe("developer wallet flow since launch", () => {
  test("nets creator and linked flows per wallet and for the set", () => {
    const report = analyseDevFlow(input(scenario, { recipients: scenarioRecipients }), { infrastructure: [CURVE] });

    assert.equal(report.mint, MINT);
    assert.deepEqual(report.window, { fromMs: LAUNCH, throughMs: LAUNCH + 6 * HOUR });
    assert.deepEqual(report.method, { intervalMs: HOUR, freshWindowMs: DAY, dust: { token: 0n, sol: 0n } });
    assert.deepEqual(report.wallets.map(flow => flow.wallet), [CREATOR, LINKED]);

    const [creator, linked] = report.wallets;
    assert.deepEqual(creator?.inflow, flows(1_000_000n, 1_500_000_000n, 2));
    assert.deepEqual(creator?.outflow, flows(800_000n, 2_500_000_000n, 4));
    assert.deepEqual(creator?.net, { token: 200_000n, sol: -1_000_000_000n });
    assert.equal(creator?.netStatus, "observed");
    assert.deepEqual(creator?.reasons, []);
    assert.deepEqual(creator?.transfers, ["c-buy-sol", "c-buy-token", "c-to-linked", "c-to-fresh", "c-sell-sol", "c-sell-token"]);
    assert.deepEqual(linked?.net, { token: 200_000n, sol: -900_000_000n });
    assert.equal(linked?.attribution, "funded by creator");

    assert.deepEqual(report.combined.inflow, flows(1_200_000n, 1_500_000_000n, 3));
    assert.deepEqual(report.combined.outflow, flows(800_000n, 3_400_000_000n, 5));
    assert.deepEqual(report.combined.internal, flows(0n, 500_000_000n, 1));
    assert.deepEqual(report.combined.net, { token: 400_000n, sol: -1_900_000_000n });
    assert.equal(report.combined.netStatus, "observed");

    assert.deepEqual(report.byRecipient.infrastructure, flows(500_000n, 2_400_000_000n, 3));
    assert.deepEqual(report.byRecipient.fresh, flows(300_000n, 0n, 1));
    assert.deepEqual(report.byRecipient.older, flows(0n, 1_000_000_000n, 1));
    assert.deepEqual(sumClasses(report.byRecipient), report.combined.outflow);
    assert.deepEqual(report.freshRecipients, [FRESH]);
    assert.deepEqual(report.excluded, { self: 0, outsideWindow: 0, otherMint: 0, unrelated: 0, duplicates: 0 });

    const fresh = report.outflows.find(outflow => outflow.occurrenceId === "c-to-fresh");
    assert.deepEqual(fresh, {
      occurrenceId: "c-to-fresh", from: CREATOR, to: FRESH, asset: "token", amount: 300_000n,
      blockTimeMs: LAUNCH + 2 * HOUR, slot: 40, recipient: "fresh",
      recipientAge: { state: "observed", earliestActivityMs: LAUNCH + HOUR, reachedEnd: true },
    });
  });

  test("builds a sparse launch-aligned series with cumulative net", () => {
    const report = analyseDevFlow(input(scenario, { recipients: scenarioRecipients }), { infrastructure: [CURVE] });
    assert.deepEqual(report.series.map(point => [point.startMs - LAUNCH, point.endMs - LAUNCH]),
      [[0, HOUR], [2 * HOUR, 3 * HOUR], [3 * HOUR, 4 * HOUR], [4 * HOUR, 5 * HOUR]]);
    const [first, second, third, fourth] = report.series;
    assert.deepEqual(first?.inflow, { token: 1_200_000n, sol: 0n });
    assert.deepEqual(first?.outflow, { token: 0n, sol: 2_400_000_000n });
    assert.deepEqual(first?.internal, { token: 0n, sol: 500_000_000n });
    assert.deepEqual(first?.transfers, ["c-buy-sol", "c-buy-token", "c-to-linked", "l-buy-sol", "l-buy-token"]);
    assert.deepEqual(first?.cumulativeNet, { token: 1_200_000n, sol: -2_400_000_000n });
    assert.deepEqual(second?.freshOutflow, { token: 300_000n, sol: 0n });
    assert.deepEqual(second?.cumulativeNet, { token: 900_000n, sol: -2_400_000_000n });
    assert.deepEqual(third?.cumulativeNet, { token: 400_000n, sol: -900_000_000n });
    assert.deepEqual(fourth?.cumulativeNet, report.combined.net);
  });

  test("bucket edges belong to the later bucket; the last one clamps", () => {
    const launch = LAUNCH + 7 * MINUTE + 13;
    const report = analyseDevFlow({
      launch: { mint: MINT, createdAt: launch }, throughMs: launch + 40 * MINUTE, wallets: tracked(),
      transfers: [
        { ...sol("edge", CREATOR, OLDER, 1n, 0), blockTimeMs: launch + 15 * MINUTE },
        { ...sol("before-edge", CREATOR, OLDER, 1n, 0), blockTimeMs: launch + 15 * MINUTE - 1 },
        { ...sol("end", CREATOR, OLDER, 1n, 0), blockTimeMs: launch + 40 * MINUTE },
      ],
    }, { intervalMs: 15 * MINUTE });
    assert.deepEqual(report.series.map(point => [point.startMs - launch, point.endMs - launch, point.transfers]), [
      [0, 15 * MINUTE, ["before-edge"]],
      [15 * MINUTE, 30 * MINUTE, ["edge"]],
      [30 * MINUTE, 40 * MINUTE + 1, ["end"]],
    ]);
  });

  test("classifies recipient age against the fresh window", () => {
    const t = LAUNCH + 5 * HOUR;
    const observed = (earliestActivityMs: number, reachedEnd: boolean) =>
      classifyRecipient({ state: "observed", earliestActivityMs, reachedEnd }, t, DAY);
    assert.equal(classifyRecipient({ state: "unknown" }, t, DAY), "unknown");
    assert.equal(classifyRecipient({ state: "unavailable", reason: "rpc refused" }, t, DAY), "unavailable");
    assert.equal(observed(t, true), "fresh");
    assert.equal(observed(t - DAY, true), "fresh");
    assert.equal(observed(t - DAY - 1, true), "older");
    assert.equal(observed(t + 1, true), "conflicting");
    // An incomplete walk bounds first activity from above only.
    assert.equal(observed(t - DAY - 1, false), "older");
    assert.equal(observed(t - DAY, false), "unknown");
    assert.equal(observed(t + MINUTE, false), "unknown");
  });

  test("missing or failed age evidence never reads as older", () => {
    const report = analyseDevFlow(input([
      token("to-fresh-a", CREATOR, "synthetic-fresh-a", 10n, HOUR),
      token("to-fresh-a-again", CREATOR, "synthetic-fresh-a", 15n, 2 * HOUR),
      sol("to-fresh-b", LINKED, "synthetic-fresh-b", 20n, HOUR),
      token("to-unasked", CREATOR, "synthetic-unasked", 30n, HOUR),
      token("to-failed", CREATOR, "synthetic-failed", 40n, HOUR),
      token("to-shallow", CREATOR, "synthetic-shallow", 50n, HOUR),
      token("to-contradicted", CREATOR, "synthetic-contradicted", 60n, HOUR),
    ], { recipients: [
      { wallet: "synthetic-fresh-a", age: { state: "observed", earliestActivityMs: LAUNCH + HOUR, reachedEnd: true } },
      { wallet: "synthetic-fresh-b", age: { state: "observed", earliestActivityMs: LAUNCH, reachedEnd: true } },
      { wallet: "synthetic-failed", age: { state: "unavailable", reason: "history lookup refused" } },
      { wallet: "synthetic-shallow", age: { state: "observed", earliestActivityMs: LAUNCH, reachedEnd: false } },
      { wallet: "synthetic-contradicted", age: { state: "observed", earliestActivityMs: LAUNCH + 2 * HOUR, reachedEnd: true } },
    ] }));
    assert.deepEqual(report.outflows.map(outflow => [outflow.occurrenceId, outflow.recipient]), [
      ["to-contradicted", "conflicting"], ["to-failed", "unavailable"], ["to-fresh-a", "fresh"], ["to-fresh-b", "fresh"],
      ["to-shallow", "unknown"], ["to-unasked", "unknown"], ["to-fresh-a-again", "fresh"],
    ]);
    assert.deepEqual(report.byRecipient.fresh, flows(25n, 20n, 3));
    assert.deepEqual(report.byRecipient.unknown, flows(80n, 0n, 2));
    assert.deepEqual(report.byRecipient.unavailable, flows(40n, 0n, 1));
    assert.deepEqual(report.byRecipient.conflicting, flows(60n, 0n, 1));
    assert.deepEqual(report.byRecipient.older, flows(0n, 0n, 0));
    assert.deepEqual(report.freshRecipients, ["synthetic-fresh-a", "synthetic-fresh-b"]);
    assert.deepEqual(report.outflows.find(outflow => outflow.to === "synthetic-unasked")?.recipientAge, { state: "unknown" });
    assert.deepEqual(sumClasses(report.byRecipient), report.combined.outflow);
  });

  test("dust is counted exactly but never flags a fresh wallet", () => {
    const recipients = ["synthetic-dust-1", "synthetic-dust-2", "synthetic-dust-3", "synthetic-spammer"].map(wallet => ({
      wallet, age: { state: "observed" as const, earliestActivityMs: LAUNCH, reachedEnd: true },
    }));
    const transfers = [
      sol("dust-1", CREATOR, "synthetic-dust-1", 5_000n, HOUR),
      sol("dust-2", CREATOR, "synthetic-dust-2", 10_000n, HOUR),
      token("dust-3", CREATOR, "synthetic-dust-3", 0n, HOUR),
      sol("spam-in", "synthetic-spammer", CREATOR, 1n, HOUR),
      sol("real", CREATOR, "synthetic-dust-1", 10_001n, 2 * HOUR),
    ];
    const report = analyseDevFlow(input(transfers, { recipients }), { dust: { sol: 10_000n } });
    assert.deepEqual(report.byRecipient.dust, flows(0n, 15_000n, 3));
    assert.deepEqual(report.byRecipient.fresh, flows(0n, 10_001n, 1));
    assert.deepEqual(report.freshRecipients, ["synthetic-dust-1"]);
    assert.deepEqual(report.combined.inflow, flows(0n, 1n, 1));
    assert.deepEqual(report.combined.net, { token: 0n, sol: 1n - 25_001n });

    // By default only zero-amount transfers are dust.
    const strict = analyseDevFlow(input(transfers, { recipients }));
    assert.deepEqual(strict.byRecipient.dust, flows(0n, 0n, 1));
    assert.deepEqual(strict.byRecipient.fresh, flows(0n, 25_001n, 3));
  });

  test("self-transfers move nothing and stay out of the series", () => {
    const report = analyseDevFlow(input([
      token("self-token", CREATOR, CREATOR, 900n, HOUR),
      sol("self-sol", LINKED, LINKED, 900n, HOUR),
      sol("outsider-self", OLDER, OLDER, 900n, HOUR),
      sol("real", CREATOR, OLDER, 7n, 2 * HOUR),
    ]));
    assert.deepEqual(report.excluded, { self: 2, outsideWindow: 0, otherMint: 0, unrelated: 1, duplicates: 0 });
    assert.deepEqual(report.wallets.map(flow => flow.transfers), [["real"], []]);
    assert.deepEqual(report.combined.net, { token: 0n, sol: -7n });
    assert.deepEqual(report.series.flatMap(point => point.transfers), ["real"]);
  });

  test("incomplete transfer coverage withholds the net and the cumulative series", () => {
    const report = analyseDevFlow(input(scenario, {
      wallets: tracked(COMPLETE, { state: "unknown" }), recipients: scenarioRecipients,
    }), { infrastructure: [CURVE] });
    const [creator, linked] = report.wallets;
    assert.equal(creator?.netStatus, "observed");
    assert.deepEqual(creator?.net, { token: 200_000n, sol: -1_000_000_000n });
    assert.equal(linked?.netStatus, "unknown");
    assert.equal(linked?.net, null);
    assert.deepEqual(linked?.outflow, flows(0n, 1_400_000_000n, 2));
    assert.deepEqual(linked?.reasons, ["transfer coverage unknown"]);
    assert.equal(report.combined.netStatus, "unknown");
    assert.equal(report.combined.net, null);
    assert.deepEqual(report.combined.reasons, [LINKED + ": transfer coverage unknown"]);
    assert.ok(report.series.every(point => point.cumulativeNet === null));

    const failed = analyseDevFlow(input(scenario, {
      wallets: tracked({ state: "partial", reason: "first page only" }, { state: "unavailable", reason: "rpc refused" }),
    }));
    assert.deepEqual(failed.wallets.map(flow => [flow.netStatus, flow.reasons]), [
      ["partial", ["transfer coverage partial: first page only"]],
      ["unavailable", ["transfer coverage unavailable: rpc refused"]],
    ]);
    assert.equal(failed.combined.netStatus, "unavailable");
  });

  test("a missing amount withholds net from that bucket onward", () => {
    const transfers = [
      sol("early", CREATOR, OLDER, 100n, 0),
      token("unknown-amount", CREATOR, OLDER, null, 2 * HOUR),
      sol("late", CREATOR, OLDER, 100n, 3 * HOUR),
    ];
    const report = analyseDevFlow(input(transfers));
    assert.equal(report.wallets[0]?.netStatus, "partial");
    assert.equal(report.wallets[0]?.net, null);
    assert.deepEqual(report.wallets[0]?.reasons, ["1 transfers without an established amount"]);
    assert.deepEqual(report.combined.outflow, flows(0n, 200n, 3, 1));
    assert.equal(report.combined.netStatus, "partial");
    assert.deepEqual(report.byRecipient.unknown, flows(0n, 200n, 3, 1));
    assert.deepEqual(report.series.map(point => [point.amountMissing, point.cumulativeNet]), [
      [0, { token: 0n, sol: -100n }], [1, null], [0, null],
    ]);
  });

  test("an internal move without an amount leaves the set net exact", () => {
    const report = analyseDevFlow(input([
      sol("in", CURVE, CREATOR, 1_000n, 0),
      sol("internal", CREATOR, LINKED, null, HOUR),
      sol("out", LINKED, OLDER, 400n, 2 * HOUR),
    ]));
    assert.deepEqual(report.wallets.map(flow => flow.netStatus), ["partial", "partial"]);
    assert.deepEqual(report.combined.internal, flows(0n, 0n, 1, 1));
    assert.equal(report.combined.netStatus, "observed");
    assert.deepEqual(report.combined.net, { token: 0n, sol: 600n });
    assert.deepEqual(report.series.at(-1)?.cumulativeNet, { token: 0n, sol: 600n });
  });

  test("other mints, out-of-window and unrelated transfers are excluded", () => {
    const report = analyseDevFlow(input([
      { ...token("fake-mint", "synthetic-attacker", CREATOR, 1_000_000_000n, HOUR), mint: "synthetic-lookalike-mint" },
      { ...token("wrapped-sol", CREATOR, OLDER, 5n, HOUR), mint: "synthetic-wrapped-sol" },
      sol("pre-launch-funding", OLDER, CREATOR, 3_000_000_000n, -1),
      sol("after-window", CREATOR, FRESH, 9n, 6 * HOUR + 1),
      token("strangers", OLDER, FRESH, 77n, HOUR),
      sol("at-launch", OLDER, CREATOR, 4n, 0),
      sol("at-window-end", CREATOR, OLDER, 3n, 6 * HOUR),
    ]));
    assert.deepEqual(report.excluded, { self: 0, outsideWindow: 2, otherMint: 2, unrelated: 1, duplicates: 0 });
    assert.deepEqual(report.combined.net, { token: 0n, sol: 1n });
    assert.deepEqual(report.wallets[0]?.transfers, ["at-launch", "at-window-end"]);
  });

  test("a replayed occurrence counts once; a reused id is refused", () => {
    const once = analyseDevFlow(input(scenario));
    const replayed = analyseDevFlow(input([...scenario, ...scenario.slice(0, 3)]));
    assert.deepEqual({ ...replayed, excluded: { ...replayed.excluded, duplicates: 0 } }, once);
    assert.equal(replayed.excluded.duplicates, 3);

    const reused = { ...scenario[2]!, amount: 1n };
    assert.throws(() => analyseDevFlow(input([...scenario, reused])), /conflicting transfer occurrence/);
    const moved = { ...scenario[2]!, to: OLDER };
    assert.throws(() => analyseDevFlow(input([...scenario, moved])), DevFlowError);
  });

  test("prototype-shaped addresses and ids are plain keys", () => {
    const report = analyseDevFlow({
      launch: { mint: "toString", createdAt: LAUNCH }, throughMs: LAUNCH + HOUR,
      wallets: [{ wallet: "constructor", role: "creator", attribution: "launch creator", coverage: COMPLETE }],
      transfers: [
        { occurrenceId: "__proto__", asset: "token", mint: "toString", from: "constructor", to: "hasOwnProperty",
          amount: 5n, blockTimeMs: LAUNCH },
        { occurrenceId: "valueOf", asset: "sol", from: "__proto__", to: "constructor", amount: 2n, blockTimeMs: LAUNCH },
      ],
      recipients: [{ wallet: "hasOwnProperty", age: { state: "observed", earliestActivityMs: LAUNCH, reachedEnd: true } }],
    });
    assert.deepEqual(report.combined.net, { token: -5n, sol: 2n });
    assert.deepEqual(report.freshRecipients, ["hasOwnProperty"]);
    assert.equal(report.excluded.unrelated, 0);
  });

  test("invalid evidence and options throw", () => {
    const base = input(scenario);
    const cases: Array<[string, () => unknown]> = [
      ["negative amount", () => analyseDevFlow(input([sol("x", CREATOR, OLDER, -1n, 0)]))],
      ["number amount", () => analyseDevFlow(input([{ ...sol("x", CREATOR, OLDER, 1n, 0), amount: 1 as unknown as bigint }]))],
      ["token without mint", () => analyseDevFlow(input([{ ...sol("x", CREATOR, OLDER, 1n, 0), asset: "token" }]))],
      ["SOL with mint", () => analyseDevFlow(input([{ ...sol("x", CREATOR, OLDER, 1n, 0), mint: MINT }]))],
      ["unknown asset", () => analyseDevFlow(input([{ ...sol("x", CREATOR, OLDER, 1n, 0), asset: "nft" as "sol" }]))],
      ["empty id", () => analyseDevFlow(input([sol(" ", CREATOR, OLDER, 1n, 0)]))],
      ["fractional time", () => analyseDevFlow(input([{ ...sol("x", CREATOR, OLDER, 1n, 0), blockTimeMs: LAUNCH + 0.5 }]))],
      ["negative slot", () => analyseDevFlow(input([sol("x", CREATOR, OLDER, 1n, 0, -1)]))],
      ["no wallets", () => analyseDevFlow({ ...base, wallets: [] })],
      ["two creators", () => analyseDevFlow({ ...base, wallets: tracked().map(w => ({ ...w, role: "creator" as const })) })],
      ["no creator", () => analyseDevFlow({ ...base, wallets: tracked().map(w => ({ ...w, role: "linked" as const })) })],
      ["duplicate wallet", () => analyseDevFlow({ ...base, wallets: [...tracked(), { ...tracked()[0]! }] })],
      ["empty attribution", () => analyseDevFlow({ ...base, wallets: tracked().map(w => ({ ...w, attribution: "" })) })],
      ["partial without reason", () => analyseDevFlow({ ...base,
        wallets: tracked({ state: "partial" } as unknown as DevWalletCoverage) })],
      ["missing coverage", () => analyseDevFlow({ ...base, wallets: tracked().map(w => ({ ...w, coverage: undefined as never })) })],
      ["tracked infrastructure", () => analyseDevFlow(base, { infrastructure: [LINKED] })],
      ["window before launch", () => analyseDevFlow({ ...base, throughMs: LAUNCH - 1 })],
      ["zero interval", () => analyseDevFlow(base, { intervalMs: 0 })],
      ["fractional interval", () => analyseDevFlow(base, { intervalMs: 1.5 })],
      ["negative fresh window", () => analyseDevFlow(base, { freshWindowMs: -1 })],
      ["negative dust", () => analyseDevFlow(base, { dust: { token: -1n } })],
      ["duplicate recipient", () => analyseDevFlow({ ...base, recipients: [...scenarioRecipients, scenarioRecipients[0]!] })],
      ["age without reachedEnd", () => analyseDevFlow({ ...base,
        recipients: [{ wallet: FRESH, age: { state: "observed", earliestActivityMs: LAUNCH } as never }] })],
      ["unavailable age without reason", () => analyseDevFlow({ ...base,
        recipients: [{ wallet: FRESH, age: { state: "unavailable" } as never }] })],
    ];
    for (const [label, run] of cases) assert.throws(run, DevFlowError, label);
  });

  test("results do not depend on input order", () => {
    const addresses = [CREATOR, LINKED, CURVE, FRESH, OLDER];
    const transfer = fc.record({
      asset: fc.constantFrom("token" as const, "sol" as const),
      from: fc.constantFrom(...addresses),
      to: fc.constantFrom(...addresses),
      amount: fc.option(fc.bigInt({ min: 0n, max: 10n ** 12n }), { freq: 8 }),
      offset: fc.integer({ min: -HOUR, max: 7 * HOUR }),
      slot: fc.option(fc.integer({ min: 0, max: 50 }), { nil: undefined }),
    });
    const scenarioArb = fc.array(transfer, { maxLength: 40 }).chain(rows => {
      const transfers: DevFlowTransfer[] = rows.map((row, position) => ({
        occurrenceId: "synthetic-" + position, asset: row.asset, from: row.from, to: row.to, amount: row.amount,
        blockTimeMs: LAUNCH + row.offset, ...(row.asset === "token" ? { mint: MINT } : {}),
        ...(row.slot === undefined ? {} : { slot: row.slot }),
      }));
      return fc.tuple(fc.constant(transfers), fc.shuffledSubarray(transfers, { minLength: transfers.length }));
    });
    fc.assert(fc.property(scenarioArb, ([transfers, shuffled]) => {
      const options = { infrastructure: [CURVE], intervalMs: 20 * MINUTE, dust: { sol: 100n } };
      const report = analyseDevFlow(input(transfers, { recipients: scenarioRecipients }), options);
      assert.deepEqual(analyseDevFlow(input(shuffled, { recipients: scenarioRecipients }), options), report);
      assert.deepEqual(sumClasses(report.byRecipient), report.combined.outflow);
      if (report.combined.net !== null) {
        const walletNet = report.wallets.reduce((sum, flow) => ({
          token: sum.token + (flow.net?.token ?? 0n), sol: sum.sol + (flow.net?.sol ?? 0n),
        }), { token: 0n, sol: 0n });
        if (report.wallets.every(flow => flow.net !== null)) assert.deepEqual(walletNet, report.combined.net);
        assert.deepEqual(report.series.at(-1)?.cumulativeNet ?? { token: 0n, sol: 0n }, report.combined.net);
      }
    }), { numRuns: 200 });
  });
});
