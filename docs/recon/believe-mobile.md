# Believe's mobile app: a sentiment market on people, read from the store screenshots

**Confidence:** OBSERVED (store metadata and screenshots) / INFERRED (the architecture reading).

## The metadata

| Field | Value |
| --- | --- |
| Name / seller | Believe / B24, Inc. |
| Released | 2024-12-12 |
| Version at capture | 2026.01.06 |
| Minimum iOS | 17.0 |
| Rating | 3.78 from 349 ratings |
| Genres | Finance, Social Networking |
| Age rating | 17+ |

The genres are the first hint that this is not only a launchpad: **Finance plus Social Networking**.

## What the three screenshots show

1. **"Believe in Someone - Sentiment markets."** A person page for Roy Lee, Entrepreneur, with linked
   socials, **Believers 1,209**, **Doubters 1,318**, a circular gauge reading **48% BELIEF**, and a
   carousel of other people (a founder, a content creator, a streamer) each with the same gauge.
2. **"Support people you believe in - Buy Belief."** A purchase sheet: amount **$5**, presets
   $25/$50/$100/$500, your balance $120.20, **price per Belief share $0.12**, **number of shares 48**,
   Confirm.
3. **"If they succeed, you could too - Your Position."** A position worth **$10.12**, up **$0.43 (+0.12%)**,
   with a belief-history chart from Start to Today and a share button.

So the product is a **market on whether a person succeeds**, with the on-chain token as the leg that
carries the position. That reframes the presale state, the tweet-linked creation and the `tokenCategory:
BELIEF` field in the coin record: the app abstracts the token as a share in a person.

## Arithmetic: one number checks out, one does not

- **The gauge checks out.** 1,209 / (1,209 + 1,318) = **47.8%**, which rounds to the **48%** shown. That
  relation is modelled: `beliefSplit(believers, doubters)` in `@bark/market-intel`, with three tests.
- **The purchase sheet does not.** $5 at $0.12 per share is **41.7 shares**, but the sheet says **48**.
  Either the price or the share count is decorative. Because the screenshot contradicts itself, **no
  purchase formula is inferred** - a marketing image is not a spec, and inventing an economics model from
  inconsistent numbers would be worse than leaving it unbuilt.

## Data pipeline

The archived client never talks to a Solana RPC, signing is delegated to Turnkey, records live in a
Supabase-backed API, and the on-chain venue is Meteora DBC. The USD share price is therefore a
**backend number**, not a chain read, which is consistent with a product that shows dollars while the token
lives elsewhere.

## Bark's version

`beliefSplit` reproduces the one relation the evidence supports. The rest is deliberately not built: a
person-market model, a USD share ledger and a belief history chart would all be guesses dressed as
reconstruction. What Bark can honestly take is the **display shape** - a person, a split, a gauge, a
position - and its own detector can fill the judgement that Believe filled with a price.

## Limits

Store screenshots are marketing material, not runtime captures; no video, no interaction and no build of the
app was examined. The metadata is current at capture and the screenshots may lag the shipped version.
