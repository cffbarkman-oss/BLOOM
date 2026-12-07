// MIT. Host-only instruction sequence tests. The loader, PDA and SPL calls
// here are test doubles. controller.localnet.mjs exercises the real syscalls.
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "controller.localnet.c"

enum { STATE, PROGRAM, DATA, AUTH, TOKEN, POSITION, FEES, INTAKE, SOURCE,
       LP, ASSET, RECEIVER, SUCCESSOR, OTHER, COUNT };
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
u64 sol_invoke_signed_c(const Instruction *ix,Account *accounts,u64 n,const Slice *groups,u64 group_count) {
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
static void trace(void) {
    u64 principal=1+(next()%10000), accrued=next()%33, paid=0;
    setup(principal);
    u8 init[11]={0}; memcpy(init+3,&accrued,8);
    assert(process(bank,12,init,11,&keys[PROGRAM])==0);
    assert(balance(SOURCE)==principal && balance(POSITION)==0); // seal precedes deposit
    u8 deposit[]={4};
    assert(process(bank,12,deposit,1,&keys[PROGRAM])==0);
    amount(FEES,accrued+1); // known fixture lot plus an unsolicited unit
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
        } else d[0]=255;
        assert((process(a,7,d,len,&keys[PROGRAM])==0)==accept);
        assert(balance(current)==principal && balance(current==POSITION?SUCCESSOR:POSITION)==0 && !balance(SOURCE));
        assert(same(&state.position,&keys[current]) && state.floor==principal);
        assert(state.fee_cap==accrued);
        assert(balance(FEES)==accrued+1-paid && balance(INTAKE)==paid && state.remaining==accrued-paid);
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
int main(void) {
    authority_checks();
    maturity();
    const u32 seeds[]={7,42,20261203,314159,2147483647};
    for(int s=0;s<5;s++) {
        rng=seeds[s];
        for(int i=0;i<2000;i++) trace();
    }
    puts("{\"synthetic\":true,\"profile\":\"test\",\"sequences\":10000,\"prefixes\":240000}");
}
