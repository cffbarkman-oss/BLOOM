# Binding a Telegram chat to a wallet with a signed nonce

**Confidence:** BUILT (verification and tests). No bot exists; this is the security step a bot would need before
it could accept a buy or sell.

## The flow

1. The bot creates a challenge naming the wallet and a random nonce, with an expiry (default 300 seconds, max one
   hour): `createBindingChallenge(wallet, { nonce, now, ttlSeconds })`.
2. The test wallet signs the UTF-8 JSON array returned by `bindingMessage`. It includes
   the versioned Solana Telegram binding domain, chat ID, wallet, nonce, issuance and
   expiry seconds, and a per-issuance identifier. Legacy pending messages require reissuance.

3. The bot verifies the ed25519 signature against the wallet's public key with `verifyBindingProof(challenge,
   signature, now)`, which returns `ok` or a reason: bad wallet, bad nonce, expired, bad signature, bad public key.

## The store

`TelegramBindingStore` keeps **one pending challenge per chat**, confirms it **once** and stores the resulting
binding. Issuing again replaces the pending challenge, so a signature over the old one stops working; unbinding
removes the binding without touching the pending challenge. Seven tests cover a full issue-confirm-read cycle,
the single-use rule, replacement and expiry, invalid inputs, a JSON round trip of bindings and pending challenges,
corrupt stored entries, and a restored challenge that verifies now but expires later.

## What it proves, and what it does not

- It proves **control of the wallet key at that moment** over that exact message.
- It does **not** authorise a transaction: the message is not a transaction, and this module never signs.
- It does **not** make a compromised chat safe. A binding says which wallet a chat may act for; it does not make
  the chat trustworthy. Every buy and sell still needs its own confirmation.

## Why the nonce and the expiry are in the message

Without them the same signature could be replayed to bind another chat, or to keep a binding alive after the
wallet stopped using the bot. The test store consumes a challenge on success. Verification enforces the half-open lifetime and serialization prunes expired challenges. The signature itself is checked at confirmation,
not at storage - the check is in the function that returns `ok`.
Concurrent file writers still require independent review.

## Tests

Three tests generate a real ed25519 keypair: a valid signature verifies; a tampered challenge, a foreign key and
an expired window are refused; a malformed signature and invalid challenge inputs are refused. The wallet is
derived by base58-encoding the raw public key, so the verification path is the one a real wallet would take.

## What is still missing

- **A durable backend exists at file level.** `FileTelegramBindingStore` loads a JSON file on construction and
  rewrites it after every successful issue, confirm or unbind. Each write creates an owner-only (0600) temp file
  exclusively beside it, syncs it, renames it over the file and then syncs the directory, so a crash leaves the old
  file or the new one. Memory changes only after all of that. A failed write leaves memory as it was and removes
  its temp file. If only the final directory sync fails, the new file is already in place and the next
  successful write replaces it from memory. A corrupt or foreign file is never repaired or emptied: the store
  refuses to start and leaves it for the operator to restore or move aside. A file written by an older build
  keeps its old mode until the next write replaces it. The tests in `packages/auth/test/binding-store-file.test.ts`
  cover the round trip, the corrupt-file refusal, the mode under several umasks, the write and sync order, a
  failure at each step and a planted temp-name entry. It is **single-process**: no locking, no schema version, no
  concurrent writers; a deployment with more than one bot process needs a database.
- **Rotation and revocation UX.** Unbind exists; telling a wallet it was unbound does not.
- Per-chat rate limits and a confirmation step for every order, including which wallet a command would act for.
- The transport itself. None of these are faked here.