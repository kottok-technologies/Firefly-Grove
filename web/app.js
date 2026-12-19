import {showKidSettings,setupKidLeaderboards,hasKidSettings,requireCustomUsername,kidStatus,createVerificationRecovery} from './kid-bridge.js';
import {createOnboarding} from './onboarding.js';
import {createCelebrations} from './celebrations.js';
import {createMotion} from './motion.js';
import {createFireflyPlayer} from './firefly-player.js';
import {cloudBridge} from './cloud-bridge.js';
import {rewardBridge} from './reward-bridge.js';
import {cloudManager} from './cloud.js';
import {parseDeviceBackup} from './cloud-state.js';
import {hintFocus,renderHintBoard} from './hint-overlay.js';
import {initializeHeartFinds,heartsManager} from './hearts.js';
import {profileManager} from './profile.js';
import {placementRewards} from './placement-rewards.js';
import {renderPlacementRewards} from './placement-ui.js';
import {renderDialog} from './dialogs.js';
import {raceApi,LEADERBOARD_ORIGIN} from './leaderboard-client.js';
import { createGame, applyMove, findHint, isTarget, levelConfig, regionPalette } from './engine.js';
import { cellsAlongSegment, paintNotes } from './gestures.js';
import { TRAINING_SEED, trainingStep } from './training.js';
import {dailyKey,createDailyGame,beginDailyRun,dailyElapsed,freezeDailyRun,recordDailyResult,formatSpeed} from './daily.js';
const $ = id => document.getElementById(id);
const rewardAds=rewardBridge();
let rewardPending=false;
const STORAGE = 'firefly-grove-v1';
const DOUBLE_TAP_MS = 600;
const CARE_PACKAGE_LEVELS = 10;
const palette = regionPalette.map(color=>color.hex);
const fly = '<span class="firefly-arrival"><img class="firefly-sprite" src="./assets/firefly.png?v=3" alt="" aria-hidden="true" draggable="false" width="256" height="256" decoding="async"></span>';
const cross = '<svg class="cross-mark" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke-linecap="round"><g stroke="#fffdec" stroke-width="6"><path class="cross-line" pathLength="1" d="M8 8 24 24"/><path class="cross-line cross-second" pathLength="1" d="M24 8 8 24"/></g><g stroke="#234536" stroke-width="3.5"><path class="cross-line" pathLength="1" d="M8 8 24 24"/><path class="cross-line cross-second" pathLength="1" d="M24 8 8 24"/></g></svg>';
const defaults = () => ({ version:1, installSeed:crypto.getRandomValues(new Uint32Array(1))[0], level:1, completed:0, hints:3, reveals:2, game:null, settings:{ autoCross:false, haptics:true } });
let state;
let cloud=null,cloudChoiceCancel=null,restoringCloud=false,nativePaused=false,onboarding=null,verificationRecovery=null;
try { state=JSON.parse(localStorage.getItem(STORAGE)); if(state?.version!==1 || !Number.isInteger(state.level) || !state.settings) state=null; } catch {}
state ||= defaults();
delete state.settings.targetMode;
state.puzzleKeys ||= [];
state.dailyRecords ||= {};
// Keep test-server identities separate from real online profiles.
state.leaderboardProfiles ||= {};
state.onlineRankings ??= hasKidSettings?!!state.leaderboardProfiles[LEADERBOARD_ORIGIN]?.token:true;
function onlineAllowed(){return !hasKidSettings||state.onlineRankings===true;}
function onlineApi(path,options){
  if(!onlineAllowed())return Promise.reject(Error('Online leaderboards are off. Choose Leaderboard setup in Settings.'));
  return raceApi(path,options);
}
const profiles=profileManager({profiles:state.leaderboardProfiles,origin:LEADERBOARD_ORIGIN,api:onlineApi,persist:()=>save()});
state.leaderboardProfile=profiles.profile;
const hearts=heartsManager({state,origin:LEADERBOARD_ORIGIN,profile:profiles.profile,ensureOnline:profiles.ensureOnline,api:onlineApi,persist:()=>save()});
const prizes=placementRewards({state,origin:LEADERBOARD_ORIGIN,profile:profiles.profile,api:onlineApi,persist:()=>{
  if(restoringCloud)throw Error('Your save is changing. Please reopen rewards after restoring.');
  if(mode==='daily')state.dailyRun=game;else state.game=game;
  localStorage.setItem(STORAGE,JSON.stringify(state));try{cloud?.changed();}catch{}
}});
const puzzleKey = puzzle => puzzle.size + ':' + puzzle.regions.map(r=>r.toString(36)).join('');
let game=state.game, busy=false, tick=Date.now(), pendingTap=null, worker=null, isPlaying=false;
let renderedGame=null, idleTimer=null;
let mode='journey',lesson=null;
if(game&&!game.completed)initializeHeartFinds(game);
let drag=null,suppressDragClick=false;
const mistakeTimers=new WeakMap();
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
const motion=createMotion(document,reducedMotion);
const fireflies=createFireflyPlayer();
const celebrations=createCelebrations({stage:$('board-celebrations'),player:createFireflyPlayer(),reducedMotion,announce:text=>message(text)});
function stopIdle(){
  clearTimeout(idleTimer);idleTimer=null;
  fireflies.stop('idle');
}
function finishCellMotion(){
  fireflies.stop('found');
  $('board').querySelectorAll('.just-found,.just-crossed').forEach(cell=>cell.classList.remove('just-found','just-crossed'));
}
function scheduleIdle(){
  clearTimeout(idleTimer);
  if(!isPlaying||game?.completed||nativePaused||document.hidden||reducedMotion.matches||$('modal').open)return;
  idleTimer=setTimeout(()=>{
    const sprites=[...$('board').querySelectorAll('.target:not(.just-found) .firefly-sprite:not([data-firefly-motion])')];
    if(sprites.length){
      const sprite=sprites[Math.floor(Math.random()*sprites.length)];
      fireflies.play(sprite,'idle');
    }
    scheduleIdle();
  },2400+Math.random()*4200);
}
reducedMotion.addEventListener('change',()=>{
  celebrations.clear();
  stopIdle();
  finishCellMotion();
  scheduleIdle();
});
if(game&&!game.completed&&game.size!==levelConfig(game.level,game.generation||'journey-v1').size){
  state.previousPuzzle=game;game=null;
  $('home-note').hidden=false;
  $('home-note').textContent='Your level will use the new smaller grid. Your tools and milestone progress are kept.';
}
let activeHint=null,messageTimer=null;
const modal=$('modal');
function save(){ if(restoringCloud)return;if(mode==='daily')state.dailyRun=game;else state.game=game; try { localStorage.setItem(STORAGE,JSON.stringify(state));cloud?.changed(); } catch { message('Your browser cannot save progress. Keep this tab open to continue your game.',true); } }
function message(text,important=false){
  const status=$('game-status');status.textContent=text;
  clearTimeout(messageTimer);status.classList.toggle('show-toast',important);
  if(important)messageTimer=setTimeout(()=>status.classList.remove('show-toast'),4000);
}
function finishHint(){
  if(!activeHint)return;
  const hint=activeHint;activeHint=null;hint.cleanup();
  document.body.classList.remove('hint-preview-open');modal.classList.remove('hint-overlay');
  modal.removeAttribute('aria-labelledby');modal.removeAttribute('aria-describedby');
  if(hint.game===game&&isPlaying&&!reducedMotion.matches)for(const i of hint.foundCells)playFound($('board').children[i]);
  if(hint.onContinue)hint.onContinue();
}
function showHint(hint,kind){
  dialog('hintDetails');finishCellMotion();
  $('hint-title').textContent=kind==='reveals'?'A FIREFLY REVEALED':'A LITTLE GUIDANCE';
  $('full-explanation').textContent=hint.text;
  for(const color of hint.colors||[]){
    const chip=document.createElement('span');chip.className='hint-color';chip.style.background=palette[color];chip.textContent=regionPalette[color].name;$('hint-colors').append(chip);
  }
  modal.classList.add('hint-overlay');modal.setAttribute('aria-labelledby','hint-title');modal.setAttribute('aria-describedby','full-explanation');
  document.body.classList.add('hint-preview-open');
  activeHint={game,foundCells:hint.target?hint.cells:[],cleanup:renderHintBoard($('hint-board-stage'),$('board'),hintFocus(game,hint),hint.cells)};
  $('hint-continue').onclick=close;$('hint-continue').focus();
}
function outOfLives(){return isPlaying&&game?.lives<=0;}
function dialog(name,values){
  celebrations.clear();
  cancelTap();cancelDrag();stopIdle();$('game-status').classList.remove('show-toast');
  $('close-modal').hidden=outOfLives();
  const replacing=modal.open;
  renderDialog($('modal-content'),name,values);
  if(!modal.open)modal.showModal();
  if(replacing)motion.enter($('modal-content'));
}
function cancelCloudChoice(){const cancel=cloudChoiceCancel;cloudChoiceCancel=null;if(cancel)void cancel();}
function close(){if(rewardPending)rewardAds?.cancel();cancelCloudChoice();modal.close();finishHint();tick=Date.now();scheduleIdle();}
$('close-modal').onclick=()=>{if(!outOfLives())close();};
modal.addEventListener('close',()=>{if(!modal.open){cancelCloudChoice();finishHint();tick=Date.now();scheduleIdle();}});
modal.addEventListener('cancel',e=>{if(outOfLives()||cloudChoiceCancel&&cloud?.status().working)e.preventDefault();});
function cancelTap(){pendingTap=null;}
function cancelDrag(){
  const previous=drag;drag=null;
  $('board').classList.remove('dragging');
  if(previous&&$('board').hasPointerCapture(previous.id))$('board').releasePointerCapture(previous.id);
  if(previous?.changed)save();
}
function renderHome(){
  const config=state.game&&!state.game.completed?levelConfig(state.game.level,state.game.generation||'journey-v1'):levelConfig(state.level);
  const journey=state.game;
  $('play-label').textContent=journey&&!journey.completed?`Continue level ${journey.level}`:state.level===1?'Begin training':`Play level ${state.level}`;
  $('play-meta').textContent=`${config.size} × ${config.size} · ${config.givens===2?'Two starter fireflies':config.givens===1?'One starter firefly':config.label}`;
  $('hearts-home-status').textContent=!onlineAllowed()?'Online rankings are optional. Set them up whenever you like.':hearts.pending().length?`${hearts.pending().length} completed ${hearts.pending().length===1?'level':'levels'} awaiting upload today`:'Earn 1–3 hearts for each journey level you finish.';
  $('home-hints').textContent=state.hints;$('home-reveals').textContent=state.reveals;
  $('progress').style.width=`${state.completed%CARE_PACKAGE_LEVELS/CARE_PACKAGE_LEVELS*100}%`;
  $('milestone-text').textContent=`${CARE_PACKAGE_LEVELS-state.completed%CARE_PACKAGE_LEVELS} more ${CARE_PACKAGE_LEVELS-state.completed%CARE_PACKAGE_LEVELS===1?'level':'levels'} to your next care package.`;
  const day=dailyKey(),record=state.dailyRecords[day],run=state.dailyRun?.dailyDay===day?state.dailyRun:null;
  $('daily-date').textContent=new Date(day+'T00:00:00Z').toLocaleDateString(undefined,{month:'short',day:'numeric',timeZone:'UTC'});
  $('daily-best').textContent=record?`Personal best ${formatSpeed(record.bestMs)} · ${record.finishes} ${record.finishes===1?'finish':'finishes'}`:'Set your first time today';
  $('daily-label').textContent=run?.completed?'Replay today’s puzzle':run?.lives<=0?'Try today again':run?.startedAt!=null?'Continue daily run':'Play daily puzzle';
  const previous=state.dailyRun;
  $('daily-previous').hidden=!(previous&&previous.dailyDay!==day&&previous.startedAt!==null&&!previous.completed&&previous.lives>0);
  if(!$('daily-previous').hidden)$('daily-previous').textContent=`Continue unfinished run · ${previous.dailyDay}`;
}
function showHome(){
  celebrations.clear();
  cancelTap();cancelDrag();close();isPlaying=false;stopIdle();finishCellMotion();
  motion.screen(()=>{document.body.classList.remove('playing');$('puzzle-screen').hidden=true;$('landing-screen').hidden=false;$('play').focus();return $('landing-screen');},'back');
  tick=Date.now();save();renderHome();
}
window.returnToLanding=()=>{if(onboarding?.active)return onboarding.cancel();if(!isPlaying)return false;showHome();return true;};
$('back-home').onclick=showHome;
$('play').onclick=async()=>{
  if(busy)return;
  cancelTap();cancelDrag();save();mode='journey';game=state.game;
  isPlaying=true;motion.screen(()=>{$('landing-screen').hidden=true;$('puzzle-screen').hidden=false;document.body.classList.add('playing');return $('puzzle-screen');});tick=Date.now();
  if(!game||game.completed)await newLevel();else{render();message('Welcome back. Every row, column, and color holds exactly one firefly.');}
  scheduleIdle();
  if(isPlaying&&game?.lives<=0)showLoss();
};
async function enterDaily(day,fresh=false,ranked=false){
  if(busy)return;
  cancelTap();cancelDrag();save();mode='daily';
  game=!fresh&&state.dailyRun?.dailyDay===day?state.dailyRun:null;
  isPlaying=true;motion.screen(()=>{$('landing-screen').hidden=true;$('puzzle-screen').hidden=false;document.body.classList.add('playing');return $('puzzle-screen');});tick=Date.now();
  if(!game||game.completed||game.lives<=0)await newDailyRun(day,ranked);
  else{beginDailyRun(game);render();save();message('Daily speed run: no tools or automatic crosses. The clock keeps running if you leave.');}
  scheduleIdle();
}
$('daily-play').onclick=()=>{
  if(busy)return;
  const day=dailyKey(),run=state.dailyRun;
  if(run?.dailyDay===day&&run.startedAt!==null&&!run.completed&&run.lives>0){enterDaily(day);return;}
  dialog('dailyIntro');
  $('daily-start').onclick=()=>{close();enterDaily(dailyKey(),true);};
  const ranked=document.createElement('button');ranked.className='primary';ranked.textContent='Race online →';ranked.onclick=async()=>{if(!onlineAllowed()){close();onboarding.online(()=>$('daily-play').click());return;}ranked.disabled=true;try{await profiles.ensureOnline();close();enterDaily(dailyKey(),true,true);}catch(error){dialog('raceStartError');$('race-error').textContent=error.message;$('race-home').onclick=showHome;}finally{ranked.disabled=false;}};$('daily-start').before(ranked);$('daily-start').textContent='Practice offline';$('daily-start').className='secondary';
};
$('daily-previous').onclick=()=>{if(state.dailyRun)enterDaily(state.dailyRun.dailyDay);};
async function newDailyRun(day,ranked=!!game?.online){
  celebrations.clear();
  cancelTap();cancelDrag();busy=true;game=null;renderedGame=null;
  $('board-wrap').classList.add('is-generating');
  $('board-complete').hidden=true;$('board-wrap').classList.remove('is-complete');
  $('board').replaceChildren();$('loading').hidden=false;
  $('level-prefix').textContent='Daily';$('level').textContent='';$('chapter').textContent='DAILY SPEED CHALLENGE';
  try{
    game=await new Promise((resolve,reject)=>{
      try{worker=new Worker('./generator-worker.js',{type:'module'});worker.onmessage=({data})=>{worker.terminate();data.error?reject(Error(data.error)):resolve(data.game);};worker.onerror=()=>{worker.terminate();reject(Error('worker'));};worker.postMessage({mode:'daily',day});}
      catch(error){reject(error);}
    });
  }catch{game=createDailyGame(day);}
  if(ranked){
    try{
      const ticket=await onlineApi('runs',{method:'POST',profile:state.leaderboardProfile,body:{day,version:'speed-v1'}});
      if(ticket.day!==day||ticket.seed!==game.seed||ticket.size!==game.size)throw Error('Puzzle version mismatch. Update the app to race online.');
      game.online={runId:ticket.id,profileId:state.leaderboardProfile.id,status:'active'};game.rankedFinds=[];
    }catch(error){busy=false;$('loading').hidden=true;game=null;dialog('raceStartError');$('race-error').textContent=error.message;$('race-home').onclick=showHome;return;}
  }
  if(isPlaying)beginDailyRun(game);
  finishLoad();message('The clock is running. Find all eight fireflies—no tools, just your logic.');
}
$('board-next-level').onclick=async()=>{
  if(!isPlaying||busy||modal.open||!game?.completed)return;
  await newLevel();
};
$('care-package').onclick=()=>dialog('carePackage',{progress:`You have completed ${state.completed} levels. ${CARE_PACKAGE_LEVELS-state.completed%CARE_PACKAGE_LEVELS} more to your next package.`});
new ResizeObserver(([entry])=>{
  const side=Math.floor(Math.min(entry.contentRect.width,entry.contentRect.height));
  $('board-wrap').style.width=`${Math.max(0,side)}px`;
}).observe($('board-space'));
function render(){
  renderHome();
  if(!game)return;
  const daily=mode==='daily';
  $('level-prefix').textContent=daily?'Daily':'Level';$('level').textContent=daily?'':game.level;
  $('difficulty').textContent=daily?(game.online?'Ranked':'Practice'):levelConfig(game.level,game.generation||'journey-v1').label;
  $('chapter').textContent=daily?`${game.dailyDay}`:game.level<=6?'THE FIRST GLOW':'INTO THE GROVE';
  lesson=daily?null:trainingStep(game);
  $('journey-tools').hidden=daily||!!lesson;$('daily-rules').hidden=!daily;
  $('hint').disabled=$('reveal').disabled=daily||!!lesson||busy||game.completed;
  $('gesture').hidden=!!lesson;
  const guide=$('training-guide');
  guide.hidden=!lesson;
  guide.parentElement.classList.toggle('training-footer',!!lesson);
  if(lesson){
    $('training-progress').textContent=`Training ${lesson.position} of ${lesson.total}`;
    $('training-instruction').textContent=lesson.text;
  }
  $('board-complete').hidden=!game.completed||busy;
  $('board-wrap').classList.toggle('is-complete',game.completed&&!busy);
  $('board').inert=game.completed;
  $('board-complete-title').textContent=daily?'Daily complete':'Level complete';
  $('board-next-level').textContent=daily?'Play again →':'Next level →';
  $('board-next-level').disabled=busy;
  $('time').classList.toggle('speed-time',daily);
  $('daily-run-best').textContent=state.dailyRecords[game.dailyDay]?.bestMs!=null?`Best ${formatSpeed(state.dailyRecords[game.dailyDay].bestMs)}`:'Your first time awaits';
  $('size').textContent=`${game.size} × ${game.size}`;$('total').textContent=game.size;
  $('found').textContent=game.marks.filter(v=>v===2).length;
  $('lives').innerHTML=Array.from({length:3},(_,i)=>`<span class="${i>=game.lives?'lost-heart':''}">♥</span>`).join('');
  $('lives').setAttribute('aria-label',`${game.lives} lives remaining`);
  $('hints').textContent=state.hints||'+';$('reveals').textContent=state.reveals||'+';
  const board=$('board');board.style.gridTemplateColumns=`repeat(${game.size},1fr)`;board.style.setProperty('--size',game.size);
  const fresh=renderedGame!==game||board.children.length!==game.marks.length;
  if(fresh){
    stopIdle();renderedGame=game;
    board.innerHTML=game.regions.map((r,i)=>{
      const row=Math.floor(i/game.size), col=i%game.size;
      return `<button class="cell ${game.givens.includes(i)?'given':''} ${col<game.size-1&&game.regions[i+1]!==r?'region-right':''} ${row<game.size-1&&game.regions[i+game.size]!==r?'region-bottom':''}" style="--region:${palette[r]}" data-cell="${i}">${cross}</button>`;
    }).join('');
  }
  let crossIndex=0;
  game.marks.forEach((value,i)=>{
    const cell=board.children[i], previous=Number(cell.dataset.mark??-1);
    if(previous===value)return;
    cell.dataset.mark=value;
    cell.classList.toggle('marked',value===1);cell.classList.toggle('target',value===2);
    cell.classList.remove('just-found','just-crossed','error');
    cell.style.setProperty('--mark-delay',`${!fresh&&value===1?Math.min(crossIndex++*22,120):0}ms`);
    const row=Math.floor(i/game.size),col=i%game.size;
    cell.setAttribute('aria-label',`Row ${row+1}, column ${col+1}, ${regionPalette[game.regions[i]].name.toLowerCase()} region${value===1?', crossed out':value===2?', firefly':''}`);
    cell.setAttribute('aria-pressed',String(value!==0));
    if(value===2){cell.insertAdjacentHTML('beforeend',fly);if(!fresh&&!reducedMotion.matches)playFound(cell);}
    if(value===1&&!fresh&&!reducedMotion.matches)cell.classList.add('just-crossed');
  });
  const wasTraining=board.classList.contains('training-board');
  board.classList.toggle('training-board',!!lesson);
  if(lesson||wasTraining){
    [...board.children].forEach((cell,i)=>{
      const next=lesson?.cell===i;
      cell.classList.toggle('training-context',!!lesson?.context.includes(i));
      cell.classList.toggle('training-next',next);
      if(lesson&&!next)cell.setAttribute('aria-disabled','true');
      else cell.removeAttribute('aria-disabled');
      if(next)cell.setAttribute('aria-describedby','training-instruction');
      else cell.removeAttribute('aria-describedby');
    });
  }
  if(fresh)scheduleIdle();
  celebrations.update(game,{silent:!isPlaying||modal.open||nativePaused||document.hidden});
  updateTime();
}
function playFound(cell){
  const sprite=cell.querySelector('.firefly-sprite');if(!sprite)return;
  cell.classList.add('just-found');fireflies.play(sprite,'found',()=>cell.classList.remove('just-found'));
}
function updateTime(){if(game)$('time').textContent=mode==='daily'?formatSpeed(dailyElapsed(game)):`${String(Math.floor(game.elapsed/60)).padStart(2,'0')}:${String(game.elapsed%60).padStart(2,'0')}`;}
async function newLevel(restart=false){
  celebrations.clear();
  if(mode==='daily')return newDailyRun(game?.dailyDay||dailyKey());
  cancelTap();cancelDrag();busy=true;$('board-wrap').classList.add('is-generating');$('board-complete').hidden=true;$('board-wrap').classList.remove('is-complete');$('loading').hidden=false;$('hint').disabled=$('reveal').disabled=true;
  if(restart){game={...game,marks:Array(game.size**2).fill(0),lives:3,mistakes:0,elapsed:0,completed:false,heartFinds:[],heartCompletion:null};game.givens.forEach(i=>game.marks[i]=2);finishLoad();return;}
  if(state.level===1){
    game=createGame(1,TRAINING_SEED);
    state.puzzleKeys.push(puzzleKey(game));
    finishLoad();return;
  }
  let seed=(state.installSeed+Math.imul(state.level,2654435761))>>>0;
  try{
    game=await new Promise((resolve,reject)=>{
      try{worker=new Worker('./generator-worker.js',{type:'module'});worker.onmessage=({data})=>{if(data.error){worker.terminate();reject(Error(data.error));return;}if(state.puzzleKeys.includes(puzzleKey(data.game))){seed=(seed+7919)>>>0;worker.postMessage({level:state.level,seed});return;}worker.terminate();resolve(data.game);};worker.onerror=()=>{worker.terminate();reject(Error('worker'));};worker.postMessage({level:state.level,seed});}
      catch(error){reject(error);}
    });
  }catch{await new Promise(r=>setTimeout(r,40));do{game=createGame(state.level,seed);seed=(seed+7919)>>>0;}while(state.puzzleKeys.includes(puzzleKey(game)));}
  state.puzzleKeys.push(puzzleKey(game));
  finishLoad();
}
function finishLoad(){$('board-wrap').classList.remove('is-generating');if(mode==='journey')initializeHeartFinds(game);busy=false;$('home-note').hidden=true;$('loading').hidden=true;$('hint').disabled=$('reveal').disabled=false;tick=Date.now();render();motion.enter($('board-wrap'),'board');save();message(game.givens.length?`${game.givens.length===2?'Two fireflies have':'One firefly has'} already settled in. Let's find their friends.`:'A fresh patch of the grove. Take your time and follow the colors.');}
function showMistake(cell){
  clearTimeout(mistakeTimers.get(cell));
  cell.classList.remove('error');
  void cell.offsetWidth; // Restart the pulse for a repeated incorrect find.
  cell.classList.add('error');
  mistakeTimers.set(cell,setTimeout(()=>{cell.classList.remove('error');mistakeTimers.delete(cell);},650));
}
function vibrate(){if(state.settings.haptics)navigator.vibrate?.(50);}
function autoCross(){if(mode==='daily'||!state.settings.autoCross)return;const n=game.size,targets=game.marks.flatMap((v,i)=>v===2?[i]:[]);game.marks.forEach((v,i)=>{if(!v&&!isTarget(game,i)&&targets.some(t=>Math.floor(t/n)===Math.floor(i/n)||t%n===i%n||game.regions[t]===game.regions[i]||(Math.abs(Math.floor(t/n)-Math.floor(i/n))<=1&&Math.abs(t%n-i%n)<=1)))game.marks[i]=1;});}
function move(i,target){
  if(!isPlaying||busy||modal.open)return;
  if(lesson){
    if(i!==lesson.cell||target!==!!lesson.find)return;
    cancelTap();
  }
  const result=applyMove(game,i,target);
  if(result==='ignored')return;
  if(target&&mode==='journey')game.heartFinds.push(i);
  if(target&&mode==='daily'&&game.online?.status==='active')game.rankedFinds.push(i);
  if(mode==='daily'&&game.lives===0)freezeDailyRun(game);
  if(result==='mistake'){vibrate();message('No firefly here. One life lost.',true);}
  else {if(!lesson)autoCross();if(target)message('A little light found. Every row, column, and color has just one.');}
  render();save();
  if(result==='mistake')showMistake($('board').children[i]);
  if(game?.lives===0)showLoss();else if(result==='won')win();
}
$('board').addEventListener('pointerdown',e=>{
  if(!e.isPrimary||e.button!==0||drag||!isPlaying||busy||modal.open||!game||game.completed||game.lives<=0)return;
  suppressDragClick=false;
  if(lesson)return;
  const cell=e.target.closest('[data-cell]');if(!cell)return;
  const i=Number(cell.dataset.cell);if(game.marks[i]===2)return;
  const point={x:e.clientX,y:e.clientY};
  drag={id:e.pointerId,type:e.pointerType,start:point,last:point,mark:game.marks[i]===1?0:1,visited:new Set(),active:false,changed:false};
});
function extendDrag(e){
  if(!drag||e.pointerId!==drag.id)return;
  if(e.type==='pointermove'&&e.buttons===0){cancelTap();cancelDrag();return;}
  const point={x:e.clientX,y:e.clientY};
  if(!drag.active){
    if(Math.hypot(point.x-drag.start.x,point.y-drag.start.y)<7)return;
    drag.active=true;suppressDragClick=true;cancelTap();
    $('board').classList.add('dragging');
    if(e.type!=='pointerup')$('board').setPointerCapture(e.pointerId);
  }
  if(e.cancelable)e.preventDefault();
  const rect=$('board').getBoundingClientRect();
  const cells=cellsAlongSegment(drag.last,point,game.size,rect).filter(i=>!drag.visited.has(i));
  cells.forEach(i=>drag.visited.add(i));drag.last=point;
  if(paintNotes(game,cells,drag.mark).length){drag.changed=true;render();}
}
window.addEventListener('pointermove',extendDrag,{passive:false});
window.addEventListener('pointerup',e=>{if(drag?.id===e.pointerId){extendDrag(e);cancelDrag();}},{passive:false});
window.addEventListener('pointercancel',e=>{if(drag?.id===e.pointerId){cancelTap();cancelDrag();}});
$('board').addEventListener('lostpointercapture',e=>{if(e.target===$('board')&&drag?.id===e.pointerId)cancelDrag();});
window.addEventListener('blur',()=>{cancelTap();cancelDrag();});
$('board').addEventListener('click',e=>{
  if(suppressDragClick&&e.detail!==0){suppressDragClick=false;return;}
  const cell=e.target.closest('[data-cell]');
  if(!cell||!isPlaying||busy||modal.open||!game||game.completed||game.lives<=0)return;
  const i=Number(cell.dataset.cell);
  if(e.detail===0){cancelTap();move(i,lesson?!!lesson.find:e.shiftKey);return;}
  if(game.marks[i]===2){cancelTap();return;}
  const now=performance.now();
  if(pendingTap?.i===i&&now-pendingTap.at<=DOUBLE_TAP_MS){
    // The first tap was shown immediately. A second tap converts that gesture
    // into a find attempt, preserving the original note if the find is wrong.
    game.marks[i]=pendingTap.before;
    cancelTap();move(i,true);return;
  }
  pendingTap={i,at:now,before:game.marks[i]};
  move(i,false);
});
$('board').addEventListener('dblclick',e=>e.preventDefault());
$('board').addEventListener('animationend',e=>{
  const cell=e.target.closest('[data-cell]');if(!cell)return;
  if(e.animationName==='cross-cell-confirm')cell.classList.remove('just-crossed');
  if(e.animationName==='mistake')cell.classList.remove('error');
});
$('board').addEventListener('contextmenu',e=>{
  const cell=e.target.closest('[data-cell]');if(!cell)return;
  e.preventDefault();cancelTap();
  // A touch long-press during painting must never turn into a find attempt.
  if(drag?.type==='touch'||drag?.active||e.pointerType==='touch')return;
  if(e.pointerType==='mouse'||e.button===2)move(Number(cell.dataset.cell),true);
});
function win(){
  if(mode==='daily'){winDaily();return;}
  const completedGame=game;
  game.heartCompletion=hearts.queue(game);
  void syncHearts();
  state.completed++;state.level++;let reward=false;
  if(state.completed%CARE_PACKAGE_LEVELS===0){state.hints+=2;state.reveals++;reward=true;}
  save();render();void cloud?.flush();
  // Show the summary in the completion event, before the board can repaint.
  const showCompletion=()=>{
    if(!isPlaying||busy||game!==completedGame)return;
    dialog('journeyWin',{details:`Every firefly found its home. Level ${game.level} complete in ${$("time").textContent}, with ${game.mistakes} ${game.mistakes===1?"mistake":"mistakes"}.`,next:`Wander to level ${state.level} →`});
    $('win-reward').hidden=!reward;updateJourneyHeartStatus(completedGame);
    $('journey-hearts-board').onclick=()=>showHeartsLeaderboard(completedGame.heartCompletion?.body.day);
    $('next-level').onclick=()=>{close();newLevel();};
  };
  if(activeHint)activeHint.onContinue=showCompletion;else showCompletion();
}
function winDaily(){
  const result=recordDailyResult(state.dailyRecords,game);if(!result)return;
  save();render();const completedGame=game;
  if(completedGame.online)submitRace(completedGame);
  const showCompletion=()=>{
    if(!isPlaying||busy||game!==completedGame)return;
    dialog('dailyWin',{title:result.improved?"A new personal best!":"Daily complete.",time:formatSpeed(game.elapsedMs),details:`${game.dailyDay} · ${game.mistakes} ${game.mistakes===1?"mistake":"mistakes"}`,best:formatSpeed(result.bestMs)});
    $('daily-again').onclick=()=>{close();newDailyRun(completedGame.dailyDay);};
    $('daily-home').onclick=showHome;
    const status=document.createElement('p');status.id='race-status';status.setAttribute('aria-live','polite');$('daily-again').before(status);
    const retry=document.createElement('button');retry.id='race-submit';retry.className='secondary';retry.textContent='Retry score upload';retry.onclick=()=>submitRace(completedGame);$('daily-again').before(retry);
    const board=document.createElement('button');board.className='secondary';board.textContent='Leaderboard';board.onclick=()=>showLeaderboard(completedGame.dailyDay);$('daily-again').before(board);updateRaceStatus(completedGame);
  };
  showCompletion();
}
function showLoss(){
  if(mode==='daily'){
    dialog('dailyLoss',{details:`You used all three lives in ${formatSpeed(game.elapsedMs)}. Restart the same daily puzzle for free with a fresh clock. Failed runs do not change your best.`});
    $('retry').onclick=()=>{close();newDailyRun(game.dailyDay);};$('daily-loss-home').onclick=showHome;return;
  }
  dialog('journeyLoss');$('retry').onclick=()=>{close();newLevel(true);};$('revive').onclick=()=>offerReward('life');
}
function offerReward(kind){
  if(rewardPending)return;
  const native=location.origin==='https://appassets.androidplatform.net';
  const rewardGame=game;
  dialog('reward',{symbol:kind==="life"?"♡":"✧",details:`${kind==="life"?"Restore one life":kind==="hints"?"Add one hint":"Add one firefly reveal"} with an optional reward video. You can always keep playing and earn tools every ten completed levels.`,note:native?(rewardAds?"Choose Watch video to earn your reward. Closing before earning it gives no reward.":"Reward videos are unavailable on this device."):"Browser preview: this is a simulated reward. No real advertisement will play.",back:game?.lives===0?"Back to restart":"Back to the grove"});
  const button=$('preview-reward'),note=$('modal-content').querySelector('.reward-note');
  note.setAttribute('role','status');note.setAttribute('aria-live','polite');
  button.hidden=native&&!rewardAds;
  button.textContent=native?'Watch video':'Try preview reward';
  button.onclick=async()=>{
    if(rewardPending)return;
    rewardPending=true;button.disabled=true;button.textContent=native?'Loading video…':'Preparing reward…';
    try{
      const result=native?await rewardAds.request('show',kind):{earned:true};
      if(result.earned!==true){note.textContent='Video closed. No reward was earned. You can try again or keep playing.';return;}
      if(kind==='life'){
        if(game!==rewardGame||game.completed||game.lives!==0){message('That puzzle has changed. Your current game is safe.');return;}
        game.heartFinds.push(-1);game.lives=1;
      }else state[kind]++;
      save();render();if(button.isConnected)close();message(kind==='life'?'One life restored. Take your time.':'Your reward is ready. Select the tool to use it.');
    }catch(error){note.textContent=error.message;}
    finally{rewardPending=false;button.disabled=false;button.textContent=native?'Watch video':'Try preview reward';}
  };
  $('reward-back').onclick=()=>{if(isPlaying&&game?.lives===0)showLoss();else close();};
}
function tool(kind){
  cancelTap();cancelDrag();if(!isPlaying||busy||modal.open||!game||game.completed)return;if(game.lives<=0){showLoss();return;}
  if(mode==='daily'){message('Daily speed challenges have no hints or reveals. Your tools have not been spent.');return;}
  if(state[kind]<=0){offerReward(kind);return;}
  let hint;
  if(kind==='hints'){
    hint=findHint(game);
  }else{
    const hiddenFireflies=game.marks.flatMap((mark,index)=>mark!==2&&isTarget(game,index)?[index]:[]);
    if(!hiddenFireflies.length)return;
    const cell=hiddenFireflies[Math.floor(Math.random()*hiddenFireflies.length)];
    hint={cells:[cell],target:true,text:'A hidden friend, brought into the light. See what this firefly tells you about its row, column, and color.'};
  }
  if(!hint){showHint({cells:[],text:'No explained deduction is available right now. Try checking your crosses or finding another firefly. No tool was spent.'},kind);return;}
  state[kind]--;for(const i of hint.cells){const result=applyMove(game,i,hint.target);if(hint.target&&result!=='ignored')game.heartFinds.push(i);}autoCross();render();save();showHint(hint,kind);if(game.completed)win();
}
$('hint').onclick=()=>tool('hints');$('reveal').onclick=()=>tool('reveals');
$('restart').onclick=()=>{if(!game||busy)return;dialog('restart',{details:mode==="daily"?"Restart the same daily puzzle with three lives and a fresh clock. Your personal best stays saved. The current clock keeps running until you restart.":"Restart this puzzle with three lives. Your used tools stay spent. Restarting is always free.",restart:mode==="daily"?"Restart daily":"Restart level"});$('confirm-restart').onclick=()=>{close();if(game.completed){newLevel();}else newLevel(true);};$('keep-playing').onclick=close;};
$('help').onclick=()=>dialog('help');
function showSettings(){
  dialog('settings');
  $('kid-settings').hidden=!hasKidSettings;
  const verificationButton=$('verification-recover');
  verificationButton.hidden=!hasKidSettings||!profiles.profile.token;
  $('verification-status').textContent=verificationRecovery?.message||'';
  verificationButton.onclick=async()=>{
    verificationButton.disabled=true;
    try{await verificationRecovery.resume({explicit:true});}finally{verificationButton.disabled=false;}
  };
  $('leaderboard-setup').hidden=!hasKidSettings;
  $('leaderboard-setup').textContent=onlineAllowed()?'Leaderboards: on · Manage setup':'Set up optional leaderboards';
  $('leaderboard-setup').onclick=()=>{close();onboarding.online();};
  if(hasKidSettings){
    $('profile-save').disabled=$('race-name').disabled=true;
    void kidStatus().then(status=>{if($('profile-save')){$('profile-save').disabled=$('race-name').disabled=!status.username;}}).catch(()=>{});
  }
  $('kid-settings').onclick=()=>{void showKidSettings().catch(error=>message(error.message,true));};
  $('auto-cross').checked=!!state.settings.autoCross;$('haptics').checked=!!state.settings.haptics;
  for(const [id,key]of[['auto-cross','autoCross'],['haptics','haptics']])$(id).onchange=e=>{state.settings[key]=e.target.checked;save();render();};
  $('race-name').value=state.leaderboardProfile.name;
  $('player-id').textContent=state.leaderboardProfile.id||state.leaderboardProfile.localId;
  $('profile-form').onsubmit=async event=>{
    event.preventDefault();const button=$('profile-save'),status=$('profile-error');button.disabled=true;
    try{await requireCustomUsername();await profiles.rename($('race-name').value);if(status.isConnected){$('race-name').value=state.leaderboardProfile.name;status.textContent='Username saved.';}}
    catch(error){if(status.isConnected)status.textContent=error.message;}
    finally{button.disabled=false;}
  };
  $('more-tools').onclick=()=>{dialog('moreTools');$('extra-hint').onclick=()=>offerReward('hints');$('extra-reveal').onclick=()=>offerReward('reveals');};
  $('privacy-policy').onclick=()=>{dialog('privacy');$('privacy-back').onclick=showSettings;};
  const adPrivacy=$('ad-privacy');
  if(rewardAds){
    void rewardAds.request('status').then(status=>{if(adPrivacy.isConnected)adPrivacy.hidden=!status.privacyRequired;}).catch(()=>{});
    adPrivacy.onclick=async()=>{adPrivacy.disabled=true;try{await rewardAds.request('privacy');}catch(error){message(error.message);}finally{adPrivacy.disabled=false;}};
  }
  updateCloudSettings();
  $('cloud-connect').onclick=async()=>{await cloud.connect();updateCloudSettings();};
  $('cloud-sync').onclick=async()=>{await cloud.syncNow();updateCloudSettings();};
  $('cloud-disconnect').onclick=async()=>{try{await cloud.disconnect();}catch(error){$('cloud-status').textContent=error.message;}};
  $('cloud-recover').onclick=()=>{
    try{
      const previous=parseDeviceBackup(localStorage.getItem('firefly-cloud-before-restore-v1'),LEADERBOARD_ORIGIN);
      dialog('cloudRecovery',{details:`Level ${previous.level} · ${previous.completed} completed · ${previous.hints} hints · ${previous.reveals} reveals`});
      $('cloud-recovery-cancel').onclick=showSettings;
      $('cloud-recovery-confirm').onclick=async()=>{
        $('cloud-recovery-confirm').disabled=true;
        try{await cloud.disconnect();await restoreDeviceState(previous);}
        catch(error){$('cloud-recovery-error').textContent=error.message;$('cloud-recovery-confirm').disabled=false;}
      };
    }catch(error){$('cloud-status').textContent=error.message;}
  };
}
function updateCloudSettings(){
  if(!cloud)return;
  const status=cloud.status();
  if($('cloud-recovery-confirm'))$('cloud-recovery-confirm').disabled=status.working;
  const choosing=!!$('cloud-choices');$('close-modal').disabled=choosing&&status.working;
  if(choosing){
    $('cloud-choices').querySelectorAll('button').forEach(button=>button.disabled=status.working);
    $('cloud-choice-cancel').disabled=status.working;
    $('cloud-choice-status').textContent=status.working?'Saving your choice…':'';
  }
  if($('cloud-attention'))$('cloud-attention').hidden=!status.attention;
  if(!$('cloud-status'))return;
  $('cloud-status').textContent=status.message+(status.enabled&&status.account?' Linked to '+status.account+'.':'');
  $('cloud-connect').hidden=status.enabled;$('cloud-connect').disabled=!status.available||status.working;
  $('cloud-sync').hidden=$('cloud-disconnect').hidden=!status.enabled;
  $('cloud-sync').textContent=status.attention?'Choose a save':'Sync now';
  $('cloud-sync').disabled=$('cloud-disconnect').disabled=status.working;
  try{$('cloud-recover').hidden=!localStorage.getItem('firefly-cloud-before-restore-v1');}catch{$('cloud-recover').hidden=true;}
  $('cloud-recover').disabled=status.working;
}
function showCloudConflict(choices,select,cancel){
  if(isPlaying||restoringCloud)return;
  dialog('cloudConflict');cloudChoiceCancel=cancel;
  for(const choice of choices){
    const button=document.createElement('button');button.className='secondary';
    const {level,completed,hints,reveals,savedAt}=choice.summary;
    button.textContent=`${choice.title} · Level ${level} · ${completed} completed · ${hints} hints · ${reveals} reveals${savedAt?' · '+new Date(savedAt).toLocaleString():''}`;
    button.onclick=async()=>{
      $('cloud-choices').querySelectorAll('button').forEach(control=>control.disabled=true);
      try{await select(choice.key);if(!restoringCloud&&!cloud.status().attention){cloudChoiceCancel=null;showSettings();}}
      catch{cloudChoiceCancel=null;showSettings();}
    };
    $('cloud-choices').append(button);
  }
  $('cloud-choice-cancel').onclick=()=>{cancelCloudChoice();showSettings();};
}
async function restoreDeviceState(restored){
    const backup=localStorage.getItem(STORAGE);
    if(backup)localStorage.setItem('firefly-cloud-before-restore-v1',backup);
    localStorage.setItem(STORAGE,JSON.stringify(restored));state=restored;restoringCloud=true;
    await verificationRecovery?.resume({explicit:true});
    setTimeout(()=>location.reload(),0);
}
verificationRecovery=createVerificationRecovery({origin:LEADERBOARD_ORIGIN,storage:localStorage,
  profile:()=>state.leaderboardProfiles?.[LEADERBOARD_ORIGIN],optedIn:()=>state.onlineRankings===true,
  paused:()=>nativePaused||document.hidden,
  onStatus:text=>{if($('verification-status'))$('verification-status').textContent=text;}
});
cloud=cloudManager({bridge:cloudBridge(),storage:localStorage,readState:()=>state,origin:LEADERBOARD_ORIGIN,
  onStatus:updateCloudSettings,onConflict:showCloudConflict,restore:restoreDeviceState});
