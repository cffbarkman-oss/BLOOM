# origin validated on a fresh launch: creation reached in six pages

**Confidence:** OBSERVED (one token, whole walk).

## Setup

The freshest Solana token in the profiles feed at the time of the walk was
97TKE3fZ2FSZsCDeBZ7Q5zE2rWdyZSRAyhegSvrTpump, paired on Meteora and **6.1 minutes old**. Two pages of
signatures (2,000) were not enough - the token had already traded more than that in six minutes.

At ten pages the walk hit a **short page after 5,088 signatures**, which the tool reports as
`reached end: true`. That is the first time the reachability condition has fired on a live launch.

## What creation invoked

| Program | What it is |
| --- | --- |
| 11111111111111111111111111111111 | system program, account creation |
| 6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P | **pump.fun** |
| ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL | associated token account |
| TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb | **Token-2022**, not the SPL token program |
| pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ | the pump fee program seen before |

The token is a **pump.fun launch on Token-2022**. That matches the holder-scan finding that labelled pump
mints had zero SPL accounts and were owned by the Token-2022 program: the launcher itself creates the mint
there, so a decoder or a holder scan that assumes SPL will see nothing.

## The intermediate program

The first two-page walk ended on a transaction invoking
**7JwTi9ambvCTYwZbNQEZA8hzpG3ymPWRZpAxgKPJ94ZG**, which is an executable, upgradeable program
(owner BPFLoaderUpgradeab1e...). It is not the launcher - the creation transaction does not mention it - and
it appears inside the trading history of a six-minute-old token. Most plausible reading: a bot or bundler
active in the first trades. **It is not attributed here**, because an executable account proves only that
someone deploys code. The origin command now says so in the output: ids in the registry print with their
verified name, and this one prints as `unknown 7JwTi9...`.

## What this validates, and what it does not

- **Validated:** the walk terminates, the termination is proven by a short page rather than assumed, and the
  program set of the first transaction is exactly the launch stack.
- **Not validated:** that every fresh launch is reachable this cheaply. This one needed 5,088 signatures in
  six minutes; a busier token pushes creation further away, which is the limitation the tool was built to
  report instead of hide.

## Reproduce

```
bark-recon origin 97TKE3fZ2FSZsCDeBZ7Q5zE2rWdyZSRAyhegSvrTpump --pages 10
```
