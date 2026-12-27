import { profile, type Profile } from "@bark/frontier-gates/profile";
import { embeddedWallet, type connectExternal } from "./connection.js";
import { binding, receiptReview, type Account, type ConsumedConsent, type Wallet } from "./gate.js";
import { digest, publicBytes, verifies } from "./proof.js";
import { qualificationOnly, type SessionScope } from "./session.js";
import { devnetGenesis, fixtureBlockhash } from "./transaction.js";

// Read-only audit of one synthetic F9 wallet binding, built from the package's own fences.
// It never signs, connects, reserves, reads a clock or uses the network at all.
// Liveness stays with `rehearse`: session window, block height, observed fee and genesis RPC.
// A "consistent" verdict is a report on synthetic inputs. It grants no signing authority.

type ExternalConnection = Awaited<ReturnType<typeof connectExternal>>;

export type WalletBindingSource =
  | { readonly kind: "embedded" }
  // The live connection returned by `connectExternal`. Absent means it was never observed.
  | { readonly kind: "external"; readonly connection?: Pick<ExternalConnection, "selected"> };

export interface WalletBindingAuditInput {
  readonly wallet: WalletBindingSource;
  readonly consent: ConsumedConsent;
  /** Scope returned by `WalletSession.complete` for the login proof. */
  readonly scope?: SessionScope;
  /** Fingerprint the reservation committed for this attempt. */
  readonly committedBinding?: string;
  /** Separately bootstrapped local validator genesis. Needed for localnet only. */
  readonly genesisPin?: string;
  /** Login challenge bytes and the signature the wallet returned over them. */
  readonly proof?: { readonly message: Uint8Array; readonly signature: Uint8Array };
  /** Receipt lane only: the amount read from the unsigned plan and the review the approval stub showed. */
  readonly receipt?: { readonly amount: bigint; readonly shown: Readonly<Record<string, unknown>> };
}

// "unknown" means the evidence was not supplied. It is never read as "pass".
export type WalletAuditStatus = "pass" | "fail" | "unknown" | "not-applicable";

export interface WalletAuditCheck {
  readonly status: WalletAuditStatus;
  readonly failed: readonly string[];
  readonly unobserved: readonly string[];
}

export interface WalletBindingAudit {
  readonly synthetic: true;
  readonly profile: Profile;
  readonly walletKind: "embedded" | "external" | "unknown";
  readonly verdict: "consistent" | "refused" | "incomplete";
  readonly fingerprint: string | null;
  readonly qualification: WalletAuditCheck;
  readonly wallet: WalletAuditCheck;
  readonly binding: WalletAuditCheck;
  readonly receipt: WalletAuditCheck;
  readonly proof: WalletAuditCheck;
  /** Every failed code as `<section>:<code>`, in section order. */
  readonly failed: readonly string[];
  /** Every missing piece of evidence as `<section>:<code>`, in section order. */
  readonly unobserved: readonly string[];
}

const receiptOperation = "transfer-with-localnet-receipt";
const loginHeader = "Bark synthetic wallet login\n";
const hex64 = /^[0-9a-f]{64}$/;
const u64Max = (1n << 64n) - 1n;
// Twins of the mainnet and testnet constants in `@bark/frontier-gates/src/cluster.ts`, which
// does not export them. `requireCluster` never admits a public cluster hash as a local pin.
const mainnetGenesis = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const testnetGenesis = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const publicGenesis: readonly string[] = [mainnetGenesis, devnetGenesis, testnetGenesis];
const notApplicable: WalletAuditCheck = Object.freeze({ status: "not-applicable", failed: Object.freeze([]), unobserved: Object.freeze([]) });

function section(failed: readonly string[], unobserved: readonly string[]): WalletAuditCheck {
  return Object.freeze({ status: failed.length ? "fail" : unobserved.length ? "unknown" : "pass",
    failed: Object.freeze([...failed]), unobserved: Object.freeze([...unobserved]) });
}

// Hostile or malformed input fails the section instead of escaping as an exception.
function guarded(run: () => WalletAuditCheck): WalletAuditCheck {
  try { return run(); } catch { return section(["input-malformed"], []); }
}

