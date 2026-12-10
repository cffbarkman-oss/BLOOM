# Moonshot: the IDL and the chain disagree, so no decoder shipped

**Confidence:** VERIFIED (program id from two decoders; live account sizes sampled) / NOT VERIFIED (no
layout decoded).

## The program id is settled

`MoonCVVNZFSYkqNXP6bxHLPL6QQJiMagDL3qcqUQTrG`, confirmed twice independently - in the source of
carbon-moonshot-decoder and in substreams-solana-idls. Two unrelated artefacts naming the same address is
the standard this repository uses for a program id.

## The layout is not

The bitquery solana-idl-lib publishes moonshot.json for that address with a CurveAccount of 73 bytes and
no discriminator: totalSupply, curveAmount, mint, decimals, two enums, marketcapThreshold,
migrationFee, coefB and bump.

A decoder was written from it and passed its synthetic tests. Then the chain answered differently:

- getProgramAccounts for that program returns **220,111 accounts**;
- a filter for dataSize 73 returns **0**;
- the first five accounts, read whole, are **409 bytes** each, every one starting with the same eight
  bytes `085b531c84d8f816`.

So the program does use an 8-byte discriminator, and its account is 409 bytes, not 73. Either the IDL
describes an older or different account set, or the library is simply stale for this program.

## What was done about it

**The decoder was removed.** A decoder whose layout does not match a single live account is not a
decoder; keeping it with a caveat would put an unverified entry in the inventory that a reader has to
remember to distrust. The synthetic tests passed, which is exactly why the removal matters: tests prove
internal consistency, not that the field walk matches chain.

## What is known instead

| Fact | Evidence |
| --- | --- |
| program id | MoonCVVNZFSYkqNXP6bxHLPL6QQJiMagDL3qcqUQTrG, named by two independent decoders |
| account count | 220,111 under that program |
| account size | 409 bytes on five consecutive samples |
| discriminator | 085b531c84d8f816 on all five |

## Next steps

1. Find the 409-byte layout: a current SDK, a settlement transaction decoded field by field, or an
   official repo at this program id.
2. Then restart from a live account, as with every decoder that did ship.

## Resolution (round 36)

The 409-byte layout is the same CurveAccount plus a tail: migration_target (1 byte) and 327 reserved bytes. carbon-moonshot-decoder 0.6.2 shows those fields, and the arithmetic closes exactly: 8 + 73 + 1 + 327 = 409. The discriminator is sha256("account:CurveAccount") = 085b531c84d8f816, which the live accounts carry.

packages/venues/src/moonshot.ts decodes it. Discovery found 186,911 accounts of that size; the first, 11D2yp7vtZvoPHdkwy3jKT1yAJRw12Sokg2FAQLnreF, decodes as total supply 1e18, curve amount 999,999,997,709,759,394 (nearly unsold), 9 decimals, market-cap threshold 345e9, coefB 25, migration target 1. Golden fixture pins every field.

Lesson kept: the stale IDL was not wrong about the field order, only incomplete - which is why the 73-byte decoder looked right in tests and failed on chain.
