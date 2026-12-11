// Fixed F3 transfer witnesses for the disconnected preview and its browser test.
import { quoteHash } from "@bark/quote";
import { grant, clock, InMemorySerializableStore, consentPolicy, request } from "../../../packages/frontier-fees/dist/test/fixtures.synthetic.js";
import { consumeConsent } from "../../../packages/frontier-fees/dist/src/consent.js";
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";

const unit = ({units, asset}) => `${units} base units · ${asset.chain} / ${asset.assetId} · ${asset.decimals} decimals`;
const amounts = rows => rows.map(unit).join(" + ");
const utc = seconds => new Date(seconds * 1000).toISOString();
const feeNames = {service:"Service", creator:"Creator", restrictedSupport:"Restricted support", venueOrLp:"Venue or LP",
  provider:"Provider", gas:"Gas", bridge:"Bridge", spreadOrImpact:"Spread or impact", financing:"Financing"};

function display({review:r, expires}) {
  const q = r.quote, t = r.terms;
  return { synthetic:true, profile:"test", digest:r.digest, input:String(t.grossInput.units),
    rows:[
      ["Action and route", q.action+" · "+q.route.kind+" / "+q.route.id],
      ["Quote ID",q.id], ["Quote hash",quoteHash(q)], ["Bound review digest",r.digest],
      ["Operation and scope",r.scope.operation+" · "+r.scope.role+" · generation "+r.scope.generation],
      ["Requested gross input",unit(t.grossInput)], ["Payer and source",q.payer+" · "+r.gross.map(d=>d.resource).join(" / ")],
      ["Maximum gross debit",amounts(q.totalPotentialDebit)],
      ["Minimum net spendable receipt",q.recipient+" · "+unit(q.minimumReceipt)],
      ["Fee sheet and rounding",t.sheet.version+" · provisional · grouped ceiling, largest remainder in sheet order"],
      ...Object.entries(feeNames).map(([k,name])=>{
        const f=q.waterfall[k], rate=t.sheet.stages.flat().find(row=>row.category===k);
        return [name,unit(f.amount)+" · exact "+f.exactUnits.numerator+"/"+f.exactUnits.denominator+" base units"+
          (rate ? " · "+rate.bps+" bps of gross to "+t.recipients[k] : "")];
      }),
      ["Potential expense",amounts(q.costs.potentialCost)], ["Failure exposure","Message fee · "+unit(t.messageFee)],
      ["Incurred expense","No reconciled charge recorded"], ["Recoverable reserve",amounts(q.costs.recoverableReserve)+" · "+t.recoveryRecipient],
      ["Cancellation conditions",q.cancellationConditions], ["Recovery conditions",q.recoveryConditions],
      ["Original aggregate retry cap",amounts(q.aggregateRetryBound.totalPotentialDebit)],
      ["Remaining aggregate retry cap before first use",amounts(q.aggregateRetryBound.totalPotentialDebit)],
      ["Maximum attempts, including failures",String(r.maxAttempts)],
      ["Quoted at",utc(r.issued)], ["Quote expires",utc(q.expiry.expiresAt)], ["Evidence expires",utc(r.expires)],
      ["Consent expires",utc(expires)], ["Test clock and remaining validity",utc(clock().now)+" · "+(expires-clock().now)+" second"],
      ["Last valid block height",String(r.lastHeight)], ["Creation and graduation funding","Outside this transfer schedule"],
    ]};
}
export function reviewFixture() {
  if (requireAssumption("ASSUME-Q03-SYNTHETIC-FEE-SHEET").profile !== "test" || process.env.NODE_ENV==="production") requireDecision(requireAssumption("DECISION-Q03-EARNED-CLAIMS").question);
  const inputCap = 9_007_199_254_740_993n;
  const grants = [300n,inputCap].map(n=>grant("transfer-"+n,"transfer-example",n,40n,inputCap));
  const store = new InMemorySerializableStore(grants,grants[0].review.caps,clock);
  let selected;
  return {
    records:grants.map(display),
    select(digest) { selected=grants.find(g=>g.review.digest===digest); },
    async consume(digest) {
      if (!selected || selected.review.digest!==digest) throw Error("review-invalidated");
      const g=selected;
      selected=undefined;
      const result=await consumeConsent(store,request(g),consentPolicy.matrix);
      return result.kind==="committed" ? "consumed" : "already consumed";
    },
  };
}
