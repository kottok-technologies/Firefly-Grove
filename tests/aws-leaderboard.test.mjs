import test from 'node:test';
import assert from 'node:assert/strict';
import {createHandler,hash,normalizeName,validateFinds} from '../aws-leaderboard/src/service.mjs';
import {createDailyGame} from '../web/daily.js';
import {createGame,isTarget} from '../web/engine.js';
import {validateJourneyCompletion} from '../aws-leaderboard/src/journey.mjs';
import {ConsentError} from '../aws-leaderboard/src/kid-core.mjs';

const day='2026-10-27',finds=createDailyGame(day).solution.map((column,row)=>row*8+column);
function fixture(){
  let now=Date.parse(day+'T12:00:00Z');
  const players=new Map(),tokens=new Map(),runs=new Map(),active=new Map(),scores=new Map(),limits=new Map(),heartReceipts=new Map(),heartScores=new Map();
  const store={
    async finishJourney(score){const key=score.playerId+':'+score.level;if(heartReceipts.has(key))return {credited:false};heartReceipts.set(key,score);const dayKey=score.day+score.playerId,previous=heartScores.get(dayKey);heartScores.set(dayKey,{...score,hearts:(previous?.hearts||0)+score.hearts,levels:(previous?.levels||0)+1});return {credited:true,hearts:score.hearts};},
    async heartsBoard(date,id){let rank=1;const ranked=[...heartScores.values()].filter(row=>row.day===date).sort((a,b)=>b.hearts-a.hearts||a.playerId.localeCompare(b.playerId));const entries=ranked.map((row,index)=>{if(index&&row.hearts!==ranked[index-1].hearts)rank=index+1;return {rank,name:players.get(row.playerId).name,hearts:row.hearts,levels:row.levels,isYou:row.playerId===id};});return {day:date,total:entries.length,entries:entries.slice(0,50),mine:entries.find(entry=>entry.isYou)||null};},
    async createPlayer(p){players.set(p.id,p);tokens.set(p.tokenHash,p.id);},
    async playerByToken(token){return players.get(tokens.get(token))||null;},
    async rename(id,name){players.get(id).name=name;},
    async limit(key,_maximum,period,time){const bucket=key+Math.floor(time/period),count=(limits.get(bucket)||0)+1;limits.set(bucket,count);return count;},
    async startRun(run){runs.set(run.id,{...run});active.set(run.playerId,run.id);},
    async getRun(player,id){const run=runs.get(id);return !run||run.playerId!==player?null:run.status==='active'&&active.get(player)!==id?{...run,status:'retired'}:{...run};},
    async finishRun(run){const previous=runs.get(run.id);if(previous.status==='finished')return previous;runs.set(run.id,{...run});const key=run.day+run.playerId,best=scores.get(key);if(!best||run.elapsedMs<best.elapsedMs||(run.elapsedMs===best.elapsedMs&&run.mistakes<best.mistakes))scores.set(key,run);return run;},
    async board(date,id){const ranked=[...scores.values()].filter(row=>row.day===date).sort((a,b)=>a.elapsedMs-b.elapsedMs||a.mistakes-b.mistakes||a.finishedAt-b.finishedAt||a.playerId.localeCompare(b.playerId)).map((row,index)=>({rank:index+1,name:players.get(row.playerId).name,tag:row.playerId.slice(0,4).toUpperCase(),elapsedMs:row.elapsedMs,mistakes:row.mistakes,isYou:row.playerId===id}));return {day:date,total:ranked.length,entries:ranked.slice(0,50),mine:ranked.find(row=>row.isYou)||null};}
  };
  const prizes=new Map();
  store.getPlacementReward=async(id,board,date)=>prizes.get(id+board+date)||null;
  store.savePlacementReward=async(id,receipt)=>{const key=id+receipt.board+receipt.day;if(!prizes.has(key))prizes.set(key,receipt);return prizes.get(key);};
  store.placementCandidates=async(id,entries)=>entries.map(({board,day:date})=>({board,day:date,
    mine:(board==='hearts'?heartScores:scores).get(date+id),receipt:prizes.get(id+board+date)
  })).filter(entry=>entry.mine||entry.receipt);
  store.placementRank=async(board,date,id)=>(await (board==='hearts'?store.heartsBoard(date,id):store.board(date,id))).mine?.rank||null;
  store.standing=async(board,date,id)=>{const {entries:_entries,...standing}=await (board==='hearts'?store.heartsBoard(date,id):store.board(date,id));return standing;};
  const handler=createHandler(store,{now:()=>now});
  return {store,advance(ms){now+=ms;},async call(path,{body,player,method=body?'POST':'GET',headers={},...event}={}){
    const url=new URL('https://test.invalid/api/v1/'+path),response=await handler({rawPath:url.pathname,queryStringParameters:Object.fromEntries(url.searchParams),requestContext:{http:{method,sourceIp:'192.0.2.1'}},headers:{...(body?{'content-type':'application/json'}:{}),...(player?{authorization:'Bearer '+player.token}:{}),...headers},...(body?{body:JSON.stringify(body)}:{}),...event});return {...response,data:response.body?JSON.parse(response.body):null};
  }};
}
async function register(f,name='Amber'){const result=await f.call('players',{body:{name}});assert.equal(result.statusCode,201);return result.data;}
const start=(f,player)=>f.call('runs',{player,body:{day,version:'speed-v1'}});

