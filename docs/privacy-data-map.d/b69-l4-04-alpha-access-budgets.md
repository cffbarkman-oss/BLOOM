# b69-l4-04-alpha-access-budgets: the alpha access store asks a limits port and bounds its refusal log

The store gets two new fields. Neither holds data about a person, so the store group and its
retention key still fit.

- **`limits`:** the host's limits port. The store keeps the port itself and nothing that it answers.
- **`dropped`:** a count of refusal log entries that left the log. It names nobody.

The refusal log now keeps the newest 1,000 entries. Before this change it grew without limit. An
entry has the same fields as before. Two new values, `rate-limited` and `limits-unavailable`, can
appear in its answer and its reason.

What goes to the port is a budget name with its numbers, one id and the time. The id is a random
person ID or invitation ID. It is never a contact, a code or a confirmation. The limiter that the host puts
behind the port is the host's own store, and rule W37 of the alpha spec says what it may hold.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `alpha-access` | `packages/auth/src/alpha-access.ts` | `1c5a8d3c1d92e08f-3e7bc2c4b472c83a-30b5762f3c9d214a-93958a7d3dd56859` |
