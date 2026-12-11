import {regionPalette} from './engine.js';
import {FIREFLY_REST} from './firefly-player.js';

export function completedGroups(game){
  const {size:n,marks,regions}=game,groups=[];
  for(const kind of ['row','column','color'])for(let index=0;index<n;index++){
    const cells=marks.flatMap((_,i)=>(kind==='row'?Math.floor(i/n):kind==='column'?i%n:regions[i])===index?[i]:[]);
    const found=cells.filter(i=>marks[i]===2);
    if(cells.length&&found.length===1&&cells.every(i=>marks[i]!==0))groups.push({kind,index,cell:found[0],label:kind==='color'?`${regionPalette[index].name} complete`:`${kind==='row'?'Row':'Column'} ${index+1} complete`});
  }
  return groups;
}

// A separate raster player keeps these cameos independent of found/idle sprites.
export function createCelebrations({stage,player,reducedMotion,announce=()=>{},setTimer=setTimeout,clearTimer=clearTimeout}){
  let current=null,seen=new Set(),timer=null;
  function clear(){clearTimer(timer);timer=null;player.stop();stage.replaceChildren();}
  return {
    clear,
    update(game,{silent=false}={}){
      const complete=completedGroups(game),key=g=>g.kind+':'+g.index;
      if(game!==current){clear();current=game;seen=new Set(complete.map(key));return [];}
      const fresh=complete.filter(g=>!seen.has(key(g)));complete.forEach(g=>seen.add(key(g)));
      if(silent||game.completed||game.lives<=0){clear();return [];}
      if(!fresh.length)return [];
      clear();announce(fresh.slice(-3).map(g=>g.label).join(' · '));
      // Keep a fast paint stroke from covering the board with celebrations.
      for(const group of fresh.slice(-3)){
        const badge=stage.ownerDocument.createElement('span');badge.className='completion-badge completion-'+group.kind;badge.title=group.label;
        const image=stage.ownerDocument.createElement('img');image.className='firefly-sprite';image.src=FIREFLY_REST;image.alt='';image.width=image.height=256;image.draggable=false;
        badge.append(image);const tick=stage.ownerDocument.createElement('span');tick.className='completion-check';tick.textContent='✓';badge.append(tick);
        if(group.kind==='row')badge.style.top=((group.index+.5)/game.size*100)+'%';
        else if(group.kind==='column')badge.style.left=((group.index+.5)/game.size*100)+'%';
        else{
          badge.style.left=((group.cell%game.size+.82)/game.size*100)+'%';badge.style.top=((Math.floor(group.cell/game.size)+.82)/game.size*100)+'%';
          badge.style.setProperty('--completion-color',regionPalette[group.index].hex);
          const caption=stage.ownerDocument.createElement('span');caption.className='completion-caption';caption.textContent=regionPalette[group.index].name;badge.append(caption);
        }
        stage.append(badge);if(!reducedMotion.matches)player.play(image,'idle');
      }
      timer=setTimer(clear,1250);return fresh;
    }
  };
}
