# Embedded wallets: the pricing unit decides the vendor

Four vendors, four requirement sets - and one number that reorders them completely.

---

## Published terms (fetched 2026-11-19)

| Vendor | Free tier | Entry plan | Meter |
| --- | --- | --- | --- |
| Privy | 50K signatures + $1M volume/month | $299/mo to 2,500 MAU | signatures |
| Turnkey | 25 wallets, 25 signatures/month | $99/mo Pro | signatures |
| Para | 1,200 MAU | $200/mo for 2.5k MAU | MAU |
| Dynamic | not published | sales-led | - |

---

## The inversion

A wallet user signs once. A trader signs **every order**. At 1,000 active traders and 20 transactions
a day - 600,000 signatures a month - the numbers separate:

| Vendor | Monthly cost at that volume |
| --- | --- |
| Para (MAU-metered) | **$0** - the free tier covers 1,200 users |
| Privy | ~$850 (550K signatures at $0.001 + a tier) |
| Turnkey | $60,000 PAYG / ~$30,000 Pro / ~$900 at enterprise rates |

So the vendor that looks cheapest for a consumer app is the most expensive for a trading terminal, by
two orders of magnitude - unless enterprise signature rates are negotiated.

---

## What the model does not capture

- **Custody and recovery.** Turnkey is a signing service with policy engines; Privy and Para bundle
  onboarding, social login and recovery. Different products at different prices.
- **Chain coverage and assets.** All four support Solana; the signing model differs.
- **Migration cost.** Once users hold wallets, switching is expensive - which is why the contract
  should be signed after the signing rate is measured, not before.

---

## The rule

**Model the decision as a cost function of trading intensity**, not a feature checklist:
`maus x signatures_per_user x 30` against each published schedule, then re-run when the real rate is
measured. The requirement set and deterministic selection already exist in @bark/embedded; this adds
the number that decides between the vendors that pass them.
