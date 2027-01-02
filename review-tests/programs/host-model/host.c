// Review-only host model (CLAUDE-programs review, written at head 74c3c9a5 and extended by
// the fix(review-programs-wallet) batch). NOT chain execution.
//
// Links the UNMODIFIED sources of programs/bark-liquidity-controller/controller.localnet.c
// (built with -DBARK_SETTLEMENT_FIXTURE for the paired fixture, or without it for the
// standalone A12b controller; see host-model.mjs) and
// programs/bark-settlement/settlement.localnet.c, and supplies doubles for the five
// syscalls they use:
//   sol_sha256                    real SHA-256 over the concatenated slices
//   sol_create_program_address    SHA-256(seeds || program id || "ProgramDerivedAddress");
//                                 the off-curve test is NOT modelled (every bump is accepted)
//   sol_try_find_program_address  the same address with the canonical bump, which is always
//                                 255 here because no address is ever on the curve
//   sol_get_clock_sysvar          a fixed synthetic clock
//   sol_invoke_signed_c           legacy SPL Token Transfer, and controller -> settlement CPI,
//                                 with signer/writable privilege checks (caller flag or PDA
//                                 seeds of the calling program)
// A failed top-level instruction restores every account (transaction atomicity).
// settlement.properties.c includes this file to run its property histories on the same model.
// Each scenario prints one JSON object. The Node tests assert on that output.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "token.localnet.h"

u64 controller_call(Account *a, u64 n, u8 *d, u64 len, const Key *id);
u64 settlement_call(Account *a, u64 n, u8 *d, u64 len, const Key *id);

// ---- SHA-256 -------------------------------------------------------------------------
typedef struct { u32 h[8]; u8 buf[64]; u64 bits; u32 fill; } Sha;
static const u32 K256[64] = {
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2 };
static u32 ror(u32 x, int n) { return (x >> n) | (x << (32 - n)); }
static void sha_block(Sha *s, const u8 *p) {
  u32 w[64], a[8];
  for (int i = 0; i < 16; i++) w[i] = (u32)p[4*i] << 24 | (u32)p[4*i+1] << 16 | (u32)p[4*i+2] << 8 | p[4*i+3];
  for (int i = 16; i < 64; i++)
    w[i] = w[i-16] + (ror(w[i-15],7) ^ ror(w[i-15],18) ^ (w[i-15] >> 3)) + w[i-7] + (ror(w[i-2],17) ^ ror(w[i-2],19) ^ (w[i-2] >> 10));
  memcpy(a, s->h, sizeof a);
  for (int i = 0; i < 64; i++) {
    u32 t1 = a[7] + (ror(a[4],6) ^ ror(a[4],11) ^ ror(a[4],25)) + ((a[4] & a[5]) ^ (~a[4] & a[6])) + K256[i] + w[i];
    u32 t2 = (ror(a[0],2) ^ ror(a[0],13) ^ ror(a[0],22)) + ((a[0] & a[1]) ^ (a[0] & a[2]) ^ (a[1] & a[2]));
    a[7] = a[6]; a[6] = a[5]; a[5] = a[4]; a[4] = a[3] + t1; a[3] = a[2]; a[2] = a[1]; a[1] = a[0]; a[0] = t1 + t2;
  }
  for (int i = 0; i < 8; i++) s->h[i] += a[i];
}
static void sha_init(Sha *s) {
  static const u32 iv[8] = {0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19};
  memcpy(s->h, iv, sizeof iv); s->bits = 0; s->fill = 0;
}
static void sha_update(Sha *s, const void *data, u64 len) {
  const u8 *p = data;
  s->bits += len * 8;
  while (len--) { s->buf[s->fill++] = *p++; if (s->fill == 64) { sha_block(s, s->buf); s->fill = 0; } }
}
static void sha_final(Sha *s, u8 *out) {
  u64 bits = s->bits;
  u8 pad = 0x80, zero = 0, tail[8];
  sha_update(s, &pad, 1);
  while (s->fill != 56) sha_update(s, &zero, 1);
  for (int i = 0; i < 8; i++) tail[i] = (u8)(bits >> (56 - 8*i));
  sha_update(s, tail, 8);
  for (int i = 0; i < 8; i++) { out[4*i] = s->h[i] >> 24; out[4*i+1] = s->h[i] >> 16; out[4*i+2] = s->h[i] >> 8; out[4*i+3] = s->h[i]; }
}

