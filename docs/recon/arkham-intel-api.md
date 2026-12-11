# Arkham Intel API: the public surface of the intelligence product

**Confidence:** VERIFIED (Arkham's own guide) / OBSERVED (npm SDK in F51).

## What it does

Arkham sells blockchain intelligence as an API: entities, labels, tags and address attribution for
products, pipelines and workflows.

## Documented surface

Source: https://arkm.com/llms/guides/overview.md and the API reference at https://arkm.com/api/docs.

| Area | What the guide says |
| --- | --- |
| Access | API access is granted per account, starting at /getting-started/access |
| Auth | an API key, described in the authentication section |
| Limits | rate limits and pagination are documented rather than left to discovery |
| Data model | addresses, entities, labels and tags |
| Shape | REST endpoints plus a websocket/webhook notification spec published separately |

The repo already recorded the free artefact: **@arkhamintelligence/sdk** on npm, MIT, version 0.0.1
(F51). A version-0.0.1 MIT SDK plus a gated API is an unusual pairing: the schema is public, the data
is not.

## Why it matters for Bark

Arkham is the clearest example in this set of a competitor whose product **is** the entity graph. If
Bark builds labels and clustering (it does), Arkham's data model is the vocabulary a buyer already
knows: entity, label, tag, address. Matching it costs nothing and makes migration legible.

## Bark's implementation

packages/labels/src/arkham.ts is that adapter: it groups Bark label records by address and emits
{address, labels:[{label, tag, confidence, sources}]}. The kind-to-tag table is explicit and INFERRED
(the guide names the fields but not their enum), duplicate label/tag pairs merge by keeping the
highest confidence and every source, and an unknown kind is refused rather than guessed. Three tests
cover full kind coverage, merge behaviour and the refusal.

## What is not known

- Pricing per call or per seat; the guide documents access, not cost.
- Rate-limit numbers (the page was not fetched in this round).
- Whether labels are licensed for redistribution, which decides if Bark could cache them.
