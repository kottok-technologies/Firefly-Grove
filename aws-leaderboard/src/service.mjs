import {ConsentError} from './kid-core.mjs';
import {privacyDocument} from '../../web/privacy-policy.js';
import {termsDocument} from '../../web/terms-of-service.js';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {createDailyGame,dailyKey} from './daily.js';
import {validateJourneyCompletion} from './journey.mjs';
import {placementPrize,rewardClosesAt} from '../../web/placement-rewards.js';
export class ApiError extends Error{constructor(status,message){super(message);this.status=status;}}
export const hash=value=>createHash('sha256').update(value).digest('hex');
export function normalizeName(name){
  if(typeof name!=='string')throw new ApiError(400,'Choose a nickname.');
  const clean=name.normalize('NFC').trim().replace(/\s+/g,' ');
  if(!/^[\p{L}\p{N} ._'’-]{2,20}$/u.test(clean))throw new ApiError(400,'Use 2–20 letters, numbers, spaces, or simple punctuation.');return clean;
}
export function validateFinds(day,finds){
  if(!Array.isArray(finds)||finds.length<8||finds.length>10)throw new ApiError(400,'Find all eight fireflies with at most two mistakes.');
  const game=createDailyGame(day),found=new Set();let mistakes=0;
  for(const [index,cell] of finds.entries()){
    if(!Number.isInteger(cell)||cell<0||cell>=64)throw new ApiError(400,'Invalid cell in the run.');
    if(game.solution[Math.floor(cell/8)]===cell%8){if(found.has(cell))throw new ApiError(400,'A firefly was counted twice.');found.add(cell);}
    else if(++mistakes>=3)throw new ApiError(400,'A failed run cannot finish.');
    if(found.size===8&&index!==finds.length-1)throw new ApiError(400,'The run continued after completion.');
  }
  if(found.size!==8)throw new ApiError(400,'The daily puzzle is not solved.');return mistakes;
}
const playerView=p=>({id:p.id,name:p.name,tag:p.id.slice(0,4).toUpperCase()});
const headers={'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff','access-control-allow-origin':'*','access-control-allow-methods':'GET, POST, PUT, OPTIONS','access-control-allow-headers':'Content-Type, Authorization, X-Firefly-Consent'};
export function createHandler(store,{now=()=>Date.now(),consent=null,enforceConsent=false}={}){
  return async event=>{
    const respond=(data,statusCode=200)=>({statusCode,headers,body:JSON.stringify(data)});
    try{
      const method=event.requestContext?.http?.method||event.httpMethod,path=(event.rawPath||event.path||'').replace(/\/$/,'');
      if(method==='OPTIONS')return {statusCode:204,headers,body:''};
      const legalDocument = path === '/terms-of-service.html' ? termsDocument
        : ['/api/v1/privacy', '/privacy-policy.html'].includes(path) ? privacyDocument : null;
      if(legalDocument&&['GET','HEAD'].includes(method))return {statusCode:200,headers:{'content-type':'text/html; charset=utf-8','cache-control':'public, max-age=300','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",'referrer-policy':'no-referrer'},body:method==='HEAD'?'':legalDocument};
      const time=now(),today=dailyKey(new Date(time));
      if(path==='/api/v1/health'&&method==='GET')return respond({ok:true,version:'speed-v1',day:today,provider:'aws',journeyHearts:'journey-v4'});
      const body=()=>{
        const contentType=event.headers?.['content-type']||event.headers?.['Content-Type']||'';
        if(!contentType.startsWith('application/json'))throw new ApiError(415,'Send JSON data.');
        const bytes=Buffer.from(event.body||'',event.isBase64Encoded?'base64':'utf8');
        if(bytes.length>8192)throw new ApiError(413,'Request is too large.');
        try{const result=JSON.parse(bytes.toString('utf8'));if(!result||typeof result!=='object'||Array.isArray(result))throw Error();return result;}catch{throw new ApiError(400,'Invalid JSON data.');}
      };
      const limit=async(key,max,period)=>{if(await store.limit(key,max,period,time)>max)throw new ApiError(429,'Too many requests. Please wait before trying again.');};
      const authenticate=async(required=true)=>{
        const auth=event.headers?.authorization||event.headers?.Authorization||'',token=auth.startsWith('Bearer ')?auth.slice(7):'';
        const player=/^[a-f0-9]{64}$/.test(token)?await store.playerByToken(hash(token)):null;
        if(!player&&required)throw new ApiError(401,'Create a player profile to race online.');return player;
      };
      const ipHash=hash(event.requestContext?.http?.sourceIp||'unknown');
      if(path.startsWith('/api/v1/consent/')&&method==='POST'){
        if(!consent)throw new ConsentError(503,'k-ID server verification is not configured yet.');
        await limit('consent:'+ipHash,30,60000);
        if(path==='/api/v1/consent/recover'){
          const player=await authenticate();
          await limit('consent-recover:'+player.id,10,60000);
          return respond(await consent.recover(event,player,enforceConsent));
        }
        if(path==='/api/v1/consent/claim')return respond(await consent.claim(event,body()));
        if(path==='/api/v1/consent/session')return respond(await consent.signal(event));
        if(path==='/api/v1/consent/delete')return respond(await consent.remove(event));
        throw new ApiError(404,'Endpoint not found.');
      }
      const needsConsent=enforceConsent||!!(event.headers?.['x-firefly-consent']||event.headers?.['X-Firefly-Consent']);
      const checkConsent=async(names,playerId)=>{
        if(!needsConsent)return;
        if(!consent)throw new ConsentError(503,'k-ID server verification is not configured yet.');
        return consent.authorize(event,names,playerId,enforceConsent);
      };
      const rankingPermissions=['leaderboard-and-rankings','public-profile'];
      if(['/api/v1/leaderboard','/api/v1/hearts'].includes(path)&&method==='GET'){
        const day=event.queryStringParameters?.day||today;
        if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day+'T00:00:00Z'))||dailyKey(new Date(day+'T00:00:00Z'))!==day||day>today||Date.parse(day+'T00:00:00Z')<Date.parse(today+'T00:00:00Z')-90*86400000)throw new ApiError(400,'Choose a UTC date within the last 90 days.');
        const player=await authenticate(false);
        await checkConsent(rankingPermissions,player?.id);
        await limit('read:'+(player?.id||ipHash),180,60000);
        return respond(path==='/api/v1/hearts'?await store.heartsBoard(day,player?.id):await store.board(day,player?.id));
      }
      if(path==='/api/v1/players'&&method==='POST'){
        await limit('register:'+ipHash,10,3600000);
        const access=await checkConsent(rankingPermissions);
        const input=body();
        const custom=!needsConsent||access.session.permissions.some(p=>p.name==='custom-username'&&p.enabled===true&&['PLAYER','GUARDIAN'].includes(p.managedBy));
        const name=custom?normalizeName(input.name):'Firefly'+randomBytes(4).toString('hex'),id=randomUUID(),token=randomBytes(32).toString('hex');
        await store.createPlayer({id,name,tokenHash:hash(token),createdAt:time},access?.key);return respond({...playerView({id,name}),token},201);
      }
      const player=await authenticate();
      await checkConsent(rankingPermissions,player.id);
      if(path==='/api/v1/rewards/collect'&&method==='POST'){
        await limit('reward-collect:'+player.id,12,60000);
        const input=body(),dayMs=86400000,todayMs=Date.parse(today+'T00:00:00Z');
        const date=offset=>dailyKey(new Date(todayMs+offset*dayMs));
        const validDay=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&dailyKey(new Date(value+'T00:00:00Z'))===value;
        const before=input.before??date(-1),requestedSince=input.since??date(-90);
        if(!validDay(before)||!validDay(requestedSince)||before>=today||requestedSince>=today)throw new ApiError(400,'Choose past UTC dates for reward collection.');
        const accountSince=Number.isSafeInteger(player.createdAt)&&player.createdAt>=0&&player.createdAt<=time?dailyKey(new Date(player.createdAt)):date(-90);
        const since=[requestedSince,date(-90),accountSince].sort().at(-1),entries=[];
        let cursor=Date.parse(before+'T00:00:00Z'),oldest=Date.parse(since+'T00:00:00Z');
        for(let count=0;count<14&&cursor>=oldest;count++,cursor-=dayMs){
          const day=dailyKey(new Date(cursor));
          for(const board of ['hearts','speed'])if(time>=rewardClosesAt(day,board))entries.push({board,day});
        }
        const receipts=[];
        for(const entry of await store.placementCandidates(player.id,entries)){
          if(entry.receipt){receipts.push(entry.receipt);continue;}
          const rank=await store.placementRank(entry.board,entry.day,player.id,entry.mine),prize=placementPrize(rank);
          if(prize)receipts.push(await store.savePlacementReward(player.id,{
            id:entry.board+':'+entry.day,board:entry.board,day:entry.day,rank,hints:prize.hints,reveals:prize.reveals
          }));
        }
        return respond({receipts,since,through:today,nextBefore:cursor>=oldest?dailyKey(new Date(cursor)):null});
      }
      if(path==='/api/v1/rewards'&&method==='GET'||path==='/api/v1/rewards/claim'&&method==='POST'){
        await limit('reward:'+player.id,60,60000);
        const {board,day}=method==='GET'?event.queryStringParameters||{}:body();
        if(!['speed','hearts'].includes(board)||typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day+'T00:00:00Z'))||dailyKey(new Date(day+'T00:00:00Z'))!==day)throw new ApiError(400,'Choose a leaderboard and a valid UTC date.');
        const receipt=await store.getPlacementReward(player.id,board,day);
        if(receipt)return respond(method==='GET'?{status:'eligible',rank:receipt.rank,receipt}:receipt);
        const unlocksAt=rewardClosesAt(day,board);
        if(time<unlocksAt){if(method==='GET')return respond({status:'pending',unlocksAt});throw new ApiError(409,'These standings are still open. Return after the reward unlocks.');}
        if(time>=Date.parse(day+'T00:00:00Z')+91*86400000){if(method==='GET')return respond({status:'expired'});throw new ApiError(410,'The 90-day reward claim window has ended.');}
        const rank=await store.placementRank(board,day,player.id),prize=placementPrize(rank);
        if(!prize){if(method==='GET')return respond({status:'ineligible'});throw new ApiError(409,'Only a top 10 placement earns a reward.');}
        if(method==='GET')return respond({status:'eligible',rank,hints:prize.hints,reveals:prize.reveals});
        return respond(await store.savePlacementReward(player.id,{id:board+':'+day,board,day,rank,hints:prize.hints,reveals:prize.reveals}));
      }
      if(path==='/api/v1/journey/finish'&&method==='POST'){
        await limit('journey-finish:'+player.id,120,60000);
        const input=body();
        if(input.day!==today)throw new ApiError(410,'Hearts must upload on the UTC day the level was completed.');
        const replayStarted=Date.now();
        const replayContext={requestId:event.requestContext?.requestId,level:Number.isInteger(input.level)?input.level:null,version:['journey-v1','journey-v2','journey-v3','journey-v4'].includes(input.version)?input.version:'unknown'};
        console.info('Journey replay started',replayContext);
        const completion=validateJourneyCompletion(input);
        console.info('Journey replay completed',{...replayContext,replayMs:Date.now()-replayStarted});
        const result=await store.finishJourney({...completion,playerId:player.id,day:today});
        return respond({...result,day:today,...await store.standing('hearts',today,player.id)});
      }
      if(path==='/api/v1/profile'&&method==='GET')return respond(playerView(player));
      if(path==='/api/v1/profile'&&method==='PUT'){
        await checkConsent(['custom-username'],player.id);
        await limit('rename:'+player.id,10,3600000);const name=normalizeName(body().name);await store.rename(player.id,name);return respond(playerView({...player,name}));
      }
      if(path==='/api/v1/runs'&&method==='POST'){
        await limit('start:'+player.id,60,3600000);const input=body();
        if(input.day!==today||input.version!=='speed-v1')throw new ApiError(409,'Start today’s puzzle with the latest app.');
        const puzzle=createDailyGame(today),run={id:randomUUID(),playerId:player.id,day:today,version:'speed-v1',status:'active',startedAt:time};
        await store.startRun(run);return respond({id:run.id,day:today,version:run.version,seed:puzzle.seed,size:8,startedAt:time},201);
      }
      if(path==='/api/v1/finish'&&method==='POST'){
        await limit('finish:'+player.id,120,3600000);const input=body();
        if(typeof input.runId!=='string'||input.runId.length>64)throw new ApiError(400,'Missing ranked run.');
        let run=await store.getRun(player.id,input.runId);
        if(!run)throw new ApiError(404,'Ranked run not found for this player.');
        if(run.status==='retired')throw new ApiError(409,'This run was replaced by a newer attempt.');
        if(run.status==='active'){
          const maxRunMs=36*3600000;
          const ticketAgeMs=time-run.startedAt;
          if(ticketAgeMs<1||ticketAgeMs>maxRunMs)throw new ApiError(409,'This run has expired. Start a new race.');
          // Existing releases omit elapsedMs and retain server timing.
          const elapsedMs=input.elapsedMs===undefined?ticketAgeMs:input.elapsedMs;
          if(!Number.isSafeInteger(elapsedMs)||elapsedMs<1||elapsedMs>maxRunMs)throw new ApiError(400,'Invalid race time.');
          const mistakes=validateFinds(run.day,input.finds);
          run=await store.finishRun({...run,status:'finished',finishedAt:time,elapsedMs,mistakes});
        }
        const board=await store.standing('speed',run.day,player.id);return respond({day:run.day,elapsedMs:run.elapsedMs,mistakes:run.mistakes,mine:board.mine,total:board.total});
      }
      throw new ApiError(404,'Endpoint not found.');
    }catch(error){
      if(error instanceof ApiError||error instanceof ConsentError)return respond({error:error.message},error.status);
      console.error('Leaderboard request failed',{name:error.name});return respond({error:'The leaderboard is temporarily unavailable. Please retry.'},503);
    }
  };
}
