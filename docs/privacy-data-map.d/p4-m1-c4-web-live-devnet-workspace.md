# p4-m1-c4-web-live-devnet-workspace: the live devnet mode of the web app

`app.tsx` gains one redraw counter. A React ref beside it holds the open live session, because every other
live file keeps nothing. The session lives in the memory of the open page only. It is never written to browser
storage, a file, a log or a server.

The session can hold these facts about the person who uses the page:

- the public address of the wallet they connected, and the search text they typed;
- the token, side and amount of the open trade, with its quote and its unsigned bytes;
- the public id, wallet address and outcome of the last trade they sent.

It never holds a key, a seed phrase or a name. The signed bytes pass through one function and are not kept.
Balances stay in the feed that the host supplies. The page reads them from there, for the connected address only.

Disconnecting drops the address and the open trade. Leaving the live mode drops the whole session, except the last
sent trade: its outcome still matters, so it stays until the page is closed or another trade is sent.

Two things leave the page, both after a press. A quote request sends the mints and the amount to the page's own host.
"Prepare and check the transaction" also sends the public address to the host's builder and devnet endpoint, and the
screen says so next to the button. The group stays `nonstore`: no store, field or retention key is added. That is a
tripwire record and not an approval of a privacy review.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `apps/web/src/app.tsx` | `b2c45a3596664695-cf44804d6b7685c2-a5b70492018d1c75-e1551348ee336f36` |
