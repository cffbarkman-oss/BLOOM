import { requireHook, type MatrixSource } from "@bark/frontier-compliance/hooks";
import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import { canonicalJson, createDisclosure, type AssetAmount, type AssetIdentity, type DisclosureData } from "@bark/quote";
import { matchTerms, type SyntheticTerms } from "./terms.js";
import { journalDigest } from "./binding.js";
import { amount, check, evidence } from "./guard.js";

export function resource(payer: string, asset: AssetIdentity) {
  check(payer.trim() && asset.chain.trim() && asset.assetId.trim() && Number.isSafeInteger(asset.decimals) && asset.decimals >= 0, "missing denomination");
  return canonicalJson([payer, asset.chain, asset.assetId, asset.decimals]);
}
export interface Debit { readonly resource: string; readonly units: bigint }

function debits(payer: string, amounts: readonly AssetAmount[]): readonly Debit[] {
  const values = amounts.map(entry => Object.freeze({ resource: resource(payer, entry.asset), units: amount(entry.units) }));
  check(values.length && new Set(values.map(v => v.resource)).size === values.length, "duplicate or missing debit");
  return Object.freeze(values);
}

function detach<T>(value: T): T {
  const copy = structuredClone(value);
  function freeze(node: unknown) {
    if (node && typeof node === "object") {
      Object.values(node).forEach(freeze);
      Object.freeze(node);
    }
  }
  freeze(copy);
  return copy;
}

export interface ReviewScope {
  readonly account: string; readonly role: string; readonly operation: string;
  readonly sheetVersion: string; readonly generation: bigint;
  readonly operationExpiry: number; readonly evidenceExpiry: number; readonly sheetExpiry: number;
}
export function reviewQuote(input: DisclosureData, scope: ReviewScope, terms: SyntheticTerms, matrix?: MatrixSource) {
  requireHook("quote", { input, scope, terms }, matrix);
  return reconstructReview(input, scope, terms);
}

/** Recompute stored evidence for reconciliation without issuing a new quote. */
function reconstructReview(input: DisclosureData, scope: ReviewScope, terms: SyntheticTerms, historical = false, bound = true) {
  const quote = createDisclosure(input);
  check(quote.payer === scope.account && quote.payer && quote.aggregateRetryBound && scope.role.trim() && scope.operation.trim() && scope.sheetVersion.trim(), "incomplete review scope");
  check([scope.operationExpiry, scope.evidenceExpiry, scope.sheetExpiry].every(v => Number.isSafeInteger(v) && v >= 0) && typeof scope.generation === "bigint" && scope.generation >= 0n, "invalid scope validity");
  check(quote.expiry.freshness !== "unknown" && amount(quote.expiry.freshness.lastValidBlockHeight) >= 0n && amount(quote.minimumReceipt.units) > 0n, "missing review evidence");
  for (const fee of Object.values(quote.waterfall)) {
    check(fee !== "unknown" && fee.exactUnits !== "unknown" && fee.exactUnits.denominator > 0n && fee.exactUnits.numerator >= 0n, "unknown charge");
    amount(fee.amount.units);
  }
  for (const costs of Object.values(quote.costs)) {
    check(Array.isArray(costs), "unknown costs");
    for (const row of costs) amount(row.units);
  }
  check(quote.costs.actualCost !== "unknown" && quote.costs.actualCost.length === 0, "forecast represented as actual");
  check(terms.sheet.version === scope.sheetVersion && terms.sheetExpiry === scope.sheetExpiry && terms.recoveryRecipient === scope.account, "sheet or reserve authority mismatch");
  const disclosedResidual = matchTerms(quote, terms, historical);
  const gross = debits(quote.payer, quote.totalPotentialDebit);
  const caps = debits(quote.payer, quote.aggregateRetryBound.totalPotentialDebit);
  check(gross.some(v => v.units > 0n) && gross.every(v => caps.some(c => c.resource === v.resource && c.units >= v.units)), "debit exceeds reviewed cap");
  check(quote.aggregateRetryBound.maxAttempts > 0, "no attempts authorized");
  const binding = bound ? { cluster: "synthetic" as const,
    sheetHash: createHash("sha256").update(canonicalJson(terms.sheet)).digest("hex") } : {};
  const envelope = Object.freeze({ ...evidence, ...binding, ...(historical ? {} : { disclosedResidual }), quote, terms: detach(terms), scope: detach(scope), unsupportedRules: "not-applicable-under-assumption" });
  const wire = canonicalJson(envelope);
  const digest = bound ? journalDigest(envelope, "bark/f3/synthetic-review/bound-v1\0") :
    createHash("sha256").update("bark/f3/synthetic-review/v1\0").update(wire).digest("hex");
  return Object.freeze({ ...envelope, digest, gross, caps, issued: quote.expiry.freshness.quotedAt,
    lastHeight: quote.expiry.freshness.lastValidBlockHeight, maxAttempts: BigInt(quote.aggregateRetryBound.maxAttempts),
    expires: Math.min(quote.expiry.expiresAt, scope.operationExpiry, scope.evidenceExpiry, scope.sheetExpiry) });
}
export type Review = ReturnType<typeof reviewQuote>;

export function verifyStoredReview(stored: Review): Review {
  const historical = !("disclosedResidual" in stored);
  const bound = !historical && ("cluster" in stored || "sheetHash" in stored);
  const review = reconstructReview(stored.quote, stored.scope, stored.terms, historical, bound);
  if (bound) check(isDeepStrictEqual(stored, review), "inconsistent stored review");
  check(review.digest === stored.digest && review.disclosedResidual === stored.disclosedResidual, "invalid stored grant");
  return review;
}