// ---- bank ----------------------------------------------------------------------------
enum { PROJECT, CPROG, CDATA, CUSTODY, TOKEN, POSITION, FEES, INTAKE, SOURCE, LP, ASSET, INTAKE_OWNER,
       SPROG, SSTATE, VAULT_AUTH, VAULT, DEST_A, OWNER_A, DEST_B, OWNER_B, SUCCESSOR, ALT_A, ALT_B, COUNT };
// Every buffer fits the largest account, the controller State. It grows when State does.
typedef struct { Key key, owner; u8 data[sizeof(State)]; u64 len, lamports; u8 executable; } Slot;
static Slot bank[COUNT];
static Key controller_id, settlement_id, system_id;
static const Key *current_program;
// The controller admits only the canonical bump; settlement seals the vault bump it is given.
static u8 custody_bump = 255, intake_bump = 255, vault_bump = 253;
static u64 clock_now = 1700000000;
static int refusal_wrote;   // the last refused instruction had changed an account before the rollback

u64 sol_sha256(const Slice *bytes, u64 n, Key *out) {
  Sha s; sha_init(&s);
  for (u64 i = 0; i < n; i++) sha_update(&s, bytes[i].ptr, bytes[i].len);
  sha_final(&s, out->bytes);
  return 0;
}
u64 sol_create_program_address(const Slice *seeds, u64 n, const Key *id, Key *out) {
  Sha s; sha_init(&s);
  for (u64 i = 0; i < n; i++) sha_update(&s, seeds[i].ptr, seeds[i].len);
  sha_update(&s, id, 32);
  sha_update(&s, "ProgramDerivedAddress", 21);
  sha_final(&s, out->bytes);
  return 0;
}
u64 sol_try_find_program_address(const Slice *seeds, u64 n, const Key *id, Key *out, u8 *bump) {
  Slice bumped[16];                                         // the runtime's seed limit, bump included
  if (n > 15) return 1;
  memcpy(bumped, seeds, n * sizeof *seeds);
  *bump = 255;
  bumped[n] = (Slice){bump, 1};
  return sol_create_program_address(bumped, n + 1, id, out);
}
// Clock: slot, epoch start time, epoch, leader schedule epoch, unix time.
u64 sol_get_clock_sysvar(void *out) {
  u64 clock[5] = {1, clock_now, 0, 0, clock_now};
  memcpy(out, clock, sizeof clock);
  return 0;
}
static Account *find(Account *accounts, u64 n, const Key *key) {
  for (u64 i = 0; i < n; i++) if (same(accounts[i].key, key)) return &accounts[i];
  return 0;
}
u64 sol_invoke_signed_c(const Instruction *ix, Account *accounts, u64 n, const Slice *groups, u64 group_count) {
  Key pdas[4];
  if (group_count > 4 || ix->count > 8) return 100;
  for (u64 g = 0; g < group_count; g++) sol_create_program_address(groups[g].ptr, groups[g].len, current_program, &pdas[g]);
  Account callee[8];
  for (u64 j = 0; j < ix->count; j++) {
    Account *src = find(accounts, n, ix->accounts[j].key);
    if (!src) return 101;                                   // account not supplied to the caller
    int pda = 0;
    for (u64 g = 0; g < group_count; g++) pda |= same(&pdas[g], src->key);
    if (ix->accounts[j].signer && !src->signer && !pda) return 102;   // signer privilege escalation
    if (ix->accounts[j].writable && !src->writable) return 103;       // writable privilege escalation
    callee[j] = *src;
    callee[j].signer = ix->accounts[j].signer;
    callee[j].writable = ix->accounts[j].writable;
  }
  if (same(ix->program, &token)) {                          // legacy SPL Token Transfer only
    if (ix->count != 3 || ix->len != 9 || ix->data[0] != 3) return 110;
    Account *from = &callee[0], *to = &callee[1], *auth = &callee[2];
    if (!same(from->owner, &token) || !same(to->owner, &token) || from->len != 165 || to->len != 165
        || from->data[108] != 1 || to->data[108] != 1) return 111;
    if (!same(from->data, to->data)) return 112;            // mint mismatch
    if (!same(from->data + 32, auth->key) || !auth->signer) return 113;  // owner must sign
    u64 qty = word(ix->data + 1), a = word(from->data + 64), b = word(to->data + 64);
    if (a < qty) return 114;                                // insufficient funds
    if (~b < qty) return 115;
    if (from->data != to->data) { a -= qty; b += qty; memcpy(from->data + 64, &a, 8); memcpy(to->data + 64, &b, 8); }
    return 0;
  }
  if (same(ix->program, &settlement_id)) {
    if (ix->count != 7) return 120;
    const Key *previous = current_program;
    current_program = &settlement_id;
    u64 rc = settlement_call(callee, ix->count, ix->data, ix->len, &settlement_id);
    current_program = previous;
    return rc;
  }
  return 130;
}

