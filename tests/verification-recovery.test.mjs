import test from 'node:test';
import assert from 'node:assert/strict';
import {consentService} from '../aws-leaderboard/src/kid-consent.mjs';
import {consentCredential,ConsentError} from '../aws-leaderboard/src/kid-core.mjs';
import {createHandler,hash} from '../aws-leaderboard/src/service.mjs';
import {createVerificationRecovery} from '../web/kid-bridge.js';

const sessionId='11111111-1111-4111-8111-111111111111';
const original={headers:{'X-Firefly-Consent':'a'.repeat(64)}};
const target={headers:{'X-Firefly-Consent':'b'.repeat(64)}};
function server(){
  const sourceKey=consentCredential(original).key,records=new Map([[sourceKey,{pk:'CONSENT#'+sourceKey,state:'claimed',sessionId,playerId:'owner',environment:'live',claimedAt:10}]]);
  let allowed=true,active=true,lookups=0,sourceMissing=false;
  const liveTarget={headers:{'X-Firefly-Consent':'live.'+'b'.repeat(64)}};
  const store={
    consentForPlayer:async playerId=>[...records.values()].filter(record=>record.playerId===playerId),
    consentGet:async key=>sourceMissing&&key===sourceKey?null:records.get(key),
    consentBind:async(key,id)=>{if(records.get(key)?.playerId!==id)throw new ConsentError(403,'wrong owner');},
    consentRecover:async(key,_source,playerId,record,environment)=>{records.set(key,{pk:'CONSENT#'+key,state:'claimed',sessionId:record.sessionId,playerId,environment,claimedAt:record.claimedAt||0});},
    playerByToken:async token=>token===hash('c'.repeat(64))?{id:'owner'}:null,limit:async()=>1,
  };
  const provider={session:async id=>{
    lookups++;assert.equal(id,sessionId);
    return {sessionId,ageStatus:active?'LEGAL_ADULT':'REVOKED',status:'ACTIVE',permissions:[{name:'public-profile',enabled:allowed,managedBy:'PLAYER'}]};
  }};
  const service=consentService(store,{live:provider,test:{session:async()=>{throw Error('Wrong environment');}}});
  return {store,service,records,sourceKey,liveTarget,get lookups(){return lookups;},revokePermission(){allowed=false;},revokeSession(){active=false;},removeSource(){sourceMissing=true;}};
}
test('account recovery refreshes the live provider, preserves permissions and never trusts supplied IDs',async()=>{
  const f=server(),handler=createHandler(f.store,{consent:f.service,enforceConsent:true});
  const call=headers=>handler({rawPath:'/api/v1/consent/recover',requestContext:{http:{method:'POST',sourceIp:'test'}},headers:{...headers,'content-type':'application/json'},body:JSON.stringify({playerId:'intruder',sessionId:'forged',verified:true})});
  assert.equal((await call(f.liveTarget.headers)).statusCode,401);
  let response=await call({...f.liveTarget.headers,Authorization:'Bearer '+'c'.repeat(64)});
  assert.equal(response.statusCode,200);assert.equal(JSON.parse(response.body).sessionId,sessionId);assert.equal(JSON.parse(response.body).profileId,'owner');assert.equal(f.lookups,1);
  await f.service.recover(f.liveTarget,{id:'owner'},true);assert.equal(f.lookups,2,'retries revalidate rather than trusting a copied boolean');
  await assert.rejects(f.service.recover(f.liveTarget,{id:'intruder'},true),{status:404});
  f.revokePermission();await f.service.recover(f.liveTarget,{id:'owner'},true);
  await assert.rejects(f.service.authorize(f.liveTarget,['public-profile'],'owner',true),{status:403});
  f.revokeSession();await assert.rejects(f.service.recover(f.liveTarget,{id:'owner'},true),{status:403});
});
test('legacy recovery cannot cross environments or fall back to an older permissive session',async()=>{
  const f=server();
  await assert.rejects(f.service.recover(target,{id:'owner'}),{status:404});
  await assert.rejects(f.service.recover(target,{id:'owner'},true),{status:403});
  const source=f.records.get(f.sourceKey);delete source.environment;delete source.claimedAt;
  assert.equal((await f.service.recover(f.liveTarget,{id:'owner'},true)).restored,true,'legacy records use a live-provider check');
  f.records.clear();f.records.set(f.sourceKey,{...source,pk:'CONSENT#'+f.sourceKey});
  f.records.set('other',{...source,pk:'CONSENT#other',sessionId:'22222222-2222-4222-8222-222222222222'});
  await assert.rejects(f.service.recover(f.liveTarget,{id:'owner'},true),{status:409});
  f.records.delete('other');source.claimedAt=30;f.records.get(f.sourceKey).claimedAt=30;f.revokeSession();
  f.records.set('older',{...source,pk:'CONSENT#older',claimedAt:1});
  await assert.rejects(f.service.recover(f.liveTarget,{id:'owner'},true),{status:403});
  f.removeSource();await assert.rejects(f.service.recover(f.liveTarget,{id:'owner'},true),{status:409});
});

