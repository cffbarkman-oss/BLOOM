// MIT. Synthetic localnet controller. Legacy loader input ABI, no linked SDK.
#include "token.localnet.h"
#ifdef BARK_SETTLEMENT_FIXTURE
static const Key settlement_program = {{44,67,178,107,8,113,239,112,35,46,249,165,23,112,63,246,242,24,236,139,103,186,212,187,17,170,200,215,171,27,200,150}};
#endif
// Common accounts: state, executable, ProgramData, custody authority, SPL Token.
// All instruction accounts are distinct. A state signer consents to the initial
// synthetic fee lot and can later move the position only between equivalent vaults.
// Before the deposit the same signer can cancel the sealed launch; no unit moves then.
extern u64 sol_get_clock_sysvar(void *);
extern u64 sol_try_find_program_address(const Slice *, u64, const Key *, Key *, u8 *);
enum { FUNDED = 1, SEALED = 2, CANCELLED = 3 };
static u64 timed_units(u64 principal) {
    return (principal / 100) * 11 + ((principal % 100) * 11) / 100;
}
static u64 clock_seconds(void) {
    u64 clock[5];
    if (sol_get_clock_sysvar(clock) || clock[4] >> 63) return 0;
    return clock[4];
}
static u64 process(Account *a, u64 n, u8 *d, u64 len, const Key *id) {
    if (!same(a[0].owner,id) || !a[0].writable || a[0].len != sizeof(State)
        || !same(a[1].key,id) || !a[1].executable || !same(a[1].owner,&loader)
        || a[1].len != 36 || tag(a[1].data) != 2 || !same(a[1].data+4,a[2].key)
        || !same(a[2].owner,&loader) || a[2].len <= 45 || tag(a[2].data) != 3
        || a[2].data[12] != 0 || !same(a[4].key,&token) || !a[4].executable) return 4;
    State *s = (State *)a[0].data;
    int sealing = d[0] == 0, depositing = d[0] == 4, cancelling = d[0] == 6;
    if (sealing) {
        if (len != 11 || n != 12 || s->initialized || !a[0].signer) return 5;
    } else {
        if (s->initialized != (depositing || cancelling ? SEALED : FUNDED) || s->synthetic != 1
            || s->profile_test != 1 || s->cluster_localnet != 1) return 5;
        if (depositing && (len != 1 || n != 12 || !a[0].signer)) return 5;
        if (cancelling && (len != 1 || n != 7 || !a[0].signer)) return 5;
    }
    u8 bump = d[0] == 0 ? d[1] : s->bump;
    Slice seeds[] = {{a[0].key,32},{&bump,1}};
    Key authority;
    if (sealing) {
        u8 canonical;
        if (sol_try_find_program_address(seeds,1,id,&authority,&canonical) || bump != canonical) return 6;
    } else if (sol_create_program_address(seeds,2,id,&authority)) return 6;
    if (!same(&authority,a[3].key)) return 6;
    if (cancelling) { // Creator-signed exit while sealed and unfunded (owner pick O3).
        // sealed position vault, sealed fee reserve. Both are named, never read or debited:
        // the cancel makes no CPI and checks no balance, so no unit that anyone sends or
        // withholds can make it refuse, and nothing leaves custody. Units already in the two
        // vaults stay there. The source stays under the state signer's own SPL authority.
        if (!same(a[5].key,&s->position) || !same(a[6].key,&s->fees)) return 14;
        s->initialized=CANCELLED; // Terminal: seal, deposit and every funded opcode refuse with 5.
        return 0;
    }
    if (sealing || depositing) { // Verify the fixture authority graph again at first funding.
        // position, fee reserve, intake, source, principal mint, fee mint, intake owner.
        // The seal admits only an empty position, fee reserve and intake (programs-007: a
        // unit already in the intake would otherwise read as a collected fee). Until the deposit only
        // a credit can change them: they stay plain, their mints have no mint or freeze
        // authority, and their owners sign only funded opcodes, which refuse a sealed launch
        // with 5. A unit found there at the deposit is therefore an unsolicited credit, never
        // principal and never an earned fee, so the deposit reads none of their balances and
        // no stray unit can block it (rev12-w-004, rev12d-w-003).
        if (!fixed_mint(&a[9]) || !fixed_mint(&a[10])
            || !plain(&a[5],a[9].key,&authority) || !plain(&a[6],a[10].key,&authority)
            || !plain(&a[7],a[10].key,a[11].key) || !plain(&a[8],a[9].key,a[0].key)
            || (sealing && (word(a[5].data+64) || word(a[6].data+64) || word(a[7].data+64)))) return 7;
        u64 floor = word(a[8].data+64);
        if (!floor) return 7;
        if (depositing) {
            // The source must still hold the sealed floor. Exactly that floor moves, and a
            // unit beside it stays in the source under the state signer's own authority.
            if (!same(a[5].key,&s->position) || !same(a[6].key,&s->fees)
                || !same(a[7].key,&s->intake) || !same(a[8].key,&s->source)
                || !same(a[9].key,&s->principal_mint) || !same(a[10].key,&s->fee_mint)
                || !same(a[11].key,&s->intake_owner) || floor < s->floor) return 7;
            u64 now = clock_seconds();
            if (!now) return 7;
            u64 err = transfer(a,n,8,5,0,s->floor,0);
            if (err) return err;
            s->migration_time=now; s->initialized=FUNDED;
            return 0;
        }
        Slice intake_seeds[] = {{"intake",6},{a[0].key,32},{d+2,1}};
        Key intake_owner;
        u8 canonical;
        if (sol_try_find_program_address(intake_seeds,2,id,&intake_owner,&canonical)
            || canonical != d[2] || !same(&intake_owner,a[11].key)) return 7;
        s->source=*a[8].key; s->timed_units=timed_units(floor); s->cliff_seconds=90000;
        s->fee_cap=word(d+3); s->remaining=s->fee_cap; s->floor=floor;
        s->migration_time=0; s->refreshed=0; s->initialized=SEALED; s->bump=bump;
        s->synthetic=1; s->profile_test=1; s->cluster_localnet=1;
        s->position=*a[5].key; s->principal_mint=*a[9].key; s->fees=*a[6].key;
        s->fee_mint=*a[10].key; s->intake=*a[7].key; s->intake_owner=intake_owner;
        return 0;
    }
    if (d[0] == 5 && n == 7 && len == 1) { // Mature into controller-only custody.
        if (s->refreshed || !same(a[5].key,&s->position) || !same(a[6].key,&s->principal_mint)
            || !plain(&a[5],&s->principal_mint,&authority) || word(a[5].data+64) < s->floor) return 13;
        u64 now = clock_seconds();
        if (now < s->migration_time || now - s->migration_time < s->cliff_seconds) return 13;
        s->refreshed=1;
        return 0;
    }
#ifndef BARK_SETTLEMENT_FIXTURE
    // The paired settlement build omits this unsigned opcode. Units it left in intake could
    // never be forwarded, so there the allowance is spent only by collect-and-forward below.
    if (d[0] == 1 && n == 7 && len == 9) { // claim_fees
        u64 qty = word(d+1);
        if (!qty || qty > s->remaining || !same(a[5].key,&s->fees) || !same(a[6].key,&s->intake)
            || !plain(&a[5],&s->fee_mint,&authority) || !plain(&a[6],&s->fee_mint,&s->intake_owner)) return 8;
        u64 err = transfer(a,n,5,6,3,qty,seeds);
        if (!err) s->remaining -= qty;
        return err;
    }
#endif
    if (d[0] == 2 && n == 7 && len == 1 && a[0].signer) { // replace_successor
        if (!same(a[5].key,&s->position) || !plain(&a[5],&s->principal_mint,&authority)
            || !plain(&a[6],&s->principal_mint,&authority) || word(a[6].data+64)) return 9;
        u64 qty = word(a[5].data+64);
        if (qty < s->floor) return 9;
        u64 err = transfer(a,n,5,6,3,qty,seeds);
        if (!err) s->position=*a[6].key;
        return err;
    }
#ifdef BARK_SETTLEMENT_FIXTURE
    // Collect into the original sealed intake before forwarding those same units.
    if (d[0] == 3 && n == 12 && len == 10) {
        u64 qty = word(d+2);
        Slice intake[] = {{"intake",6},{a[0].key,32},{d+1,1}};
        Key derived;
        if (!qty || qty > s->remaining || !same(a[5].key,&s->fees)
            || !plain(&a[5],&s->fee_mint,&authority) || !same(a[6].key,&s->intake)
            || !plain(&a[6],&s->fee_mint,&s->intake_owner)
            || sol_create_program_address(intake,3,id,&derived)
            || !same(a[7].key,&derived) || !same(&derived,&s->intake_owner)
            || !same(a[8].key,&settlement_program) || !a[8].executable) return 11;
        if (transfer(a,n,5,6,3,qty,seeds)) return 12;
        // state, project, vault authority, token, vault, intake, intake PDA
        Meta metas[] = {{a[9].key,1,0},{a[0].key,0,0},{a[11].key,0,0},
            {a[4].key,0,0},{a[10].key,1,0},{a[6].key,1,0},{a[7].key,0,1}};
        u8 data[9] = {1};
        __builtin_memcpy(data+1,&qty,8);
        Instruction ix = {&settlement_program,metas,7,data,sizeof(data)};
        Slice group = {intake,3};
        u64 err = sol_invoke_signed_c(&ix,a,n,&group,1);
        if (!err) s->remaining -= qty;
        return err;
    }
#endif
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
