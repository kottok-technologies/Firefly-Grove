import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {completedGroups,createCelebrations} from '../web/celebrations.js';

const game=()=>({size:4,regions:[0,0,1,1,0,0,1,1,2,2,3,3,2,2,3,3],marks:Array(16).fill(0),lives:3,completed:false});
test('celebrations require a found firefly and every other cell marked',()=>{
  const g=game();g.marks[0]=2;assert.deepEqual(completedGroups(g),[]);
  g.marks[1]=g.marks[2]=g.marks[3]=1;assert.deepEqual(completedGroups(g).map(x=>x.label),['Row 1 complete']);
  g.marks[4]=g.marks[5]=g.marks[8]=g.marks[12]=1;
  assert.deepEqual(completedGroups(g).map(x=>x.label),['Row 1 complete','Column 1 complete','Lime complete']);
  g.marks.fill(1);assert.deepEqual(completedGroups(g),[],'a row of crosses is not a solved constraint');
});

test('raster cameos celebrate once, never replay restored groups, and clean up on navigation',()=>{
  const dom=new JSDOM('<div id="stage" aria-hidden="true"></div>'),stage=dom.window.document.getElementById('stage');
  let played=0,stopped=0,timer,announced='';const reducedMotion={matches:false};
  const view=createCelebrations({stage,reducedMotion,player:{play(source,kind){assert.equal(kind,'idle');assert.equal(source.tagName,'IMG');played++;},stop(){stopped++;}},setTimer:callback=>{timer=callback;return 1;},clearTimer(){},announce:text=>announced=text});
  try{
    const g=game();view.update(g);assert.equal(stage.children.length,0);
    g.marks[0]=2;for(const i of [1,2,3,4,5,8,12])g.marks[i]=1;
    assert.equal(view.update(g).length,3);assert.equal(stage.children.length,3);assert.equal(played,3);assert.match(announced,/Lime complete/);
    assert.equal(stage.querySelector('.completion-row').style.top,'12.5%');assert.equal(stage.querySelector('.completion-column').style.left,'12.5%');assert.ok(stage.querySelector('.completion-color'));
    view.update(g);assert.equal(played,3,'rerendering does not replay a celebration');timer();assert.equal(stage.children.length,0);
    g.marks[1]=0;view.update(g);g.marks[1]=1;view.update(g);assert.equal(stage.children.length,0,'undo and re-cross do not spam celebrations');
    const restored=structuredClone(g);view.update(restored);assert.equal(stage.children.length,0);
    const next=game();view.update(next);next.marks[4]=2;for(const i of [5,6,7])next.marks[i]=1;
    reducedMotion.matches=true;view.update(next);assert.equal(stage.children.length,1);assert.equal(played,3,'reduced motion keeps the static checkmark without sprite playback');
    view.clear();assert.equal(stage.children.length,0);assert.ok(stopped>0);
  }finally{view.clear();dom.window.close();}
});

test('hints, paused screens, final summaries, and fast drags stay free of stale effects',()=>{
  const dom=new JSDOM('<div></div>'),stage=dom.window.document.querySelector('div');let played=0;
  const view=createCelebrations({stage,reducedMotion:{matches:false},player:{play(){played++;},stop(){}}});
  try{
    const g=game();view.update(g);g.marks[0]=2;g.marks[1]=g.marks[2]=g.marks[3]=1;
    view.update(g,{silent:true});view.update(g);assert.equal(played,0,'hint-induced progress does not play when the hint closes');
    const batch=game();view.update(batch);batch.marks.fill(1);for(const i of [1,7,8,14])batch.marks[i]=2;
    view.update(batch);assert.equal(stage.children.length,3,'a batch never crowds the whole board');
    batch.completed=true;view.update(batch);assert.equal(stage.children.length,0);
    const lost=game();view.update(lost);lost.lives=0;lost.marks.fill(1);lost.marks[0]=2;view.update(lost);assert.equal(stage.children.length,0);
  }finally{view.clear();dom.window.close();}
});
