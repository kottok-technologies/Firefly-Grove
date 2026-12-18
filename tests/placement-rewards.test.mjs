import test from 'node:test';
import assert from 'node:assert/strict';
import {placementPrize,rewardClosesAt,placementRewards} from '../web/placement-rewards.js';

test('placement tiers and finalization preserve the full speed-run window',()=>{
  assert.deepEqual([1,2,3,4,10,11,0,-1,NaN,1.5].map(rank=>placementPrize(rank)?.hints||0),[5,3,3,1,1,0,0,0,0,0]);
  assert.equal(new Date(rewardClosesAt('2026-10-27','hearts')).toISOString(),'2026-10-28T00:00:00.000Z');
  assert.equal(new Date(rewardClosesAt('2026-10-27','speed')).toISOString(),'2026-10-29T12:00:00.000Z');
});
test('reward claims coalesce retries, add once, recover failed saves and isolate profiles',async()=>{
  const state={hints:3,reveals:2},profile={id:'player'},receipt={id:'hearts:2026-10-27',board:'hearts',day:'2026-10-27',rank:1,hints:5,reveals:3};let calls=0,saves=0,fail=false;
  const options={state,origin:'test',profile,api:async()=>{calls++;return receipt;},persist:()=>{if(fail)throw Error('disk full');saves++;}};
  let manager=placementRewards(options);
  const first=manager.claim('hearts','2026-10-27'),second=manager.claim('hearts','2026-10-27');assert.equal(first,second);
  assert.equal((await first).added,true);assert.equal(state.hints,8);assert.equal(state.reveals,5);assert.equal(calls,1);assert.equal(saves,1);
  manager=placementRewards(options);assert.ok(manager.has(receipt));assert.equal((await manager.claim('hearts','2026-10-27')).added,false);assert.equal(state.hints,8);
  profile.id='other';fail=true;await assert.rejects(manager.claim('hearts','2026-10-27'),/disk full/);assert.equal(state.hints,8);assert.equal(manager.has(receipt),false);
  fail=false;await manager.claim('hearts','2026-10-27');assert.equal(state.hints,13);
  options.api=async()=>{throw Error('offline');};manager=placementRewards(options);await assert.rejects(manager.claim('speed','2026-10-27'),/offline/);
});