test('automatic collection is authenticated, paged, finalized and idempotent across both boards',async()=>{
  const f=fixture(),a=await register(f),b=await register(f,'Birch');
  (await f.store.playerByToken(hash(a.token))).createdAt=Date.parse('2026-01-01T00:00:00Z');
  (await f.store.playerByToken(hash(b.token))).createdAt=Date.parse('2026-01-01T00:00:00Z');
  const collect=(player,body={})=>f.call('rewards/collect',{player,body});
  assert.equal((await collect(null)).statusCode,401);
  for(const body of [{before:day},{since:'2026-02-30'},{before:7},{since:day}])assert.equal((await collect(a,body)).statusCode,400);
  await f.call('journey/finish',{player:a,body:journey()});
  const run=(await start(f,a)).data;f.advance(10000);await f.call('finish',{player:a,body:{runId:run.id,finds}});
  f.advance(12*3600000);
  let result=await collect(a,{rank:1,hints:999});assert.equal(result.statusCode,200);
  assert.deepEqual(result.data.receipts.map(receipt=>receipt.id),['hearts:'+day]);
  assert.equal(result.data.receipts[0].hints,5);assert.equal(result.data.through,'2026-10-28');assert.equal(result.data.nextBefore,'2026-10-13');
  assert.deepEqual((await collect(b)).data.receipts,[],'another player cannot collect this award');
  const first=result.data.receipts[0];assert.deepEqual((await collect(a)).data.receipts[0],first);
  f.advance(36*3600000);
  result=await collect(a,{since:day});
  assert.equal(result.data.nextBefore,null);assert.deepEqual(result.data.receipts.map(receipt=>receipt.board),['hearts','speed']);
  assert.deepEqual(result.data.receipts[0],first);
  f.store.placementRank=async()=>11;
  f.store.placementCandidates=async()=>[{board:'hearts',day,mine:{}}];
  assert.deepEqual((await collect(b,{since:day})).data.receipts,[],'participation outside the top ten earns no prize');
  let candidates;
  f.store.placementCandidates=async(_id,entries)=>{candidates=entries;return [];};
  const last=await collect(a,{before:'2026-01-01',since:'2025-01-01'});
  assert.equal(last.data.nextBefore,null);assert.deepEqual(candidates,[],'expired windows do not read old scores');
  assert.equal(last.data.since,'2026-07-31');
});

test('automatic collection retains consent enforcement and a bounded request rate',async()=>{
  const f=fixture(),player=await register(f);f.advance(24*3600000);
  const handler=createHandler(f.store,{consent:{async authorize(_event,names,id){
    assert.deepEqual(names,['leaderboard-and-rankings','public-profile']);assert.equal(id,player.id);
    throw new ConsentError(403,'Permission is off');
  }}});
  f.store.placementCandidates=async()=>{throw Error('Must not read rewards before permission');};
  const response=await handler({rawPath:'/api/v1/rewards/collect',requestContext:{http:{method:'POST'}},headers:{authorization:'Bearer '+player.token,'X-Firefly-Consent':'proof','content-type':'application/json'},body:'{}'});
  assert.equal(response.statusCode,403);
  f.store.placementCandidates=async()=>[];
  for(let i=0;i<12;i++)assert.equal((await f.call('rewards/collect',{player,body:{}})).statusCode,200);
  assert.equal((await f.call('rewards/collect',{player,body:{}})).statusCode,429);
});

