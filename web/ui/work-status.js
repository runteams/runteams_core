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
  paused:['pause'],
 };
 const taskStatusDefs=[
  ['attention','待处理','{count} 项待处理','Needs attention','{count} need attention'],
  ['blocked','需要协助','{count} 项需要协助','Needs help','{count} need help'],
  ['running','进行中','{count} 项进行中','In progress','{count} in progress'],
  ['ready','等待中','{count} 项等待中','Waiting','{count} waiting'],
 ];
 globalThis.RunTeamsLocale?.register('zh-CN',Object.fromEntries(taskStatusDefs.flatMap(([state,zh,zhCount])=>[
  [`workStatus.${state}`,zh],[`workStatus.${state}Count`,zhCount]
 ])));
 globalThis.RunTeamsLocale?.register('en',Object.fromEntries(taskStatusDefs.flatMap(([state,,,en,enCount])=>[
  [`workStatus.${state}`,en],[`workStatus.${state}Count`,enCount]
 ])));
 const taskStatuses=Object.fromEntries(taskStatusDefs.map(([state,label,countLabel],priority)=>[state,{state,label,countLabel,priority}]));
 const taskAliases={needs_approval:'blocked',needs_human:'blocked',failed:'blocked',interrupted:'blocked'};
 function taskStatus(state){
  if(Object.hasOwn(taskAliases,state))state=taskAliases[state];
  if(!Object.hasOwn(taskStatuses,state))return null;
  const base=taskStatuses[state],t=globalThis.RunTeamsLocale?.t;
  return {
   state:base.state,
   label:t?t(`workStatus.${base.state}`,{},base.label):base.label,
   countLabel:t?t(`workStatus.${base.state}Count`,{},base.countLabel):base.countLabel,
   priority:base.priority,
  };
 }
 function selectTasks(tasks){
  let priority=Infinity,selected=[];
  for(const task of tasks){
   const status=taskStatus(task.task_indicator_state??task.state);
   if(!status||status.priority>priority)continue;
   if(status.priority<priority){priority=status.priority;selected=[];}
   selected.push(task);
  }
  return selected;
 }
 function rotatingTasks(tasks){
  const groups=Object.values(taskStatuses).map(()=>[]),seen=new Set();
  for(const task of tasks){
   const status=taskStatus(task.task_indicator_state??task.state);
   if(!status)continue;
   const identifier=task.statusId??task.workflowId??task.id;
   if(identifier!=null){
    const key=String(identifier);
    if(seen.has(key))continue;
    seen.add(key);
   }
   groups[status.priority].push(task);
  }
  // Cycle through the different states before showing more tasks in any one state.
  const ordered=[];
  const depth=Math.max(...groups.map(group=>group.length));
  for(let index=0;index<depth;index++){
   for(const group of groups)if(group[index])ordered.push(group[index]);
  }
  return ordered;
 }
 function sidebarSlides(owner,items){
  return items.map(({id,state,text,label,labelKey,labelVars},index)=>{
   const name=labelKey?` data-app-i18n-aria-label="${esc(labelKey)}" data-app-i18n-title="${esc(labelKey)}" data-app-i18n-vars="${esc(JSON.stringify(labelVars||{}))}"`:'';
   const description=text===undefined?'':` data-rail-status-text="${esc(text)}"`;
   return `<span class="rail-task-slide" data-rail-status-id="${esc(id)}"${description}${label?` role="img" title="${esc(label)}" aria-label="${esc(label)}"${name}`:' aria-hidden="true"'}${index?' hidden':''}>${icon(state,{key:`${owner}:${id}`})}</span>`;
  }).join('');
 }
 const dots=[4.5,11.5].flatMap(y=>[4.5,11.5].map(x=>`<circle cx="${x}" cy="${y}" r="1.65"/>`)).join('');

 function icon(state,{animated=false,key=''}={}){
  if(state==='attention')state='needs_human';
  if(state!=='running'&&!Object.hasOwn(glyphs,state))return '';
  const attrs=`class="work-status-icon" data-work-status-icon="${state}" aria-hidden="true"${animated?' data-work-status-animated':''}${key?` data-work-status-key="${esc(key)}"`:''}`;
  if(state==='running')return `<svg ${attrs} viewBox="0 0 16 16" fill="currentColor">${dots}</svg>`;
  return `<span ${attrs}>${ICON(glyphs[state][0])}</span>`;
 }

 function capture(root){
  const selector='[data-work-status-key]',previous=new Map();
  const identity=node=>JSON.stringify([node.dataset.workStatusKey,node.dataset.workStatusIcon]);
  for(const node of root.querySelectorAll(selector)){
   const key=identity(node),entries=previous.get(key)||[];
   const animations=node.hasAttribute('data-work-status-animated')?node.getAnimations({subtree:true}):[];
   entries.push({node,animations:animations.map(animation=>({target:animation.effect.target,
    name:animation.animationName,startTime:animation.startTime}))});
   previous.set(key,entries);
  }
  if(!previous.size)return ()=>{};
  return ()=>{
   for(const fresh of root.querySelectorAll(selector)){
    const entries=previous.get(identity(fresh));
    const saved=entries?.find(entry=>entry.node===fresh)||entries?.find(entry=>!entry.node.isConnected);
    if(!saved)continue;
    entries.splice(entries.indexOf(saved),1);
    if(saved.node===fresh)continue;
    // Reuse the mounted Lottie player; CSS animations may be recreated by detaching its SVG.
    fresh.replaceWith(saved.node);
    if(!saved.node.hasAttribute('data-work-status-animated'))continue;
    for(const animation of saved.node.getAnimations({subtree:true})){
     const former=saved.animations.find(entry=>entry.target===animation.effect.target&&entry.name===animation.animationName);
     if(Number.isFinite(former?.startTime))animation.startTime=former.startTime;
     else if(!former&&animation.animationName==='work-status-failure')animation.finish();
    }
   }
  };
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

 window.RunTeamsWorkStatus=Object.freeze({icon,capture,mountMotion,taskStatus,selectTasks,rotatingTasks,sidebarSlides});
})();
