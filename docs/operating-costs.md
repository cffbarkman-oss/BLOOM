# Operating costs

Five published tables, one estimate, one number. `monthlyCost` composes the terms cited in F45
(RPC credits), F57 (senders), F65 (wallets) and F49 (data), and reports what share of the total is
estimated rather than published.

---

## The model

~~~ts
monthlyCost({ traders, signaturesPerTraderPerDay, rpcCallsPerMonth,
              senderTpsPeak, streaming, walletVendor })
  -> { lines: [{ name, usdPerMonth, basis, detail }], totalUsd, estimatedShare }
~~~

Every line states its **basis**. An estimate is labelled, because a total that blends guesses into
published prices is a total nobody can check.

---

## Three profiles

| Profile | RPC | Streaming | Sender | Wallets | Hosting (est.) | Total |
| --- | --- | --- | --- | --- | --- | --- |
| 1k traders, 5M calls, Para | 49 | - | - | **0** | 150 | **199** |
| 10k traders, 30M calls, Privy, 20 TPS | 147 | 400 | 749 | **6,249** | 150 | **7,695** |
| 50k traders, 300M calls, Turnkey PAYG, 50 TPS | 1,470 | 400 | 1,749 | **3,000,000** | 150 | **~3.0M** |

---

## The shape of the numbers

Infrastructure scales **sublinearly**: a hundredfold increase in RPC calls costs thirtyfold, because
the first ten million are included in the minimum.

Wallet pricing scales **with signatures**, and signatures scale with trading. At the first serious
volume the wallet vendor is the entire bill - which is why F65's arithmetic matters more than it
looked. The second row is the one to plan against: it is the point where the choice of wallet vendor
becomes larger than every infrastructure decision combined.

---

## What is not modelled

- **Data APIs.** Birdeye and Helius marketplace rates exist (F49) but depend on which product Bark
  uses; adding a speculative line would make the total less trustworthy, not more.
- **Jito tips and priority fees.** These are per-transaction costs paid by users, not operating costs.
- **Engineering time.** The largest real cost and the one no table can price.
- **Hosting proper.** 150 USD is an estimate for Postgres, ClickHouse and an app tier; no host was
  priced in the map, and the model says so.

---

## Tests

Nine tests: the RPC minimum and its per-million step, the three published sender tiers, the
"negotiated" flag above them, the estimate share staying between zero and one, streaming only when
enabled, a signature-metered vendor dominating the total, negative usage refused, and the total being
the rounded-up sum of its lines.
