/* The task state determines its glyph and optional motion in every surface. */
(() => {
 'use strict';
 const glyphs={
  needs_approval:['bell','notification-v3'],
  needs_human:['bell','notification-v3'],
  blocked:['alert'],
  interrupted:['alert'],
  failed:['octagon-alert'],
  ready:['clock','clock'],
  waiting_retry:['refresh','refresh'],
  paused:['pause'],
 };
 const dots=[3,8,13].flatMap(y=>[3,8,13].map(x=>`<circle cx="${x}" cy="${y}" r="1.65"/>`)).join('');

 function icon(state,{animated=false}={}){
  if(state!=='running'&&!Object.hasOwn(glyphs,state))return '';
  const attrs=`class="work-status-icon" data-work-status-icon="${state}" aria-hidden="true"${animated?' data-work-status-animated':''}`;
  if(state==='running')return `<svg ${attrs} viewBox="0 0 16 16" fill="currentColor">${dots}</svg>`;
  return `<span ${attrs}>${ICON(glyphs[state][0])}</span>`;
 }

 function mountMotion(node){
  if(!node)return;
  const state=node.dataset.workStatusIcon;
  if(state==='running'||state==='failed'){
   node.setAttribute('data-work-status-animated','');
   return ()=>node.removeAttribute('data-work-status-animated');
  }
  const animationData=window.RunTeamsPipelineStatusMotion?.[glyphs[state]?.[1]];
  if(!animationData||!window.lottie)return;
  const reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
  const container=document.createElement('span');
  container.className='work-status-motion';
  node.append(container);
  const player=window.lottie.loadAnimation({container,renderer:'svg',loop:true,autoplay:false,animationData:structuredClone(animationData)});
  const updateMotion=()=>{
   if(!player.isLoaded)return;
   if(reducedMotion.matches)player.goToAndStop(0,true);
   else player.play();
  };
  player.addEventListener('DOMLoaded',()=>{
   if(container.parentElement!==node)return;
   node.classList.add('has-motion');
   updateMotion();
  });
  reducedMotion.addEventListener('change',updateMotion);
  return ()=>{
   reducedMotion.removeEventListener('change',updateMotion);
   container.remove();
   node.classList.remove('has-motion');
   player.destroy();
  };
 }

 window.RunTeamsWorkStatus=Object.freeze({icon,mountMotion});
})();
