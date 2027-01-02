// Review-only properties of programs/bark-settlement/settlement.localnet.c and the paired
// controller, on the host model in host.c (see its header for what is modelled). NOT chain
// execution. Every key, amount and account here is synthetic.
//
//   properties cases      named refusals, each beside the accepted call
//
//   properties histories  5,000 random histories of seals, deposits, claims and changes to accounts
//
// Both run the same checks after every instruction. `want` is the whole expected bank: the
// bank before the call plus the exact edits an accepted call may make, so a refusal that
// changes one byte of any account fails. `book` is a ledger kept without reading the
// programs' state. The first failed check prints one JSON line to stderr and exits with 1.
// packages/frontier-settlement/test/settlement-program.synthetic.test.ts builds and runs it.
#define main host_model_main
#include "host.c"
#undef main

// Field offsets of the sealed accounts, written down apart from the programs' own structs.
enum { CURSOR = 8, AVAILABLE = 16, PAID = 24, AT_PROJECT = 32, AT_VAULT = 64, AT_MINT = 96, AT_JOURNAL = 128,
       AT_HEAD = 160, AT_BUMP = 192, AT_SYNTHETIC = 193, AT_LOCALNET = 194, REMAINING = 8, UNITS = 64, DELEGATE = 72 };
enum { SEAL, DEPOSIT, OUTSIDER, CLAIM, KINDS };
// The answer to every deposit or claim before the seal. An unsealed state holds vault bump 0,
// so its derived vault authority cannot match and the address check refuses first.
enum { UNSEALED = 5 };
enum { HISTORIES = 5000, STEPS = 32, MAX_CLAIMS = 5, CLOSED = -1 };
static const char *kinds[KINDS] = {"seal", "deposit", "outsiderDeposit", "claim"};
// Beneficiary 0 is A and beneficiary 1 is B: committed destination, owner and spare account.
static const int dest_of[2] = {DEST_A, DEST_B}, owner_of[2] = {OWNER_A, OWNER_B}, alt_of[2] = {ALT_A, ALT_B};

static Slot want[COUNT];
static struct { int owner, delegated; } held[COUNT];         // what each beneficiary account really is
static struct {
  u64 allowance, deposited, paid, cursor, supply;
  u64 stray, own[2], spare;                                  // unsolicited units in the vault, units A and B had already, the rest
  int sealed, claims;
  struct { int who; u64 qty; } claim[MAX_CLAIMS];
  Key link[MAX_CLAIMS + 1];                                  // link[i] commits claim i and all later ones
} book;
static u64 seen[KINDS][16], direct_payments, fallback_payments, settled;
static const char *op = "";
static unsigned long history, step;

static void check(int ok, const char *property, u64 expected, u64 got) {
  if (ok) return;
  fprintf(stderr, "{\"failed\":\"%s\",\"at\":\"%s\",\"history\":%lu,\"step\":%lu,\"expected\":%lu,\"got\":%lu}\n",
          property, op, history, step, expected, got);
  exit(1);
}
static void begin(const char *name) { op = name; memcpy(want, bank, sizeof bank); }
static void add(int role, int offset, u64 delta) {
  u64 value = word(want[role].data + offset) + delta;
  memcpy(want[role].data + offset, &value, 8);
}
// After every instruction: exact balances and fields, then the answer, then the totals.
static void finish(int kind, u64 got, u64 expected) {
  check(!memcmp(bank, want, sizeof bank), expected ? "a refusal changes nothing" : "an accepted call changes only its own units", expected, got);
  check(got == expected, "answer", expected, got);
  // One refusal has moved units first: a deposit into an unsealed settlement. The controller
  // collects before it forwards, and the failed transaction then undoes both moves. Every other
  // refusal is a guard that runs before any write.
  check(!refusal_wrote || (kind == DEPOSIT && expected == UNSEALED), "a refusal writes nothing before it returns", expected, got);
  seen[kind][got]++;
  const u8 *s = bank[SSTATE].data;
  const u64 open = book.deposited - book.paid;
  check(book.paid <= book.deposited && book.deposited <= book.allowance, "claims <= deposits <= allowance", book.deposited, book.paid);
  check(word(s + AVAILABLE) == open, "available total", open, word(s + AVAILABLE));
  check(word(s + PAID) == book.paid, "paid total", book.paid, word(s + PAID));
  check(word(s + CURSOR) == book.cursor, "cursor", book.cursor, word(s + CURSOR));
  check(units(VAULT) == open + book.stray, "vault total", open + book.stray, units(VAULT));
  check(word(bank[PROJECT].data + REMAINING) == book.allowance - book.deposited, "allowance left", book.allowance - book.deposited, word(bank[PROJECT].data + REMAINING));
  // Each committed owner gained exactly its claims up to the cursor, once each, and nobody else did.
  u64 due[2] = {book.own[0], book.own[1]}, total = book.spare + units(FEES) + units(INTAKE) + units(VAULT);
  for (u64 i = 0; i < word(s + CURSOR); i++) due[book.claim[i].who] += book.claim[i].qty;
  for (int who = 0; who < 2; who++) {
    u64 holds = units(dest_of[who]) + units(alt_of[who]);
    check(holds == due[who], "paid once, to the committed owner", due[who], holds);
    total += holds;
  }
  u64 gained = due[0] + due[1] - book.own[0] - book.own[1];
  check(gained == book.paid, "paid total matches the claims", gained, book.paid);
  check(total == book.supply, "no unit appears or vanishes", book.supply, total);
}

