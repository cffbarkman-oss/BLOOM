// Offline composition root for the public wave-2 @bark/ledger harness.
import { runLedgerProperties } from "@bark/ledger/harness";
import { openSimulation } from "../packages/frontier-ledger/dist/test/fixtures.synthetic.js";
import * as fx from "../packages/frontier-ledger/dist/test/fixtures.synthetic.js";

const classes = ["user-funds","restricted-programme-funds","beneficiary-liabilities","bark-operating-money"];
function open(scenario) {
  const cases = scenario.assets.map(fact => {
    const asset = {...fx.asset,assetId:fact.assetId};
    const session = openSimulation({...fx.policy(),asset},()=>1n);
    return {fact,asset,session};
  });
  return {apply(event) {
    const observation = {groups:[],balances:[],entitlements:[],splits:[],payments:[]};
    for (const {fact,asset,session} of cases) {
      const assetId = asset.assetId;
      if (event.kind === "accrue") {
        // The harness accrues exact (often fractional) creator rights with no trade notional or rate:
        // they are non-trade earnings, so they book through F5's separate exact path (rev12-w-010).
        session.accrueNonTradeEarning({...fx.nonTradeEarning(fact.accrued.numerator,fact.accrued.denominator),asset});
        // The scenario explicitly funds the whole claim. Other fractional rights remain outstanding.
        const cash = assetId === scenario.claim.assetId ? scenario.claim.amount : 0n;
        session.collect({...fx.collection(cash),asset,operating:fact.serviceFee,restricted:fact.restrictedFee,
          grossDebit:cash+fact.serviceFee+fact.restrictedFee});
      } else if (assetId === event.claim.assetId) {
        const r = {...fx.claim(event.claim.amount),assetOwed:asset,idempotencyKey:event.claim.key};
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
    return observation;
  }};
}
for (const seed of [13,29,20261203,104729,2147483647]) runLedgerProperties({open},seed);
