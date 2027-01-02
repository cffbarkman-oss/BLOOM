import { requireHook, type MatrixSource } from "@bark/frontier-compliance/hooks";
import { profile } from "@bark/frontier-gates/profile";
import { requireCluster, type GenesisProvider } from "@bark/frontier-gates/cluster";
import { digest, publicBytes } from "./proof.js";
import { WalletSession, qualificationOnly, type SessionScope, type Chain } from "./session.js";
import { devnetGenesis, exactReturn, fixtureBlockhash, inspectReceiptTransfer, inspectUnsigned, localReceiptProgram, type Version } from "./transaction.js";

type Stage = "handoff" | "verified" | "simulation" | "dispatch";
export interface ConsumedConsent extends SessionScope {
  readonly synthetic: true;
  readonly attempt: string;
  readonly consentId: string;
  readonly quoteHash: string;
  readonly reviewHash: string;
  readonly operation: string;
  readonly messageDigest: string;
  readonly genesis: string;
  readonly recentHashHex: string;
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly lastValidHeight: bigint;
  readonly recipient: string;
  readonly asset: "SOL";
  readonly decimals: 9;
  readonly maxDebit: bigint;
  readonly minReceipt: bigint;
  readonly fee: bigint;
}
export interface Reservation {
  // Trusted lookup of the original committed F3/F4 reservation. No request-body grant.
  read(): ConsumedConsent;
  // Must compare original binding, gates and predecessor and commit once before returning.
  advance(attempt: string, binding: string, stage: Stage): void;
}

export function binding(c: ConsumedConsent): string {
  return digest("bark-signing-synthetic-v1:" + JSON.stringify([
    c.synthetic, c.attempt, c.consentId, c.operation, c.quoteHash, c.reviewHash, c.messageDigest,
    c.sessionId, c.principal, c.address, c.chain, c.genesis, c.recentHashHex, c.issuedAt, c.expiresAt, c.lastValidHeight.toString(),
    c.recipient, c.asset, c.decimals, c.maxDebit.toString(), c.minReceipt.toString(), c.fee.toString(),
  ]));
}

// These are the exact fields shown by the localnet approval stub. All amounts
// are decimal base-unit strings so the displayed summary can be hashed directly.
export function receiptReview(c: ConsumedConsent, amount: bigint) {
  return Object.freeze({ synthetic: true, profile: "test", cluster: "localnet", chain: c.chain,
    genesis: c.genesis, attempt: c.attempt, sessionId: c.sessionId, payer: c.address,
    recipient: c.recipient, operation: c.operation, amountLamports: amount.toString(),
    feeLamports: c.fee.toString(), receiptProgram: localReceiptProgram, receiptOpcode: 1,
    recentHashHex: c.recentHashHex, lastValidHeight: c.lastValidHeight.toString(), messageDigest: c.messageDigest });
}

export interface Account {
  readonly address: string;
  readonly publicKey: Uint8Array;
  readonly chains: readonly string[];
  readonly features: readonly string[];
}
export interface SignFeature {
  version: "1.0.0";
  supportedTransactionVersions: readonly Version[];
  signTransaction(input: { account: Account; chain: Chain; transaction: Uint8Array }):
    Promise<readonly { signedTransaction: Uint8Array }[]>;
}
export interface Wallet {
  accounts: readonly Account[];
  chains: readonly string[];
  features: { "solana:signTransaction"?: SignFeature };
}

// Only transient client-side code sees the wire. The isolated simulator and
// delivery recorder are test ports. Native simulation is confined to the pinned local validator.
export interface FixtureHost {
  // Trusted composition only. An absent policy or an unavailable decision blocks the stage.
  matrix?: MatrixSource;
  eligibility?: { evaluate(consent: ConsumedConsent, stage: Stage): "permit" | "deny" };
  selected(): { wallet: Wallet; account: Account };
  session: WalletSession;
  genesis: GenesisProvider;
  // Only test composition can pin a separately bootstrapped local validator.
  local?: { genesisPin: string; validBlockhash(hex: string): Promise<boolean> };
  now(): number;
  height(): bigint;
  // The fee the bound cluster quotes for these exact message bytes (RPC getFeeForMessage).
  // Null means unknown. The consent's own `fee` field is a claim, never an observation.
  observeFee(message: Uint8Array): Promise<bigint | null>;
  simulate(wire: Uint8Array): Promise<boolean>;
  dispatch(wire: Uint8Array): Promise<void>;
}

