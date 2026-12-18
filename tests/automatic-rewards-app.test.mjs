import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';

test('verified opt-in collects on foreground without a modal or duplicate grants',async()=>{
  const dom=new JSDOM(await readFile(new URL('../web/index.html',import.meta.url),'utf8'),{url:'http://localhost:4173/?leaderboard=local',pretendToBeVisual:true}),{window}=dom;
  const origin='http://127.0.0.1:8787',day='2026-10-27';
  window.localStorage.setItem('firefly-grove-v1',JSON.stringify({version:1,level:5,completed:4,installSeed:42,hints:3,reveals:2,game:null,onboardingVersion:1,onlineRankings:false,settings:{autoCross:false,haptics:false},leaderboardProfiles:{[origin]:{localId:'local',id:'online',name:'Amber',token:'a'.repeat(64)}}}));
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};window.HTMLDialogElement.prototype.close=function(){this.open=false;};
  let collections=0;
  const native={postMessage(text){const {id}=JSON.parse(text);this.onmessage({data:JSON.stringify({id,rankings:true,publicProfile:true,username:true,proof:'b'.repeat(64)})});}};
  const values={window,document:window.document,location:window.location,localStorage:window.localStorage,navigator:window.navigator,FireflyKid:native,matchMedia:()=>({matches:true,addEventListener(){}}),ResizeObserver:class{observe(){}},setInterval:()=>0,
    fetch:async url=>({ok:true,json:async()=>{
      if(url.endsWith('/rewards/collect')){
        collections++;
        return {receipts:[{id:'hearts:'+day,board:'hearts',day,rank:1,hints:5,reveals:3},{id:'speed:'+day,board:'speed',day,rank:2,hints:3,reveals:2}],since:'2026-08-01',through:'2026-10-30',nextBefore:null};
      }
      return {mine:{rank:1},total:1,entries:[]};
    }})};
  const previous=Object.fromEntries(Object.keys(values).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  try{
    for(const [key,value] of Object.entries(values))Object.defineProperty(globalThis,key,{value,configurable:true,writable:true});
    await import('../web/app.js');const $=id=>document.getElementById(id),saved=()=>JSON.parse(localStorage.getItem('firefly-grove-v1'));
    document.dispatchEvent(new window.Event('firefly-resume'));await settle();assert.equal(collections,0,'opted-out players do not contact rewards');
    $('settings').click();$('leaderboard-setup').click();await $('online-setup').onclick();await settle();
    assert.equal(collections,1);assert.equal(saved().hints,11);assert.equal(saved().reveals,7);
    assert.equal($('home-hints').textContent,'11');assert.equal($('hints').textContent,'11');assert.equal($('placement-notice').hidden,false);
    assert.match($('placement-notice').textContent,/2 daily placements/);assert.equal($('modal').open,false,'collection never opens a blocking dialog');
    document.dispatchEvent(new window.Event('firefly-pause'));document.dispatchEvent(new window.Event('firefly-resume'));
    document.dispatchEvent(new window.Event('visibilitychange'));window.dispatchEvent(new window.Event('online'));await settle();
    assert.equal(collections,1);assert.equal(saved().hints,11);assert.equal(saved().reveals,7);
  }finally{
    await settle();
    for(const [key,descriptor] of Object.entries(previous)){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];}
    window.close();
  }
});