const prize=(board='hearts',day='2026-10-27')=>({id:board+':'+day,board,day,rank:1,hints:5,reveals:3});
function collectionFixture(){
  const state={hints:3,reveals:2},profile={id:'player'};
  let time=Date.parse('2026-10-30T12:00:00Z'),save=()=>{},respond=()=>({receipts:[prize()],since:'2026-08-01',through:'2026-10-30',nextBefore:null});
  const calls=[];
  const manager=placementRewards({state,origin:'test',profile,now:()=>time,persist:()=>save(),api:async(path,options)=>{calls.push({path,...options.body});return respond(path,options);}});
  return {state,profile,calls,manager,set respond(value){respond=value;},set save(value){save=value;},advance(ms){time+=ms;}};
}
test('automatic collection catches up pages, coalesces lifecycle events and shares manual receipts',async()=>{
  const f=collectionFixture();
  f.respond=(path,{body})=>path==='rewards/claim'?prize():({receipts:[prize(body.before?'speed':'hearts')],since:'2026-08-01',through:'2026-10-30',nextBefore:body.before?null:'2026-10-15'});
  const first=f.manager.collect(),second=f.manager.collect();assert.equal(first,second);
  assert.equal((await first).added.length,2);assert.equal(f.state.hints,13);assert.equal(f.state.reveals,8);
  assert.deepEqual(f.state.placementCollections['test|player'],{through:'2026-10-30'});
  assert.equal(f.calls[1].before,'2026-10-15');assert.equal(f.calls[1].since,'2026-08-01');
  await f.manager.collect();assert.equal(f.calls.length,2,'immediate foreground events do not repeat the scan');
  assert.equal((await f.manager.claim('hearts','2026-10-27')).added,false);
  f.advance(300001);await f.manager.collect();assert.equal(f.calls[3].since,'2026-10-28','completed sweeps only revisit recent unlocks');
  assert.equal(f.state.hints,13);
});
test('failed local persistence retries the durable receipt without losing or duplicating tools',async()=>{
  const f=collectionFixture();f.save=()=>{throw Error('disk full');};
  let result=await f.manager.collect();assert.match(result.error.message,/disk full/);assert.equal(result.added.length,0);
  assert.equal(f.state.hints,3);assert.deepEqual(f.state.placementReceipts,{});assert.deepEqual(f.state.placementCollections,{});
  f.save=()=>{};result=await f.manager.collect({force:true});assert.equal(result.added.length,1);assert.equal(f.state.hints,8);
  f.save=()=>{throw Error('disk full again');};result=await f.manager.collect({force:true});assert.match(result.error.message,/disk full again/);
  assert.deepEqual(f.state.placementCollections['test|player'],{through:'2026-10-30'});assert.equal(f.state.hints,8);
});
test('permission changes, pauses and profile switches cannot credit the wrong save',async()=>{
  const f=collectionFixture();let resolve,allowed=true;
  f.respond=()=>new Promise(done=>{resolve=done;});
  let pending=f.manager.collect({canContinue:()=>allowed});allowed=false;
  resolve({receipts:[prize()],since:'2026-08-01',through:'2026-10-30',nextBefore:null});
  assert.match((await pending).error.message,/paused/);assert.equal(f.state.hints,3);
  pending=f.manager.collect({force:true});f.profile.id='other';resolve({receipts:[prize()],since:'2026-08-01',through:'2026-10-30',nextBefore:null});
  assert.match((await pending).error.message,/paused/);assert.equal(f.state.hints,3);
  let claimResolve;f.respond=()=>new Promise(done=>{claimResolve=done;});const claim=f.manager.claim('hearts','2026-10-27');
  f.profile.id='third';claimResolve(prize());await assert.rejects(claim,/profile changed/);
  assert.equal(f.state.hints,3);assert.deepEqual((await f.manager.collect({canContinue:()=>false})).added,[]);
});
test('unavailable servers back off and malformed or duplicate rewards do not alter inventory',async()=>{
  const f=collectionFixture();f.respond=()=>{throw Object.assign(Error('not deployed'),{status:404});};
  assert.equal((await f.manager.collect()).error.status,404);await f.manager.collect();assert.equal(f.calls.length,1);
  f.advance(600001);
  for(const receipts of [[{...prize(),hints:999}],[prize(),prize()]]){
    f.respond=()=>({receipts,since:'2026-08-01',through:'2026-10-30',nextBefore:null});
    assert.ok((await f.manager.collect({force:true})).error);assert.equal(f.state.hints,3);
  }
  f.respond=()=>({receipts:[],since:'bad',through:'bad',nextBefore:null});
  assert.match((await f.manager.collect({force:true})).error.message,/Invalid reward collection/);
  const unconfigured=placementRewards({state:{hints:0,reveals:0},origin:null,profile:{},api:()=>{throw Error('must not call');},persist(){}});
  assert.deepEqual((await unconfigured.collect()).added,[]);
});
test('partial catch-up survives a later network failure and pagination has a hard bound',async()=>{
  const f=collectionFixture();let fail=true;
  f.respond=(_path,{body})=>{
    if(body.before&&fail)throw Error('offline');
    return {receipts:[prize(body.before?'speed':'hearts')],since:'2026-08-01',through:'2026-10-30',nextBefore:body.before?null:'2026-10-15'};
  };
  let result=await f.manager.collect();assert.equal(result.added.length,1);assert.match(result.error.message,/offline/);assert.equal(f.state.hints,8);assert.deepEqual(f.state.placementCollections,{});
  fail=false;result=await f.manager.collect({force:true});assert.equal(result.added.length,1);assert.equal(f.state.hints,13);
  f.calls.length=0;f.respond=(_path,{body})=>({receipts:[],since:'2026-08-01',through:'2026-10-30',nextBefore:new Date(Date.parse((body.before||'2026-10-30')+'T00:00:00Z')-86400000).toISOString().slice(0,10)});
  result=await f.manager.collect({force:true});assert.equal(f.calls.length,7);assert.match(result.error.message,/next check/);
  f.respond=()=>({receipts:[],since:'2026-08-01',through:'2026-10-30',nextBefore:'2026-10-15'});
  result=await f.manager.collect({force:true});assert.match(result.error.message,/Invalid reward collection/);
});
