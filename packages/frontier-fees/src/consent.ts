import { requireHook, type MatrixSource } from "@bark/frontier-compliance/hooks";
import { canonicalJson, quoteHash, validateDisclosure, type ConsentContext } from "@bark/quote";
import { amount } from "./guard.js";
import { type Request, type ConsentReservationStore } from "./store.js";

export async function consumeConsent(store: ConsentReservationStore, request: Request, matrix?: MatrixSource) {
  requireHook("consent", request, matrix);
  return store.commitReservation(request);
}

// Advisory projection for the v1 recon port. Only the store can consume a grant.
export function isConsentValid(ctx: ConsentContext) {
  const { quote, consent, now, expectedScope: s } = ctx;
  if (validateDisclosure(quote).length || consent === "unknown" || consent.use.status !== "unconsumed" ||
    !Number.isSafeInteger(now) || !Number.isSafeInteger(consent.grantedAt) || !Number.isSafeInteger(consent.expiresAt) ||
    consent.grantedAt > now || now >= consent.expiresAt || now >= quote.expiry.expiresAt ||
    s.kind !== "quote-review" || s.quoteId !== quote.id || s.accountId !== quote.payer || s.routeId !== quote.route.id ||
    s.action !== quote.action || s.recipient !== quote.recipient || s.idempotencyKey !== quote.idempotencyKey ||
    canonicalJson(s) !== canonicalJson(consent.scope) || quoteHash(quote) !== consent.quoteHash ||
    ctx.priorGateRejections === "unknown" || ctx.priorGateRejections.length || ctx.debitSoFar === "unknown" ||
    ctx.attemptsUsed === "unknown" || !Number.isSafeInteger(ctx.attemptsUsed) || ctx.attemptsUsed < 0 ||
    !quote.aggregateRetryBound || ctx.attemptsUsed >= quote.aggregateRetryBound.maxAttempts ||
    quote.expiry.freshness === "unknown" || quote.expiry.freshness.quotedAt > consent.grantedAt) return false;
  try {
    if (!Object.values(quote.waterfall).every(f => f !== "unknown" && f.exactUnits !== "unknown" && f.amount.units >= 0n && f.exactUnits.denominator > 0n && f.exactUnits.numerator >= 0n) ||
      !Object.values(quote.costs).every(Array.isArray) || quote.minimumReceipt.units <= 0n) return false;
    for (const list of [quote.totalPotentialDebit, quote.aggregateRetryBound.totalPotentialDebit, ctx.debitSoFar]) {
      if (new Set(list.map(d => canonicalJson(d.asset))).size !== list.length) return false;
      for (const row of list) amount(row.units);
    }
    if (quote.costs.actualCost === "unknown" || quote.costs.actualCost.length) return false;
    const spent = ctx.debitSoFar;
    return quote.totalPotentialDebit.every(d => d.units >= 0n && quote.aggregateRetryBound.totalPotentialDebit.some(c => canonicalJson(c.asset) === canonicalJson(d.asset))) && spent.length === quote.aggregateRetryBound.totalPotentialDebit.length && quote.aggregateRetryBound.totalPotentialDebit.every(cap => {
      const match = spent.filter(v => canonicalJson(v.asset) === canonicalJson(cap.asset));
      const next = quote.totalPotentialDebit.find(v => canonicalJson(v.asset) === canonicalJson(cap.asset));
      return match.length === 1 && typeof match[0].units === "bigint" && match[0].units >= 0n && match[0].units + (next?.units ?? 0n) <= cap.units;
    });
  } catch { return false; }
}