function throws(run: () => unknown): boolean {
  try { run(); return false; } catch { return true; }
}

function filled(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

// Qualification-only restrictions come from `rehearse`. They need a qualification profile,
// a synthetic consent and a devnet or localnet chain. Devnet stays on the pinned genesis
// with the non-landable fixture blockhash. Localnet needs the test profile and a pinned genesis.
// That pin must be a 32-byte base58 hash and no public cluster's genesis, as `requireCluster` says.
function auditQualification(c: ConsumedConsent, genesisPin: string | undefined): WalletAuditCheck {
  const failed: string[] = [], unobserved: string[] = [];
  if (throws(qualificationOnly)) failed.push("profile-not-qualification");
  if (c.synthetic !== true) failed.push("consent-not-synthetic");
  const local = c.chain === "solana:localnet";
  if (c.chain === "solana:devnet") {
    if (c.genesis !== devnetGenesis) failed.push("devnet-genesis-mismatch");
    if (c.recentHashHex !== fixtureBlockhash) failed.push("devnet-blockhash-not-fixture");
  } else if (local) {
    if (profile !== "test") failed.push("localnet-outside-test-profile");
    if (!filled(genesisPin)) unobserved.push("localnet-genesis-unpinned");
    else if (throws(() => publicBytes(genesisPin))) failed.push("localnet-genesis-malformed");
    else if (publicGenesis.includes(genesisPin)) failed.push("localnet-genesis-public");
    else if (c.genesis !== genesisPin) failed.push("localnet-genesis-mismatch");
  } else failed.push("chain-not-qualification");
  const receiptLane = local && profile === "test" && c.operation === receiptOperation;
  if (c.operation !== "transfer" && !receiptLane) failed.push("operation-not-qualified");
  return section(failed, unobserved);
}

function keyMatches(account: Account): boolean {
  try { return publicBytes(account.address).equals(account.publicKey); } catch { return false; }
}

// The signing scope `rehearse` needs from the selected wallet, checked without prompting it.
function selectionFlags(selected: { wallet: Wallet; account: Account }, c: ConsumedConsent, failed: string[]): void {
  const { wallet, account } = selected;
  if (account.address !== c.address) failed.push("account-address-mismatch");
  if (!keyMatches(account)) failed.push("account-key-mismatch");
  if (!account.chains.includes(c.chain) || !wallet.chains.includes(c.chain)) failed.push("chain-unsupported-by-wallet");
  const feature = wallet.features["solana:signTransaction"];
  if (!account.features.includes("solana:signTransaction") || feature?.version !== "1.0.0"
      || typeof feature.signTransaction !== "function") failed.push("sign-feature-missing");
}

function auditWallet(source: WalletBindingSource, c: ConsumedConsent): WalletAuditCheck {
  const failed: string[] = [], unobserved: string[] = [];
  if (source.kind === "embedded") {
    // Q02 holds the embedded wallet. An open gate would still not be audit evidence.
    failed.push(throws(embeddedWallet) ? "embedded-awaits-owner-decision" : "embedded-gate-open");
  } else if (source.kind !== "external") failed.push("wallet-kind-unknown");
  else if (source.connection === undefined) unobserved.push("connection-unobserved");
  else {
    let selected: ReturnType<ExternalConnection["selected"]> | undefined;
    // Any throw from `selected()` counts as revoked, as `connectExternal` intends.
    try { selected = source.connection.selected(); } catch { failed.push("connection-revoked"); }
    if (selected !== undefined) selectionFlags(selected, c, failed);
  }
  return section(failed, unobserved);
}

const scopeFields = [["sessionId", "scope-session-mismatch"], ["principal", "scope-principal-mismatch"],
  ["address", "scope-address-mismatch"], ["chain", "scope-chain-mismatch"]] as const;
const hexFields = [["quoteHash", "quote-hash-malformed"], ["reviewHash", "review-hash-malformed"],
  ["messageDigest", "message-digest-malformed"], ["recentHashHex", "blockhash-malformed"]] as const;
const textFields = [["attempt", "attempt-missing"], ["consentId", "consent-id-missing"], ["sessionId", "session-id-missing"],
  ["principal", "principal-missing"], ["address", "address-missing"], ["genesis", "genesis-missing"],
  ["recipient", "recipient-missing"]] as const;

// Consent terms the binding fingerprint covers, checked with exact bigint arithmetic.
function termFlags(c: ConsumedConsent, failed: string[]): void {
  for (const [field, flag] of textFields) if (!filled(c[field])) failed.push(flag);
  for (const [field, flag] of hexFields) if (typeof c[field] !== "string" || !hex64.test(c[field])) failed.push(flag);
  if (c.asset !== "SOL" || c.decimals !== 9) failed.push("asset-not-sol");
  if (!Number.isSafeInteger(c.issuedAt) || !Number.isSafeInteger(c.expiresAt) || c.issuedAt >= c.expiresAt)
    failed.push("window-invalid");
  const { maxDebit, minReceipt, fee, lastValidHeight } = c;
  if (typeof maxDebit !== "bigint" || typeof minReceipt !== "bigint" || typeof fee !== "bigint"
      || typeof lastValidHeight !== "bigint") {
    failed.push("bigint-field-invalid");
    return;
  }
  if (fee < 0n) failed.push("fee-negative");
  if (minReceipt <= 0n) failed.push("min-receipt-not-positive");
  if (maxDebit > u64Max) failed.push("max-debit-above-u64");
  if (minReceipt + fee > maxDebit) failed.push("max-debit-below-receipt-and-fee");
  if (lastValidHeight < 0n) failed.push("height-negative");
}

function auditBinding(input: WalletBindingAuditInput): { check: WalletAuditCheck; fingerprint: string | null } {
  const c = input.consent;
  const failed: string[] = [], unobserved: string[] = [];
  termFlags(c, failed);
  if (input.scope === undefined) unobserved.push("scope-unobserved");
  else for (const [field, flag] of scopeFields) if (input.scope[field] !== c[field]) failed.push(flag);
  let fingerprint: string | null = null;
  try { fingerprint = binding(c); } catch { failed.push("binding-uncomputable"); }
  if (input.committedBinding === undefined) unobserved.push("binding-uncommitted");
  else if (fingerprint !== null && input.committedBinding !== fingerprint) failed.push("binding-mismatch");
  return { check: section(failed, unobserved), fingerprint };
}

// The receipt lane has exact terms: the receipt equals the plan amount and the cap equals
// amount plus fee. Every field the approval stub showed must equal `receiptReview`.
// The consent's review hash must commit to that same review, as `rehearse` requires.
function receiptFlags(receipt: NonNullable<WalletBindingAuditInput["receipt"]>, c: ConsumedConsent, failed: string[]): void {
  const { amount, shown } = receipt;
  if (typeof amount !== "bigint" || amount <= 0n) {
    failed.push("receipt-amount-invalid");
    return;
  }
  if (typeof c.minReceipt !== "bigint" || typeof c.maxDebit !== "bigint" || typeof c.fee !== "bigint") {
    failed.push("receipt-terms-invalid");
    return;
  }
  if (c.minReceipt !== amount) failed.push("min-receipt-not-exact");
  if (c.maxDebit !== amount + c.fee) failed.push("max-debit-not-exact");
  let review: Readonly<Record<string, unknown>>, reviewHash: string;
  try {
    review = receiptReview(c, amount);
    reviewHash = digest(JSON.stringify(review));
  } catch {
    failed.push("receipt-review-uncomputable");
    return;
  }
  if (c.reviewHash !== reviewHash) failed.push("review-hash-mismatch");
  // The stub always says cluster "localnet". A consent on any other chain contradicts it.
  if (review.chain !== "solana:localnet") failed.push("receipt-chain-not-localnet");
  if (typeof shown !== "object" || shown === null || Array.isArray(shown)) {
    failed.push("receipt-shown-malformed");
    return;
  }
  for (const key of Object.keys(review))
    if (!Object.hasOwn(shown, key) || shown[key] !== review[key]) failed.push("receipt-field-differs:" + key);
  for (const key of Object.keys(shown).sort())
    if (!Object.hasOwn(review, key)) failed.push("receipt-field-extra:" + key);
}

function auditReceipt(input: WalletBindingAuditInput): WalletAuditCheck {
  const c = input.consent, receipt = input.receipt;
  const failed: string[] = [], unobserved: string[] = [];
  if (c.operation === "transfer") {
    if (receipt === undefined) return notApplicable;
    failed.push("receipt-review-unexpected");
  } else if (c.operation !== receiptOperation) failed.push("operation-unknown");
  else if (receipt === undefined) unobserved.push("receipt-unobserved");
  else receiptFlags(receipt, c, failed);
  return section(failed, unobserved);
}

// The signed bytes must be a Bark login challenge naming the consent's chain, principal and address.
// Exact byte matching, so no parser runs on the message. Other signed bytes are no login proof.
function loginChallenge(message: Uint8Array, c: ConsumedConsent): boolean {
  const bytes = Buffer.from(message);
  return bytes.indexOf(loginHeader) === 0
    && bytes.includes("," + JSON.stringify(c.chain) + "," + JSON.stringify(c.principal) + ",")
    && bytes.includes("," + JSON.stringify(c.address) + ",");
}

// The signature must verify for the consent's address over the exact supplied bytes.
// Challenge freshness and single use stay with `WalletSession.complete`.
function auditProof(input: WalletBindingAuditInput): WalletAuditCheck {
  const proof = input.proof;
  const failed: string[] = [], unobserved: string[] = [];
  if (proof === undefined) unobserved.push("proof-unobserved");
  else if (!(proof.message instanceof Uint8Array) || !(proof.signature instanceof Uint8Array)) failed.push("proof-malformed");
  else {
    let verified: unknown = false;
    try { verified = verifies(input.consent.address, proof.message, proof.signature); }
    catch { failed.push("proof-address-invalid"); }
    if (verified !== true && !failed.length) failed.push("proof-rejected");
    if (!loginChallenge(proof.message, input.consent)) failed.push("proof-not-login-challenge");
  }
  return section(failed, unobserved);
}

function walletKindOf(input: WalletBindingAuditInput): WalletBindingAudit["walletKind"] {
  try {
    const kind = input.wallet.kind;
    return kind === "embedded" || kind === "external" ? kind : "unknown";
  } catch { return "unknown"; }
}

/**
 * Audits one synthetic wallet binding in five sections: session qualification, selected wallet,
 * binding fingerprint, receipt review and login proof. It fails closed. Any failed section
 * refuses the binding, and any missing evidence leaves the verdict incomplete.
 */
export function summarizeWalletBindingAudit(input: WalletBindingAuditInput): WalletBindingAudit {
  const qualification = guarded(() => auditQualification(input.consent, input.genesisPin));
  const wallet = guarded(() => auditWallet(input.wallet, input.consent));
  let fingerprint: string | null = null;
  const bound = guarded(() => {
    const result = auditBinding(input);
    fingerprint = result.fingerprint;
    return result.check;
  });
  const receipt = guarded(() => auditReceipt(input));
  const proof = guarded(() => auditProof(input));
  const sections = [["qualification", qualification], ["wallet", wallet], ["binding", bound],
    ["receipt", receipt], ["proof", proof]] as const;
  const failed: string[] = [], unobserved: string[] = [];
  for (const [name, check] of sections) {
    for (const code of check.failed) failed.push(name + ":" + code);
    for (const code of check.unobserved) unobserved.push(name + ":" + code);
  }
  return Object.freeze({
    synthetic: true, profile, walletKind: walletKindOf(input),
    verdict: failed.length ? "refused" : unobserved.length ? "incomplete" : "consistent",
    fingerprint, qualification, wallet, binding: bound, receipt, proof,
    failed: Object.freeze(failed), unobserved: Object.freeze(unobserved),
  });
}
