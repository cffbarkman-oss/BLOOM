# w40-03-c3-messaging-unread-and-digest: unread counts and channel digests are computed per call

`MessagingService` has two new reads. `conversationSummary` gives one reader the
number of visible messages, the unread number after a cursor and the newest
time. `channelDigest` groups a time window by author. Both hold a map for the
length of one call, and nothing of it stays behind.

- **Author answers:** author id to one yes or no: do this reader and that author
  block each other? It spares the host the same question for each message.
- **Digest groups:** author id to a count, the first and latest creation time and
  the id of the latest message. This becomes the answer, cut to the limit.
- **Exposure:** both reads use the access and visibility rules of `messages`. So
  they hold no text and nothing that this reader could not already list.
- **Read position:** the caller supplies the cursor and also keeps the new one. The
  service stores neither, so there is no record of who has read what.

One more change concerns a repository without `since`. A call now keeps
one replay until its write. Before, it built a new one at each step. The
replay ends with the call, as before.

The journal records, their fields, the store group and its retention key are
unchanged.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `messaging-domain` | `packages/messaging/src/service.ts` | `59c8314d5a668c9b-2b6ea62fd8711306-b6e7bf93757e3b8b-acaa372099f46c15` |
