import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {createOnboarding,rankingsReady} from '../web/onboarding.js';

function setup(context,{state={level:1,completed:0},native=true,permission={username:true}}={}){
  const dom=new JSDOM('<section id="landing-screen"></section><section id="puzzle-screen" hidden></section><section id="setup" hidden></section>');
  context.after(()=>dom.window.close());
  const root=dom.window.document.getElementById('setup'),profile={name:'GentleMoth0123'};
  let permissions=permission,saves=0,verifications=0,finished=[],renameError=null;
  const flow=createOnboarding({root,state,profile,native,status:async()=>permissions,
    rename:async name=>{if(renameError)throw renameError;profile.name=name;},verify:async()=>{verifications++;},persist:()=>saves++,onFinished:enabled=>finished.push(enabled)});
  return {flow,state,root,profile,$:id=>root.querySelector('#'+id),set permission(value){permissions=value;},set renameError(value){renameError=value;},get verifications(){return verifications;},get saves(){return saves;},get finished(){return finished;}};
}

test('new players choose a nickname before optional, server-verified rankings',async context=>{
  const ui=setup(context);assert.equal(ui.flow.start(),true);await Promise.resolve();
  assert.equal(ui.$('onboarding-name').disabled,false);assert.equal(ui.$('suggested-name').textContent,ui.profile.name);
  ui.$('onboarding-name').value='Little Light';await ui.$('nickname-form').onsubmit({preventDefault(){}});
  assert.equal(ui.profile.name,'Little Light');assert.equal(ui.state.onboardingStep,'online');
  assert.match(ui.root.textContent,/entirely up to you/i);assert.match(ui.root.textContent,/email/);
  await ui.$('online-setup').onclick();assert.equal(ui.verifications,1);assert.notEqual(ui.state.onlineRankings,true);
  ui.permission={rankings:true,publicProfile:true,proof:'live.'+'a'.repeat(64)};await ui.flow.refresh();
  assert.equal(ui.state.onlineRankings,true);assert.equal(ui.state.onboardingVersion,1);assert.equal(ui.state.onboardingStep,undefined);
  assert.equal(ui.root.hidden,true);assert.deepEqual(ui.finished,[true]);assert.equal(ui.root.ownerDocument.getElementById('landing-screen').inert,false);
});

test('a generated name and offline choice need no verification or username permission',async context=>{
  const ui=setup(context,{permission:{username:false}});ui.flow.start();await Promise.resolve();
  assert.equal(ui.$('onboarding-name').disabled,true);assert.equal(ui.$('nickname-save').disabled,true);
  ui.$('nickname-generated').click();ui.$('online-skip').click();
  assert.equal(ui.state.onlineRankings,false);assert.equal(ui.verifications,0);assert.deepEqual(ui.finished,[false]);
  assert.equal(ui.flow.start(),false);assert.equal(ui.flow.active,false);
});

test('permissions without server proof keep verification optional and pending',async context=>{
  const ui=setup(context);ui.flow.online();ui.permission={rankings:true,publicProfile:true,proof:''};
  await ui.$('online-setup').onclick();await ui.flow.refresh();
  assert.equal(ui.flow.active,true);assert.notEqual(ui.state.onlineRankings,true);assert.match(ui.$('online-setup-status').textContent,/pending/);
  ui.permission={rankings:true,publicProfile:false,proof:'a'.repeat(64),message:'Online permissions verified.'};await ui.flow.refresh();
  assert.match(ui.$('online-setup-status').textContent,/still need permission/);assert.doesNotMatch(ui.$('online-setup-status').textContent,/Online permissions verified/);
  ui.$('online-skip').click();assert.equal(ui.state.onlineRankings,false);
  assert.equal(rankingsReady(null),false);assert.equal(rankingsReady({rankings:true,publicProfile:false,proof:'a'.repeat(64)}),false);
});

test('setup is resumable, respects existing progress, and never repeats callbacks',async context=>{
  const ui=setup(context,{state:{level:1,completed:0,onboardingStep:'online'}});ui.flow.start();assert.ok(ui.$('online-setup'));
  let opened=0;ui.flow.online(()=>opened++);ui.permission={rankings:true,publicProfile:true,proof:'b'.repeat(64)};
  await ui.$('online-setup').onclick();await ui.flow.refresh();assert.equal(opened,1);assert.equal(ui.verifications,0);
  const returning=setup(context,{state:{level:12,completed:11}});assert.equal(returning.flow.start(),false);assert.equal(returning.state.onboardingVersion,1);
  assert.equal(setup(context,{native:false}).flow.start(),false);
});

test('validation errors and late permission results keep choices and names safe',async context=>{
  const ui=setup(context);ui.flow.start();await Promise.resolve();ui.renameError=Error('Choose a shorter nickname.');
  await ui.$('nickname-form').onsubmit({preventDefault(){}});assert.match(ui.$('nickname-status').textContent,/shorter/);assert.equal(ui.$('nickname-save').disabled,false);
  ui.$('nickname-generated').click();ui.$('online-skip').click();await ui.flow.refresh();assert.deepEqual(ui.finished,[false]);
});

test('backing out of later setup preserves the existing online choice',context=>{
  const ui=setup(context,{state:{level:10,completed:9,onboardingVersion:1,onlineRankings:true}});let navigated=0;
  assert.equal(ui.flow.cancel(),false);ui.flow.online(()=>navigated++);assert.equal(ui.flow.cancel(),true);
  assert.equal(ui.state.onlineRankings,true);assert.equal(navigated,0);assert.equal(ui.flow.active,false);
  const first=setup(context);first.flow.start();assert.equal(first.flow.cancel(),false,'first setup can resume after leaving the app');
});
