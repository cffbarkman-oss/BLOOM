import { readFileSync } from "node:fs";
import type { Quote } from "@bark/quote";
import { priceTerms } from "../src/terms.js";
import { reviewQuote } from "../src/quote.js";
import type { Request, Grant } from "../src/store.js";
import type { FeeSheet } from "../src/waterfall.js";

export const fixture = { synthetic: true, profile: "test" } as const;
const file = JSON.parse(readFileSync(new URL("../../test/fee-sheet.synthetic.json", import.meta.url), "utf8"));
export function sheet(sequential = false): FeeSheet {
  const rows = Object.entries<string>(file.rates).map(([category, rate]) => ({ category, bps: BigInt(rate) }));
  return { ...file, stages: sequential ? [rows.slice(0, 3), rows.slice(3)] : [rows] };
}
export const clock = () => ({ now: 189, height: 500n, validHash: true, trusted: true, generation: 1n });
const X = { chain: "synthetic-chain", assetId: "X", decimals: 0 };
const G = { ...X, assetId: "G" };
export function grant(id: string, operation = "op", x = 1_000n, gas = 40n): Grant {
  const fee = (n: bigint, asset = X) => ({ amount: { units: n, asset }, exactUnits: { numerator: n, denominator: 1n } });
  const terms = { ...fixture, sheet: sheet(), sheetExpiry: 220, grossInput: fee(x).amount, messageFee: fee(10n, G).amount,
    accountReserve: fee(gas - 10n, G).amount, recoveryRecipient: "payer",
    recipients: { service: "service", creator: "creator", restrictedSupport: "restricted", venueOrLp: "lp" } };
  const { minimumReceipt, waterfall, costs, totalPotentialDebit } = priceTerms(terms);
  const quote: Quote = { id, action: "transfer", route: { id: "route", kind: "other" }, asset: X, payer: "payer",
    recipient: "recipient", idempotencyKey: "review-" + id, minimumReceipt,
    expiry: { expiresAt: 200, freshness: { quotedAt: 100, lastValidBlockHeight: 500n } }, waterfall, costs,
    recoveryConditions: "synthetic original payer only", cancellationConditions: "synthetic pre-dispatch proof",
    totalPotentialDebit, aggregateRetryBound: { maxAttempts: 2, totalPotentialDebit: [fee(1_000n).amount, fee(50n, G).amount] } };
  const review = reviewQuote(quote, { account: "payer", role: "owner", operation, sheetVersion: "synthetic-v1",
    generation: 1n, operationExpiry: 210, evidenceExpiry: 195, sheetExpiry: 220 }, terms);
  return { id, review, grantedAt: 101, expires: 190 };
}
export function request(g: Grant, version = 0n): Request {
  return { grant: g.id, digest: g.review.digest, account: "payer", role: "owner", operation: g.review.scope.operation,
    idempotencyKey: "command-" + g.id, operationVersion: version,
    resources: g.review.gross.map(d => ({ resource: d.resource, version })) };
}
