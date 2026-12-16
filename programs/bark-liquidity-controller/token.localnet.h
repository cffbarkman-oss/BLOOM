// MIT. Shared localnet loader ABI and legacy SPL checks.
typedef unsigned char u8;
typedef unsigned int u32;
typedef unsigned long u64;
typedef struct { u8 bytes[32]; } Key;
typedef struct {
    const Key *key;
    u64 *lamports;
    u64 len;
    u8 *data;
    const Key *owner;
    u64 rent_epoch;
    u8 signer, writable, executable;
} Account;
typedef struct { const Key *key; u8 writable, signer; } Meta;
typedef struct { const Key *program; Meta *accounts; u64 count; u8 *data; u64 len; } Instruction;
typedef struct { const void *ptr; u64 len; } Slice;
extern u64 sol_invoke_signed_c(const Instruction *, Account *, u64, const Slice *, u64);
extern u64 sol_create_program_address(const Slice *, u64, const Key *, Key *);

static const Key token = {{6,221,246,225,215,101,161,147,217,203,225,70,206,235,121,172,28,180,133,237,95,91,55,145,58,140,245,133,126,255,0,169}};
static const Key loader = {{2,168,246,145,78,136,161,176,226,16,21,62,247,99,174,43,0,194,185,61,22,193,36,210,192,83,122,16,4,128,0,0}};

// The controller owns this 288-byte layout. Settlement reads only a funded project
// (initialized 1; sealed 2 and cancelled 3 are refused) at the fixed localnet controller
// address and never writes these fields.
typedef struct {
    u64 initialized, remaining, floor;
    Key position, principal_mint, fees, fee_mint, intake, intake_owner;
    u8 bump, synthetic, profile_test, cluster_localnet;
    Key source;
    u8 refreshed;
    u64 timed_units, cliff_seconds, migration_time, fee_cap;
} State;
_Static_assert(sizeof(State) == 288, "controller ABI");
static int same(const void *left, const void *right) {
    const u8 *a = left, *b = right;
    for (int i = 0; i < 32; ++i) if (a[i] != b[i]) return 0;
    return 1;
}
static u64 word(const void *p) { u64 n; __builtin_memcpy(&n, p, 8); return n; }
static u32 tag(const void *p) { u32 n; __builtin_memcpy(&n, p, 4); return n; }
// Fee-mint limit (CLAUDE-programs-008), documented under owner decision Q11 (a) of 7 Dec 2026,
// confirmed by F11 on 8 Dec 2026; the zero-fee work does not change it. `plain` refuses any
// token account whose is_native option is set, and every wrapped-SOL account has it set.
// `fixed_mint` refuses a mint with a mint or freeze authority, and USDC has both. So neither
// assumed quote asset (ASSUME-Q01-QUOTE-ASSET: wrapped SOL on devnet, USDC in tests) can be
// the fee mint: admission returns 7. That fails closed, and no unit can move. Admitting either
// asset needs the fee-asset policy first, decided with the venue-exact qualification (owner
// decision 1 of 6 Dec 2026), including what a freeze authority on the fee mint means for
// earned claims. It also needs new account checks, which change this sealed binary's ABI
// and reopen its review.
static int plain(const Account *a, const Key *mint, const Key *owner) {
    return same(a->owner, &token) && a->len == 165 && same(a->data, mint)
        && same(a->data + 32, owner) && a->data[108] == 1
        && !tag(a->data + 72) && !tag(a->data + 109) && !tag(a->data + 129);
}
static int fixed_mint(const Account *a) {
    return same(a->owner, &token) && a->len == 82 && a->data[45] == 1
        && !tag(a->data) && !tag(a->data + 46);
}
static u64 transfer(Account *a, u64 n, int from, int to, int signer, u64 amount, Slice *seeds) {
    u8 data[9] = {3}; // Legacy SPL Transfer
    __builtin_memcpy(data + 1, &amount, 8);
    Meta accounts[] = {{a[from].key,1,0},{a[to].key,1,0},{a[signer].key,0,1}};
    Instruction ix = {&token, accounts, 3, data, sizeof(data)};
    Slice group = {seeds, 2};
    return sol_invoke_signed_c(&ix, a, n, &group, seeds ? 1 : 0);
}