void cloud.initialize();
$('settings').onclick=showSettings;
$('cloud-attention').onclick=()=>{showSettings();cloud.showChoices();};
document.addEventListener('firefly-pause',()=>{nativePaused=true;celebrations.clear();cancelTap();cancelDrag();save();tick=Date.now();stopIdle();finishCellMotion();if(!restoringCloud)void cloud.flush();});
document.addEventListener('firefly-resume',()=>{nativePaused=false;tick=Date.now();updateTime();scheduleIdle();void onboarding?.refresh();void verificationRecovery?.resume({discover:true});if(!restoringCloud){void cloud.flush();void syncHearts();void collectRewards();}});
setInterval(()=>{const now=Date.now();if(mode==='journey'&&isPlaying&&!nativePaused&&game&&!busy&&!game.completed&&game.lives>0&&!document.hidden&&!modal.open){game.elapsed+=Math.min(2,Math.floor((now-tick)/1000));updateTime();if(game.elapsed%10===0)save();}tick=now;},1000);
setInterval(()=>{if(mode==='daily'&&isPlaying&&game&&!busy&&!document.hidden)updateTime();},100);
setInterval(()=>{if(!isPlaying)renderHome();},30000);
document.addEventListener('visibilitychange',()=>{cancelTap();cancelDrag();save();tick=Date.now();if(document.hidden){celebrations.clear();stopIdle();finishCellMotion();if(!restoringCloud)void cloud.flush();}else{renderHome();updateTime();scheduleIdle();void syncHearts();void collectRewards();}});
render();save();
onboarding=createOnboarding({root:$('onboarding-screen'),state,profile:profiles.profile,native:hasKidSettings,status:kidStatus,
  animate:element=>motion.enter(element),
  rename:async name=>{await requireCustomUsername();return profiles.rename(name);},verify:setupKidLeaderboards,persist:save,
  onFinished:enabled=>{renderHome();if(!isPlaying)$('play').focus();if(enabled){profiles.ensureOnline().catch(()=>{});void syncHearts();void collectRewards(true);}}
});
onboarding.start();
void verificationRecovery.resume({discover:true});
if('serviceWorker'in navigator&&location.protocol!=='file:')navigator.serviceWorker.register('./sw.js').catch(()=>{});



