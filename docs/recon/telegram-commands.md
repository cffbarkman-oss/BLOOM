# Telegram command sets: what the bots expose, and the parser Bark built

**Confidence:** VERIFIED (competitor docs) / BUILT (Bark parser and tests) / NOT CONNECTED to Telegram.

## What the bots document

| Bot | Documented command surface |
| --- | --- |
| BonkBot | buy/sell with presets, positions, wallet and referral commands; 1% per successful swap |
| Trojan | bot-first flow with buy/sell, positions and a five-layer referral ladder |
| Maestro | a docs index across 13 chains with per-chain command sets |

The shared shape is narrow: a slash command, an optional amount, a mint or wallet, and a reply. The differences
are in presets, chain selection and referral plumbing, not in parsing.

## Bark's parser

`parseTelegramCommand(text)` handles nine commands - start, help, price, buy, sell, positions, alerts, watch,
unwatch - with fixed arity, a bot suffix stripped (`/buy@BarkBot`), and two strict validations: an amount must be
a positive decimal with at most nine places (kept as a **string**, never a float), and a mint or wallet must be a
32-byte base58 address. Errors say which rule failed and how many arguments were expected.

Three tests cover a valid buy with suffix, wrong arity and unknown commands, and refused amounts and addresses.

## What is deliberately absent

There is no transport, no chat-to-wallet binding, no signing and no rate limit: the module parses text. A bot
that accepted a command without binding the chat to a wallet would be a way to spend someone else's money, and a
parser that signed anything would be the same bug with fewer steps.

The next step, if a real bot is built, is the binding: which chat owns which wallet, authenticated by a signed
nonce from that wallet, with a per-chat rate limit and a confirmation step for every buy and sell.