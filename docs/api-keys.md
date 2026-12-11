# API keys

The server has answered 401 on gated routes since round 41 — *specified and gated rather than
missing* — but nothing could authenticate. This issues keys and verifies them.

---

## Three decisions, each a way real key systems fail

1. **Only a hash is stored.** A key store that can print your key cannot be leaked safely. The
   plaintext exists exactly once, in the response to the call that created it.
2. **Comparison is constant-time.** A byte-by-byte compare leaks how much of a guess was right. The
   store hashes the presented key and compares every stored hash with `timingSafeEqual`.
3. **Bearer parsing is strict.** Wrong case, extra words, or a key without the `bk_` prefix are
   *malformed*, not "close enough" — leniency here is how a token from another system gets accepted.
   The prefix also makes a leaked key recognisable in a log or a screenshot.

~~~ts
issueKey({ scopes, label, now, expiresAt? }) -> { key, record }   // key appears once
new KeyStore(records).verify(key, { now, requiredScope })          // then never again
~~~

---

## Scopes and expiry

| Failure | When |
| --- | --- |
| missing | no Authorization header |
| malformed | not exactly `Bearer <key>`, or wrong prefix |
| unknown | no stored hash matches |
| expired | past `expiresAt` |
| insufficient-scope | the key lacks the scope the route needs |

The server requires **trade** scope for POST and **read** for GET, so a leaked read key cannot place
an order.

---

## A server with no keys says so

`ServerOptions.keys` is optional. When it is absent, a gated route answers:

> `no API keys are configured on this server, so no key can be accepted`

That distinction matters: "wrong credential" sends an operator to check their key; "no keys
configured" sends them to check the deployment. Conflating the two costs an hour of the wrong
debugging.

A valid key on a route whose handler does not exist yet still gets a **501** naming what is missing —
authentication is not the same as implementation, and the response says which one you hit.

---

## What it does not do

- **No rotation.** A key cannot be re-issued in place; you issue a new one and remove the old record.
- **No revocation list.** Removing a record is revocation: `KeyStore.revoke(idOrHash)` removes the
  record with that key id or stored hash, and the key then verifies as `unknown` on that store (the
  server holds it by reference, so no restart is needed). This is correct for an in-memory or
  file-backed store and insufficient for a distributed one. `issueKey` refuses the same metadata
  `add` refuses (an unknown scope, a bad clock, an expiry not after creation).
- **No per-key rate limit.** The server's limiter is global; per-key quotas need a store the server
  does not have yet.
- **No UI.** Keys are issued by calling `issueKey` in server code, not from a dashboard.

---

## Tests

Nine package tests plus four server tests: issue-and-hash, verify with scopes, one-character
tamper, expiry versus unknown, insufficient scope, strict parsing, uniqueness, empty scopes refused,
duplicate scopes collapsed; and over HTTP — missing header, valid trade key reaching the 501,
read-only key refused on POST, fabricated key refused as unknown.