async function showLeaderboard(day=dailyKey()){
  if(!onlineAllowed()){close();onboarding.online(()=>showLeaderboard(day));return;}
  dialog('leaderboard');
  addPlacementLink(day);
  $('ranking-day').value=day;$('ranking-day').max=dailyKey();$('ranking-day').min=new Date(Date.now()-90*86400000).toISOString().slice(0,10);
  $('ranking-day').onchange=()=>showLeaderboard($('ranking-day').value);$('ranking-refresh').onclick=()=>showLeaderboard(day);
  const pending=state.dailyRun;
  if(pending?.completed&&pending.online&&!pending.online.result){const retry=document.createElement('button');retry.className='secondary';retry.textContent='Upload finished race';retry.onclick=async()=>{await submitRace(pending);showLeaderboard(day);};$('ranking-entries').before(retry);}
  const status=$('ranking-status'),list=$('ranking-entries');
  try{
    const data=await onlineApi('leaderboard?day='+encodeURIComponent(day),{profile:state.leaderboardProfile});if(!status.isConnected)return;
    status.textContent=data.total?`${data.total} racers · top 50${data.mine?' · Your best: #'+data.mine.rank+' · '+formatSpeed(data.mine.elapsedMs):''}`:'No times yet. Be the first to finish an online race!';
    for(const entry of data.entries){const row=document.createElement('div');row.className='ranking-row'+(entry.isYou?' ranking-you':'');const who=document.createElement('span'),time=document.createElement('strong');who.textContent=`#${entry.rank}  ${entry.name} · ${entry.tag}${entry.isYou?' (you)':''}`;time.textContent=formatSpeed(entry.elapsedMs);row.append(who,time);const mistakes=document.createElement('small');mistakes.textContent=`${entry.mistakes} mistakes`;row.append(mistakes);list.append(row);}
  }catch(error){if(status.isConnected)status.textContent=error.message;}
}
function updateRaceStatus(run){
  if(game!==run||!$('race-status'))return;const online=run.online;
  $('race-status').textContent=!online?'Offline practice · personal best saved on this device.':online.result?`Official time ${formatSpeed(online.result.elapsedMs)} · Your daily best ranks #${online.result.mine.rank} of ${online.result.total}.`:online.error||'Submitting your time…';$('race-submit').hidden=!online?.error;
}
const submittingRaces=new WeakSet();
async function submitRace(run){
  if(!run.online||submittingRaces.has(run))return;submittingRaces.add(run);delete run.online.error;updateRaceStatus(run);
  try{if(state.leaderboardProfile?.id!==run.online.profileId)throw Error('This race belongs to a different player profile.');run.online.result=await onlineApi('finish',{method:'POST',profile:state.leaderboardProfile,body:{runId:run.online.runId,finds:run.rankedFinds,elapsedMs:run.elapsedMs}});run.online.status='finished';}
  catch(error){run.online.error=error.message+' Your finish time is saved. Retry when connected.';}
  finally{submittingRaces.delete(run);delete run.online.sending;try{if(!restoringCloud){localStorage.setItem(STORAGE,JSON.stringify(state));cloud?.changed();}}catch{}updateRaceStatus(run);}
}
const rankingButton=document.createElement('button');rankingButton.id='leaderboard';rankingButton.className='secondary leaderboard-button';rankingButton.textContent='Speed leaderboard ◷';rankingButton.onclick=()=>showLeaderboard();$('daily-previous').before(rankingButton);
const prizeButton=document.createElement('button');prizeButton.id='placement-rewards';prizeButton.className='secondary';prizeButton.textContent='Leaderboard rewards ♕';prizeButton.onclick=()=>showPlacementRewards();$('hearts-leaderboard').after(prizeButton);
async function showPlacementRewards(day=new Date(Date.now()-86400000).toISOString().slice(0,10)){
  if(!onlineAllowed()){close();onboarding.online(()=>showPlacementRewards(day));return;}
  dialog('placementRewards');
  const date=$('prize-day'),entries=$('prize-entries');date.value=day;date.max=dailyKey();date.min=new Date(Date.now()-90*86400000).toISOString().slice(0,10);
  date.onchange=()=>showPlacementRewards(date.value);$('prize-refresh').onclick=async()=>{await collectRewards(true);await showPlacementRewards(day);};
  try{
    await profiles.ensureOnline();
    if(!entries.isConnected)return;
    await renderPlacementRewards({container:entries,day,api:onlineApi,profile:profiles.profile,rewards:prizes,onAdded:()=>{renderHome();$('hints').textContent=state.hints;$('reveals').textContent=state.reveals;}});
  }catch(error){if(entries.isConnected)entries.textContent=error.message;}
}
function addPlacementLink(day){
  const button=document.createElement('button');button.className='secondary';button.textContent='Placement rewards for this date';button.onclick=()=>showPlacementRewards(day);$('modal-content').append(button);
}

