// Offline composition root for the public wave-2 @bark/ledger harness.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runLedgerProperties } from "@bark/ledger/harness";
import * as fx from "../packages/frontier-ledger/dist/test/fixtures.synthetic.js";

const classes = ["user-funds","restricted-programme-funds","beneficiary-liabilities","bark-operating-money"];
const units = value => typeof value === "bigint" && value >= 0n;
const positiveFraction = value => units(value?.numerator) && value.numerator > 0n &&
  units(value.denominator) && value.denominator > 0n;

/** @param {import("@bark/ledger/harness").LedgerScenario} scenario */
export function openSyntheticSession(scenario) {
  const { synthetic, size, assets, claim } = structuredClone(scenario) ?? {};
  // Both sizes exercise two distinct assets in either order.
  if (synthetic !== true || (size !== "small" && size !== "large") ||
      !Array.isArray(assets) || assets.length !== 2 || assets[0]?.assetId === assets[1]?.assetId ||
      typeof claim?.key !== "string" || !claim.key.trim() ||
      !units(claim.amount) || claim.amount === 0n || !assets.some(fact => fact?.assetId === claim.assetId)) {
    throw new TypeError("invalid synthetic ledger scenario");
  }
  // Each asset needs one lot. Reject missing fractions before fixture defaults apply.
  const cases = Array.from(assets, fact => {
    if (typeof fact?.assetId !== "string" || !fact.assetId.trim() ||
        !positiveFraction(fact.accrued) || !positiveFraction(fact.creatorShare) ||
        !units(fact.serviceFee) || !units(fact.restrictedFee)) {
      throw new TypeError("invalid synthetic ledger asset");
    }
    const asset = {...fx.asset,assetId:fact.assetId};
    const session = fx.openSimulation({...fx.policy(),asset},()=>1n);
    return {fact,asset,session};
  });
  let accrued = false;
  return {apply(event) {
    const { kind, claim: requested } = event ?? {};
    if (kind !== "accrue" && (kind !== "claim" || !accrued || requested?.key !== claim.key ||
        requested.assetId !== claim.assetId || requested.amount !== claim.amount)) {
      throw new TypeError("unexpected synthetic ledger event");
    }
    const observation = {groups:[],balances:[],entitlements:[],splits:[],payments:[]};
    for (const {fact,asset,session} of cases) {
      const assetId = asset.assetId;
      if (kind === "accrue") {
        // The harness accrues exact (often fractional) creator rights with no trade notional or rate:
        // they are non-trade earnings, so they book through F5's separate exact path (rev12-w-010).
        session.accrueNonTradeEarning({...fx.nonTradeEarning(fact.accrued.numerator,fact.accrued.denominator),asset});
        // The scenario explicitly funds the whole claim. Other fractional rights remain outstanding.
        const cash = assetId === claim.assetId ? claim.amount : 0n;
        session.collect({...fx.collection(cash),asset,operating:fact.serviceFee,restricted:fact.restrictedFee,
          grossDebit:cash+fact.serviceFee+fact.restrictedFee});
      } else if (assetId === claim.assetId) {
        const r = {...fx.claim(claim.amount),assetOwed:asset,idempotencyKey:claim.key};
        session.reserve(r,{...fx.price,asset},fx.grant(r));
        session.settle({...fx.delivery(r.amount),asset,claimKey:r.idempotencyKey});
      }
      const state = session.snapshot();
      for (const [i,m] of state.journal.entries()) observation.groups.push({
        id:JSON.stringify([assetId,m.id,i]),postings:[
          {assetId:m.asset.assetId,side:"debit",amount:m.units},
          {assetId:m.asset.assetId,side:"credit",amount:m.units}]});
      for (const fundClass of classes) observation.balances.push({
        assetId,fundClass,available:session.balance(fundClass,"available"),reserved:session.balance(fundClass,"reserved")});
      const [lot] = state.lots;
      observation.entitlements.push({assetId,carry:lot.remaining,
        paid:state.receipts.reduce((sum,r)=>sum+r.spendableCredit,0n)});
      observation.splits.push({assetId,allocations:state.lots.filter(l=>l.purpose==="creator")
        .map(l=>({source:"creator-share",amount:l.earned})),pending:{numerator:0n,denominator:1n}});
      observation.payments.push(...state.receipts.map(r=>({claimKey:r.claimKey,assetId:r.asset.assetId,
        amount:r.spendableCredit,effectId:r.effectId})));
    }
    accrued = true;
    return observation;
  }};
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  if (process.argv.length !== 2) throw new TypeError("synthetic ledger properties take no arguments");
  const runs = [13, 29, 20261203, 104729, 2147483647].map(seed => {
    const counts = { seed, small: 0, large: 0 };
    runLedgerProperties({
      open(scenario) {
        const session = openSyntheticSession(scenario);
        counts[scenario.size]++;
        return session;
      },
    }, seed);
    return counts;
  });
  console.log(JSON.stringify({ synthetic: true, runs }));
}
