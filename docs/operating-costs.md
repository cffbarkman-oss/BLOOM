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

### Helius paid-plan snapshot (checked 2026-11-23)

Sources: [plans](https://helius.dev/docs/billing/plans) and
[additional credits](https://helius.dev/docs/billing/additional-credits).

| Plan | USD/month | Included credits | LaserStream gRPC access |
| --- | ---: | ---: | --- |
| Developer | 49 | 10M | devnet only |
| Business | 499 | 100M | devnet and mainnet |
| Professional | 999 | 200M | devnet and mainnet |

Additional credits cost $5/M. The model assumes one credit per RPC call; real methods can consume
more. It selects Business at 100M and Professional at 200M estimated credits (equal-cost tier
boundaries). `streaming: true` requires mainnet gRPC access, so the minimum eligible plan is
Business. RPC and gRPC access share one subscription line; there is no separate $400 streaming
floor. The $400/month figure in the dated plan table is the optional Professional 5 TB data add-on,
not included by default. Streaming traffic credits and add-on consumption are unavailable from
this profile, so totals cover only the modelled usage, not an actual full streaming bill. Rate
limits, autoscaling caps and prepaid-credit requirements are not modelled.

---

## Three profiles

Assuming 20 signatures per trader per day, with mainnet gRPC access in the latter two profiles:

| Profile | Helius plan + modelled credits | Sender | Wallets | Hosting (est.) | Modelled total |
| --- | --- | --- | --- | --- | --- |
| 1k traders, 5M calls, Para | Developer 49 | - | **0** | 150 | **199** |
| 10k traders, 30M calls, Privy, 20 TPS | Business 499 | 749 | **6,249** | 150 | **7,647** |
| 50k traders, 300M calls, Turnkey PAYG, 50 TPS | Professional 1,499 | 1,749 | **2,999,997.50** | 150 | **3,003,396** |

---

## The shape of the numbers

The included credit allocations and the base fees make the modelled operating cost non-linear.
Actual provider spend depends on the RPC method mix, streaming usage and applicable billing limits.

Wallet pricing scales **with signatures**, and signatures scale with trading. At the first serious
volume the wallet vendor is the entire bill - which is why F65's arithmetic matters more than it
looked. The second row is the one to plan against: it is the point where the choice of wallet vendor
becomes larger than every infrastructure decision combined.

---

## What is not modelled

- **Data APIs.** Birdeye and Helius marketplace rates exist (F49) but depend on which product Bark
  uses; adding a speculative line would make the total less trustworthy, not more.
- **Streaming traffic.** Access is covered by the selected Helius plan; traffic billing and any
  Professional data add-ons are not estimated without measured usage.
- **Jito tips and priority fees.** These are per-transaction costs paid by users, not operating costs.
- **Engineering time.** The largest real cost and the one no table can price.
- **Hosting proper.** 150 USD is an estimate for Postgres, ClickHouse and an app tier; no host was
  priced in the map, and the model says so.

---

## Tests

Eighteen tests: the dated plan terms, RPC minimum and additional-credit rate, equal-cost tier
boundaries, mainnet gRPC eligibility without double billing, the optional data add-on distinction,
three published sender tiers and the negotiated flag above them, estimate share, wallet cost
dominance, invalid usage refusal and the total being the rounded-up sum of its lines. The
additional Helius cases cover fractional and single-credit rounding, safe-number limits,
unavailable streaming eligibility, and a seeded comparison with an independent bigint cost
oracle across eligible plans.
