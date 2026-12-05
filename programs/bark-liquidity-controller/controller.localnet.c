// MIT. Synthetic localnet controller. Legacy loader input ABI, no linked SDK.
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

typedef struct {
    u64 initialized, remaining, floor;
    Key position, principal_mint, fees, fee_mint, intake, intake_owner;
    u8 bump, synthetic, profile_test, cluster_localnet;
} State;
static int same(const void *left, const void *right) {
    const u8 *a = left, *b = right;
    for (int i = 0; i < 32; ++i) if (a[i] != b[i]) return 0;
    return 1;
}
static u64 word(const void *p) { u64 n; __builtin_memcpy(&n, p, 8); return n; }
static u32 tag(const void *p) { u32 n; __builtin_memcpy(&n, p, 4); return n; }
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
// Common accounts: state, executable, ProgramData, custody authority, SPL Token.
// All instruction accounts are distinct. A state signer consents to the initial
// synthetic fee lot and can later move the position only between equivalent vaults.
static u64 process(Account *a, u64 n, u8 *d, u64 len, const Key *id) {
    if (!same(a[0].owner,id) || !a[0].writable || a[0].len != sizeof(State)
        || !same(a[1].key,id) || !a[1].executable || !same(a[1].owner,&loader)
        || a[1].len != 36 || tag(a[1].data) != 2 || !same(a[1].data+4,a[2].key)
        || !same(a[2].owner,&loader) || a[2].len <= 45 || tag(a[2].data) != 3
        || a[2].data[12] != 0 || !same(a[4].key,&token) || !a[4].executable) return 4;
    State *s = (State *)a[0].data;
    if (d[0] == 0 ? (len != 11 || n != 12 || s->initialized || !a[0].signer)
                  : (s->initialized != 1 || s->synthetic != 1 || s->profile_test != 1 || s->cluster_localnet != 1)) return 5;
    u8 bump = d[0] == 0 ? d[1] : s->bump;
    Slice seeds[] = {{a[0].key,32},{&bump,1}};
    Key authority;
    if (sol_create_program_address(seeds,2,id,&authority) || !same(&authority,a[3].key)) return 6;
    if (d[0] == 0) { // initialize: the state signer funds admission
        // position, fee reserve, intake, source, principal mint, fee mint, intake owner
        if (!fixed_mint(&a[9]) || !fixed_mint(&a[10])
            || !plain(&a[5],a[9].key,&authority) || word(a[5].data+64)
            || !plain(&a[6],a[10].key,&authority) || word(a[6].data+64)
            || !plain(&a[7],a[10].key,a[11].key) || !plain(&a[8],a[9].key,a[0].key)) return 7;
        Slice intake_seeds[] = {{"intake",6},{a[0].key,32},{d+2,1}};
        Key intake_owner;
        if (sol_create_program_address(intake_seeds,3,id,&intake_owner) || !same(&intake_owner,a[11].key)) return 7;
        u64 floor = word(a[8].data+64);
        if (!floor) return 7;
        s->initialized=1; s->remaining=word(d+3); s->floor=floor; s->bump=bump;
        s->synthetic=1; s->profile_test=1; s->cluster_localnet=1;
        s->position=*a[5].key; s->principal_mint=*a[9].key; s->fees=*a[6].key;
        s->fee_mint=*a[10].key; s->intake=*a[7].key; s->intake_owner=intake_owner;
        return transfer(a,n,8,5,0,floor,0);
    }
    if (d[0] == 1 && n == 7 && len == 9) { // claim_fees
        u64 qty = word(d+1);
        if (!qty || qty > s->remaining || !same(a[5].key,&s->fees) || !same(a[6].key,&s->intake)
            || !plain(&a[5],&s->fee_mint,&authority) || !plain(&a[6],&s->fee_mint,&s->intake_owner)) return 8;
        s->remaining -= qty;
        return transfer(a,n,5,6,3,qty,seeds);
    }
    if (d[0] == 2 && n == 7 && len == 1 && a[0].signer) { // replace_successor
        if (!same(a[5].key,&s->position) || !plain(&a[5],&s->principal_mint,&authority)
            || !plain(&a[6],&s->principal_mint,&authority) || word(a[6].data+64)) return 9;
        u64 qty = word(a[5].data+64);
        if (qty < s->floor) return 9;
        s->position=*a[6].key;
        return transfer(a,n,5,6,3,qty,seeds);
    }
    return 10;
}

u64 entrypoint(u8 *p) {
    Account a[12];
    u64 n = word(p);
    if (n < 7 || n > 12) return 1;
    p += 8;
    for (int i = 0; i < n; ++i) {
        if (*p != 255) return 2;
        a[i].signer = p[1]; a[i].writable = p[2]; a[i].executable = p[3];
        a[i].key = (Key *)(p+8); a[i].owner = (Key *)(p+40);
        a[i].lamports = (u64 *)(p+72); a[i].len = word(p+80); a[i].data = p+88;
        p = (u8 *)(((u64)(a[i].data + a[i].len + 10240) + 7) & ~7UL);
        a[i].rent_epoch = word(p); p += 8;
    }
    u64 len = word(p);
    u8 *d = p+8;
    if (len < 1 || len > 11) return 3;
    return process(a,n,d,len,(const Key *)(d+len));
}
