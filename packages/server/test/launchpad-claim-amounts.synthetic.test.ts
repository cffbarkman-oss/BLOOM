/** Served launchpad amounts are quantities. All records here are generated local fixtures. */
import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import { test } from "node:test";
import fc from "fast-check";
import { matchRoute, type R1Activity, type R1Claims } from "@bark/api";
import { hashKey, KeyStore } from "@bark/auth";
import { createClaimStatusQuery, type ClaimFact, type ClaimReceipt, type JournalEntry } from "@bark/ledger";
import type { Quote } from "@bark/quote";
import { KeyIdentityProvider } from "../src/index.js";
import { createRateLimiter } from "../src/rate-limit.js";
import type { AccountContext, DraftRecord, LaunchpadPorts, LaunchpadResult } from "../src/routes/launchpad/ports.js";
import { LaunchpadViewError, safeView } from "../src/routes/launchpad/view.js";
import { createR1Handler } from "../src/routes/r1/http.js";
import {
  account, beneficiaryId, credential, draftInput, lifecycle, observed, projectId, quote, receipt, scoped, startLaunchpad,
} from "./fixtures/launchpad.synthetic.js";

const context: AccountContext = { account, beneficiaryId };
const now = 1_700_000_000;
const absent = { value: null, source: null, observedAt: null, coverage: "unknown" } as const;

/** A receipt that an older store accepted before the ledger refused negative quantities. */
const paid = (amount: bigint, n = 1): ClaimReceipt => ({ ...receipt(1, beneficiaryId), id: "synthetic-receipt-" + n, amount });
const entry = (amount: bigint): JournalEntry => {
  const { id, recordedAt, evidence, asset, idempotencyKey } = receipt(1, beneficiaryId);
  return { kind: "journalEntry", synthetic: true, id, projectId, recordedAt, evidence, asset, amount, idempotencyKey,
    debitAccount: { id: "synthetic-debit", fundClass: "beneficiary-liabilities" },
    creditAccount: { id: "synthetic-credit", fundClass: "user-funds" }, beneficiary: observed(beneficiaryId) };
};

const receiptsOf = (records: readonly ClaimReceipt[]): LaunchpadResult =>
  ({ kind: "receipts", record: scoped(context, observed(records)), page: { limit: 50 } });
/** Claim facts pass through the real ledger query, over a store that returns its rows unchanged. */
const statusOf = (records: readonly ClaimFact[]): LaunchpadResult => ({ kind: "claimStatus",
  record: scoped(context, observed(createClaimStatusQuery({ records: () => records }).claimStatus(projectId, beneficiaryId))) });

type Fact = { id: string; amount: { state: string; value: { units: string } | null } };
const view = (result: LaunchpadResult) => safeView(result, context, projectId) as
  { evidence: { state: string; value: { facts?: Fact[]; items?: Fact[] } | null } };
function facts(result: LaunchpadResult): Fact[] {
  const { evidence } = view(result);
  assert.equal(evidence.state, "observed");
  const list = evidence.value?.items ?? evidence.value?.facts;
  assert.ok(list);
  return list;
}
const servedUnits = (result: LaunchpadResult) => facts(result).map(({ amount }) => {
  assert.equal(amount.state, "observed");
  return amount.value?.units;
});
function refused(result: LaunchpadResult, label: string): void {
  assert.throws(() => view(result), (error: unknown) => {
    assert.ok(error instanceof LaunchpadViewError, label);
    // The refusal is fixed text and never carries the stored amount.
    assert.equal(error.message, "launchpad result does not match its scope or response contract");
    return true;
  }, label);
}
/** Every way a single claim amount reaches the wire. */
const claimRoutes: readonly (readonly [string, (amount: bigint) => LaunchpadResult])[] = [
  ["receipt page", amount => receiptsOf([paid(amount)])],
  ["claim status receipt", amount => statusOf([paid(amount)])],
  ["claim status journal entry", amount => statusOf([entry(amount)])],
];

test("a claim receipt of -5n is refused", () => {
  for (const [name, result] of claimRoutes) refused(result(-5n), name);
});

test("a claim amount of 0n is served as 0 and -1n is refused", () => {
  for (const [name, result] of claimRoutes) {
    assert.deepEqual(servedUnits(result(0n)), ["0"], name);
    refused(result(-1n), name);
  }
});

test("a claim amount of 7n is served as 7 and its negative is refused", () => {
  for (const [name, result] of claimRoutes) {
    assert.deepEqual(servedUnits(result(7n)), ["7"], name);
    refused(result(-7n), name);
  }
});

