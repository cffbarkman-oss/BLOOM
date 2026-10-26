import test from 'node:test';import assert from 'node:assert/strict';
import {studyNavigation} from './study-navigation.mjs';
test('related-study links are normalized literal-loopback roots of the expected role only',()=>{
 assert.equal(studyNavigation({kind:'orders',origin:'http://127.0.0.1:34567'},'orders').href,'http://127.0.0.1:34567/');
 for(const origin of ['https://127.0.0.1:34567','http://localhost:34567','http://127.0.0.1.evil:34567','http://127.0.0.1:34567/path','http://127.0.0.1:34567?x=1','http://127.0.0.1:34567#x','http://user@127.0.0.1:34567','http://2130706433:34567','http://127.0.0.1:034567','http://127.0.0.1:65536'])assert.throws(()=>studyNavigation({kind:'orders',origin},'orders'));
 assert.throws(()=>studyNavigation({kind:'creator',origin:'http://127.0.0.1:34567'},'orders'));
});
test('navigation does not invoke accessor fields or permit hidden/symbol data',()=>{
 let reads=0;const x={get kind(){reads++;return 'orders';},origin:'http://127.0.0.1:34567'};assert.throws(()=>studyNavigation(x,'orders'));assert.equal(reads,0);
 const hidden={kind:'orders',origin:'http://127.0.0.1:34567'};Object.defineProperty(hidden,'extra',{value:true});assert.throws(()=>studyNavigation(hidden,'orders'));
 const symbol={kind:'orders',origin:'http://127.0.0.1:34567'};symbol[Symbol('extra')]=true;assert.throws(()=>studyNavigation(symbol,'orders'));
});
