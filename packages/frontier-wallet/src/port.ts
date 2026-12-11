import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";
import { rehearse, type ConsumedConsent, type FixtureHost, type Reservation } from "./gate.js";
import { digest } from "./proof.js";
import { devnetGenesis, fixtureBlockhash, inspectUnsigned } from "./transaction.js";

export interface WalletSigningRequest {
  readonly unsigned: Uint8Array;
  /** Exact UTF-8 text presented for the consumed approval. */
  readonly displayed: string;
}

export interface WalletPort {
  readonly kind: "linked" | "embedded";
  readonly capabilities: Readonly<{ sessionKeys?: true; recovery?: true; export?: true }>;
  requestSigning(request: WalletSigningRequest): Promise<void>;
}

export class DenyEmbeddedWallet implements WalletPort {
  get kind() { return "embedded" as const; }
  get capabilities() { return Object.freeze({}); }
  async requestSigning(_request: WalletSigningRequest): Promise<void> {
    requireDecision("Q02");
  }
}

// Internal composition only. An absent contract fixture selects denial even in test.
export function selectEmbeddedWallet(fixture?: () => { host: FixtureHost; store: Reservation }): WalletPort {
  if (!fixture || profile === "localnet") return new DenyEmbeddedWallet();
  requireAssumption("DECISION-Q02-WALLET-PILOT");
  return Object.freeze({
    kind: "embedded", capabilities: Object.freeze({}),
    async requestSigning(request: WalletSigningRequest) {
      if (profile !== "test") requireDecision("Q02");
      const { host, store } = fixture();
      await rehearseRequest(host, store, request);
    },
  });
}

// The only supported request is the non-landable synthetic transfer.
export function transferDisplay(c: ConsumedConsent, unsigned: Uint8Array): string {
  if (c.synthetic !== true || c.operation !== "transfer" || c.chain !== "solana:devnet"
      || c.genesis !== devnetGenesis || c.recentHashHex !== fixtureBlockhash)
    throw Error("Unsupported wallet display");
  const plan = inspectUnsigned(Buffer.from(unsigned), c.address, fixtureBlockhash);
  return JSON.stringify({
    synthetic: true, profile: "test", chain: c.chain, genesis: c.genesis, version: plan.version,
    operation: c.operation, asset: c.asset, decimals: c.decimals, payer: c.address, recipient: plan.recipient,
    amountLamports: plan.amount.toString(), feeLamports: c.fee.toString(), maxDebitLamports: c.maxDebit.toString(),
    minReceiptLamports: c.minReceipt.toString(), messageDigest: digest(plan.message), blockhash: c.recentHashHex,
    quoteHash: c.quoteHash, principal: c.principal, sessionId: c.sessionId, attempt: c.attempt,
    consentId: c.consentId, issuedAt: c.issuedAt, expiresAt: c.expiresAt, lastValidHeight: c.lastValidHeight.toString(),
  }, null, 2);
}

export function linkedFixturePort(host: FixtureHost, store: Reservation): WalletPort {
  return Object.freeze({
    kind: "linked", capabilities: Object.freeze({}),
    requestSigning: (request: WalletSigningRequest) => rehearseRequest(host, store, request),
  });
}

async function rehearseRequest(host: FixtureHost, store: Reservation, request: WalletSigningRequest) {
  if (profile !== "test") requireDecision("Q02");
  requireAssumption("DECISION-Q02-WALLET-PILOT");
  const unsigned = Buffer.from(request.unsigned);
  const consent = Object.freeze({ ...store.read() });
  const displayed = transferDisplay(consent, unsigned);
  if (displayed !== request.displayed || digest(displayed) !== consent.reviewHash)
    throw Error("Wallet display mismatch");
  await rehearse(host, { read: () => consent, advance: (...args) => store.advance(...args) }, unsigned);
}
