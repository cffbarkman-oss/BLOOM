# Signed authenticity claims

The map's gap (F19) was that a lookalike detector can flag a copy but **nobody can prove which token
is the original**. A bigger detector does not fix that. A claim the creator signs with the key that
launched the token does, because anyone can verify it against the mint.

The signing primitive already existed: @bark/txbuilder has ed25519 over raw bytes. This defines what
gets signed and what verification means.

---

## What is signed

~~~ts
{ version, mint, creator, name, symbol, website?, signedAt }
~~~

The message is a **domain-prefixed JSON array**:

~~~json
["bark-claim:v1", 1, "<mint>", "<creator>", "Bonk", "BONK", null, 1700000000]
~~~

Two deliberate choices:

1. **A domain prefix**, so a Bark claim cannot be replayed as a signature for anything else - an
   embed parameter, a transaction, another protocol's message.
2. **JSON, not a joined string**, because a separator inside a field makes two different claims sign
   identically. That exact bug was caught by a test in the embed contract (round 24); this codebase
   has now made the same choice twice, which is the beginning of a convention.

Absent optional fields are **null in the message, not empty strings**. "No website" and "website is
the empty string" must not produce the same signature.

---

## What verification means

| Failure | When |
| --- | --- |
| missing-field | a required field is missing or a field is not of its type, or mint, creator or name is empty |
| unsupported-version | version is not 1: no other payload has a defined meaning |
| malformed-signature | not 64 bytes of base64 |
| invalid-clock | the verifier's own now or maxAgeSeconds is not whole seconds, so the claim's age cannot be checked |
| wrong-creator | the claim's creator is not the expected deployer |
| bad-signature | the signature does not verify against the claim's own creator |
| future-dated | signedAt more than a minute in the future |
| expired | older than the max age, a year by default |
| creator-unpinned | the signature and the dates are good, but the caller gave no expectedCreator |
| unsigned-field | the claim is good, but it also holds a field that its signature does not cover; this is checked last |

The signature is checked against the claim's **own** creator field, so a valid signature by the
wrong wallet is a failure rather than a curiosity. Anyone can write their own wallet into that field,
so a claim is valid only if the caller supplies expectedCreator. Take it from the launch record of
the mint, never from the claim itself.

---

## What it does not do

- **No registry.** A claim is a signed document; where it is published is a distribution decision.
- **No key rotation.** If a creator loses the key, the claim cannot be re-signed. That is a real
  limitation and the honest mitigation is a second claim path, not a silent override.
- **No on-chain anchoring.** Anchoring a claim hash in a memo or account would make revocation
  possible; until then a claim is valid or expired, never revoked.

---

## Tests

Seven tests cover a valid claim, tampering with any signed field, a signature by a different key,
pinning the expected creator in both directions, expiry versus future-dating, malformed and missing
fields, and the canonical message's ambiguity resistance.