// ---- instructions, each with the answer the ledger expects ------------------------------
// Settlement opcode 0. `project` and `other` may carry a signature (see SIGNER in host.c).
static void seal_step(const char *name, int project, int other, u8 bump, const Key *head) {
  int roles[] = {SSTATE, project, VAULT_AUTH, TOKEN, VAULT, DEST_A, other};
  u8 d[66] = {0, bump};
  memcpy(d + 2, &journal, 32); memcpy(d + 34, head, 32);
  int role = project < 0 ? -project - 1 : project;
  begin(name);
  u64 code = word(bank[role].data) != 1 ? 4 : role != PROJECT || bump != vault_bump ? 5
           : book.sealed || project >= 0 || units(VAULT) ? 6 : 0;
  if (!code) {
    u8 *s = want[SSTATE].data;
    s[0] = s[AT_SYNTHETIC] = s[AT_LOCALNET] = 1; s[AT_BUMP] = bump;
    memcpy(s + AT_PROJECT, &bank[PROJECT].key, 32); memcpy(s + AT_VAULT, &bank[VAULT].key, 32);
    memcpy(s + AT_MINT, &bank[ASSET].key, 32); memcpy(s + AT_JOURNAL, &journal, 32); memcpy(s + AT_HEAD, head, 32);
    book.sealed = 1;
  }
  finish(SEAL, submit(&settlement_id, roles, 7, d, 66), code);
}
// Controller opcode 3, the only way a unit becomes a deposit.
static void deposit_step(const char *name, u64 qty) {
  begin(name);
  u64 code = !qty || qty > book.allowance - book.deposited ? 11 : units(FEES) < qty ? 12 : !book.sealed ? UNSEALED : 0;
  if (!code) {
    add(FEES, UNITS, -qty); add(VAULT, UNITS, qty); add(PROJECT, REMAINING, -qty); add(SSTATE, AVAILABLE, qty);
    book.deposited += qty;
  }
  finish(DEPOSIT, deposit(qty), code);
}
// Settlement opcode 1 sent without the controller: no account or signer may pass.
static void outsider_step(const char *name, int account, int authority, u64 qty) {
  int roles[] = {SSTATE, PROJECT, VAULT_AUTH, TOKEN, VAULT, account, authority};
  u8 d[9] = {1};
  memcpy(d + 1, &qty, 8);
  begin(name);
  finish(OUTSIDER, submit(&settlement_id, roles, 7, d, 9), book.sealed ? 8 : UNSEALED);
}
// Settlement opcode 2 (`fallback` 0) or opcode 3. Anyone may send either.
static void claim_step(const char *name, int fallback, int owner, int committed, u64 cursor, u64 qty, const Key *next) {
  begin(name);
  u64 at = book.cursor;
  int direct = held[committed].owner == owner;
  int receivable = fallback ? held[fallback].owner == owner && !held[fallback].delegated : direct;
  int genuine = at < (u64)book.claims && committed == dest_of[book.claim[at].who] && owner == owner_of[book.claim[at].who]
             && qty == book.claim[at].qty && same(next, &book.link[at + 1]);
  u64 code = !book.sealed ? UNSEALED : cursor != at || !qty || !receivable ? 10 : !genuine ? 11 : qty > book.deposited - book.paid ? 12 : 0;
  if (!code) {
    add(VAULT, UNITS, -qty); add(direct ? committed : fallback, UNITS, qty);
    add(SSTATE, AVAILABLE, -qty); add(SSTATE, PAID, qty); add(SSTATE, CURSOR, 1);
    memcpy(want[SSTATE].data + AT_HEAD, next, 32);
    book.paid += qty; book.cursor++;
    if (direct) direct_payments++; else fallback_payments++;
  }
  finish(CLAIM, fallback ? pay_or_redirect(fallback, owner, committed, cursor, qty, next) : pay(committed, owner, cursor, qty, next), code);
}
static void genuine_claim(const char *name, int redirect, u64 i) {
  int who = book.claim[i].who;
  claim_step(name, redirect ? alt_of[who] : 0, owner_of[who], dest_of[who], i, book.claim[i].qty, &book.link[i + 1]);
}