// ---- fixture -------------------------------------------------------------------------
static void label(Key *out, const char *name) {
  Slice s[] = {{"claude-review/", 14}, {name, strlen(name)}};
  sol_sha256(s, 2, out);
}
static u64 units(int role) { return word(bank[role].data + 64); }
static void credit(int role, u64 value) { memcpy(bank[role].data + 64, &value, 8); }
static void token_account(int role, int mint, const Key *owner, u64 value) {
  bank[role].owner = token; bank[role].len = 165;
  memcpy(bank[role].data, &bank[mint].key, 32);
  memcpy(bank[role].data + 32, owner, 32);
  bank[role].data[108] = 1;
  credit(role, value);
}
static void setup(u64 principal, u64 intake_prefund) {
  static const char *names[COUNT] = {"project","-","programdata","-","-","position","fees","intake","source","lp","asset","-",
    "-","-","-","vault","dest-a","owner-a","dest-b","owner-b","successor","alt-a","alt-b"};
  memset(bank, 0, sizeof bank);
  Slice c[] = {{"bark.synthetic.localnet.v1/controller", 37}}, s[] = {{"bark.synthetic.localnet.v1/settlement", 37}};
  sol_sha256(c, 1, &controller_id); sol_sha256(s, 1, &settlement_id);
  for (int i = 0; i < COUNT; i++) { label(&bank[i].key, names[i]); bank[i].owner = system_id; bank[i].lamports = 1000000000; }
  bank[PROJECT].owner = controller_id; bank[PROJECT].len = sizeof(State);
  bank[CPROG].key = controller_id; bank[CPROG].owner = loader; bank[CPROG].executable = 1; bank[CPROG].len = 36;
  bank[CPROG].data[0] = 2; memcpy(bank[CPROG].data + 4, &bank[CDATA].key, 32);
  bank[CDATA].owner = loader; bank[CDATA].len = 46; bank[CDATA].data[0] = 3;   // authority option None: sealed
  bank[TOKEN].key = token; bank[TOKEN].executable = 1;
  bank[SPROG].key = settlement_id; bank[SPROG].executable = 1;
  Slice custody[] = {{&bank[PROJECT].key, 32}, {&custody_bump, 1}};
  sol_create_program_address(custody, 2, &controller_id, &bank[CUSTODY].key);
  Slice intake[] = {{"intake", 6}, {&bank[PROJECT].key, 32}, {&intake_bump, 1}};
  sol_create_program_address(intake, 3, &controller_id, &bank[INTAKE_OWNER].key);
  Slice canonical[] = {{&bank[PROJECT].key, 32}, {"settlement", 10}, {&settlement_id, 32}};
  sol_sha256(canonical, 3, &bank[SSTATE].key);
  bank[SSTATE].owner = settlement_id; bank[SSTATE].len = 200;
  Slice vault[] = {{&bank[SSTATE].key, 32}, {&vault_bump, 1}};
  sol_create_program_address(vault, 2, &settlement_id, &bank[VAULT_AUTH].key);
  for (int m = LP; m <= ASSET; m++) { bank[m].owner = token; bank[m].len = 82; bank[m].data[45] = 1; }
  token_account(POSITION, LP, &bank[CUSTODY].key, 0);
  token_account(SUCCESSOR, LP, &bank[CUSTODY].key, 0);
  token_account(SOURCE, LP, &bank[PROJECT].key, principal);
  token_account(FEES, ASSET, &bank[CUSTODY].key, 0);
  token_account(INTAKE, ASSET, &bank[INTAKE_OWNER].key, intake_prefund);
  token_account(VAULT, ASSET, &bank[VAULT_AUTH].key, 0);
  token_account(DEST_A, ASSET, &bank[OWNER_A].key, 0);
  token_account(DEST_B, ASSET, &bank[OWNER_B].key, 0);
  // Spare plain accounts, as any third party can create them for a committed owner.
  token_account(ALT_A, ASSET, &bank[OWNER_A].key, 0);
  token_account(ALT_B, ASSET, &bank[OWNER_B].key, 0);
}

