// Online participation is a choice; the native SDK and server remain the
// authority for every permission. No ages, email addresses, or claim tokens live here.
export const rankingsReady = status => !!status?.rankings && !!status?.publicProfile && /^(?:live\.)?[a-f0-9]{64}$/.test(status.proof);

export function createOnboarding({root,state,profile,native,status,rename,verify,persist,onFinished=()=>{},animate=()=>{}}){
  const document=root.ownerDocument;
  let step=null,checking=false,requested=false,after=null,generation=0;
  const $=id=>root.querySelector('#'+id);
  function screen(name){
    step=name;generation++;root.hidden=false;document.body.classList.add('onboarding-open');
    for(const id of ['landing-screen','puzzle-screen'])document.getElementById(id).inert=true;
    root.innerHTML=name==='nickname'
      ? '<div class="onboarding-card"><p class="eyebrow">STEP 2 OF 3 · YOUR LITTLE IDENTITY</p><h1 tabindex="-1">What should we call you?</h1><p>Keep this friendly nickname, or choose your own when your privacy settings allow it. Avoid your real name or contact details.</p><div class="onboarding-name" id="suggested-name"></div><form id="nickname-form"><label for="onboarding-name">Your nickname · 2–20 characters</label><input id="onboarding-name" minlength="2" maxlength="20" autocomplete="nickname" required disabled><button class="primary" id="nickname-save" disabled>Use this nickname</button></form><p id="nickname-status" role="status">Checking nickname permissions…</p><button class="secondary" id="nickname-generated">Keep my generated nickname</button><p class="onboarding-small">Your nickname stays on this device unless you choose to join online features.</p></div>'
      : '<div class="onboarding-card"><p class="eyebrow">STEP 3 OF 3 · ENTIRELY UP TO YOU</p><h1 tabindex="-1">A little friendly competition?</h1><p>Join the daily hearts and speed leaderboards, or enjoy the puzzles on your own.</p><ul><li>Your nickname and scores will be visible to other players.</li><li>k-ID handles age verification and any grownup approval. It may ask for an email or another method based on your age and location.</li><li>You can finish this later in Settings.</li></ul><p id="online-setup-status" role="status" aria-live="polite"></p><button class="primary" id="online-setup">Set up leaderboards</button><button class="secondary" id="online-skip">Play without leaderboards</button></div>';
    animate(root);root.querySelector('h1').focus();
  }
  function finish(enabled){
    state.onboardingVersion=1;delete state.onboardingStep;state.onlineRankings=enabled;persist();
    step=null;generation++;root.hidden=true;root.replaceChildren();document.body.classList.remove('onboarding-open');
    for(const id of ['landing-screen','puzzle-screen'])document.getElementById(id).inert=false;
    const callback=enabled?after:null;after=null;onFinished(enabled);callback?.();
  }
  async function nickname(){
    screen('nickname');const current=generation;
    $('suggested-name').textContent=profile.name;$('onboarding-name').value=profile.name;
    $('nickname-generated').onclick=()=>{state.onboardingStep='online';persist();online();};
    $('nickname-form').onsubmit=async event=>{
      event.preventDefault();$('nickname-save').disabled=$('nickname-generated').disabled=true;
      try{await rename($('onboarding-name').value);if(current!==generation)return;state.onboardingStep='online';persist();online();}
      catch(error){if(current===generation)$('nickname-status').textContent=error.message;}
      finally{if(current===generation)$('nickname-save').disabled=$('nickname-generated').disabled=false;}
    };
    try{
      const permission=await status();if(current!==generation)return;
      $('onboarding-name').disabled=$('nickname-save').disabled=!permission?.username;
      $('nickname-status').textContent=permission?.username?'You can change this again in Settings.':'Your privacy settings use a generated nickname. You can manage name permissions later.';
    }catch{if(current===generation)$('nickname-status').textContent='Your generated nickname is ready. You can choose a different name later in Settings.';}
  }
  function online(callback=null){
    after=callback;requested=false;screen('online');
    $('online-skip').onclick=()=>finish(false);
    $('online-setup').onclick=async()=>{
      if(checking)return;requested=true;
      const current=generation;checking=true;$('online-setup').disabled=true;
      try{
        const permission=await status();if(current!==generation)return;
        if(rankingsReady(permission)){finish(true);return;}
        $('online-setup-status').textContent='Follow k-ID’s verification steps, then return here. Both Leaderboards and rankings and Public profile need to be on. You can keep playing while approval is pending.';
        await verify();
      }catch(error){if(current===generation)$('online-setup-status').textContent=error.message+' You can play without leaderboards and try again later.';}
      finally{checking=false;if(current===generation){$('online-setup').disabled=false;$('online-setup').textContent='Continue verification';}}
    };
  }
  return {
    start(){
      if(!native||state.onboardingVersion===1)return false;
      // Returning players keep their game; setup remains available in Settings.
      if(state.game||state.completed>0||state.level>1){state.onboardingVersion=1;persist();return false;}
      if(state.onboardingStep==='online')online();else void nickname();return true;
    },
    online,
    cancel(){
      if(!step||state.onboardingVersion!==1)return false;
      after=null;finish(state.onlineRankings===true);return true;
    },
    async refresh(){
      if(step!=='online'||!requested||checking)return;
      const current=generation;
      try{
        const permission=await status();if(current!==generation)return;
        if(rankingsReady(permission))finish(true);
        else{
          const detail=!permission?.rankings||!permission?.publicProfile
            ? 'Both Leaderboards and rankings and Public profile still need permission.'
            : permission?.message||'Online verification is still pending.';
          $('online-setup-status').textContent=detail+' You can play now and finish later in Settings.';
        }
      }catch(error){if(current===generation)$('online-setup-status').textContent=error.message;}
    },
    get active(){return step!==null;}
  };
}
