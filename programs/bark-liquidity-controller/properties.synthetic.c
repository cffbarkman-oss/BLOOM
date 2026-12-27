// MIT. Host-only instruction sequence tests. The loader, PDA and SPL calls
// here are test doubles. controller.localnet.mjs exercises the real syscalls.
#include <assert.h>
#include <stddef.h>
#include <stdio.h>
#include <string.h>
#include "controller.localnet.c"

enum { STATE, PROGRAM, DATA, AUTH, TOKEN, POSITION, FEES, INTAKE, SOURCE,
       LP, ASSET, RECEIVER, SUCCESSOR, OTHER,
       FEES2, INTAKE2, SOURCE2, LP2, ASSET2, RECEIVER2, COUNT };
static Key keys[COUNT];
static u8 buffers[COUNT][256];
static Account bank[COUNT];
static State state;
static u64 clock_now=1700000000;
u64 sol_get_clock_sysvar(void *p) {
    ((u64 *)p)[4]=clock_now;
    return 0;
}
static u32 rng;
static u32 next(void) { rng = rng * 1664525u + 1013904223u; return rng; }
static void amount(int role,u64 value) { memcpy(buffers[role]+64,&value,8); }
static u64 balance(int role) { return word(buffers[role]+64); }
static void account(int role,int mint,int owner,u64 value) {
    bank[role].owner=&token; bank[role].len=165;
    memcpy(buffers[role],&keys[mint],32);
    memcpy(buffers[role]+32,&keys[owner],32);
    buffers[role][108]=1; amount(role,value);
}
u64 sol_create_program_address(const Slice *seeds,u64 n,const Key *id,Key *out) {
    assert(same(id,&keys[PROGRAM]) && (n==2 || n==3));
    assert(same(seeds[n-2].ptr,&keys[STATE]));
    *out=keys[n==2?AUTH:RECEIVER]; return 0;
}
u64 sol_try_find_program_address(const Slice *seeds,u64 n,const Key *id,Key *out,u8 *bump) {
    *bump=0;
    return sol_create_program_address(seeds,n+1,id,out);
}
static u64 cpi_calls;
u64 sol_invoke_signed_c(const Instruction *ix,Account *accounts,u64 n,const Slice *groups,u64 group_count) {
    cpi_calls++;
    assert(same(ix->program,&token) && ix->count==3 && ix->len==9 && ix->data[0]==3);
    Account *resolved[3]={0};
    for(int j=0;j<3;j++)
        for(int i=0;i<n;i++) if(same(ix->accounts[j].key,accounts[i].key)) resolved[j]=&accounts[i];
    Account *src=resolved[0], *dest=resolved[1], *signer=resolved[2];
    assert(src && dest && signer && ix->accounts[2].signer);
    assert(same(src->data+32,signer->key) && same(src->data,dest->data));
    assert(group_count ? (groups->len==2 && same(signer->key,&keys[AUTH])) : signer->signer);
    u64 qty=word(ix->data+1), from=word(src->data+64), to=word(dest->data+64);
    if(from<qty || ~to<qty) return 11;
    from-=qty; to+=qty;
    memcpy(src->data+64,&from,8); memcpy(dest->data+64,&to,8); return 0;
}
static void setup(u64 principal) {
    memset(&state,0,sizeof(state)); memset(buffers,0,sizeof(buffers));
    for(int i=0;i<COUNT;i++) {
        keys[i].bytes[0]=i+1;
        bank[i]=(Account){.key=&keys[i],.owner=&keys[OTHER],.data=buffers[i]};
    }
    bank[STATE].data=(u8 *)&state; bank[STATE].len=sizeof(state);
    bank[STATE].signer=bank[STATE].writable=1; bank[STATE].owner=&keys[PROGRAM];
    bank[PROGRAM].owner=bank[DATA].owner=&loader; bank[PROGRAM].executable=1;
    bank[PROGRAM].len=36; buffers[PROGRAM][0]=2; memcpy(buffers[PROGRAM]+4,&keys[DATA],32);
    bank[DATA].len=46; buffers[DATA][0]=3; bank[TOKEN].key=&token; bank[TOKEN].executable=1;
    bank[LP].owner=bank[ASSET].owner=&token; bank[LP].len=bank[ASSET].len=82;
    buffers[LP][45]=buffers[ASSET][45]=1;
    account(POSITION,LP,AUTH,0); account(SUCCESSOR,LP,AUTH,0);
    account(SOURCE,LP,STATE,principal); account(FEES,ASSET,AUTH,0); account(INTAKE,ASSET,RECEIVER,0);
}
// Units a third party sends between the seal and the deposit (rev12-w-004): half the time
// none, otherwise 1 to 13 units or a large amount of up to 2^44 units.
static u64 stray(void) {
    u32 kind=next()>>30;
    return kind<2 ? 0 : kind==2 ? 1+next()%13 : (u64)next()<<12;
}
static void trace(void) {
    u64 principal=1+(next()%10000), accrued=next()%33, paid=0;
    setup(principal);
    u8 init[11]={0}; memcpy(init+3,&accrued,8);
    assert(process(bank,12,init,11,&keys[PROGRAM])==0);
    assert(balance(SOURCE)==principal && balance(POSITION)==0); // seal precedes deposit
    // Stray units in the sealed position vault, fee reserve and intake, and units beside the floor
    // in the source. The deposit still funds the launch, moves exactly the sealed floor and
    // writes only the phase and the migration time; every stray unit stays where it landed.
    const u64 dust[4]={stray(),stray(),stray(),stray()};
    amount(POSITION,dust[0]); amount(FEES,dust[1]); amount(INTAKE,dust[2]); amount(SOURCE,principal+dust[3]);
    State funded=state;
    funded.initialized=FUNDED; funded.migration_time=clock_now;
    u8 deposit[]={4};
    assert(process(bank,12,deposit,1,&keys[PROGRAM])==0);
    assert(!memcmp(&funded,&state,sizeof state));
    assert(balance(POSITION)==principal+dust[0] && balance(SOURCE)==dust[3]);
    assert(balance(FEES)==dust[1] && balance(INTAKE)==dust[2]);
    amount(FEES,dust[1]+accrued+1); // known fixture lot plus an unsolicited unit
    int current=POSITION;
    for(int i=0;i<24;i++) {
        u32 choice=next()>>28;
        u64 qty=next()%12;
        int other=current==POSITION?SUCCESSOR:POSITION;
        Account a[7]; memcpy(a,bank,sizeof(a));
        u8 d[9]={0}; u64 len=1;
        int accept=0;
        if(choice<8) {
            d[0]=1; len=9; memcpy(d+1,&qty,8);
            a[5]=bank[choice==6?current:FEES]; a[6]=bank[choice==7?SOURCE:INTAKE];
            accept=choice<6 && qty && qty<=accrued-paid;
            if(accept) paid+=qty;
        } else if(choice<15) {
            d[0]=2; a[5]=bank[current]; a[6]=bank[choice==13?SOURCE:other];
            a[0].signer=choice!=14;
            accept=choice<13;
            if(accept) current=other;
        } else if(qty&1) {
            d[0]=6; a[5]=bank[current]; a[6]=bank[FEES]; // signed cancel of a funded launch
        } else d[0]=255;
        assert((process(a,7,d,len,&keys[PROGRAM])==0)==accept);
        assert(state.initialized==FUNDED);
        // The position's stray units move with it. Claims stay within the sealed allowance
        // whatever the fee reserve holds, so it always keeps its stray units on top of the
        // unclaimed lot, and the intake holds its stray units plus exactly the claims.
        assert(balance(current)==principal+dust[0] && balance(current==POSITION?SUCCESSOR:POSITION)==0);
        assert(balance(SOURCE)==dust[3]);
        assert(same(&state.position,&keys[current]) && state.floor==principal);
        assert(state.fee_cap==accrued);
        assert(balance(FEES)==dust[1]+accrued+1-paid && balance(INTAKE)==dust[2]+paid && state.remaining==accrued-paid);
        assert(same(&state.intake,&keys[INTAKE]) && same(&state.intake_owner,&keys[RECEIVER]));
    }
}
// Every denied processor call must preserve all account data, including the
// malformed input itself. The committed localnet snapshots also cover real CPIs.
static void refused(Account *a,u64 n,u8 *data,u64 len,u64 expected) {
    State before=state;
    u8 saved[sizeof buffers];
    memcpy(saved,buffers,sizeof buffers);
    assert(process(a,n,data,len,&keys[PROGRAM])==expected);
    assert(!memcmp(&before,&state,sizeof before) && !memcmp(saved,buffers,sizeof buffers));
}
static void authority_checks(void) {
    u8 seal[11]={0};
    struct Invalid {int role, offset; u8 value; u64 err;};
    const struct Invalid invalid[]={
        {PROGRAM,0,1,4},{PROGRAM,4,0,4},{DATA,0,1,4},{DATA,12,1,4},
        {LP,0,1,7},{LP,45,0,7},{LP,46,1,7},{ASSET,0,1,7},{ASSET,45,0,7},{ASSET,46,1,7}
    };
    for (unsigned i=0;i<sizeof(invalid)/sizeof(invalid[0]);i++) {
        setup(1);
        buffers[invalid[i].role][invalid[i].offset]=invalid[i].value;
        refused(bank,12,seal,11,invalid[i].err);
    }
    const int offsets[]={0,32,72,108,109,129};
    for (int role=POSITION;role<=SOURCE;role++) {
        for (unsigned j=0;j<sizeof(offsets)/sizeof(offsets[0]);j++) {
            setup(1); buffers[role][offsets[j]]^=1;
            refused(bank,12,seal,11,7);
        }
        setup(1); bank[role].owner=&keys[OTHER]; refused(bank,12,seal,11,7);
    }
    setup(1); bank[STATE].writable=0; refused(bank,12,seal,11,4);
    setup(1); bank[STATE].owner=&keys[OTHER]; refused(bank,12,seal,11,4);
    setup(1); bank[DATA].owner=&keys[OTHER]; refused(bank,12,seal,11,4);
    setup(1); bank[PROGRAM].executable=0; refused(bank,12,seal,11,4);
    setup(1); bank[TOKEN].executable=0; refused(bank,12,seal,11,4);
    setup(1); bank[STATE].signer=0; refused(bank,12,seal,11,5);
    setup(1); bank[AUTH].key=&keys[OTHER]; refused(bank,12,seal,11,6);
    setup(1); amount(FEES,1); refused(bank,12,seal,11,7);
    setup(1); amount(POSITION,1); refused(bank,12,seal,11,7);
    setup(0); refused(bank,12,seal,11,7);
    // programs-007: a pre-funded intake (1 unit, the review's 5 units, the u64 maximum) is
    // refused at seal. The same accounts with an empty intake then seal, so the intake
    // balance is the only reason for the refusal.
    const u64 prefunded[]={1,5,~0UL};
    for (unsigned i=0;i<sizeof(prefunded)/sizeof(prefunded[0]);i++) {
        setup(100); amount(INTAKE,prefunded[i]);
        refused(bank,12,seal,11,7);
        amount(INTAKE,0);
        assert(!process(bank,12,seal,11,&keys[PROGRAM]) && state.initialized==SEALED);
    }
}
static void maturity(void) {
    setup(~0UL);
    u8 seal[11]={0}, deposit[]={4}, refresh[]={5};
    assert(!process(bank,12,seal,11,&keys[PROGRAM]));
    assert(!process(bank,12,deposit,1,&keys[PROGRAM]));
    u64 origin=state.migration_time;
    Account a[7]; memcpy(a,bank,sizeof(a)); a[6]=bank[LP];
    State funded=state;
    const u64 early[]={0, origin-1, origin, origin+89999, ~0UL};
    for (unsigned i=0;i<sizeof(early)/sizeof(early[0]);i++) {
        clock_now=early[i];
        assert(process(a,7,refresh,1,&keys[PROGRAM])==13);
        assert(!memcmp(&funded,&state,sizeof(state)));
    }
    clock_now=origin+90000;
    assert(!process(a,7,refresh,1,&keys[PROGRAM]));
    assert(state.refreshed==1 && balance(POSITION)==~0UL && balance(SOURCE)==0);
    assert(process(a,7,refresh,1,&keys[PROGRAM])==13);
}
// rev12d-w-001: the deposit is bound to the sealed rights. Each case seals a launch, then
// changes one input so that every type and authority check before the binding still
// passes. The deposit must refuse with 7 and change nothing; the same accounts without
// the change then fund the launch, so the binding is the only reason for the refusal.
static void sealed(u64 principal) {
    setup(principal);
    account(FEES2,ASSET,AUTH,0); account(INTAKE2,ASSET,RECEIVER,0); account(SOURCE2,LP,STATE,principal);
    bank[LP2].owner=bank[ASSET2].owner=&token; bank[LP2].len=bank[ASSET2].len=82;
    buffers[LP2][45]=buffers[ASSET2][45]=1;
    u8 seal[11]={0};
    assert(!process(bank,12,seal,11,&keys[PROGRAM]) && state.initialized==SEALED);
}
static void deposit_binding(void) {
    const u64 principal=100;
    u8 deposit[]={4};
    // position, fee reserve, intake, source, principal mint, fee mint, intake owner
    const int substitute[]={SUCCESSOR,FEES2,INTAKE2,SOURCE2,LP2,ASSET2,RECEIVER2};
    for (int i=0;i<7;i++) {
        sealed(principal);
        u8 saved[sizeof buffers];
        memcpy(saved,buffers,sizeof buffers);
        Account a[12]; memcpy(a,bank,sizeof(a));
        a[5+i]=bank[substitute[i]];
        // A substituted mint or intake owner is also named by the token accounts that hold it.
        if (substitute[i]==LP2) { memcpy(buffers[POSITION],&keys[LP2],32); memcpy(buffers[SOURCE],&keys[LP2],32); }
        if (substitute[i]==ASSET2) { memcpy(buffers[FEES],&keys[ASSET2],32); memcpy(buffers[INTAKE],&keys[ASSET2],32); }
        if (substitute[i]==RECEIVER2) memcpy(buffers[INTAKE]+32,&keys[RECEIVER2],32);
        refused(a,12,deposit,1,7);
        memcpy(buffers,saved,sizeof buffers);
        assert(!process(bank,12,deposit,1,&keys[PROGRAM]) && state.initialized==FUNDED);
    }
    // A source holding less than the sealed floor: one unit short, and empty.
    const u64 short_of_floor[]={principal-1,0};
    for (int i=0;i<2;i++) {
        sealed(principal);
        amount(SOURCE,short_of_floor[i]);
        refused(bank,12,deposit,1,7);
        amount(SOURCE,principal);
        assert(!process(bank,12,deposit,1,&keys[PROGRAM]) && state.initialized==FUNDED);
    }
}
// rev12-w-004 and rev12d-w-003: units anyone sends to the sealed position vault, fee reserve
// or intake, or beside the floor in the source, between the seal and the deposit. The deposit
// still funds the launch with one token call that moves exactly the sealed floor, and writes
// the phase and the migration time and nothing else. Every stray unit stays where it landed,
// and none of them becomes claimable: the fee allowance sealed here is 0.
static void stray_units(void) {
    const u64 principal=100;
    u8 deposit[]={4}, claim[9]={1,1};
    // position vault, fee reserve, intake, and units beside the floor in the source
    const u64 dust[][4]={
        {0,1,0,0}, // the review's case: one fee unit in the sealed fee reserve
        {1,0,0,0},{0,0,1,0},{0,0,0,1},{0,5,0,0},{0,~0UL,0,0},{0,0,~0UL,0},
        {~0UL-principal,0,0,0}, // the fullest vault the floor still fits into
        {0,0,0,~0UL-principal}, // a source at the u64 maximum
        {3,5,7,11},{0,0,0,0}};
    for (unsigned i=0;i<sizeof(dust)/sizeof(dust[0]);i++) {
        sealed(principal);
        State funded=state;
        funded.initialized=FUNDED; funded.migration_time=clock_now;
        amount(POSITION,dust[i][0]); amount(FEES,dust[i][1]); amount(INTAKE,dust[i][2]);
        amount(SOURCE,principal+dust[i][3]);
        u8 want[COUNT][256];
        memcpy(want,buffers,sizeof want);
        const u64 position=principal+dust[i][0];
        memcpy(want[POSITION]+64,&position,8); memcpy(want[SOURCE]+64,&dust[i][3],8);
        u64 calls=cpi_calls;
        assert(!process(bank,12,deposit,1,&keys[PROGRAM]));
        assert(cpi_calls==calls+1 && !memcmp(&funded,&state,sizeof state) && !memcmp(want,buffers,sizeof want));
        Account a[7]; memcpy(a,bank,sizeof(a)); a[5]=bank[FEES]; a[6]=bank[INTAKE];
        refused(a,7,claim,9,8);
    }
    // A vault so full that the floor no longer fits fails closed: the token transfer refuses,
    // the launch stays sealed and nothing changes. Real SPL balances never exceed the fixed
    // supply, which already holds the floor in the source, so this needs a synthetic bank.
    sealed(principal);
    amount(POSITION,~0UL-principal+1);
    refused(bank,12,deposit,1,11);
    assert(state.initialized==SEALED);
    amount(POSITION,~0UL-principal);
    assert(!process(bank,12,deposit,1,&keys[PROGRAM]) && balance(POSITION)==~0UL);
    // Stray units do not help a source that is short of the floor.
    sealed(principal);
    amount(POSITION,1); amount(FEES,1); amount(INTAKE,1); amount(SOURCE,principal-1);
    refused(bank,12,deposit,1,7);
}
// rev12d-w-001 and w-004: after the cliff, refresh refuses a wrong position, a wrong mint
// and a position under the floor, and changes nothing; the right accounts then refresh.
static void refresh_binding(void) {
    const u64 principal=100, clock_before=clock_now;
    u8 deposit[]={4}, refresh[]={5};
    for (int i=0;i<5;i++) {
        sealed(principal);
        assert(!process(bank,12,deposit,1,&keys[PROGRAM]));
        clock_now=state.migration_time+90000;
        amount(SUCCESSOR,principal); // same mint, custody owner and balance as the position
        u8 saved[sizeof buffers];
        memcpy(saved,buffers,sizeof buffers);
        Account a[7]; memcpy(a,bank,sizeof(a)); a[6]=bank[LP];
        if (i==0) a[5]=bank[SUCCESSOR];
        if (i==1) a[6]=bank[ASSET];
        if (i==2) amount(POSITION,principal-1);
        if (i==3) memcpy(buffers[POSITION],&keys[LP2],32);
        if (i==4) memcpy(buffers[POSITION]+32,&keys[OTHER],32);
        refused(a,7,refresh,1,13);
        memcpy(buffers,saved,sizeof buffers);
        memcpy(a,bank,sizeof(a)); a[6]=bank[LP];
        assert(!process(a,7,refresh,1,&keys[PROGRAM]) && state.refreshed==1);
    }
    clock_now=clock_before;
}
// Owner pick O3 (rev12d-w-003): the creator-signed cancel of a sealed, unfunded launch.
// Every other opcode must refuse a cancelled launch with 5 and change nothing, including a
// deposit whose accounts would otherwise fund it.
static void terminal(void) {
    u8 seal[11]={0}, deposit[]={4}, cancel[]={6}, refresh[]={5}, replace[]={2}, unknown[]={255};
    u8 claim[9]={1,1};
    Account a[7];
    memcpy(a,bank,sizeof(a)); refused(a,7,cancel,1,5); // a second cancel
    refused(bank,12,deposit,1,5);
    refused(bank,12,seal,11,5);
    memcpy(a,bank,sizeof(a)); a[5]=bank[FEES]; a[6]=bank[INTAKE]; refused(a,7,claim,9,5);
    memcpy(a,bank,sizeof(a)); a[6]=bank[SUCCESSOR]; refused(a,7,replace,1,5);
    memcpy(a,bank,sizeof(a)); a[6]=bank[LP]; refused(a,7,refresh,1,5);
    memcpy(a,bank,sizeof(a)); refused(a,7,unknown,1,5);
}
static void cancel_checks(void) {
    const u64 principal=100;
    u8 deposit[]={4}, cancel[]={6}, padded[9]={6};
    // Stray units after the seal: fee reserve, position vault, both, source, intake
    // (programs-007), none. Since rev12-w-004 they no longer block the deposit (stray_units),
    // so the cancel is the creator's choice; it must still work with any of them present.
    const u64 dust[][4]={{1,0,0,0},{0,1,0,0},{~0UL,~0UL,0,0},{0,0,1,0},{0,0,0,1},{0,0,0,0}};
    for (unsigned i=0;i<sizeof(dust)/sizeof(dust[0]);i++) {
        sealed(principal);
        amount(FEES,dust[i][0]); amount(POSITION,dust[i][1]); amount(SOURCE,principal+dust[i][2]);
        amount(INTAKE,dust[i][3]);
        Account a[12];
        // Only the state signer cancels, with exactly the five common accounts and the two
        // sealed vaults, and one data byte.
        memcpy(a,bank,sizeof(a)); a[STATE].signer=0; refused(a,7,cancel,1,5);
        memcpy(a,bank,sizeof(a)); for (int j=0;j<7;j++) a[j].signer=j!=STATE; refused(a,7,cancel,1,5);
        refused(bank,12,cancel,1,5);
        refused(bank,8,cancel,1,5);
        refused(bank,7,padded,2,5);
        refused(bank,7,padded,9,5);
        const int substitute[]={SUCCESSOR,FEES2};
        for (int j=0;j<2;j++) {
            memcpy(a,bank,sizeof(a)); a[5+j]=bank[substitute[j]]; refused(a,7,cancel,1,14);
        }
        memcpy(a,bank,sizeof(a)); a[5]=bank[FEES]; a[6]=bank[POSITION]; refused(a,7,cancel,1,14);
        memcpy(a,bank,sizeof(a)); a[5]=bank[SOURCE]; refused(a,7,cancel,1,14);
        memcpy(a,bank,sizeof(a)); a[AUTH].key=&keys[OTHER]; refused(a,7,cancel,1,6);
        // The common account checks hold for the cancel as for every instruction.
        memcpy(a,bank,sizeof(a)); a[STATE].writable=0; refused(a,7,cancel,1,4);
        memcpy(a,bank,sizeof(a)); a[STATE].owner=&keys[OTHER]; refused(a,7,cancel,1,4);
        memcpy(a,bank,sizeof(a)); a[STATE].len--; refused(a,7,cancel,1,4);
        memcpy(a,bank,sizeof(a)); a[PROGRAM].key=&keys[OTHER]; refused(a,7,cancel,1,4);
        memcpy(a,bank,sizeof(a)); a[PROGRAM].executable=0; refused(a,7,cancel,1,4);
        memcpy(a,bank,sizeof(a)); a[DATA]=bank[OTHER]; refused(a,7,cancel,1,4);
        memcpy(a,bank,sizeof(a)); a[DATA].owner=&keys[OTHER]; refused(a,7,cancel,1,4);
        memcpy(a,bank,sizeof(a)); a[TOKEN]=bank[OTHER]; refused(a,7,cancel,1,4);
        memcpy(a,bank,sizeof(a)); a[TOKEN].executable=0; refused(a,7,cancel,1,4);
        buffers[DATA][12]=1; refused(bank,7,cancel,1,4); buffers[DATA][12]=0; // upgrade authority present
        const int label[]={offsetof(State,synthetic),offsetof(State,profile_test),offsetof(State,cluster_localnet)};
        for (int j=0;j<3;j++) {
            ((u8 *)&state)[label[j]]=0; refused(bank,7,cancel,1,5); ((u8 *)&state)[label[j]]=1;
        }
        // The cancel changes the phase word and nothing else: no other state field, no
        // account data, and no token CPI at all.
        State before=state;
        u8 saved[sizeof buffers];
        memcpy(saved,buffers,sizeof buffers);
        u64 calls=cpi_calls;
        assert(!process(bank,7,cancel,1,&keys[PROGRAM]));
        assert(state.initialized==CANCELLED && cpi_calls==calls);
        before.initialized=CANCELLED;
        assert(!memcmp(&before,&state,sizeof before) && !memcmp(saved,buffers,sizeof buffers));
        assert(balance(SOURCE)==principal+dust[i][2] && balance(POSITION)==dust[i][1] && balance(FEES)==dust[i][0]);
        assert(balance(INTAKE)==dust[i][3]);
        terminal();
        // Also with the stray units gone: the cancelled launch refuses the same deposit.
        amount(FEES,0); amount(POSITION,0); amount(SOURCE,principal); amount(INTAKE,0);
        terminal();
    }
    // Not sealed yet, and already funded: both refuse, and a funded launch stays funded.
    setup(principal);
    refused(bank,7,cancel,1,5);
    sealed(principal);
    assert(!process(bank,12,deposit,1,&keys[PROGRAM]) && state.initialized==FUNDED);
    refused(bank,7,cancel,1,5);
    amount(FEES,1); refused(bank,7,cancel,1,5);
    assert(state.initialized==FUNDED && balance(POSITION)==principal && !balance(SOURCE));
}
int main(void) {
    authority_checks();
    maturity();
    deposit_binding();
    stray_units();
    refresh_binding();
    cancel_checks();
    const u32 seeds[]={7,42,20261203,314159,2147483647};
    for(int s=0;s<5;s++) {
        rng=seeds[s];
        for(int i=0;i<2000;i++) trace();
    }
    puts("{\"synthetic\":true,\"profile\":\"test\",\"sequences\":10000,\"prefixes\":240000}");
}
