import { randomBytes, randomUUID } from "node:crypto";
import type { IdentityProvider, LaunchpadIdentity } from "@bark/server";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import type { Account, Wallet } from "./gate.js";
import { digest, publicBytes, verifies } from "./proof.js";

export function qualificationOnly(): void {
  const assumption = requireAssumption("DECISION-Q02-WALLET-PILOT");
  requireAssumption("ASSUME-Q05-DENY-EFFECTFUL");
  if (assumption.profile !== "test" && assumption.profile !== "devnet") requireDecision(requireAssumption("DECISION-Q02-WALLET-PILOT").question);
}

export type Chain = "solana:devnet" | "solana:localnet";

export interface SessionScope {
  readonly chain: Chain;
  readonly sessionId: string;
  readonly principal: string;
  readonly address: string;
}

// One selected connection. Each disconnect, account change or recovery drops
// the challenge, credential and scope together. A fresh proof gets a fresh ID.
export class WalletSession implements IdentityProvider {
  #selection?: { wallet: Wallet; account: Account };
  #connectionEpoch = 0n;
  #lastTime = Number.NEGATIVE_INFINITY;
  #challenge?: { message: Buffer; start: number; end: number; address: string };
  #active?: { credentialHash: string; scope: SessionScope; start: number; end: number };
  readonly #identity: LaunchpadIdentity;

  constructor(identity: LaunchpadIdentity, private readonly boundAddress: string, private readonly clock: () => number,
    readonly chain: Chain = "solana:devnet") {
    qualificationOnly();
    if (identity.scopes.some(scope => scope !== "launchpad:read" && scope !== "launchpad:draft"))
      throw Error("Session scope unavailable");
    if (identity.account.mode !== "demo") throw Error("Demo account required");
    this.#identity = structuredClone(identity);
  }

  disconnect(): void {
    this.#connectionEpoch++;
    this.#selection = undefined;
    this.#challenge = undefined;
    this.#active = undefined;
  }

  beginConnection() {
    this.disconnect();
    const epoch = this.#connectionEpoch;
    return {
      select: (wallet: Wallet, account: Account) => {
        if (epoch !== this.#connectionEpoch || this.#selection || account.address !== this.boundAddress
            || !wallet.accounts.includes(account) || !publicBytes(account.address).equals(account.publicKey))
          throw Error("Wallet selection unavailable");
        this.#selection = { wallet, account };
      },
      invalidate: () => { if (epoch === this.#connectionEpoch) this.disconnect(); },
    };
  }

  selected(wallet: Wallet, account: Account): boolean {
    return this.#selection?.wallet === wallet && this.#selection.account === account;
  }

  recover(): void { this.disconnect(); }

  connect(address: string, expiresAt: number): Uint8Array {
    this.#active = undefined;
    this.#challenge = undefined;
    if (!this.#selection || address !== this.boundAddress) throw Error("Wallet association unavailable");
    publicBytes(address);
    const start = this.#now();
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(expiresAt) || expiresAt <= start)
      throw Error("Invalid session window");
    const message = Buffer.from("Bark synthetic wallet login\n" + JSON.stringify([
      "https://bark.invalid", this.chain, this.#identity.principalId, this.#identity.account,
      this.#identity.beneficiaryId, address, randomBytes(24).toString("hex"), start, expiresAt,
    ]));
    this.#challenge = { message, start, end: expiresAt, address };
    return Uint8Array.from(message);
  }

  complete(returned: Uint8Array, signature: Uint8Array): { token: string; scope: SessionScope } {
    const proof = this.#challenge;
    this.#challenge = undefined;
    if (!proof || !this.#inWindow(proof, this.#now()) || !proof.message.equals(returned)
        || !verifies(proof.address, proof.message, signature)) throw Error("Control proof denied");
    const token = randomBytes(32).toString("base64url");
    const scope = Object.freeze({ chain: this.chain, sessionId: randomUUID(), principal: this.#identity.principalId, address: proof.address });
    this.#active = { scope, credentialHash: digest(token), start: proof.start, end: proof.end };
    return { token, scope };
  }

  #now(): number {
    const now = this.clock();
    if (!Number.isSafeInteger(now) || now < this.#lastTime) {
      this.disconnect();
      return NaN;
    }
    this.#lastTime = now;
    return now;
  }

  #inWindow(window: { start: number; end: number }, now: number): boolean {
    return Number.isSafeInteger(now) && now >= window.start && now < window.end;
  }

  authenticate(authorization: string | undefined, now: number): LaunchpadIdentity | null {
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization ?? "")?.[1];
    if (!token || !this.#active || !this.#inWindow(this.#active, now)
        || !this.#inWindow(this.#active, this.#now()) || this.#active.credentialHash !== digest(token)) return null;
    return structuredClone(this.#identity);
  }

  current(scope: SessionScope): boolean {
    const active = this.#active;
    return !!active && this.#inWindow(active, this.#now()) && active.scope.sessionId === scope.sessionId
      && active.scope.chain === scope.chain && active.scope.address === scope.address && active.scope.principal === scope.principal;
  }
}