test('new profiles do not read reward history from before their account existed',async()=>{
  const f=fixture(),player=await register(f);let entries;
  f.store.placementCandidates=async(_id,candidates)=>{entries=candidates;return [];};
  let result=await f.call('rewards/collect',{player,body:{}});
  assert.deepEqual(entries,[]);assert.equal(result.data.nextBefore,null);assert.equal(result.data.since,day);
  f.advance(24*3600000);result=await f.call('rewards/collect',{player,body:{}});
  assert.deepEqual(entries,[{board:'hearts',day}]);assert.equal(result.data.nextBefore,null);
  delete (await f.store.playerByToken(hash(player.token))).createdAt;
  result=await f.call('rewards/collect',{player,body:{}});assert.ok(result.data.nextBefore,'legacy profiles without a creation date retain bounded catch-up');
});

test('placement rewards enforce ownership, final standings, tiers and durable retry receipts',async()=>{
  const f=fixture(),a=await register(f),b=await register(f,'Birch');
  const claim=(player,board='hearts',date=day)=>f.call('rewards/claim',{player,body:{board,day:date,rank:1,hints:999}});
  assert.equal((await claim(null)).statusCode,401);
  for(const [board,date] of [['bad',day],['hearts','bad'],['speed','2026-02-30'],['hearts',null]])assert.equal((await claim(a,board,date)).statusCode,400);
  assert.equal((await claim(a)).statusCode,409);
  const status=(player,board='hearts')=>f.call('rewards?board='+board+'&day='+day,{player});
  assert.equal((await status(null)).statusCode,401);
  assert.equal((await status(a)).data.status,'pending');
  assert.equal((await f.call('rewards?board=bad&day='+day,{player:a})).statusCode,400);
  await f.call('journey/finish',{player:a,body:journey()});
  const run=(await start(f,a)).data;f.advance(10000);await f.call('finish',{player:a,body:{runId:run.id,finds}});
  f.advance(12*3600000);
  assert.equal((await status(a)).data.status,'eligible');assert.equal((await status(b)).data.status,'ineligible');
  f.store.board=async()=>{throw Error('Claims must not load a public board');};
  let reward=await claim(a);assert.equal(reward.statusCode,200);assert.equal(reward.data.hints,5);assert.equal(reward.data.reveals,3);
  const originalStanding=f.store.standing;f.store.standing=async()=>{throw Error('Claims must not calculate a full rank');};
  assert.deepEqual((await claim(a)).data,reward.data);
  assert.deepEqual((await status(a)).data.receipt,reward.data);
  assert.equal((await claim(b)).statusCode,409);
  f.store.standing=originalStanding;
  assert.equal((await claim(a,'speed')).statusCode,409);
  f.advance(36*3600000);
  f.store.placementRank=async(board,date,id)=>board==='speed'?1:(await f.store.heartsBoard(date,id)).mine?.rank||null;
  reward=await claim(a,'speed');assert.equal(reward.statusCode,200);assert.equal(reward.data.id,'speed:'+day);
  f.store.heartsBoard=async()=>({mine:{rank:3}});assert.equal((await claim(b)).data.hints,3);
  const c=await register(f,'Cricket');f.store.heartsBoard=async()=>({mine:{rank:10}});assert.equal((await claim(c)).data.hints,1);
  const d=await register(f,'Dapple');f.store.heartsBoard=async()=>({mine:{rank:11}});assert.equal((await claim(d)).statusCode,409);
  f.advance(91*86400000);
  assert.equal((await status(d)).data.status,'expired');
  assert.equal((await claim(d)).statusCode,410);
  assert.equal((await claim(a)).statusCode,200,'existing receipts survive board expiry');
});

