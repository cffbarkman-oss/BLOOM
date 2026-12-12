import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {mockBoundary,assertMockBoundary,productionFields} from './boundary.mjs';
test('local launch authority exactly matches recovered18null production fields',async()=>{
 const source=JSON.parse(await readFile(new URL('../history/CAPSULE.json',import.meta.url),'utf8'));
 assert.deepEqual(productionFields,source.localContract.productionRequiredNullFields);
 const input=mockBoundary();const output=assertMockBoundary(input);assert.deepEqual(output,input);assert.notEqual(output,input);
});
test('real provider/network/signing/broadcast/funds/addresses and premature qualification reject',()=>{
 for(const patch of [{mode:'LIVE'},{network:'testnet'},{network:'mainnet'},{signingScope:'WALLET'},{broadcastable:true},{handlesFunds:true},{provider:'raydium'},{realProgramAddresses:['REAL_ADDRESS_FORBIDDEN']},{realAccountAddresses:['REAL_ACCOUNT_FORBIDDEN']},{serializedTransactions:['FORBIDDEN_BYTES']},{rpcUrl:'FORBIDDEN'},{privateKey:'FORBIDDEN'}])assert.throws(()=>assertMockBoundary({...mockBoundary(),...patch}));
 for(const field of productionFields){const input=mockBoundary();input.production[field]='UNQUALIFIED';assert.throws(()=>assertMockBoundary(input));}
});
