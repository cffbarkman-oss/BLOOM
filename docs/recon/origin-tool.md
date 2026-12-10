# `bark-recon origin`: the walk that Believe needed

**Confidence:** OBSERVED (live run against a Believe token).

## Why it exists

The Believe round spent six manual pages walking signatures and still did not reach creation. That is a
tooling gap, not only a data gap: the walk needs pagination, an explicit end condition, and program
extraction, and doing it by hand once lost the intermediate results.

## What it does

```
address    AbY5LNDSkXnd3pFW8XvHgmVnJvGxo5JeF6GVAS6FUtd5
walked     2000 signatures over 2 page(s), reached end: false
earliest   22WRRED58bmpBLAcrQM5G6cWTXKi6CoeUzRiy47GAZM8Uw8a9DPfmVos84igQBHKLXZfgVd5tgGAWw8utZXNWK7A
programs   11111111111111111111111111111111, ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL, ComputeBudget111111111111111111111111111111, TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA, TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb, pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA, pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ
note       creation not reached; raise --pages or pick a younger address
```

`walkSignatureHistory` pages newest-first with `before`, stops on a short page (end reached) or at the
page cap, and reports which. `programIdsFromParsedTransaction` collects program ids from top-level and
inner instructions, deduplicated. `findOriginPrograms` ties them together and reads the earliest
transaction reachable.

## Names, and unknowns

Program ids are printed with the name this repository has verified, or with the word **unknown**:

```
programs   system program (1111...), pump.fun (6EF8...), associated token account (ATok...),
           Token-2022 program (Tokenz...), pump fee program (pfee...)
```

The registry is cross-checked by a CLI test: every program id a decoder exports must resolve through
labelProgram, and no id may appear twice. That test earned its place immediately - it found that the
registry's Meteora DBC entry was a **wrong id** (the chain rejects it as invalid, while the id in @bark/bags is
an executable account) and that the CLI imported @bark/venues without declaring it. The first was a
hallucinated address introduced in the same round as the registry; the second was a latent packaging bug the
workspace hoisting had been hiding.

The registry (packages/market-intel/src/programs.ts) carries a source for every id - a decoder, an official IDL
or a recorded transaction creation walk. An id that is absent stays `unknown` rather than being guessed at;
that is how 7JwTi9... was reported on the fresh-launch walk, and refusing to name it was the right answer.

The oldest reachable transaction for this Believe token invokes **PumpSwap** (pAMMBay...) and a fee
program pfeeUx..., not a Believe-specific launch program. That is consistent with the token having
migrated to PumpSwap, and it is **not proof of where it launched** - creation was never reached.

## Design choices

- **Not reached is a result.** The CLI prints it and suggests raising `--pages` or picking a younger
  address, instead of silently reporting the oldest thing it happened to see.
- **A cap is mandatory.** There is no unbounded walk: a public RPC plus a busy token would otherwise run
  forever.
- **Programs only.** No attempt to name an instruction or a launchpad from a program id; that mapping
  belongs in a decoder, not in a history walker.

## Tests

Three: pagination ends on a short page and passes the right cursor, the cap is enforced and reported as
not reached, and program extraction deduplicates across top-level and inner instructions.

## Next step

Point it at a Believe token minutes after launch: creation will be inside the first page, and the
programs it invokes will name the stack. That is the honest route to the attribution the previous round
could not make.
