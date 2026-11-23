# Bubblemaps: the holder graph is the product

**Confidence:** VERIFIED (docs) / OBSERVED (public page) / INFERRED (visual design critique).

## What it is

A visualisation product for holder concentration and transfer clusters, sold as **REST API and iframe**
(F17). Of the intelligence targets it is the one whose capability is not a label or a score but a **picture of
relationships**, and the map treats it as the bar for the holder-graph row.

## How it works, reconstructed

Nodes are addresses, edges are transfers or funding relationships, and bubble size encodes balance. The API
returns the graph; the iframe renders it. The hard part is not the drawing - Bark already computes HHI, Gini,
top-N shares and wallet clusters - it is **deciding which edges are evidence and which are coincidence**.

That is also the product's weakness: a cluster inference drawn as connected bubbles looks authoritative even
when it is a false positive (F17). The visualisation raises confidence without raising proof.

## Access and monetization

Commercial API and embed, with a free tier for small holders. Exact pricing was not captured, so **no revenue
estimate is made**.

## Bark's version

| Bubblemaps element | Bark status | Where |
| --- | --- | --- |
| Concentration metrics (HHI, Gini, top-N) | **built** | @bark/market-intel metrics |
| Funding-edge clusters | **built** - union-find with provenance | @bark/market-intel clusters |
| Bundle detection | **built** | @bark/market-intel bundles |
| Graph visualisation | **not built** | the honest gap |
| Embeddable iframe | **not built** | @bark/embed is a chart, not a graph |

If Bark draws the graph, it should draw the **evidence on the edge** - the funding transaction or the shared
signer - and label inferred edges differently from observed ones. That is the one thing the incumbent cannot
cheaply match, because its output is a bubble, not a citation.

## Evidence

- REST API and iframe description (F17).
- Access-model comparison across Nansen, Arkham, Bubblemaps, Cielo, Kolscan (F16).

## What is still unknown

Cluster method, edge semantics (transfer vs funding vs timing), pricing, and false-positive rate. A real
evaluation would need labelled clusters, which this project does not have.
