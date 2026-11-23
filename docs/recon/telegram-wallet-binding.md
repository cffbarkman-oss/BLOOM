# Binding a Telegram chat to a wallet with a signed nonce

**Confidence:** BUILT (verification and tests). No bot exists; this is the security step a bot would need before
it could accept a buy or sell.

## The flow

1. The bot creates a challenge naming the wallet and a random nonce, with an expiry (default 300 seconds, max one
   hour): `createBindingChallenge(wallet, { nonce, now, ttlSeconds })`.
2. The wallet signs a **canonical message**, not a transaction:

   ```
   bark-recon telegram bind
   wallet:<address>
   nonce:<nonce>
   ```

3. The bot verifies the ed25519 signature against the wallet's public key with `verifyBindingProof(challenge,
   signature, now)`, which returns `ok` or a reason: bad wallet, bad nonce, expired, bad signature, bad public key.

## The store

`TelegramBindingStore` keeps **one pending challenge per chat**, confirms it **once** and stores the resulting
binding. Issuing again replaces the pending challenge, so a signature over the old one stops working; unbinding
removes the binding without touching the pending challenge. Four tests cover a full issue-confirm-read cycle, the
single-use rule, replacement and expiry, and invalid inputs at issue time.

## What it proves, and what it does not

- It proves **control of the wallet key at that moment** over that exact message.
- It does **not** authorise a transaction: the message is not a transaction, and this module never signs.
- It does **not** make a compromised chat safe. A binding says which wallet a chat may act for; it does not make
  the chat trustworthy. Every buy and sell still needs its own confirmation.

## Why the nonce and the expiry are in the message

Without them the same signature could be replayed to bind another chat, or to keep a binding alive after the
wallet stopped using the bot. The nonce is single-use in a real store and the expiry is enforced at verification,
not at storage - the check is in the function that returns `ok`.

## Tests

Three tests generate a real ed25519 keypair: a valid signature verifies; a tampered challenge, a foreign key and
an expired window are refused; a malformed signature and invalid challenge inputs are refused. The wallet is
derived by base58-encoding the raw public key, so the verification path is the one a real wallet would take.

## What is still missing

- **Persistence.** The store is in memory; a restart forgets every binding. A real bot would need a durable map
  with the same single-use rules.
- **Rotation and revocation UX.** Unbind exists; telling a wallet it was unbound does not.
- Per-chat rate limits and a confirmation step for every order, including which wallet a command would act for.
- The transport itself. None of these are faked here.