function client(){
  const data=new Map(),storage={getItem:key=>data.get(key)||null,setItem:(key,value)=>data.set(key,value)};
  let player={id:'owner',token:'c'.repeat(64)},permission={environment:'live',rankings:false,publicProfile:false,proof:'',recoverySuppressed:false},calls=0,paused=false,time=0,respond=async()=>({restored:true});
  const controller=createVerificationRecovery({native:true,origin:'api',storage,profile:()=>player,status:async()=>permission,recover:async p=>{calls++;assert.equal(p.id,'owner');return respond();},paused:()=>paused,now:()=>time});
  return {controller,data,get calls(){return calls;},set profile(v){player=v;},set permission(v){permission={...permission,...v};},set paused(v){paused=v;},set respond(v){respond=v;},advance(){time+=60001;}};
}
test('restored profiles recover once, scope the marker to environment, and expose no provider IDs',async()=>{
  const f=client();
  const first=f.controller.resume({discover:true}),second=f.controller.resume({discover:true});assert.equal(first,second);
  assert.equal(await first,true);assert.equal(f.calls,1);assert.match(f.controller.message,/restored/);
  assert.equal(await f.controller.resume({discover:true}),false);assert.equal(f.calls,1);
  assert.ok(!JSON.stringify([...f.data]).includes(sessionId));
  f.permission={environment:'test'};assert.equal(await f.controller.resume({discover:true}),true);assert.equal(f.calls,2);
  assert.equal(f.data.size,2,'test and live attempts are independent');
});
test('offline retries preserve the pending marker and resets or profile switches stop automatic recovery',async()=>{
  const f=client();f.respond=async()=>{throw Error('offline');};
  assert.equal(await f.controller.resume({explicit:true}),false);assert.match(f.controller.message,/game is safe/);
  assert.match([...f.data.values()][0],/pending/);assert.equal(await f.controller.resume({discover:true}),false);assert.equal(f.calls,1);
  f.advance();f.respond=async()=>({restored:true});assert.equal(await f.controller.resume(),true);
  f.permission={recoverySuppressed:true};assert.equal(await f.controller.resume({discover:true}),false);
  assert.equal(await f.controller.resume({explicit:true}),true,'explicit restore may reuse the chosen account');
  f.paused=true;assert.equal(await f.controller.resume({explicit:true}),false);f.paused=false;
  let resolve;f.respond=()=>new Promise(done=>{resolve=done;});const pending=f.controller.resume({explicit:true});await Promise.resolve();
  f.profile={id:'different',token:'d'.repeat(64)};resolve({restored:true});assert.equal(await pending,false);
  f.profile=null;assert.equal(await f.controller.resume({explicit:true}),false);
});
test('already verified, suppressed or unconfigured clients do not prompt another age check',async()=>{
  const f=client();f.permission={rankings:true,publicProfile:true,proof:'live.'+'a'.repeat(64)};
  assert.equal(await f.controller.resume({discover:true}),false);assert.equal(f.calls,0);
  f.permission={rankings:false,recoverySuppressed:true};assert.equal(await f.controller.resume({discover:true}),false);assert.equal(f.calls,0);
  f.permission={environment:'unknown',recoverySuppressed:false};assert.equal(await f.controller.resume({explicit:true}),false);
  const disabled=createVerificationRecovery({native:false,profile:()=>({id:'owner',token:'x'})});assert.equal(await disabled.resume({explicit:true}),false);
});