test("seeded claim amounts are exact when nonnegative and refused when negative", () => {
  fc.assert(fc.property(fc.bigInt({ min: 1n, max: 2n ** 128n }), fc.constantFrom(...claimRoutes), (amount, [name, result]) => {
    assert.deepEqual(servedUnits(result(amount)), [amount.toString()], name);
    refused(result(-amount), name);
  }), { seed: 690301, numRuns: 250 });
});

test("one negative record refuses the whole answer instead of a silently shorter list", () => {
  for (const records of [[paid(-5n, 2), paid(7n)], [paid(7n), paid(-5n, 2)]]) {
    refused(receiptsOf(records), "receipts");
    refused(statusOf(records), "claim status");
  }
  assert.deepEqual(servedUnits(receiptsOf([paid(7n), paid(0n, 2)])), ["7", "0"]);
});

test("a negative record of another beneficiary or project neither leaks nor blocks the caller", () => {
  const foreign = [{ ...paid(-5n, 2), beneficiaryId: "synthetic-other-beneficiary" },
    { ...paid(-5n, 3), projectId: "synthetic-other-project" }];
  assert.deepEqual(servedUnits(receiptsOf([...foreign, paid(7n)])), ["7"]);
  // The view filters for itself, so hand it the rows without the ledger query in front.
  const unfiltered: LaunchpadResult = { kind: "claimStatus",
    record: scoped(context, observed({ status: "observed" as const, facts: [...foreign, paid(7n)] })) };
  assert.deepEqual(servedUnits(unfiltered), ["7"]);
  assert.deepEqual(view(receiptsOf(foreign)).evidence, { state: "unknown", ...absent });
});

test("a negative amount without observed evidence keeps its own missing label", () => {
  for (const evidence of [{ status: "unknown" }, { status: "unavailable", reason: "synthetic-hidden-reason" }] as const) {
    const record = { ...paid(-5n), evidence };
    for (const result of [receiptsOf([record]), statusOf([record])]) {
      assert.deepEqual(facts(result).map(fact => fact.amount), [{ state: evidence.status, ...absent }]);
      assert.doesNotMatch(JSON.stringify(view(result)), /-5|synthetic-hidden/);
    }
  }
});

const quoteResult = (change: Partial<Quote>): LaunchpadResult =>
  ({ kind: "quote", record: scoped(context, observed({ ...quote, ...change } as Quote)) });
const money = (units: bigint) => ({ asset: quote.asset, units });
const stepAmount = (units: bigint) => ({ asset: { kind: "chainAsset" as const, ...quote.asset }, units });
const draft = (units: bigint): DraftRecord => ({
  id: projectId, chain: "localnet", identity: draftInput.identity, templateVersion: draftInput.templateVersion,
  path: { kind: "directPool", quoteReference: { status: "unknown" }, poolId: { status: "unknown" }, lpControl: { status: "unknown" } },
  supply: { fixedSupply: { asset: { kind: "projectToken", projectId, chain: "localnet", decimals: 6 }, units },
    team: { kind: "none", allocationBps: 0 }, ecosystemBps: 0 },
});
const waterfallKeys = Object.keys(quote.waterfall) as (keyof Quote["waterfall"])[];
/** Every other base-unit field that the launchpad views serve. */
const otherAmounts: readonly (readonly [string, (units: bigint) => LaunchpadResult])[] = [
  ["minimum receipt", units => quoteResult({ minimumReceipt: money(units) })],
  ["second potential debit", units => quoteResult({ totalPotentialDebit: [money(1n), money(units)] })],
  ["last valid block height", units => quoteResult({ expiry: { expiresAt: now, freshness: { quotedAt: now, lastValidBlockHeight: units } } })],
  ...waterfallKeys.map(key => [key + " fee", (units: bigint) =>
    quoteResult({ waterfall: { ...quote.waterfall, [key]: { amount: money(units), exactUnits: "unknown" } } })] as const),
  ["fee numerator", units => quoteResult({ waterfall: { ...quote.waterfall,
    service: { amount: money(1n), exactUnits: { numerator: units, denominator: 3n } } } })],
  ["fee denominator", units => quoteResult({ waterfall: { ...quote.waterfall,
    service: { amount: money(1n), exactUnits: { numerator: 1n, denominator: units } } } })],
  ...(["actualCost", "potentialCost", "recoverableReserve"] as const).map(key => [key, (units: bigint) =>
    quoteResult({ costs: { ...quote.costs, [key]: [money(units)] } })] as const),
  ...(["amountsSpent", "unusedReserves"] as const).map(key => [key, (units: bigint): LaunchpadResult => ({ kind: "lifecycle",
    record: scoped(context, observed({ ...lifecycle, step: { ...lifecycle.step, [key]: observed([stepAmount(units)]) } })) })] as const),
  ["draft supply", units => ({ kind: "draft", record: scoped(context, observed(draft(units))) })],
];