test('AWS API authenticates profiles, normalizes nicknames and supports renames',async()=>{
  const f=fixture(),player=await register(f,'  Little   Light ');assert.equal(player.name,'Little Light');assert.equal(player.token.length,64);assert.notEqual(hash(player.token),player.token);
  assert.equal((await f.call('profile')).statusCode,401);
  assert.equal((await f.call('profile',{headers:{Authorization:'Bearer bad'}})).statusCode,401);
  assert.equal((await f.call('profile',{player})).data.name,'Little Light');
  assert.equal((await f.call('profile',{method:'PUT',player,body:{name:'Birch'}})).data.name,'Birch');
  assert.equal((await f.call('profile',{headers:{Authorization:'Bearer '+player.token}})).data.name,'Birch');
  for(const name of [null,'x','<script>'])assert.throws(()=>normalizeName(name));
  assert.equal((await f.call('players',{body:{name:'<script>'}})).statusCode,400);
});
test('AWS finish ranks device solve time, enforces ownership and retries idempotently',async()=>{
  const f=fixture(),a=await register(f),b=await register(f,'Birch'),run=(await start(f,a)).data;
  f.advance(120000);
  const finish=(elapsedMs)=>f.call('finish',{player:a,body:{runId:run.id,finds,elapsedMs}});
  assert.equal((await f.call('finish',{player:b,body:{runId:run.id,finds,elapsedMs:19000}})).statusCode,404);
  assert.equal((await f.call('finish',{player:a,body:{runId:run.id,finds:finds.slice(1),elapsedMs:19000}})).statusCode,400);
  for(const invalid of [0,-1,1.5,'19000',null,36*3600000+1]){
    assert.equal((await finish(invalid)).statusCode,400);
  }
  const result=await finish(19000);
  assert.equal(result.statusCode,200);
  assert.equal(result.data.elapsedMs,19000);
  assert.equal(result.data.mine.rank,1);
  assert.equal(result.data.entries,undefined,'completion replies do not fetch the public list');
  f.advance(5000);
  assert.equal((await finish(18000)).data.elapsedMs,19000,'a retry retains the accepted solve time');
  const next=(await start(f,a)).data;f.advance(30000);
  const legacy=await f.call('finish',{player:a,body:{runId:next.id,finds}});
  assert.equal(legacy.statusCode,200);
  assert.equal(legacy.data.elapsedMs,30000,'older apps still receive a server-timed result');
  const board=(await f.call('leaderboard?day='+day,{player:a})).data;
  assert.equal(board.total,1);
  assert.equal(board.mine.elapsedMs,19000);
});
test('AWS run replacement, expiry, malformed input and request limits are enforced',async()=>{
  const f=fixture(),player=await register(f),first=(await start(f,player)).data;await start(f,player);f.advance(1000);
  assert.equal((await f.call('finish',{player,body:{runId:first.id,finds}})).statusCode,409);
  const fresh=(await start(f,player)).data;f.advance(37*3600000);
  assert.equal((await f.call('finish',{player,body:{runId:fresh.id,finds,elapsedMs:19000}})).statusCode,409);
  assert.equal((await f.call('runs',{player,body:{day,version:'old'}})).statusCode,409);
  assert.equal((await f.call('finish',{player,body:{runId:1}})).statusCode,400);
  assert.equal((await f.call('players',{body:{name:'x'.repeat(9000)}})).statusCode,413);
  assert.equal((await f.call('players',{body:'bad',headers:{'content-type':'text/plain'}})).statusCode,415);
  assert.equal((await f.call('players',{body:{},isBase64Encoded:true,bodyRaw:'bad',...{body:'%%%'}})).statusCode,400);
  for(let index=0;index<10;index++)await f.call('players',{body:{name:'Firefly'}});
  assert.equal((await f.call('players',{body:{name:'Firefly'}})).statusCode,429);
});
test('AWS validation rejects illegal solutions and handles dates, CORS and failures',async()=>{
  const f=fixture();assert.equal(validateFinds(day,finds),0);
  const wrong=Array.from({length:64},(_,i)=>i).filter(i=>!finds.includes(i));assert.equal(validateFinds(day,[wrong[0],...finds]),1);
  for(const moves of [[],[...finds,wrong[0]],[...finds.slice(0,7),finds[0]],[99,...finds],[-1,...finds],[...wrong.slice(0,3),...finds]])assert.throws(()=>validateFinds(day,moves));
  assert.equal((await f.call('leaderboard?day=2026-02-30')).statusCode,400);assert.equal((await f.call('leaderboard?day=2026-10-28')).statusCode,400);assert.equal((await f.call('leaderboard?day=2026-01-01')).statusCode,400);
  const health=await f.call('health');assert.equal(health.data.provider,'aws');assert.equal(health.headers['access-control-allow-origin'],'*');assert.equal((await f.call('health',{method:'OPTIONS'})).statusCode,204);
  const player=await register(f);assert.equal((await f.call('unknown',{player})).statusCode,404);
  f.store.board=async()=>{throw new Error('sensitive internal detail');};const failed=await f.call('leaderboard');assert.equal(failed.statusCode,503);assert.doesNotMatch(failed.body,/sensitive/);
});

