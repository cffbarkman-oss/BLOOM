import { profile } from "@bark/frontier-gates/profile";
import { matrixFixture } from "@bark/frontier-compliance/test-kit";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeBase58 } from "@bark/solana";
import { binding, type ConsumedConsent, type FixtureHost, type SignFeature, type Wallet } from "../src/gate.js";
import { digest } from "../src/proof.js";
import { WalletSession, type Chain } from "../src/session.js";
import { FixtureReservation, provisionReservation } from "../src/reservation.js";
import { devnetGenesis, fixtureBlockhash, type Version } from "../src/transaction.js";

import { transferDisplay } from "../src/port.js";

export function transferCandidate(version: Version, pub: Uint8Array, recentHashHex: string, amount: bigint) {
  const recipient = Buffer.alloc(32, 3);
  const quantity = Buffer.alloc(8);
  quantity.writeBigUInt64LE(amount);
  const message = Buffer.concat([Buffer.from(version === 0 ? [128] : []), Buffer.from([1,0,1,3]),
    pub, recipient, Buffer.alloc(32), Buffer.from(recentHashHex, "hex"),
    Buffer.from([1,2,2,0,1,12,2,0,0,0]), quantity, Buffer.from(version === 0 ? [0] : [])]);
  const unsigned = Buffer.concat([Buffer.from([1]), Buffer.alloc(64), message]);
  return { recipient, message, unsigned };
}

export function scenario(version: Version = "legacy", override: Partial<ConsumedConsent> = {},
  pair = generateKeyPairSync("ed25519"), local?: { genesis: string; blockhashHex: string; amount: bigint; fee: bigint }, bindDisplay = false) {
  const chain: Chain = local ? "solana:localnet" : "solana:devnet";
  const recentHashHex = local?.blockhashHex ?? fixtureBlockhash;
  const amount = local?.amount ?? 90n;
  // The one-signature base fee. A local run passes the fee it read from getFeeForMessage.
  const fee = local?.fee ?? 5000n;
  const pub = Buffer.from(pair.publicKey.export({ format: "jwk" }).x!, "base64url");
  const address = encodeBase58(pub);
  // `networkFee` is the fixture's stand-in for the cluster's quote. It is independent of any
  // consent override, so a consent that misstates its fee meets a different observation.
  const state: { now: number; height: bigint; signs: number; simulations: number; dispatches: number;
    feeReads: number; networkFee: bigint | null } =
    { now: 100, height: 11n, signs: 0, simulations: 0, dispatches: 0, feeReads: 0, networkFee: fee };
  const identity = { account: { mode: "demo" as const, id: "demo" }, principalId: "person",
    beneficiaryId: "beneficiary", scopes: ["launchpad:read" as const] };
  const session = new WalletSession(identity, address, () => state.now, chain);
  const account = { address, publicKey: pub, chains: [chain], features: ["solana:signTransaction"] };
  const feature: SignFeature = { version: "1.0.0", supportedTransactionVersions: [version],
    async signTransaction(input) {
      state.signs++;
      if (input.account !== account || input.chain !== chain || !unsigned.equals(input.transaction))
        throw Error("Unexpected wallet input");
      const wire = Buffer.from(input.transaction);
      signProof(wire.subarray(65)).copy(wire, 1);
      return [{ signedTransaction: wire }];
    } };
  const wallet: Wallet = { accounts: [account], chains: [chain], features: { "solana:signTransaction": feature } };
  session.beginConnection().select(wallet, account);
  const proof = session.connect(address, 200);
  const signProof = (data: Uint8Array) => sign(null, data, pair.privateKey);
  const { scope, token } = session.complete(proof, signProof(proof));
  const { recipient, message, unsigned } = transferCandidate(version, pub, recentHashHex, amount);
  const draft: ConsumedConsent = { synthetic: true, attempt: "attempt", operation: "transfer", consentId: "grant",
    quoteHash: digest("synthetic fee quote"), reviewHash: digest("synthetic reviewed transfer"),
    messageDigest: digest(message), genesis: local?.genesis ?? devnetGenesis, recentHashHex, ...scope, issuedAt: 100, expiresAt: 130,
    lastValidHeight: 11n, asset: "SOL", decimals: 9, fee, maxDebit: amount + fee, minReceipt: amount,
    recipient: encodeBase58(recipient), ...override };
  const c = bindDisplay ? { ...draft, reviewHash: digest(transferDisplay(draft, unsigned)) } : draft;
  const directory = mkdtempSync(join(tmpdir(), "bark-f9-"));
  provisionReservation(directory, c);
  const store = new FixtureReservation(directory, c);
  // Test-only row bound to this particular reviewed reservation.
  const approvedBinding = binding(c);
  const host: FixtureHost = { ...(profile === "test" && { matrix: matrixFixture("wallet-handoff", "wallet-verified", "wallet-simulation", "wallet-dispatch") }),
    eligibility: { evaluate: consent => binding(consent) === approvedBinding ? "permit" : "deny" },
    selected: () => ({ account, wallet }), session,
    genesis: { async getGenesisHash() { return devnetGenesis; } }, now: () => state.now, height: () => state.height,
    async observeFee(observed) {
      state.feeReads++;
      if (!message.equals(observed)) throw Error("Unexpected fee message");
      return state.networkFee;
    },
    async simulate() { state.simulations++; return true; }, async dispatch() { state.dispatches++; } };
  return { synthetic: true, c, scope, session, token, proof, signProof, host, unsigned, state, account, wallet,
    feature, store, directory, fingerprint: binding(c), clean: () => rmSync(directory, { recursive: true, force: true }) };
}
