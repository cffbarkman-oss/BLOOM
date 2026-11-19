# Rules from what Bark already knows

A rules file is an opinion. An opinion without a provenance is a guess someone will later mistake
for a decision, so every proposed rule carries the fact that produced it.

    $ bark-recon alerts from 8KWea9MNs6rz... --holders holders.json --labels labels.json --out rules.json

    proposed rules for 8KWea9MNs6rzsTa1DczecKfEYtTBDx5S12H3jEbXpump

      token-8KWea9MN     token 8KWea9MN   from: the token itself
      holder-7PHhAMyE    wallet 7PHhAMyE  from: holder with 22.50% of supply, from the holder snapshot

      not proposed:
        3xYb2bJm  below the 2.00% share threshold
        7PHhAMyE  already proposed from another label

      nothing is enabled by writing these: they are proposals, and alerts --rules is a dry run

---

## Three rules of the generator

| Rule | Why |
| --- | --- |
| the token always comes first | it is the only proposal that needs no other information |
| holders below 2% are shown as skipped, not hidden | a fact considered and rejected is still a fact |
| one wallet, one rule | a holder who is also labelled was proposed twice in the first version |

The wallet-rule cap (default 10) keeps a token with thousands of holders readable, and everything
over the cap is listed with its reason rather than dropped.

---

## What it does not do

- It does not enable anything. The output says so in its last line.
- It does not invent a holder share or a label: those arrive from a snapshot or a labels file and
  are printed with their source.
- It does not choose the thresholds. 2% and 10 are defaults, stated, and passed in by the caller.

The loop it closes: a mint Bark indexes can produce a rules file, that file can be dry-run against
the stored stream, and the dry run reports which rules would fire and which watched nothing.

---

## Holder shares from the chain, and where it stops

    bark-recon alerts from <mint> --rpc <url>

Two RPC calls - supply and largest accounts - and the same arithmetic as the holders command: a
share is a holder's amount over the supply, in basis points, rounded down so a rounded share never
overstates a holder's weight.

Five fixture tests cover the arithmetic without a node: basis points, floor rounding, zero balances
excluded, a missing supply throwing, a zero supply refused, and sorting by share.

### The endpoint is the blocker

Both free endpoints refused the call on 2026-11-19:

    https://solana-rpc.publicnode.com   HTTP 403
    https://api.mainnet-beta.solana.com HTTP 429

So the live path is implemented and its failure is explicit - exit 1 with the HTTP status, never an
empty holder list - but it has not been demonstrated against a live node. That belongs to the
declared provider-keys claim rather than to a new one: the blocker is an endpoint that serves
getTokenLargestAccounts, not the arithmetic.

"No holders" and "the request failed" must not look alike, which is why the failure is a thrown
error with the status in it.
