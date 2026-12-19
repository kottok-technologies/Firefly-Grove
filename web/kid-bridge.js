// The Android SDK owns age capture. This bridge exposes capabilities and an app-specific
// backend credential only, never k-ID session IDs, parent data or claim tokens.
export function kidBridge(native=globalThis.FireflyKid,{setTimer=setTimeout,clearTimer=clearTimeout}={}){
  if(!native)return null;
  let serial=0;
  const pending=new Map();
  native.onmessage=event=>{
    let data;try{data=JSON.parse(event.data);}catch{return;}
    const entry=pending.get(data.id);if(!entry)return;
      pending.delete(data.id);clearTimer(entry.timer);
      if(data.ok===false)entry.reject(Error(data.error||'Privacy settings could not be updated.'));else entry.resolve(data);
  };
  return {request(operation='status',profile){
    return new Promise((resolve,reject)=>{
      const id='kid-'+(++serial);
      const timer=setTimer(()=>{pending.delete(id);reject(Error('Privacy permissions could not be checked. Please try again.'));},operation==='recover'?30000:5000);
      pending.set(id,{resolve,reject,timer});
      try{native.postMessage(JSON.stringify({id,operation,...(profile?{profile:{id:profile.id,token:profile.token}}:{})}));}
      catch(error){pending.delete(id);clearTimer(timer);reject(error);}
    });
  }};
}
const bridge=kidBridge();
export async function onlineConsent(path){
  if(!bridge){
    if(/Android/.test(globalThis.navigator?.userAgent||'')&&/; wv/.test(globalThis.navigator?.userAgent||''))throw Error('Online privacy permissions are unavailable in this WebView. Please update Android System WebView.');
    return {};
  }
  const status=await bridge.request();
  if(!status.rankings)throw Error('Online rankings are off. Manage access in Settings → Privacy & permissions.');
  if(!status.publicProfile)throw Error('Public profile is off. Online rankings also need Public profile. Manage access in Settings → Privacy & permissions.');
  if(path==='profile'&&!status.username)throw Error('Custom usernames are off. Manage access in Settings → Privacy & permissions.');
  if(!/^(?:live\.)?[a-f0-9]{64}$/.test(status.proof))throw Error(status.message||'Online permission verification is pending.');
  return {'X-Firefly-Consent':status.proof};
}
export async function showKidSettings(){if(bridge)await bridge.request('settings');}
export async function setupKidLeaderboards(){if(bridge)await bridge.request('leaderboards');}
export const hasKidSettings=!!bridge;

export async function requireCustomUsername(){
  if(!bridge)return;
  const status=await bridge.request();
  if(!status.username)throw Error('Custom usernames are off. Manage access in Privacy & permissions.');
}
export async function kidStatus(){return bridge?bridge.request():null;}
export async function recoverKidVerification(profile){return bridge?bridge.request('recover',profile):{restored:false};}

// Only a player credential restored from a private save is sent to native code.
// Native/server recovery owns SDK session IDs and verifies current provider state.
export function createVerificationRecovery({native=hasKidSettings,origin,storage,profile,status=kidStatus,recover=recoverKidVerification,optedIn=()=>true,paused=()=>false,onStatus=()=>{},now=()=>Date.now()}){
  let running=null,retryAt=0,message='';
  const scope=(environment,id)=>origin+'|'+environment+'|'+id;
  const storageKey=environment=>'firefly-verification-recovery-v1:'+environment;
  function read(environment){try{return JSON.parse(storage.getItem(storageKey(environment)));}catch{return null;}}
  function publish(text){message=text;onStatus(text);}
  function resume({explicit=false,discover=false}={}){
    if(running)return running;
    const player=profile();
    if(!native||!origin||!player?.id||!player.token||paused()||!explicit&&now()<retryAt)return Promise.resolve(false);
    const id=player.id;
    running=(async()=>{
      try{
        const permission=await status();
        if(!['test','live'].includes(permission?.environment)||profile()?.id!==id||paused())return false;
        const key=storageKey(permission.environment),owner=scope(permission.environment,id),marker=read(permission.environment);
        if(!explicit){
          if(permission.recoverySuppressed)return false;
          if(marker?.owner===owner&&marker.state==='done')return false;
          const pending=marker?.owner===owner&&marker.state==='pending';
          if(!pending&&(!discover||!optedIn()||permission.rankings&&permission.publicProfile&&permission.proof))return false;
        }
        storage.setItem(key,JSON.stringify({owner,state:'pending'}));
        publish('Restoring your saved age verification…');
        const result=await recover(player);
        if(profile()?.id!==id)return false;
        if(result?.restored!==true)throw Error('Verification could not be restored. Please retry.');
        storage.setItem(key,JSON.stringify({owner,state:'done'}));retryAt=0;
        publish('Your saved age verification is restored. Current privacy permissions still apply.');
        return true;
      }catch(error){retryAt=now()+60000;publish('Your game is safe. '+error.message+' You can retry restoring verification in Settings.');return false;}
    })().finally(()=>{running=null;});
    return running;
  }
  return {resume,get message(){return message;}};
}
