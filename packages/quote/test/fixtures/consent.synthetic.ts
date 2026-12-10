import { quoteHash } from "../../src/hash.js";
import type { ConsentContext } from "../../src/stubs.js";
import type { ConsentScope } from "../../src/types.js";
import { syntheticQuote } from "./quote.synthetic.js";

export function syntheticConsentRecord(): { synthetic: true; context: ConsentContext } {
  const quote = syntheticQuote();
  const scope: ConsentScope = {
    kind: "quote-review", accountId: "synthetic-account", action: quote.action,
    quoteId: quote.id, recipient: quote.recipient, routeId: quote.route.id,
    idempotencyKey: quote.idempotencyKey,
  };
  return {
    "synthetic": true,
    context: {
      quote, expectedScope: scope, now: 1_100,
      consent: {
        id: "synthetic-consent", quoteHash: quoteHash(quote), scope,
        grantedAt: 1_000, expiresAt: 1_900, use: { status: "unconsumed" },
      },
      attemptsUsed: 0, debitSoFar: [], priorGateRejections: [],
    },
  };
}
