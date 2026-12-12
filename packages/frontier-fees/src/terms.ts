import { canonicalJson, type AssetAmount, type FeeWaterfall, type Quote } from "@bark/quote";
import { amount, check, evidence } from "./guard.js";
import { waterfall, type FeeSheet } from "./waterfall.js";

export interface SyntheticTerms {
  readonly synthetic: true; readonly profile: "test";
  readonly sheet: FeeSheet;
  readonly grossInput: AssetAmount;
  readonly messageFee: AssetAmount;
  readonly accountReserve: AssetAmount;
  readonly recoveryRecipient: string;
  readonly sheetExpiry: number;
  readonly recipients: Readonly<Record<string, string>>;
}
// Lossless single-payer synthetic transfer projection. Native, variable-fill and
// multi-payer effects require a separately qualified schedule before admission.
// The live rule is the trunk's: an aggregate ceiling per stage, allocated by largest remainder
// (owner pick A2, 8 Dec 2026). Every charged unit, round-ups included, is a row's own share, so no
// unit is a separately disclosed residual. notionalWaterfall is a candidate rule, not approved
// (owner pick A2, 8 Dec 2026), and nothing here selects it.
export function priceTerms(terms: SyntheticTerms) {
  return projectTerms(terms, { ...waterfall(terms.grossInput.units, terms.sheet), disclosedResidual: 0n });
}

function projectTerms(terms: SyntheticTerms, w: Pick<ReturnType<typeof waterfall>, "net" | "total" | "rows"> &
    { disclosedResidual?: bigint }) {
  check(terms.synthetic === true && terms.profile === "test" && terms.recoveryRecipient.trim(), "unqualified terms");
  const { grossInput, messageFee, accountReserve } = terms;
  check(!w.disclosedResidual || terms.recipients.service === "service", "unqualified synthetic Bark residual destination");
  const fees = ["service", "creator", "restrictedSupport", "venueOrLp"] as const;
  check(w.rows.length === fees.length && fees.every(k => w.rows.some(r => r.category === k) && terms.recipients[k]?.trim()), "missing fee category or destination");
  check(canonicalJson(messageFee.asset) === canonicalJson(accountReserve.asset) && canonicalJson(messageFee.asset) !== canonicalJson(grossInput.asset), "unsupported gas denomination");
  const zero = { amount: { ...grossInput, units: 0n }, exactUnits: { numerator: 0n, denominator: 1n } };
  const rows = Object.fromEntries(w.rows.map(r => [r.category, { amount: { ...grossInput, units: r.units }, exactUnits: r.exactUnits }])) as Pick<FeeWaterfall, typeof fees[number]>;
  const gas = amount(messageFee.units);
  const charges: FeeWaterfall = { ...rows, gas: { amount: messageFee, exactUnits: { numerator: gas, denominator: 1n } },
    // This sheet expressly excludes these four categories in the synthetic transfer domain.
    financing: zero, bridge: zero, provider: zero, spreadOrImpact: zero };
  return { ...evidence, disclosedResidual: w.disclosedResidual, waterfall: charges, minimumReceipt: { ...grossInput, units: w.net },
    totalPotentialDebit: [grossInput, { ...messageFee, units: amount(gas + amount(accountReserve.units)) }],
    costs: { actualCost: [], potentialCost: [{ ...grossInput, units: w.total }, messageFee], recoverableReserve: [accountReserve] } };
}

export function matchTerms(quote: Pick<Quote, "action" | "route" | "asset" | "waterfall" | "costs" | "minimumReceipt" | "totalPotentialDebit">, terms: SyntheticTerms, historical = false) {
  check(quote.action === "transfer" && quote.route.kind === "other" && canonicalJson(quote.asset) === canonicalJson(terms.grossInput.asset), "unsupported synthetic schedule");
  const priced = historical
    ? projectTerms(terms, waterfall(terms.grossInput.units, terms.sheet))
    : priceTerms(terms);
  for (const field of ["waterfall","costs","minimumReceipt","totalPotentialDebit"] as const) {
    check(canonicalJson(quote[field]) === canonicalJson(priced[field]), "inconsistent review " + field);
  }
  return priced.disclosedResidual;
}