// One top-level instruction. A negative entry encodes a transaction signer (see SIGNER).
// Every account is passed writable: neither program relies on a read-only flag for a
// refusal, and the runtime, not these programs, enforces writable privileges.
static u64 submit(const Key *program, const int *roles, u64 n, u8 *data, u64 len) {
  static Slot saved[COUNT];
  Account a[12];
  memcpy(saved, bank, sizeof bank);
  for (u64 i = 0; i < n; i++) {
    int signer = roles[i] < 0, r = signer ? -roles[i] - 1 : roles[i];
    a[i] = (Account){ .key = &bank[r].key, .lamports = &bank[r].lamports, .len = bank[r].len, .data = bank[r].data,
      .owner = &bank[r].owner, .signer = signer, .writable = 1, .executable = bank[r].executable };
  }
  current_program = program;
  u64 rc = same(program, &controller_id) ? controller_call(a, n, data, len, program)
                                        : settlement_call(a, n, data, len, program);
  refusal_wrote = rc && memcmp(bank, saved, sizeof bank);
  if (rc) memcpy(bank, saved, sizeof bank);                // failed transaction: no effects
  return rc;
}
#define SIGNER(role) (-(role) - 1)

// Admission is two signed controller instructions over the same accounts. Opcode 0 seals the
// launch terms and moves nothing. Opcode 4 then deposits the principal, and only a funded
// launch can be settled.
static const int admission[] = {SIGNER(PROJECT), CPROG, CDATA, CUSTODY, TOKEN, POSITION, FEES, INTAKE, SOURCE, LP, ASSET, INTAKE_OWNER};
static u64 seal_launch(u64 allowance) {
  u8 d[11] = {0, custody_bump, intake_bump};
  memcpy(d + 3, &allowance, 8);
  return submit(&controller_id, admission, 12, d, 11);
}
static u64 fund_launch(void) {
  u8 d[1] = {4};
  return submit(&controller_id, admission, 12, d, 1);
}
static u64 initialize(u64 allowance) {
  u64 rc = seal_launch(allowance);
  return rc ? rc : fund_launch();
}
// Opcode 1, exactly as any account without a signature can send it.
static u64 claim_fees(u64 qty) {
  int roles[] = {PROJECT, CPROG, CDATA, CUSTODY, TOKEN, FEES, INTAKE};
  u8 d[9] = {1};
  memcpy(d + 1, &qty, 8);
  return submit(&controller_id, roles, 7, d, 9);
}
static u64 replace(void) {
  int roles[] = {SIGNER(PROJECT), CPROG, CDATA, CUSTODY, TOKEN, POSITION, SUCCESSOR};
  u8 d[1] = {2};
  return submit(&controller_id, roles, 7, d, 1);
}
// Opcode 3: collect into intake and forward the same units to the sealed vault.
static u64 deposit(u64 qty) {
  int roles[] = {PROJECT, CPROG, CDATA, CUSTODY, TOKEN, FEES, INTAKE, INTAKE_OWNER, SPROG, SSTATE, VAULT, VAULT_AUTH};
  u8 d[10] = {3, intake_bump};
  memcpy(d + 2, &qty, 8);
  return submit(&controller_id, roles, 12, d, 10);
}
static Key journal;
static void leaf(Key *out, int dest, int owner, u64 cursor, u64 qty, const Key *next) {
  u8 proof[48];
  memcpy(proof, &cursor, 8); memcpy(proof + 8, &qty, 8); memcpy(proof + 16, next, 32);
  Slice s[] = {{"bark-f10-localnet-v1", 20}, {&bank[SSTATE].key, 32}, {&journal, 32}, {&bank[dest].key, 32}, {&bank[owner].key, 32}, {proof, 48}};
  sol_sha256(s, 6, out);
}
static u64 seal(const Key *head) {
  int roles[] = {SSTATE, SIGNER(PROJECT), VAULT_AUTH, TOKEN, VAULT, DEST_A, OWNER_A};
  u8 d[66] = {0, vault_bump};
  memcpy(d + 2, &journal, 32); memcpy(d + 34, head, 32);
  return submit(&settlement_id, roles, 7, d, 66);
}
static u64 pay(int dest, int owner, u64 cursor, u64 qty, const Key *next) {
  int roles[] = {SSTATE, PROJECT, VAULT_AUTH, TOKEN, VAULT, dest, owner};
  u8 d[49] = {2};
  memcpy(d + 1, &cursor, 8); memcpy(d + 9, &qty, 8); memcpy(d + 17, next, 32);
  return submit(&settlement_id, roles, 7, d, 49);
}
// Opcode 3 of the settlement program: the head claim with a fallback account. `committed`
// is the destination named in the sealed leaf and `fallback` a plain account of its owner.
static u64 pay_or_redirect(int fallback, int owner, int committed, u64 cursor, u64 qty, const Key *next) {
  int roles[] = {SSTATE, PROJECT, VAULT_AUTH, TOKEN, VAULT, fallback, owner, committed};
  u8 d[49] = {3};
  memcpy(d + 1, &cursor, 8); memcpy(d + 9, &qty, 8); memcpy(d + 17, next, 32);
  return submit(&settlement_id, roles, 8, d, 49);
}
// SPL CloseAccount on an empty token account: the address becomes a system account again.
static void close_account(int role) {
  bank[role].owner = system_id; bank[role].len = 0; memset(bank[role].data, 0, sizeof bank[role].data);
}
// A deposit instruction sent straight to the settlement program by a signing outsider.
static u64 direct_deposit(u64 qty) {
  int roles[] = {SSTATE, PROJECT, VAULT_AUTH, TOKEN, VAULT, INTAKE, SIGNER(OWNER_A)};
  u8 d[9] = {1};
  memcpy(d + 1, &qty, 8);
  return submit(&settlement_id, roles, 7, d, 9);
}
static void balances(const char *name) {
  u64 remaining = word(bank[PROJECT].data + 8), available = word(bank[SSTATE].data + 16), paid = word(bank[SSTATE].data + 24),
      cursor = word(bank[SSTATE].data + 8);
  // A closed account has no token data; report it as holding nothing.
  u64 dest_a = bank[DEST_A].len == 165 ? units(DEST_A) : 0;
  printf("\"%s\":{\"feeReserve\":%lu,\"intake\":%lu,\"vault\":%lu,\"destA\":%lu,\"destB\":%lu,\"altA\":%lu,\"altB\":%lu,"
         "\"position\":%lu,\"successor\":%lu,\"remaining\":%lu,\"available\":%lu,\"paid\":%lu,\"cursor\":%lu}",
         name, units(FEES), units(INTAKE), units(VAULT), dest_a, units(DEST_B), units(ALT_A), units(ALT_B),
         units(POSITION), units(SUCCESSOR), remaining, available, paid, cursor);
}
#define STEP(name, call) printf("\"%s\":%lu,", name, (unsigned long)(call))

