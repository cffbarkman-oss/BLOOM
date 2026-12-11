/** In-process HTTP fixture only. All data and credentials are synthetic. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { hashKey, KeyStore } from "@bark/auth";
import { paginate, type ApiError, type LaunchpadEvidence, type LaunchpadMode, type LaunchpadScope } from "@bark/api";
import { FileEventStore } from "@bark/runner";
import type { AccountReference, Evidence } from "@bark/project";
import type { ClaimReceipt, ClaimStatus } from "@bark/ledger";
import type { Quote } from "@bark/quote";
import type { Commitment, DiscoveryRow, Observation } from "@bark/projection";
import {
  createServer, KeyIdentityProvider, InMemoryIdempotencyStore,
  type AccountContext, type Scoped, type LaunchpadPorts, type DraftInput, type DraftRecord,
  type LifecycleRecord, type IdempotencyStore,
} from "../../src/index.js";

export const synthetic = true;
export const projectId = "synthetic-project";
export const beneficiaryId = "synthetic-beneficiary";
export const account: AccountReference = { id: "synthetic-account", mode: "paper" };
export const credential = "bk_" + "synthetic-local-test-only";
export const allScopes: readonly LaunchpadScope[] = ["launchpad:read", "launchpad:draft", "launchpad:consent", "launchpad:claim"];
const now = 1_700_000_000;
const observedAt = "2023-11-14T22:13:20.000Z";
const reference = { id: "synthetic-observation", source: "synthetic-fixture", observedAt };
const unknown = { status: "unknown" } as const;

export const draftInput = {
  identity: { name: "Synthetic project", symbol: "SYN", description: "Local test fixture" },
  chain: "localnet",
  templateVersion: "synthetic-v1",
  path: "curve",
  fixedSupply: { units: "9007199254740993123456", decimals: 6 },
} as const;

export function observed<T>(value: T): Evidence<T> {
  return { status: "observed", value, evidence: reference };
}

export function scoped<T>(context: AccountContext, value: Evidence<T>): Scoped<Evidence<T>> {
  return { synthetic: true, account: context.account, value };
}

function draft(input: DraftInput, id: string): DraftRecord {
  const common = { quoteReference: unknown, poolId: unknown, lpControl: unknown } as const;
  return {
    id, chain: input.chain, templateVersion: input.templateVersion, identity: input.identity,
    path: input.path === "curve" ? { kind: "curve", ...common, curveStateReference: unknown, migrationTime: unknown } :
      { kind: "directPool", ...common },
    supply: {
      fixedSupply: { asset: { kind: "projectToken", projectId: id, chain: input.chain, decimals: input.fixedSupply.decimals }, units: input.fixedSupply.units },
      team: { kind: "none", allocationBps: 0 }, ecosystemBps: 0,
    },
  };
}

const quoteAsset = { chain: "localnet", assetId: "synthetic-asset", decimals: 9 };
const quoteAmount = { asset: quoteAsset, units: 9007199254740993n };
export const quote: Quote = {
  id: "synthetic-quote", action: "buy", recipient: "synthetic-hidden-recipient",
  route: { kind: "curve", id: "synthetic-hidden-route" }, asset: quoteAsset,
  expiry: { expiresAt: now + 100, freshness: "unknown" },
  minimumReceipt: quoteAmount, totalPotentialDebit: [quoteAmount],
  idempotencyKey: "synthetic-hidden-idempotency-key",
  waterfall: {
    service: { amount: { asset: quoteAsset, units: 0n }, exactUnits: "unknown" },
    creator: "unknown", restrictedSupport: "unknown", venueOrLp: "unknown", provider: "unknown",
    gas: "unknown", bridge: "unknown", spreadOrImpact: "unknown", financing: "unknown",
  },
  costs: { actualCost: "unknown", potentialCost: [quoteAmount], recoverableReserve: "unknown" },
  aggregateRetryBound: { maxAttempts: 1, totalPotentialDebit: [quoteAmount] },
  cancellationConditions: "synthetic-hidden-cancellation", recoveryConditions: "synthetic-hidden-recovery",
};

export const lifecycle: LifecycleRecord = {
  state: "draft",
  step: {
    stepId: "synthetic-step", actualStage: observed("draft"),
    confirmation: unknown, finality: unknown, ownership: unknown, amountsSpent: unknown,
    unusedReserves: { status: "unavailable", reason: "synthetic-hidden-provider-payload" },
    receipts: { sourceDebit: unknown, inTransit: unknown, destinationSpendability: unknown },
    permittedNextActions: observed(["inspect-record"]),
  },
};

export function receipt(n: number, beneficiary: string): ClaimReceipt {
  return {
    synthetic: true, id: "synthetic-receipt-" + n, kind: "claimReceipt",
    projectId, beneficiaryId: beneficiary, claimRequestId: "synthetic-hidden-claim-request", recordedAt: observedAt,
    asset: { kind: "chainAsset", ...quoteAsset }, amount: BigInt(n), idempotencyKey: "synthetic-hidden-receipt-key-" + n,
    evidence: n === 2 ? unknown : { status: "observed", reference },
  };
}

const missing = <T>(commitment: Commitment): Observation<T> => ({
  status: "unknown", commitment, source: null, observedAt: null, coverage: "unknown",
  programId: null, evidence: null, slot: null,
});

export function discoveryRow(id: string, commitment: Commitment): DiscoveryRow {
  const stage = {
    status: "observed", value: "published", source: reference.source, observedAt, coverage: "partial",
    commitment, evidence: reference, programId: "synthetic-program", slot: 10,
  } as const;
  return {
    synthetic: true, id, commitment,
    facts: {
      launch: missing(commitment), tokenId: missing(commitment), stage, curveId: missing(commitment), curveState: missing(commitment),
      curveProgramId: missing(commitment), poolId: missing(commitment), poolState: missing(commitment),
      poolProgramId: missing(commitment), migrationTime: missing(commitment), swapState: missing(commitment),
      createdAtSlot: missing(commitment), taxExemptCreator: missing(commitment), globalBlock0TaxBps: missing(commitment),
      globalMinConfigurableCreatorFeeBps: missing(commitment), holderSnapshotReference: missing(commitment),
      holderSnapshot: missing(commitment), tradeHistory: missing(commitment), lastObservedActivity: missing(commitment),
      poolLinks: [], migrationObservations: [], evidenceReferences: [], unavailableEvents: [],
    },
    interpretation: {
      group: "new", reason: "Synthetic grouping", stage,
      holderAge: { ageSeconds: null, asOf: null, limitSeconds: null, freshness: "unknown" },
    },
    risk: missing(commitment),
    streamCoverage: null,
    sortKeys: { projectId: id, lastObservedActivity: null, migrationTime: null, stageObservedAt: observedAt },
  };
}

type WireBody = Partial<ApiError> & {
  readonly mode?: LaunchpadMode;
  readonly synthetic?: true;
  readonly evidence?: LaunchpadEvidence<unknown>;
};
interface RequestOptions {
  readonly method?: "GET" | "POST";
  readonly body?: unknown;
  readonly key?: string;
  readonly token?: string | null;
  readonly acceptLanguage?: string;
}
interface HarnessOptions {
  readonly scopes?: readonly LaunchpadScope[];
  readonly account?: AccountReference;
  readonly beneficiaryId?: string;
  readonly overridePorts?: Partial<LaunchpadPorts>;
  readonly idempotency?: IdempotencyStore;
}

export async function startLaunchpad(options: HarnessOptions = {}) {
  const context: AccountContext = { account: options.account ?? account, beneficiaryId: options.beneficiaryId ?? beneficiaryId };
  const counters = { createDraft: 0, readDraft: 0, readQuote: 0, readLifecycle: 0, listDiscovery: 0, readClaimStatus: 0, listReceipts: 0 };
  const records = new Map<string, DraftRecord>([[projectId, draft({
    ...draftInput, fixedSupply: { ...draftInput.fixedSupply, units: BigInt(draftInput.fixedSupply.units) },
  }, projectId)]]);
  const receipts = [receipt(3, context.beneficiaryId), receipt(2, context.beneficiaryId), receipt(1, context.beneficiaryId)];
  const defaults: LaunchpadPorts = {
    createDraft(ctx, input) {
      const id = counters.createDraft === 1 ? projectId : projectId + "-" + counters.createDraft;
      const record = draft(input, id);
      records.set(id, record);
      return scoped(ctx, observed(record));
    },
    readDraft(ctx, id) {
      const record = records.get(id);
      return record ? scoped(ctx, observed(record)) : null;
    },
    readQuote(ctx, id) { return id === projectId ? scoped(ctx, observed(quote)) : null; },
    readLifecycle(ctx, id) { return id === projectId ? scoped(ctx, observed(lifecycle)) : null; },
    listDiscovery(ctx, query) {
      const rows = [projectId, projectId + "-2", projectId + "-3"].map(id => discoveryRow(id, query.commitment));
      return scoped(ctx, observed({ synthetic: true as const, ...paginate(rows, query.limit ?? 50, query.cursor) }));
    },
    readClaimStatus(ctx, id) {
      return id === projectId ? scoped(ctx, observed<ClaimStatus>({ status: "observed", facts: receipts })) : null;
    },
    listReceipts(ctx, id) { return id === projectId ? scoped(ctx, observed(receipts)) : null; },
  };
  const selected = { ...defaults, ...options.overridePorts };
  const ports: LaunchpadPorts = {
    createDraft(...args) { counters.createDraft++; return selected.createDraft(...args); },
    readDraft(...args) { counters.readDraft++; return selected.readDraft(...args); },
    readQuote(...args) { counters.readQuote++; return selected.readQuote(...args); },
    readLifecycle(...args) { counters.readLifecycle++; return selected.readLifecycle(...args); },
    listDiscovery(...args) { counters.listDiscovery++; return selected.listDiscovery(...args); },
    readClaimStatus(...args) { counters.readClaimStatus++; return selected.readClaimStatus(...args); },
    listReceipts(...args) { counters.listReceipts++; return selected.listReceipts(...args); },
  };
  const dir = mkdtempSync(join(tmpdir(), "bark-launchpad-synthetic-"));
  const keys = new KeyStore([{
    id: "synthetic-key-id", prefix: "bk_synthetic", hash: hashKey(credential), scopes: ["read", "trade", "admin"],
    label: "synthetic auth fixture", createdAt: now, expiresAt: null,
  }]);
  const identity = new KeyIdentityProvider(keys, new Map([["synthetic-key-id", { ...context, scopes: options.scopes ?? allScopes }]]));
  const server = createServer({
    store: new FileEventStore(join(dir, "events.synthetic.jsonl")),
    now: () => now,
    keys,
    launchpad: { identity, ports, idempotency: options.idempotency ?? new InMemoryIdempotencyStore() },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("synthetic test server not listening");
  const base = "http://127.0.0.1:" + address.port;
  return {
    synthetic: true, server, base, counters, ports, receipts,
    async close() {
      await new Promise<void>((resolve, reject) => server.close(cause => cause ? reject(cause) : resolve()));
      rmSync(dir, { recursive: true, force: true });
    },
    async request<T = WireBody>(path: string, requestOptions: RequestOptions = {}) {
      const headers = new Headers();
      if (requestOptions.acceptLanguage !== undefined) headers.set("Accept-Language", requestOptions.acceptLanguage);
      if (requestOptions.token !== null) headers.set("Authorization", "Bearer " + (requestOptions.token ?? credential));
      if (requestOptions.key !== undefined) headers.set("Idempotency-Key", requestOptions.key);
      let body: string | undefined;
      if (requestOptions.body !== undefined) {
        body = JSON.stringify(requestOptions.body);
        headers.set("Content-Type", "application/json");
      }
      const response = await fetch(base + path, { method: requestOptions.method ?? "GET", headers, body });
      return { status: response.status, headers: response.headers, body: await response.json() as T };
    },
  };
}