// ---- fixture ----------------------------------------------------------------------------
static void delegate(int role, int on) { bank[role].data[DELEGATE] = on; held[role].delegated = on; }
// Close the account, open it again, or hand it over as SPL SetAuthority(AccountOwner) does,
// which also clears the delegate.
static void hold(int role, int owner) {
  delegate(role, 0);
  if (owner == CLOSED) close_account(role);
  else if (bank[role].len) memcpy(bank[role].data + 32, &bank[owner].key, 32);
  else token_account(role, ASSET, &bank[owner].key, 0);
  held[role].owner = owner;
}
// Units reach an account from outside: a venue fee in the reserve, or an unsolicited credit.
static void arrive(int role, u64 qty) {
  credit(role, units(role) + qty); book.spare -= qty;
  if (role == VAULT) book.stray += qty;
  for (int who = 0; who < 2; who++) if (role == dest_of[who] || role == alt_of[who]) book.own[who] += qty;
}
// A fresh launch. `book.claims` and `book.claim` are set by the caller before commit_claims.
static void launch(u64 allowance, u64 supply) {
  setup(100, 0);
  memset(&book, 0, sizeof book); memset(held, 0, sizeof held);
  book.allowance = allowance; book.supply = book.spare = supply;
  for (int who = 0; who < 2; who++) held[dest_of[who]].owner = held[alt_of[who]].owner = owner_of[who];
  op = "admission";
  u64 rc = seal_launch(allowance);
  check(!rc, "answer", 0, rc);
}
static void fund(void) {
  u64 rc = fund_launch();
  check(!rc, "answer", 0, rc);
  // Another creator's funded launch under the same controller. It must never seal this one.
  bank[SUCCESSOR] = bank[PROJECT]; label(&bank[SUCCESSOR].key, "other-project");
}
static void commit_claims(void) {
  for (int i = book.claims - 1; i >= 0; i--)
    leaf(&book.link[i], dest_of[book.claim[i].who], owner_of[book.claim[i].who], i, book.claim[i].qty, &book.link[i + 1]);
}