export async function rehearse(host: FixtureHost, store: Reservation, candidate: Uint8Array): Promise<void> {
  qualificationOnly();
  if (candidate.length > 1232) throw Error("Invalid candidate length");
  const unsigned = Buffer.from(candidate);
  const c = Object.freeze({ ...store.read() });
  if (typeof c.consentId !== "string" || !c.consentId.trim() || typeof c.attempt !== "string" || !c.attempt.trim())
    throw Error("Consent does not cover candidate");
  const fingerprint = binding(c);
  const { wallet, account } = host.selected();
  const local = host.local;
  const chain: Chain = local ? "solana:localnet" : "solana:devnet";
  if (c.chain !== chain || (local && profile !== "test") || c.genesis !== (local?.genesisPin ?? devnetGenesis)
      || !/^[0-9a-f]{64}$/.test(c.recentHashHex) || (!local && c.recentHashHex !== fixtureBlockhash))
    throw Error("Candidate network unavailable");
  const receiptTransfer = chain === "solana:localnet" && profile === "test" && c.operation === "transfer-with-localnet-receipt";
  const inspect = receiptTransfer ? inspectReceiptTransfer : inspectUnsigned;
  const plan = inspect(unsigned, c.address, c.recentHashHex);
  const feature = wallet.features["solana:signTransaction"];
  const hex = /^[0-9a-f]{64}$/;
  if (c.synthetic !== true || (!receiptTransfer && c.operation !== "transfer") || !hex.test(c.quoteHash)
      || !hex.test(c.reviewHash) || c.messageDigest !== digest(plan.message)
      || (receiptTransfer && (c.reviewHash !== digest(JSON.stringify(receiptReview(c, plan.amount)))
        || c.minReceipt !== plan.amount || c.maxDebit !== plan.amount + c.fee))
      || c.asset !== "SOL" || c.decimals !== 9 || c.recipient !== plan.recipient
      || typeof c.minReceipt !== "bigint" || typeof c.maxDebit !== "bigint" || typeof c.fee !== "bigint"
      || c.maxDebit > (1n << 64n) - 1n || c.fee < 0n || c.minReceipt <= 0n || plan.amount < c.minReceipt || plan.amount + c.fee > c.maxDebit)
    throw Error("Consent does not cover candidate");

  // Compare across every check, including those after a marker commits.
  let previous: { now: number; height: bigint } | undefined;
  function current(stage: Stage): void {
    requireHook(`wallet-${stage}`, c, host.matrix);
    if (profile !== "test" || !host.eligibility) throw Error("matrix-unapproved");
    let decision;
    try { decision = host.eligibility.evaluate(c, stage); }
    catch { throw Error("eligibility-unavailable"); }
    if (decision !== "permit") throw Error("eligibility-denied");
    const now = host.now(), height = host.height();
    const selected = host.selected();
    if (!host.session.selected(wallet, account) || !host.session.current(c) || !Number.isSafeInteger(c.issuedAt) || !Number.isSafeInteger(c.expiresAt)
        || !Number.isSafeInteger(now) || now < c.issuedAt || now >= c.expiresAt
        || typeof height !== "bigint" || typeof c.lastValidHeight !== "bigint" || height < 0n || height > c.lastValidHeight
        || (previous !== undefined && (now < previous.now || height < previous.height))
        || selected.wallet !== wallet || selected.account !== account || !wallet.accounts.includes(account)
        || account.address !== c.address || !publicBytes(c.address).equals(account.publicKey)
        || !account.chains.includes(chain) || !wallet.chains.includes(chain)
        || !account.features.includes("solana:signTransaction") || wallet.features["solana:signTransaction"] !== feature
        || feature?.version !== "1.0.0" || typeof feature.signTransaction !== "function"
        || !feature.supportedTransactionVersions.includes(plan.version)) throw Error("Signing scope unavailable");
    previous = { now, height };
  }
  // The cap is a promise about what leaves the wallet, so it is held against the fee the
  // identified cluster reports for this message. A missing port, a failed or null reading
  // and a reading that differs from the reviewed fee all refuse: unknown is never zero.
  // The plain transfer lane may leave headroom under the cap. That headroom never admits a
  // larger fee, because the observation must equal the fee the consent was reviewed with.
  async function observedFeeWithinConsent(): Promise<void> {
    let observed: unknown = null;
    try { observed = await host.observeFee(Uint8Array.from(plan.message)); } catch { /* unknown */ }
    if (typeof observed !== "bigint" || observed < 0n || observed !== c.fee || plan.amount + observed > c.maxDebit)
      throw Error("Network fee unobserved or outside consent");
  }
  async function advance(stage: Stage): Promise<void> {
    await requireCluster(host.genesis, local ? "localnet" : "devnet", local?.genesisPin);
    if (local && await local.validBlockhash(c.recentHashHex) !== true) throw Error("Blockhash no longer valid");
    await observedFeeWithinConsent();
    current(stage);
    store.advance(c.attempt, fingerprint, stage);
  }
  await advance("handoff");
  current("handoff");
  let signed: Buffer;
  try {
    const replies = await feature!.signTransaction({ account, chain, transaction: Uint8Array.from(unsigned) });
    if (!Array.isArray(replies) || replies.length !== 1) throw Error("Invalid response");
    signed = exactReturn(unsigned, replies[0].signedTransaction, c.address);
  } catch {
    // A wallet may throw synchronously or include raw wire in an error.
    throw Error("Wallet outcome unknown");
  }
  await advance("verified");
  await advance("simulation");
  current("simulation");
  try {
    if (await host.simulate(Uint8Array.from(signed)) !== true) throw Error("Simulation refused");
  } catch { throw Error("Simulation unqualified"); }
  await advance("dispatch");
  current("dispatch");
  try { await host.dispatch(Uint8Array.from(signed)); } catch { throw Error("Delivery outcome unknown"); }
}
