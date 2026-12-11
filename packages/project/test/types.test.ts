import assert from "node:assert/strict";
import test from "node:test";
import {
  InMemoryRepository, FileRepository, VersionConflictError, quickPreset, validateProjectConfig, walletVisibility,
} from "../src/index.js";
import type {
  AccountReference, Amount, AssetIdentity, Balance, DemoAccount, EventAccount, Evidence,
  LiveAccount, PaperAccount, RequiredDisclosures,
} from "../src/index.js";
import { fixture } from "./fixtures/project.synthetic.js";

// Like the ledger and paper packages' negative type tests, these functions are never
// called. Typechecking fails if a required type boundary disappears.
function accountBoundaries(
  paper: PaperAccount, demo: DemoAccount, live: LiveAccount, event: EventAccount,
): void {
  // @ts-expect-error paper and live accounts are distinct types
  const wrongLive: LiveAccount = paper;
  // @ts-expect-error demo is not paper
  const wrongPaper: PaperAccount = demo;
  // @ts-expect-error live is not demo
  const wrongDemo: DemoAccount = live;
  // @ts-expect-error event account is not a live account
  const wrongEventMode: LiveAccount = event;
  // @ts-expect-error event accounts require an event identifier
  const missingEvent: EventAccount = { ...paper, mode: "event" };
  // @ts-expect-error event references require an event identifier too
  const missingEventReference: AccountReference = { mode: "event", id: event.id };
  void [wrongLive, wrongPaper, wrongDemo, wrongEventMode, missingEvent, missingEventReference];
}

function evidenceBoundaries(amount: Amount, asset: AssetIdentity, evidence: Evidence<Amount>): void {
  // @ts-expect-error an amount must be in bigint base units
  const numericAmount: Amount = { asset, units: 1 };
  // @ts-expect-error a project token needs its project identity
  const unidentifiedAsset: AssetIdentity = { kind: "projectToken", chain: asset.chain, decimals: 6 };
  // @ts-expect-error observed values require evidence references
  const noReference: Evidence<Amount> = { status: "observed", value: amount };
  // @ts-expect-error unavailable observations require a reason
  const noReason: Evidence<Amount> = { status: "unavailable" };
  // @ts-expect-error an evidence value must be narrowed to observed first
  void evidence.value;
  // @ts-expect-error mandatory disclosures cannot be switched off
  const hiddenWarnings: RequiredDisclosures = { identity: true, warnings: false, authority: true, fees: true };
  void [numericAmount, unidentifiedAsset, noReference, noReason, hiddenWarnings];
}

test("project entry point exports the structural and repository APIs", () => {
  const config = quickPreset(fixture);
  assert.deepEqual(validateProjectConfig(config), []);
  assert.equal(walletVisibility({ chain: "synthetic-localnet", address: "synthetic-wallet" }), "private");
  assert.equal(typeof FileRepository, "function");
  const repo = new InMemoryRepository<{ id: string }>(() => fixture.evidence.observedAt);
  assert.equal(repo.append({ id: "synthetic-id" }, 0).version, 1);
  assert.throws(() => repo.append({ id: "synthetic-id" }, 0), VersionConflictError);
});

test("account modes remain distinct and event accounts and references require event identity at compile time", () => {
  assert.equal(typeof accountBoundaries, "function");
});

test("amount and evidence type boundaries preserve unknown, observed zero and unavailable balances as distinct records", () => {
  assert.equal(typeof evidenceBoundaries, "function");
  const repo = new InMemoryRepository<Balance>(() => fixture.evidence.observedAt);
  const balance: Balance = {
    id: "synthetic-balance",
    account: { mode: "event", id: "synthetic-event-account", eventId: "synthetic-event" },
    amount: { status: "unknown" },
  };
  const zero: Balance = {
    ...balance,
    amount: { status: "observed", value: { asset: fixture.fixedSupply.asset, units: 0n }, evidence: fixture.evidence },
  };
  const unavailable: Balance = { ...balance, amount: { status: "unavailable", reason: "synthetic not recorded" } };
  repo.append(balance, 0);
  repo.append(zero, 1);
  repo.append(unavailable, 2);
  assert.deepEqual(repo.history(balance.id).map(record => record.value), [balance, zero, unavailable]);
});