// ---- named refusals ---------------------------------------------------------------------
// Each line prints its name and the program's answer. Every refusal sits beside an accepted
// call that differs from it in one input. That input is therefore the only reason.
#define CASE(call) do { call; printf("%s[\"%s\",%lu]", step++ ? "," : "", op, last_answer()); } while (0)
static u64 last_answer(void) {
  static u64 before[KINDS][16];
  u64 answer = 99;
  for (int k = 0; k < KINDS; k++) for (int c = 0; c < 16; c++) if (seen[k][c] != before[k][c]) answer = c;
  memcpy(before, seen, sizeof seen);
  return answer;
}
static void cases(void) {
  const Key *head = &book.link[0], *second = &book.link[1], *end = &book.link[2];
  printf("{\"synthetic\":true,\"hostModel\":true,\"cases\":[");
  // A 10-unit fee allowance, 6 committed to A and then 4 to B.
  launch(10, 1000);
  book.claims = 2; book.claim[0].who = 0; book.claim[0].qty = 6; book.claim[1].who = 1; book.claim[1].qty = 4;
  commit_claims();
  CASE(seal_step("seal before the launch is funded", SIGNER(PROJECT), OWNER_A, vault_bump, head));
  fund();
  arrive(FEES, 15);                                          // the 10-unit lot and 5 unsolicited units
  CASE(deposit_step("deposit before the seal", 3));
  CASE(outsider_step("outsider deposit before the seal", INTAKE, SIGNER(OWNER_A), 3));
  CASE(genuine_claim("claim before the seal", 0, 0));
  CASE(seal_step("unsigned seal", PROJECT, OWNER_A, vault_bump, head));
  CASE(seal_step("seal signed by an outsider", PROJECT, SIGNER(OWNER_A), vault_bump, head));
  CASE(seal_step("seal signed by another project", SIGNER(SUCCESSOR), OWNER_A, vault_bump, head));
  CASE(seal_step("seal with another vault bump", SIGNER(PROJECT), OWNER_A, vault_bump - 1, head));
  arrive(VAULT, 1);
  CASE(seal_step("seal over a vault that holds a unit", SIGNER(PROJECT), OWNER_A, vault_bump, head));
  credit(VAULT, 0); book.spare++; book.stray--;
  CASE(seal_step("seal", SIGNER(PROJECT), OWNER_A, vault_bump, head));
  CASE(seal_step("second seal with other claims", SIGNER(PROJECT), OWNER_A, vault_bump, second));
  CASE(seal_step("second seal", SIGNER(PROJECT), OWNER_A, vault_bump, head));
  // Strays make the next refusals bite: enough units are there for each refused call to move.
  arrive(INTAKE, 9); arrive(VAULT, 20); arrive(ALT_B, 3);
  CASE(outsider_step("outsider deposit from the intake", INTAKE, SIGNER(OWNER_A), 3));
  CASE(outsider_step("outsider deposit from its own account", ALT_B, SIGNER(OWNER_B), 3));
  CASE(outsider_step("deposit naming the intake owner unsigned", INTAKE, INTAKE_OWNER, 3));
  CASE(deposit_step("zero deposit", 0));
  CASE(deposit_step("deposit over the allowance", 11));
  CASE(deposit_step("first deposit", 3));
  CASE(genuine_claim("claim over the deposits", 0, 0));
  CASE(genuine_claim("fallback claim over the deposits", 1, 0));
  CASE(deposit_step("second deposit", 7));
  CASE(deposit_step("deposit after the allowance is spent", 1));
  CASE(claim_step("wrong amount, lower", 0, OWNER_A, DEST_A, 0, 5, second));
  CASE(claim_step("wrong amount, higher", 0, OWNER_A, DEST_A, 0, 7, second));
  CASE(claim_step("zero amount", 0, OWNER_A, DEST_A, 0, 0, second));
  CASE(claim_step("wrong cursor", 0, OWNER_A, DEST_A, 1, 6, second));
  CASE(claim_step("wrong cursor, last value", 0, OWNER_A, DEST_A, ~0UL, 6, second));
  CASE(genuine_claim("second claim before the first", 0, 1));
  CASE(claim_step("second claim at the first cursor", 0, OWNER_B, DEST_B, 0, 4, end));
  CASE(claim_step("wrong destination, same owner", 0, OWNER_A, ALT_A, 0, 6, second));
  CASE(claim_step("wrong destination, another owner", 0, OWNER_B, DEST_B, 0, 6, second));
  CASE(claim_step("wrong owner named", 0, OWNER_B, DEST_A, 0, 6, second));
  CASE(claim_step("wrong next claim", 0, OWNER_A, DEST_A, 0, 6, end));
  hold(DEST_A, OWNER_B);                                     // A gives the committed account away
  CASE(claim_step("destination given to another owner", 0, OWNER_B, DEST_A, 0, 6, second));
  hold(DEST_A, CLOSED);                                      // A closes it: only the fallback is left
  CASE(genuine_claim("closed destination", 0, 0));
  CASE(claim_step("fallback account of another owner", ALT_B, OWNER_A, DEST_A, 0, 6, second));
  CASE(claim_step("fallback account and owner of another claim", ALT_B, OWNER_B, DEST_A, 0, 6, second));
  CASE(claim_step("fallback claim with a wrong amount", ALT_A, OWNER_A, DEST_A, 0, 5, second));
  delegate(ALT_A, 1);
  CASE(genuine_claim("fallback account with a delegate", 1, 0));
  delegate(ALT_A, 0);
  CASE(genuine_claim("fallback claim", 1, 0));
  CASE(genuine_claim("claim replay", 1, 0));
  CASE(claim_step("claim replay at the next cursor", ALT_A, OWNER_A, DEST_A, 1, 6, second));
  delegate(DEST_B, 1);                                       // B's own delegate does not stop its payment
  CASE(genuine_claim("last claim pays the open destination, not the fallback", 1, 1));
  CASE(claim_step("claim after the last", ALT_B, OWNER_B, DEST_B, 2, 4, end));
  CASE(seal_step("seal after every claim is paid", SIGNER(PROJECT), OWNER_A, vault_bump, head));
  // The whole u64 range as one lot and one claim: the totals meet the maximum and never wrap.
  launch(~0UL, ~0UL); fund();
  book.claims = 1; book.claim[0].who = 1; book.claim[0].qty = ~0UL;
  commit_claims();
  arrive(FEES, ~0UL);
  CASE(seal_step("seal the largest claim", SIGNER(PROJECT), OWNER_A, vault_bump, head));
  CASE(deposit_step("largest deposit", ~0UL));
  CASE(genuine_claim("largest claim", 0, 0));
  CASE(deposit_step("deposit after the largest", 1));
  printf("]}\n");
}