const journey=(level=1,mistakes=0,seed=42)=>{
  const game=createGame(level,seed),wrong=game.marks.findIndex((_,i)=>!isTarget(game,i));
  const targets=game.marks.flatMap((mark,i)=>mark!==2&&isTarget(game,i)?[i]:[]);
  return {version:game.generation,day,level,seed,finds:[...Array(mistakes).fill(wrong),...targets]};
};
test('journey completion derives hearts from replay, including reveals and valid revives',()=>{
  for(const level of [1,4,7,13,23,33])for(let mistakes=0;mistakes<3;mistakes++)assert.equal(validateJourneyCompletion(journey(level,mistakes)).hearts,3-mistakes);
  const revived=journey(),wrong=createGame(1,42).marks.findIndex((_,i)=>!isTarget(createGame(1,42),i));
  revived.finds=[wrong,wrong,wrong,-1,...revived.finds];assert.equal(validateJourneyCompletion(revived).hearts,1);
  for(const value of [{level:0},{level:1000001},{level:1.5},{seed:-1},{seed:2**32},{version:'old'},{finds:null},{finds:[]},{finds:Array(513).fill(0)},{finds:[-2]},{finds:[1000]},{finds:[1.1]},{finds:[-1]}, {finds:[wrong,wrong,wrong,...journey().finds]}, {finds:[...journey().finds,wrong]}, {finds:[journey().finds[0]]}, {finds:[journey().finds[0],journey().finds[0]]}])assert.throws(()=>validateJourneyCompletion({...journey(),...value}));
});
test('daily journey hearts add once per level, share ranks on ties, and reset at UTC midnight',async()=>{
  const f=fixture(),a=await register(f,'Amber'),b=await register(f,'Birch');
  assert.equal((await f.call('journey/finish',{body:journey()})).statusCode,401);
  const finish=(player,body)=>f.call('journey/finish',{player,body});
  let result=await finish(a,{...journey(1,1),hearts:999});assert.equal(result.data.hearts,2);assert.equal(result.data.mine.hearts,2);
  assert.equal((await finish(a,journey(1))).data.credited,false);
  await finish(a,journey(2));await finish(b,journey(1));await finish(b,journey(2,1));
  let board=(await f.call('hearts',{player:a})).data;
  assert.deepEqual(board.entries.map(entry=>entry.rank),[1,1]);assert.equal(board.mine.hearts,5);assert.equal(board.mine.levels,2);
  await f.call('profile',{method:'PUT',player:a,body:{name:'Fern'}});assert.equal((await f.call('hearts',{player:a})).data.mine.name,'Fern');
  assert.equal((await f.call('hearts?day=2026-10-28')).statusCode,400);
  assert.equal((await finish(a,{...journey(),day:'2026-10-26'})).statusCode,410);
  assert.equal((await finish(a,{...journey(),finds:[]})).statusCode,400);
  f.advance(24*3600000);assert.equal((await f.call('hearts')).data.total,0);
  assert.equal((await finish(a,{...journey(),day:'2026-10-28'})).data.credited,false,'replaying a level on a later day gives no extra hearts');
  await finish(a,{...journey(3),day:'2026-10-28'});board=(await f.call('hearts',{player:a})).data;
  assert.equal(board.mine.hearts,3);assert.equal(board.mine.levels,1);
  assert.equal((await f.call('hearts?day='+day,{player:a})).data.mine.hearts,5);
});

test('replay timing logs correlate requests without credentials or puzzle answers',async context=>{
  const messages=[];context.mock.method(console,'info',(...args)=>messages.push(args));
  const f=fixture(),player=await register(f),body=journey(33,0,0);
  const response=await f.call('journey/finish',{player,body,requestContext:{requestId:'replay-test',http:{method:'POST',sourceIp:'192.0.2.1'}}});
  assert.equal(response.statusCode,200);
  assert.deepEqual(messages.map(item=>item[0]),['Journey replay started','Journey replay completed']);
  for(const [,fields] of messages){
    assert.equal(fields.requestId,'replay-test');assert.equal(fields.level,33);
    assert.equal(fields.version,body.version);
    assert.equal(fields.seed,undefined);assert.equal(fields.finds,undefined);
    assert.equal(fields.playerId,undefined);assert.equal(fields.token,undefined);
  }
  assert.ok(messages[1][1].replayMs>=0);
  assert.ok(!JSON.stringify(messages).includes(player.token));
});
