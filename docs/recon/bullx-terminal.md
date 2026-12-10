# BullX: a data plane that moved, and an archive that kept its shell

**Confidence:** OBSERVED (bundles, certificates, archive) / INFERRED (feature set). No session obtained.

## What is known

BullX is a fully client-rendered terminal. Its bundle is **1.09 MB of JavaScript with no API host, no
websocket and no route strings** - chunked and resolved at runtime - and its only named provider is
**Dynamic** (F23). It references devnet, testnet and mainnet-beta RPC endpoints, which is what a client that
lets users switch clusters looks like.

## The certificate history, and the trap in reading it

Certificate transparency returned **27 names**: api-edge, api-neo-edge, api, data, image, hyper-router, neo,
neo-backup, backup, backup2, legacy, beta (F69). **Every API host now returns NXDOMAIN.** The certificate
history is therefore a record of an edge API that has been **retired or renamed** - the data plane is not
merely opaque, it has moved.

The trap matters: read only the certificate log and BullX looks like a nine-service platform. Read the DNS and
it is a product whose documented hosts no longer resolve. **A hostname in a certificate is not a service that
exists.**

## The archive

The Wayback Machine kept a real document: **27,969 bytes** with **47 Next.js chunk URLs** and the canonical
origin **v8.bullx.io** (F71). That is how the shell was reconstructed after the live site began challenging
unauthenticated visitors.

## What it does, inferred

A Solana trading terminal with a dense table and per-row actions, backed by an API edge that has since been
renamed. No feature inventory, no fee table and no execution path are public; the app is absent from the US App
Store (F40), so mobile is not a source either.

## Bark's version

Nothing here is directly copyable: the value is the **negative result**. BullX is the clearest example in this
research of a target whose public footprint shrank, and of a recon method (certificates plus DNS) that can
mislead if only half of it is used.

## Evidence

- 1.09 MB bundle with no API host or routes; Dynamic as the only provider (F23).
- 27 certificate names, all API hosts NXDOMAIN (F69).
- Archived Next.js document with 47 chunks and canonical v8.bullx.io (F71).
- No US App Store listing (F40).

## What is still unknown

Everything about the live product's features and fees. The honest statement is that BullX's public surface is
thinner than its reputation, and a matrix column would measure the researcher.