let collectingRewards=null;
function collectRewards(force=false){
  if(collectingRewards)return collectingRewards;
  const canContinue=()=>!restoringCloud&&!nativePaused&&!document.hidden&&!onboarding?.active&&onlineAllowed();
  if(!LEADERBOARD_ORIGIN||!canContinue())return;
  collectingRewards=(async()=>{
    try{
      await profiles.ensureOnline();
      const result=await prizes.collect({canContinue,force});
      if(!canContinue()||result.profileId!==profiles.profile.id||!result.added.length)return;
      renderHome();$('hints').textContent=state.hints;$('reveals').textContent=state.reveals;
      const hints=result.added.reduce((sum,receipt)=>sum+receipt.hints,0),reveals=result.added.reduce((sum,receipt)=>sum+receipt.reveals,0);
      const text=`Leaderboard rewards added: +${hints} hints and +${reveals} reveals from ${result.added.length} daily ${result.added.length===1?'placement':'placements'}.`;
      $('placement-notice').textContent=text;$('placement-notice').hidden=false;
      if(!modal.open&&!lesson)message(text,true);
    }catch{/* Offline or unavailable permissions leave rewards available for retry. */}
  })().finally(()=>{collectingRewards=null;});
  return collectingRewards;
}
if(LEADERBOARD_ORIGIN&&onlineAllowed()){profiles.ensureOnline().catch(()=>{});void syncHearts();void collectRewards();}
window.addEventListener('online',()=>{void verificationRecovery.resume({discover:true});if(LEADERBOARD_ORIGIN&&onlineAllowed()){profiles.ensureOnline().catch(()=>{});void syncHearts();void collectRewards();}});
async function syncHearts(){
  if(restoringCloud||!onlineAllowed())return;
  await hearts.flush();
  if(restoringCloud)return;
  renderHome();
  if(mode==='journey'&&game?.completed)updateJourneyHeartStatus(game);
  if($('hearts-day'))await showHeartsLeaderboard($('hearts-day').value);
}

