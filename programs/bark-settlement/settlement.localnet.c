// MIT. Synthetic Option 3 localnet fixture only.
#include "../bark-liquidity-controller/token.localnet.h"
static const Key controller_program = {{255,237,227,142,9,23,4,223,28,100,104,42,104,243,166,223,137,155,78,40,219,140,254,114,155,33,18,253,16,44,78,78}};
extern u64 sol_sha256(const Slice *, u64, Key *);
typedef struct {
    u64 sealed, cursor, available, paid;
    Key project, vault, mint, journal, head;
    u8 bump, synthetic, localnet;
} Settlement;

// Canonical state = createWithSeed(controller project, "settlement", this program).
// Seal binds the F5 snapshot and ordered claim commitment exactly once.
static u64 process(Account *a, u8 *d, u64 len, const Key *id) {
    if (!same(a[0].owner,id) || a[0].len != sizeof(Settlement) || !a[0].writable
        || !same(a[1].owner,&controller_program) || a[1].len != sizeof(State)
        || !same(a[3].key,&token) || !a[3].executable) return 4;
    State *project = (State *)a[1].data;
    if (project->initialized != 1 || project->synthetic != 1 || project->profile_test != 1
        || project->cluster_localnet != 1) return 4;
    Settlement *s = (Settlement *)a[0].data;
    Key derived;
    Slice canonical[] = {{a[1].key,32},{"settlement",10},{id,32}};
    if (sol_sha256(canonical,3,&derived) || !same(&derived,a[0].key)) return 5;
    u8 bump = d[0] == 0 && len == 66 ? d[1] : s->bump;
    Slice seeds[] = {{a[0].key,32},{&bump,1}};
    if (sol_create_program_address(seeds,2,id,&derived) || !same(&derived,a[2].key)
        || !plain(&a[4],&project->fee_mint,&derived)) return 5;
    if (d[0] == 0 && len == 66) {
        if (s->sealed || !a[1].signer || word(a[4].data+64)) return 6;
        s->sealed = 1; s->synthetic = 1; s->localnet = 1; s->bump = bump;
        s->project = *a[1].key; s->vault = *a[4].key; s->mint = project->fee_mint;
        __builtin_memcpy(&s->journal,d+2,32);
        __builtin_memcpy(&s->head,d+34,32);
        return 0;
    }
    if (s->sealed != 1 || !same(&s->project,a[1].key) || !same(&s->vault,a[4].key)
        || !same(&s->mint,&project->fee_mint)) return 7;
    if (d[0] == 1 && len == 9) {
        u64 qty = word(d+1);
        if (!a[6].signer || !same(a[6].key,&project->intake_owner)
            || !same(a[5].key,&project->intake) || !plain(&a[5],&s->mint,a[6].key)) return 8;
        if (!qty || qty > ~0UL - s->available) return 9;
        s->available += qty;
        return transfer(a,7,5,4,6,qty,0);
    }
    if (d[0] == 2 && len == 49) {
        u64 cursor = word(d+1), qty = word(d+9);
        if (cursor != s->cursor || cursor == ~0UL || !qty || !plain(&a[5],&s->mint,a[6].key)) return 10;
        Slice leaf[] = {{"bark-f10-localnet-v1",sizeof("bark-f10-localnet-v1")-1},{a[0].key,32},{&s->journal,32},
            {a[5].key,32},{a[6].key,32},{d+1,48}};
        if (sol_sha256(leaf,6,&derived) || !same(&derived,&s->head)) return 11;
        if (qty > s->available || qty > word(a[4].data+64) || qty > ~0UL - s->paid) return 12;
        s->available -= qty; s->paid += qty; s->cursor++;
        __builtin_memcpy(&s->head,d+17,32);
        return transfer(a,7,4,5,2,qty,seeds);
    }
    return 13;
}

u64 entrypoint(u8 *p) {
    Account a[7];
    u64 n = word(p);
    if (n != 7) return 1;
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
    if (len < 1 || len > 66) return 3;
    return process(a,d,len,(const Key *)(d+len));
}
