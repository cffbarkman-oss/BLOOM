# The hard limits, and the incidents that show they held

**Confidence:** OBSERVED (the decisions are recorded in the docs cited below).

A rule that is never tested is a slogan. Each limit in this project's brief met a moment where breaking it
would have been easier, and the record says what happened instead.

| Limit | The tempting shortcut | What was done |
| --- | --- | --- |
| No bypassing logins | create an account to read gated terminal features | used vendor docs, public bundles, certificates and archives; **BullX, Padre, Trojan and Bloom have no feature grid** and their profiles say so |
| No paywalls | scrape a paid data page behind a trial | Nansen, Arkham and Birdeye are described from their **public** docs and pricing pages; no trial was taken |
| No bypassing rate limits | rotate endpoints or add retries that disguise the volume | the RPC refused; the run **stopped and reported 000** (docs/recon/environment-rpc-block.md); GeckoTerminal answered 429 and sampling **stopped** (docs/recon/pool-feed-sampling.md) |
| No bot protection | solve or evade a challenge to read a terminal | certificate transparency and archived shells were used instead; **no challenge was solved** |
| No leaked or stolen code | read a decompiled bundle and copy it | decoders were written from **public IDLs and on-chain layouts**; bundles were read for hostnames, not copied; the clean-room rule is stated in every decoder doc |
| No copying proprietary code | lift a fee table into code verbatim | fees are documented as **observed facts with sources**, and Bark's own fee model is separate |
| Never sign or send mainnet transactions | send one dust transaction to test a router | **no key was loaded and no transaction was signed**; execution code is planning and evaluation only |
| No attacking or overloading systems | open many workers to finish the matrix | one scorer at a time, **20 requests per minute**, jitter, stop after five consecutive failures, and exit 3 when refused |
| Keep the repo private | publish as a portfolio piece | **private** from the first commit; no secrets committed |
| No secrets | paste a key to make a stream test pass | no key exists in the repo; live stream and X ingestion are **documented as blocked**, not faked |

## Two incidents worth naming

**The RPC block.** Requests returned `000` and, in one probe, a GitHub 404 body - something in the path was
intercepting. The productive move was to document it and work on everything that did not need it. Hours later it
answered 200, the paced scorer ran, and when it refused again the run stopped. No endpoint rotation, no TLS
workaround, no DNS change.

**The feed limit.** A wider GeckoTerminal sweep captured 21 stock-quoted pools, then returned 429 on one page and
429 on the next attempt's first page. The data already captured was kept; the sweep stopped. The doc says the next
sweep starts after the limit window, not inside it.

## What compliance cost

It cost coverage, visibly: four competitors lack a feature grid, the matrix has 58 unobservable cells, the stream
has no transport, X has no ingestion, and 60 decidable labels are unscored. Those are the shapes a shortcut would
have filled in. They are reported as gaps rather than papered over, which is the only version of this work worth
trusting.