function updateJourneyHeartStatus(run){
  if(game!==run||!$('journey-heart-status'))return;
  const entry=run.heartCompletion;
  if(!onlineAllowed()){$('journey-heart-status').textContent=`Finished with ${run.lives} hearts. Online leaderboards are optional.`;return;}
  $('journey-heart-status').textContent=!entry?'This level has already contributed its hearts.':entry.status==='synced'?`+${entry.hearts} hearts · Daily total ${entry.result.mine.hearts} · Rank #${entry.result.mine.rank}`:entry.status==='duplicate'?'This level has already contributed its hearts.':entry.status==='pending'?`${entry.hearts} hearts awaiting upload. Sync before the daily reset.${entry.error?' '+entry.error:''}`:entry.error;
}
$('hearts-leaderboard').onclick=()=>showHeartsLeaderboard();
async function showHeartsLeaderboard(day=dailyKey()){
  if(!onlineAllowed()){close();onboarding.online(()=>showHeartsLeaderboard(day));return;}
  // The completed board keeps its Next level button behind the rankings.
  dialog('heartsLeaderboard');
  addPlacementLink(day);
  $('hearts-day').value=day;$('hearts-day').max=dailyKey();$('hearts-day').min=new Date(Date.now()-90*86400000).toISOString().slice(0,10);
  $('hearts-day').onchange=()=>showHeartsLeaderboard($('hearts-day').value);$('hearts-refresh').onclick=()=>showHeartsLeaderboard(day);
  const status=$('hearts-status'),list=$('hearts-entries');
  try{
    await hearts.flush();
    const data=await onlineApi('hearts?day='+encodeURIComponent(day),{profile:state.leaderboardProfile});if(!status.isConnected)return;
    status.textContent=data.total?`${data.total} ${data.total===1?'player':'players'} · top 50${data.mine?' · You: #'+data.mine.rank+' · '+data.mine.hearts+' hearts':''}`:'No hearts yet. Finish a journey level to join today’s rankings!';
    for(const entry of data.entries){
      const row=document.createElement('div');row.className='ranking-row'+(entry.isYou?' ranking-you':'');
      const who=document.createElement('span'),score=document.createElement('strong'),levels=document.createElement('small');
      who.textContent=`#${entry.rank}  ${entry.name} · ${entry.tag}${entry.isYou?' (you)':''}`;score.textContent=`${entry.hearts} ♥`;levels.textContent=`${entry.levels} ${entry.levels===1?'level':'levels'} completed`;
      row.append(who,score,levels);list.append(row);
    }
    if(hearts.pending().length){
      const reason=hearts.pending().find(entry=>entry.error)?.error;
      status.textContent+=' · '+hearts.pending().length+' levels awaiting upload.'+(reason?' '+reason:' Sync before the daily reset.');
    }
  }catch(error){if(status.isConnected)status.textContent=error.status===404?'Heart rankings are awaiting the server update.':error.message;}
}

document.addEventListener('firefly-permissions',()=>{
  void onboarding?.refresh();
  void verificationRecovery?.resume({discover:true});
  if($('profile-save')&&hasKidSettings)void kidStatus().then(status=>{if($('profile-save'))$('profile-save').disabled=$('race-name').disabled=!status.username;}).catch(()=>{});
  if(!restoringCloud){void syncHearts();void collectRewards();}
});