test("every quote, lifecycle and draft amount is exact when positive and refused when negative", () => {
  assert.equal(waterfallKeys.length, 9);
  const large = 2n ** 64n + 7n;
  for (const [name, result] of otherAmounts) {
    assert.equal(JSON.stringify(view(result(large))).split('"' + large + '"').length, 2, name);
    refused(result(-1n), name);
    refused(result(-large), name);
  }
});

test("launchpad reads answer a stored negative claim with an error and recover once it is corrected", async t => {
  let records = [paid(7n), paid(-5n, 2)];
  const h = await startLaunchpad({ overridePorts: {
    listReceipts: ctx => scoped(ctx, observed(records)),
    readClaimStatus: ctx => scoped(ctx, observed(
      createClaimStatusQuery({ records: () => records }).claimStatus(projectId, ctx.beneficiaryId))),
  } });
  t.after(() => h.close());
  const paths = ["receipts", "claim-status"].map(name => "/launchpad/projects/" + projectId + "/" + name + "?mode=paper");
  for (const path of paths) {
    const { status, body } = await h.request(path);
    assert.equal(status, 500, path);
    assert.deepEqual(Object.keys(body).sort(), ["error", "mode"]);
    assert.equal(body.error?.code, "internal");
    assert.equal(body.error?.message, "request failed");
  }
  records = [paid(7n), paid(5n, 2)];
  for (const path of paths) {
    const { status, body } = await h.request<{ evidence: { state: string; value: { items?: Fact[]; facts?: Fact[] } } }>(path);
    assert.equal(status, 200, path);
    assert.equal(body.evidence.state, "observed");
    assert.deepEqual((body.evidence.value.items ?? body.evidence.value.facts)?.map(fact => fact.amount.value?.units), ["7", "5"]);
  }
});

test("R1 panels label a stored negative claim unavailable and keep the lifecycle panel", async () => {
  const keyId = "synthetic-claim-view-key";
  const keys = new KeyStore([{ id: keyId, prefix: "synthetic", hash: hashKey(credential), scopes: ["read"],
    label: "synthetic claim view", createdAt: now, expiresAt: null }]);
  let records = [paid(-5n)];
  const unused = (): never => { throw new Error("synthetic port is not part of this read"); };
  const ports: Pick<LaunchpadPorts, "readDraft" | "listDiscovery" | "readLifecycle" | "readClaimStatus" | "listReceipts"> = {
    readDraft: unused, listDiscovery: unused,
    readLifecycle: ctx => scoped(ctx, observed(lifecycle)),
    readClaimStatus: ctx => scoped(ctx, observed({ status: "observed" as const, facts: records })),
    listReceipts: ctx => scoped(ctx, observed(records)),
  };
  const handle = createR1Handler(keys, { synthetic: true, ports,
    identity: new KeyIdentityProvider(keys, new Map([[keyId, { ...context, scopes: ["launchpad:read"] }]])) },
  createRateLimiter(now).consumeRoute, () => now);
  const read = async <T>(name: string): Promise<T> => {
    const url = new URL("http://synthetic.invalid/v1/views/r1/" + name + "/" + projectId + "?mode=paper");
    const match = matchRoute("GET", url.pathname);
    assert.ok(match);
    const request = Object.assign(Readable.from([]), { headers: { authorization: "Bearer " + credential }, headersDistinct: {} });
    const response = await handle(request as unknown as IncomingMessage, url, match, now, "synthetic-request-id");
    assert.equal(response.status, 200, name);
    return (response.body as { data: T }).data;
  };
  const unavailable = { state: "unavailable", ...absent };
  const claims = await read<NonNullable<R1Claims["data"]>>("claims");
  assert.deepEqual([claims.claimStatus.evidence, claims.receipts.evidence], [unavailable, unavailable]);
  const activity = await read<NonNullable<R1Activity["data"]>>("activity");
  assert.deepEqual(activity.receipts.evidence, unavailable);
  assert.equal(activity.lifecycle.evidence.state, "observed");
  records = [paid(5n)];
  const corrected = await read<NonNullable<R1Claims["data"]>>("claims");
  assert.deepEqual([corrected.claimStatus.evidence.state, corrected.receipts.evidence.state], ["observed", "observed"]);
});