int main(int argc, char **argv) {
  const char *scenario = argc > 1 ? argv[1] : "";
  Key zero = {{0}}, head, next;
  label(&journal, "journal");
  printf("{\"scenario\":\"%s\",\"hostModel\":true,", scenario);
  if (!strcmp(scenario, "recorded-trace")) {
    // Replays docs/frontier/F10-SETTLEMENT.localnet.json (one 6-unit creator claim on a 10-unit lot).
    setup(100, 0);
    leaf(&head, DEST_A, OWNER_A, 0, 6, &zero);
    STEP("depositBeforeSeal", deposit(3));
    STEP("sealLaunch", seal_launch(10));
    STEP("depositUnfunded", deposit(3));
    STEP("admit", fund_launch()); credit(FEES, 10);
    STEP("depositUnsealed", deposit(3));
    STEP("seal", seal(&head));
    STEP("doubleSeal", seal(&head));
    STEP("nonControllerDeposit", direct_deposit(3));
    STEP("depositThree", deposit(3));
    STEP("overdraw", pay(DEST_A, OWNER_A, 0, 6, &zero));
    STEP("depositSeven", deposit(7));
    STEP("alteredClaim", pay(DEST_A, OWNER_A, 0, 5, &zero));
    STEP("payCreator", pay(DEST_A, OWNER_A, 0, 6, &zero));
    STEP("claimReplay", pay(DEST_A, OWNER_A, 0, 6, &zero));
  } else if (!strcmp(scenario, "strand-all")) {
    // After the seal, an account with no signature sends opcode 1 for the whole allowance.
    setup(100, 0);
    leaf(&head, DEST_A, OWNER_A, 0, 6, &zero);
    STEP("admit", initialize(10)); credit(FEES, 10);
    STEP("seal", seal(&head));
    STEP("outsiderClaimFees", claim_fees(10));
    STEP("depositOne", deposit(1));
    STEP("depositTen", deposit(10));
    STEP("depositNine", deposit(9));
    STEP("payCreator", pay(DEST_A, OWNER_A, 0, 6, &zero));
  } else if (!strcmp(scenario, "strand-one")) {
    // Two sealed claims (6 then 4) on the 10-unit lot. One stranded unit leaves the second short.
    setup(100, 0);
    leaf(&next, DEST_B, OWNER_B, 1, 4, &zero);
    leaf(&head, DEST_A, OWNER_A, 0, 6, &next);
    STEP("admit", initialize(10)); credit(FEES, 10);
    STEP("seal", seal(&head));
    STEP("outsiderClaimFees", claim_fees(1));
    STEP("depositTen", deposit(10));
    STEP("depositNine", deposit(9));
    STEP("payA", pay(DEST_A, OWNER_A, 0, 6, &next));
    STEP("payB", pay(DEST_B, OWNER_B, 1, 4, &zero));
  } else if (!strcmp(scenario, "chain-control") || !strcmp(scenario, "chain-blocked")) {
    // Two sealed claims of 3 units, fully funded. In chain-blocked the first beneficiary
    // approves a delegate on its own destination account before anyone cranks the chain.
    setup(100, 0);
    leaf(&next, DEST_B, OWNER_B, 1, 3, &zero);
    leaf(&head, DEST_A, OWNER_A, 0, 3, &next);
    STEP("admit", initialize(10)); credit(FEES, 10);
    STEP("seal", seal(&head));
    STEP("depositSix", deposit(6));
    if (!strcmp(scenario, "chain-blocked")) bank[DEST_A].data[72] = 1;   // SPL Approve: delegate COption = Some
    STEP("payA", pay(DEST_A, OWNER_A, 0, 3, &next));
    STEP("payB", pay(DEST_B, OWNER_B, 1, 3, &zero));
    STEP("payBSkippingA", pay(DEST_B, OWNER_B, 0, 3, &zero));
  } else if (!strcmp(scenario, "chain-closed") || !strcmp(scenario, "chain-reassigned")) {
    // Same chain and funding. The first beneficiary closes its committed destination, or
    // hands the token account to another owner, so the committed account can never be paid.
    setup(100, 0);
    leaf(&next, DEST_B, OWNER_B, 1, 3, &zero);
    leaf(&head, DEST_A, OWNER_A, 0, 3, &next);
    STEP("admit", initialize(10)); credit(FEES, 10);
    STEP("seal", seal(&head));
    STEP("depositSix", deposit(6));
    if (!strcmp(scenario, "chain-closed")) close_account(DEST_A);
    else memcpy(bank[DEST_A].data + 32, &bank[OWNER_B].key, 32);          // SPL SetAuthority(AccountOwner)
    STEP("payA", pay(DEST_A, OWNER_A, 0, 3, &next));
    STEP("payBBlocked", pay(DEST_B, OWNER_B, 1, 3, &zero));
    STEP("redirectToOtherOwner", pay_or_redirect(ALT_B, OWNER_A, DEST_A, 0, 3, &next));
    STEP("redirectWrongCommitted", pay_or_redirect(ALT_A, OWNER_A, DEST_B, 0, 3, &next));
    STEP("redirectAlteredAmount", pay_or_redirect(ALT_A, OWNER_A, DEST_A, 0, 2, &next));
    bank[ALT_A].data[72] = 1;                                             // fallback carries a delegate
    STEP("redirectDelegatedFallback", pay_or_redirect(ALT_A, OWNER_A, DEST_A, 0, 3, &next));
    bank[ALT_A].data[72] = 0;
    STEP("redirectA", pay_or_redirect(ALT_A, OWNER_A, DEST_A, 0, 3, &next));
    STEP("redirectReplay", pay_or_redirect(ALT_A, OWNER_A, DEST_A, 0, 3, &next));
    STEP("payB", pay(DEST_B, OWNER_B, 1, 3, &zero));
  } else if (!strcmp(scenario, "redirect-direct")) {
    // The committed destination can still receive: opcode 3 pays it, never the fallback.
    setup(100, 0);
    leaf(&next, DEST_B, OWNER_B, 1, 3, &zero);
    leaf(&head, DEST_A, OWNER_A, 0, 3, &next);
    STEP("admit", initialize(10)); credit(FEES, 10);
    STEP("seal", seal(&head));
    STEP("depositSix", deposit(6));
    STEP("alteredAmount", pay_or_redirect(ALT_A, OWNER_A, DEST_A, 0, 7, &next));
    STEP("redirectA", pay_or_redirect(ALT_A, OWNER_A, DEST_A, 0, 3, &next));
    STEP("redirectB", pay_or_redirect(ALT_B, OWNER_B, DEST_B, 1, 3, &zero));
    STEP("redirectPastEnd", pay_or_redirect(ALT_B, OWNER_B, DEST_B, 2, 3, &zero));
  } else if (!strcmp(scenario, "prefunded-intake")) {
    setup(100, 5);
    STEP("admit", initialize(10));
  } else if (!strcmp(scenario, "surplus")) {
    // Unsolicited credits after admission: one LP unit to the position vault, one fee unit to the reserve.
    setup(100, 0);
    STEP("admit", initialize(10)); credit(FEES, 15);
    credit(POSITION, units(POSITION) + 1); credit(FEES, units(FEES) + 1);
    STEP("claimThree", claim_fees(3));
    STEP("replace", replace());
  } else {
    printf("\"error\":\"unknown scenario\"}\n");
    return 2;
  }
  balances("bank");
  printf("}\n");
  return 0;
}