// ---- random histories -------------------------------------------------------------------
static u64 rng;
static u64 draw(u64 bound) {                                 // splitmix64, so the low bits are usable
  u64 z = (rng += 0x9e3779b97f4a7c15UL);
  z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9UL;
  z = (z ^ (z >> 27)) * 0x94d049bb133111ebUL;
  return (z ^ (z >> 31)) % bound;
}
static u64 amount(u64 unit) { return draw(13) * unit + draw(unit); }
static void random_claim(void) {
  // Start from the genuine next claim, or a paid one at the end. Usually change one part.
  u64 i = book.cursor < (u64)book.claims ? book.cursor : draw(book.claims), change = draw(18);
  if (change == 0) i = draw(book.claims);                    // replay a paid claim or skip ahead
  int who = book.claim[i].who, committed = dest_of[who], owner = owner_of[who], fallback = alt_of[who];
  u64 cursor = i, qty = book.claim[i].qty;
  const Key *next = &book.link[i + 1];
  if (change == 1) qty += 1 + draw(3);
  if (change == 2) qty -= 1 + draw(qty);
  if (change == 3) cursor += 1 + draw(3);
  if (change == 4) cursor -= 1 + draw(3);
  if (change == 5) committed = dest_of[!who];
  if (change == 6) owner = owner_of[!who];
  if (change == 7) fallback = alt_of[!who];
  if (change == 8) next = &book.link[draw(book.claims + 1)];
  if (change == 9) { committed = dest_of[!who]; owner = owner_of[!who]; fallback = alt_of[!who]; }
  if (change == 10) cursor = book.cursor;                    // a paid claim at the open cursor
  claim_step("claim", draw(2) ? fallback : 0, owner, committed, cursor, qty, next);
}
// A beneficiary acts on its own accounts. SPL closes only an empty account.
static void random_account_change(void) {
  int who = draw(2), dest = dest_of[who], owner = owner_of[who];
  switch (draw(5)) {
    case 0: if (held[dest].owner != CLOSED) delegate(dest, !held[dest].delegated); break;
    case 1: if (!units(dest)) hold(dest, CLOSED); break;
    case 2: if (held[dest].owner != CLOSED) hold(dest, owner_of[!who]); break;
    case 3: hold(dest, owner); break;
    default: delegate(alt_of[who], !held[alt_of[who]].delegated);
  }
}
static void random_history(void) {
  const u64 scales[] = {1, 1000000007, ~0UL / 128};          // single units up to most of the u64 range
  u64 unit = scales[draw(3)];
  launch(draw(8) ? draw(41) * unit + draw(unit) : 0, 127 * unit);   // one in eight is a 0% launch
  fund();
  book.claims = 1 + draw(MAX_CLAIMS);
  for (int i = 0; i < book.claims; i++) { book.claim[i].who = draw(2); book.claim[i].qty = 1 + amount(unit); }
  commit_claims();
  if (draw(2)) arrive(FEES, book.allowance);
  for (step = 1; step <= STEPS; step++) {
    u64 left = book.allowance - book.deposited, pick = draw(20), kind = draw(6);
    if (pick < 5) deposit_step("deposit", kind == 0 ? 0 : kind == 1 ? left : kind == 2 ? left + 1 + draw(3) : amount(unit));
    else if (pick < 7) {
      u64 qty = amount(unit);
      int to = draw(4) ? FEES : draw(3) ? ALT_B : draw(2) ? INTAKE : VAULT;
      arrive(to, qty < book.spare ? qty : book.spare);
    } else if (pick < 10) {
      const Key *head = &book.link[book.sealed ? draw(book.claims + 1) : 0];   // later seals may name other claims
      if (kind < 3) seal_step("seal", SIGNER(PROJECT), OWNER_A, vault_bump, head);
      else if (kind == 3) seal_step("seal signed by another project", SIGNER(SUCCESSOR), OWNER_A, vault_bump, head);
      else seal_step("unsigned seal", PROJECT, kind == 4 ? OWNER_A : SIGNER(OWNER_A), vault_bump, head);
    } else if (pick == 10) {
      if (kind < 2) outsider_step("outsider deposit", INTAKE, SIGNER(OWNER_A), amount(unit));
      else if (kind < 4) outsider_step("outsider deposit", ALT_B, SIGNER(OWNER_B), amount(unit));
      else outsider_step("outsider deposit", INTAKE, INTAKE_OWNER, amount(unit));
    } else if (pick < 18) random_claim();
    else random_account_change();
  }
  // No earlier step can strand a sealed claim. Collect what is left of the allowance, then
  // anyone pays every claim the deposits cover, whatever the beneficiaries did meanwhile.
  if (!book.sealed) return;
  u64 left = book.allowance - book.deposited;
  if (units(FEES) < left) arrive(FEES, left - units(FEES));
  if (left) deposit_step("last deposit", left);
  while (book.cursor < (u64)book.claims && book.claim[book.cursor].qty <= book.deposited - book.paid) {
    u64 i = book.cursor;
    delegate(alt_of[book.claim[i].who], 0);
    genuine_claim("last claims", 1, i);
    genuine_claim("last claims replayed", 1, i);
  }
  if (book.cursor < (u64)book.claims) { delegate(alt_of[book.claim[book.cursor].who], 0); genuine_claim("uncovered claim", 1, book.cursor); }
  else settled++;
}
static void histories(void) {
  rng = 20270101;
  for (history = 1; history <= HISTORIES; history++) random_history();
  printf("{\"synthetic\":true,\"hostModel\":true,\"histories\":%d,\"steps\":%d,\"settled\":%lu,\"directPayments\":%lu,\"fallbackPayments\":%lu,\"answers\":{",
         HISTORIES, STEPS, settled, direct_payments, fallback_payments);
  for (int k = 0; k < KINDS; k++) {
    const char *comma = "";
    printf("%s\"%s\":{", k ? "," : "", kinds[k]);
    for (int c = 0; c < 16; c++) if (seen[k][c]) { printf("%s\"%d\":%lu", comma, c, seen[k][c]); comma = ","; }
    printf("}");
  }
  printf("}}\n");
}

int main(int argc, char **argv) {
  const char *mode = argc > 1 ? argv[1] : "";
  label(&journal, "journal");
  if (!strcmp(mode, "cases")) cases();
  else if (!strcmp(mode, "histories")) histories();
  else return 2;
  return 0;
}
