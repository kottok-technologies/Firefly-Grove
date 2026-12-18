export const PLACEMENT_TIERS=Object.freeze([
  {through:1,hints:5,reveals:3},
  {through:3,hints:3,reveals:2},
  {through:10,hints:1,reveals:1}
]);
export function placementPrize(rank){
  return Number.isInteger(rank)&&rank>0?PLACEMENT_TIERS.find(tier=>rank<=tier.through)||null:null;
}
export function rewardClosesAt(day,board){
  // A speed run may start just before midnight and last another 36 hours.
  return Date.parse(day+'T00:00:00Z')+86400000+(board==='speed'?36*3600000:0);
}
export function placementRewards({state,origin,profile,api,persist,now=()=>Date.now()}){
  state.placementReceipts ||= {};
  state.placementCollections ||= {};
  const pending=new Map();
  let collecting=null,nextCheck=0;
  const owner=id=>origin+'|'+id;
  function apply(receipts,id,checkpoint){
    if(profile.id!==id)throw Error('The player profile changed. Retry rewards for your current profile.');
    for(const receipt of receipts){
      const tier=placementPrize(receipt?.rank);
      if(!tier||!['hearts','speed'].includes(receipt.board)||!/^\d{4}-\d{2}-\d{2}$/.test(receipt.day)||receipt.id!==receipt.board+':'+receipt.day||receipt.hints!==tier.hints||receipt.reveals!==tier.reveals)throw Error('The leaderboard returned an invalid reward. Please retry.');
    }
    if(new Set(receipts.map(receipt=>receipt.id)).size!==receipts.length)throw Error('Duplicate rewards in collection response.');
    const added=receipts.filter(receipt=>!state.placementReceipts[owner(id)+'|'+receipt.id]);
    const before={hints:state.hints,reveals:state.reveals},previous=state.placementCollections[owner(id)];
    for(const receipt of added){
      state.hints+=receipt.hints;state.reveals+=receipt.reveals;
      state.placementReceipts[owner(id)+'|'+receipt.id]=true;
    }
    if(checkpoint)state.placementCollections[owner(id)]=checkpoint;
    // Inventory, receipt markers and the completed sweep checkpoint share one
    // snapshot. A failed save can safely retry permanent server receipts.
    try{if(added.length||checkpoint)persist();}catch(error){
      Object.assign(state,before);
      for(const receipt of added)delete state.placementReceipts[owner(id)+'|'+receipt.id];
      if(previous===undefined)delete state.placementCollections[owner(id)];else state.placementCollections[owner(id)]=previous;
      throw error;
    }
    return added;
  }
  function claim(board,day){
    const requestKey=owner(profile.id)+'|'+board+':'+day;
    if(pending.has(requestKey))return pending.get(requestKey);
    const id=profile.id;
    const request=(async()=>{
      const receipt=await api('rewards/claim',{method:'POST',profile,body:{board,day}});
      return {receipt,added:apply([receipt],id).length>0};
    })().finally(()=>{pending.delete(requestKey);});
    pending.set(requestKey,request);return request;
  }
  function collect({canContinue=()=>true,force=false}={}){
    if(collecting)return collecting;
    if(!origin||!profile.id||!canContinue()||!force&&now()<nextCheck)return Promise.resolve({added:[]});
    const id=profile.id,previous=state.placementCollections[owner(id)],added=[];
    const validDay=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'));
    // Revisit recent days for the speed board's later unlock. First use catches
    // up the full server-bounded 90-day window, including other-device scores.
    let since=validDay(previous?.through)?new Date(Date.parse(previous.through+'T00:00:00Z')-2*86400000).toISOString().slice(0,10):undefined;
    let before,through;
    nextCheck=now()+5*60000;
    collecting=(async()=>{
      try{
        for(let page=0;page<7;page++){
          if(!canContinue()||profile.id!==id)throw Error('Reward collection paused.');
          const result=await api('rewards/collect',{method:'POST',profile,body:{...(since?{since}:{}),...(before?{before}:{})}});
          if(!canContinue()||profile.id!==id)throw Error('Reward collection paused.');
          if(!Array.isArray(result.receipts)||result.receipts.length>28||!validDay(result.through)||!validDay(result.since)||result.nextBefore!==null&&(!validDay(result.nextBefore)||before&&result.nextBefore>=before))throw Error('Invalid reward collection response.');
          through ||= result.through;
          added.push(...apply(result.receipts,id,result.nextBefore===null?{through}:null));
          if(result.nextBefore===null)return {added,profileId:id};
          before=result.nextBefore;since=result.since;
        }
        throw Error('Reward collection will continue on the next check.');
      }catch(error){nextCheck=now()+(error.status===404?10:1)*60000;return {added,error,profileId:id};}
    })().finally(()=>{collecting=null;});
    return collecting;
  }
  return {claim,collect,has:receipt=>!!state.placementReceipts[owner(profile.id)+'|'+receipt.id]};
}
