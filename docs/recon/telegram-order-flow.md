# The Telegram flow, end to end up to the missing transport

**Confidence:** BUILT (flow and tests). The transport, the data sources and the sender do not exist.

## The sequence

`TelegramOrderFlow.handle(chatId, text)` runs, in order:

1. **rate limit** - a refused chat gets `retryAfterSeconds`, and nothing else happens;
2. **parse** - a malformed command or a bad amount/address comes back as an error with the reason;
3. **help/start** - answered without a binding;
4. **binding lookup** - every other command needs a bound wallet, and an unbound chat is told so;
5. **buy/sell** - proposes an order with a token and a summary; `confirm(chatId, token)` returns the order;
6. **positions/alerts/price/watch** - reply with what is wired, which today is **nothing beyond the binding**,
   and the text says exactly that.

Three tests cover help and positions with and without a binding, a bound buy that proposes and then confirms,
and the rate limit and parser answering through the flow.

## Why the replies admit what is missing

A bot that answered `/positions` with an empty list would look implemented. These replies say "no fills store is
wired to this flow", which is the truth and is also the work item. The same principle as the server's 501s and the
empty-object rule.

## What is still missing

- The transport: webhook or long polling, and the reply sending itself.
- Real data behind positions, alerts, price and watch.
- A sender behind confirmation, and a price estimate in the summary.
- Persistence of the flow's dependencies (the store file is serializable; the limiter is not).