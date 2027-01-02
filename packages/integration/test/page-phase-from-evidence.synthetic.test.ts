import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { schemaProblems, type Schema } from "@bark/api-client";
import { FileEventStore, pageFromHistory, pageFromStore, type PageInputs } from "@bark/runner";
import { createServer } from "@bark/server";
import { composeTokenPage, type GraduationProgressInput, type Phase } from "@bark/tokenpage";

// One phase for one token on every surface: the served JSON and HTML, the runner and the wire schema.
// Synthetic fixtures only. The server listens on the loopback interface only.

const NOW = 1_700_000_000;
/** Above 2^53, where a float comparison would lose the last unit. */
const TARGET = 9_007_199_254_740_993n;
const PHASES = ["curve", "target-reached", "graduated", "unknown"] as const satisfies readonly Phase[];

const document = JSON.parse(readFileSync("docs/openapi.json", "utf8")) as { components: { schemas: Record<string, Schema> } };
const wireProblems = (body: unknown) => schemaProblems({ $ref: "#/components/schemas/LegacyTokenPage" }, body, document.components.schemas);

const inputs = (mint: string, raisedLamports: bigint): PageInputs => ({
  identity: { mint, symbol: "SYN", name: "Synthetic", decimals: 6 },
  cost: { platformFeeBps: 0, priorityLamports: 1n, rentLamports: 2n, totalLamports: 3n },
  risks: [], concentration: { holders: 1, top10Bps: 0, hhi: 0 },
  flow: { lateBuyerNetLamports: 0n, earlyBuyerNetLamports: 0n, topClusterVolumeBps: 0 },
  launch: { targetLamports: TARGET, raisedLamports, reservedReleasedBps: 0 },
  authenticity: { verified: false, warnings: [] },
});
/** One token on each side of the target. Each mint names its raise, so a mixed-up answer would show. */
const RAISES = [
  ["synthetic-empty", 0n, "curve"], ["synthetic-one-below", TARGET - 1n, "curve"],
  ["synthetic-at-target", TARGET, "target-reached"], ["synthetic-past-target", TARGET + 1n, "target-reached"],
] as const;

function newStore(t: TestContext): FileEventStore {
  const dir = mkdtempSync(join(tmpdir(), "bark-page-phase-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return new FileEventStore(join(dir, "events.synthetic.jsonl"));
}
async function serve(t: TestContext): Promise<string> {
  const server = createServer({
    store: newStore(t), pages: new Map(RAISES.map(([mint, raised]) => [mint, inputs(mint, raised)])), now: () => NOW,
  });
  t.after(() => server.close());
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  return "http://127.0.0.1:" + (server.address() as AddressInfo).port;
}

test("the served JSON and HTML say target-reached for a full raise, and never graduated", async (t) => {
  const base = await serve(t);
  for (const [mint, raised, phase] of RAISES) {
    const json = await fetch(base + "/tokens/" + mint);
    const body = await json.json() as { page: { phase: string; launch: unknown } };
    assert.equal(json.status, 200, mint);
    assert.equal(body.page.phase, phase, mint);
    assert.deepEqual(body.page.launch, { targetLamports: String(TARGET), raisedLamports: String(raised), reservedReleasedBps: 0 });
    assert.deepEqual(wireProblems(body), [], "the published schema accepts the served body");

    const html = await fetch(base + "/tokens/" + mint + "/page");
    const text = await html.text();
    assert.equal(html.status, 200, mint);
    assert.ok(text.includes("<tr><th>phase</th><td>" + phase + "</td></tr>"), mint);
    assert.doesNotMatch(text, /graduated/i, mint);
  }
});

test("the runner composes the same phase from the store and from the history", (t) => {
  const store = newStore(t);
  for (const [mint, raised, phase] of RAISES) {
    assert.equal(pageFromStore(store, mint, inputs(mint, raised), NOW).phase, phase, mint);
    assert.equal(pageFromHistory(store, mint, inputs(mint, raised), NOW, 10).page.phase, phase, mint);
  }
});

test("only verified evidence gives a graduated body, and the wire accepts every phase of a page", () => {
  const [mint, curve] = ["synthetic-graduating", "synthetic-curve"];
  const readings = (raisedUnits: bigint, commitment: "confirmed" | "finalized" | null, network: "devnet" | "localnet" = "devnet"): GraduationProgressInput => ({
    network,
    curve: {
      network: "devnet", mint, curve, quote: { mint: "synthetic-quote", symbol: "synSOL", decimals: 9 },
      amounts: { status: "observed", source: "synthetic", observedAt: NOW - 5, value: { raisedUnits, targetUnits: TARGET, open: true, coverage: "complete" } },
    },
    evidence: commitment === null ? null : {
      network: "devnet", mint, curve, pool: "synthetic-pool", signature: "2".repeat(8) + "3".repeat(72) + "4".repeat(8), slot: 7, commitment,
      succeeded: true, source: "synthetic", observedAt: NOW - 5,
    },
  });
  const seen = new Set<string>();
  for (const [graduation, phase] of [
    [readings(TARGET - 1n, null), "curve"], [readings(TARGET, null), "target-reached"], [readings(TARGET, "confirmed"), "unknown"],
    [readings(TARGET, "finalized", "localnet"), "unknown"], [readings(TARGET, "finalized"), "graduated"],
  ] as const) {
    const { risks, ...rest } = inputs(mint, TARGET);
    const { graduation: _, ...page } = composeTokenPage({ ...rest, risks, graduation, tradeSubject: { mint, chain: "solana" }, candles: [], markers: [], now: NOW });
    assert.equal(page.phase, phase);
    // The server writes each bigint as a decimal string.
    const body = JSON.parse(JSON.stringify({ page, missing: [] }, (_key, value: unknown) => typeof value === "bigint" ? String(value) : value)) as unknown;
    assert.deepEqual(wireProblems(body), [], phase);
    seen.add(page.phase);
  }
  assert.deepEqual([...seen].sort(), [...PHASES].sort());
});

test("the wire schema accepts the four phases and refuses everything else", async (t) => {
  const body = await (await fetch(await serve(t) + "/tokens/synthetic-at-target")).json() as { page: Record<string, unknown> };
  const withPhase = (phase: unknown) => wireProblems({ ...body, page: { ...body.page, phase } });
  for (const phase of PHASES) assert.deepEqual(withPhase(phase), [], phase);
  for (const other of ["", "Curve", "target_reached", "target-reached ", "on-curve", "refused", "migrating", "unavailable", null, 1, true, ["curve"], { phase: "curve" }]) {
    assert.deepEqual(withPhase(other), ["$.page.phase: not in declared enumeration"], JSON.stringify(other));
  }
  const { phase: _, ...bare } = body.page;
  assert.notDeepEqual(wireProblems({ ...body, page: bare }), [], "a body without a phase is refused");
});
