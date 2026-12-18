/* Lead-managed teams. One card per goal, with assignments in the detail drawer. */
(()=>{
 'use strict';
 const POLL_MS=3000;
 const L=(key,fallback,vars)=>RunTeamsLocale.t('teamGoals.'+key,vars||{},fallback);
 const tag=(key,fallback)=>`<span data-app-i18n="teamGoals.${key}">${esc(fallback)}</span>`;
 const state={teams:[],teamsLoaded:false,teamsError:'',view:null,poll:null,busy:false,editor:null};
 const STATUS={pending:['statusPending','排队中'],working:['statusWorking','进行中'],waiting:['statusWaiting','等待中'],
  done:['statusDone','已完成'],canceled:['statusCanceled','已取消']};
 const FINISHED=new Set(['done','canceled']);
 const opId=()=>crypto.randomUUID();
 const teamFor=key=>state.teams.find(item=>item.definition.key===key)||null;
 const statusTag=status=>{const [key,text]=STATUS[status]||STATUS.pending;return `<span class="team-status is-${esc(status)}">${tag(key,text)}</span>`;};
 const selected=()=>S.sel?.type==='team-goal'||S.sel?.type==='team-task'?S.sel:null;
 const active=()=>S.surface==='team-goals'&&state.view?.kind==='board';
 const overviewSelection=view=>({type:'team-overview',id:view.teamKey});
 const goalPath=(teamKey,goalId)=>`/teams/${teamKey}${goalId?'/goals/'+goalId:''}`;

 // -- data ------------------------------------------------------------------
 async function readTeams(){
  const reply=await api('/api/teams');
  if(reply.error){state.teamsError=reply.error;state.teamsLoaded=true;return;}
  state.teams=reply.teams||[];state.teamsError='';state.teamsLoaded=true;
 }
 async function readBoard(view){
  const read=view.boardRead=Symbol();
  const reply=await api('/api/teams/goals?team='+encodeURIComponent(view.teamKey),'GET',undefined,{readCurrent:true});
  if(state.view!==view||view.boardRead!==read)return;
  view.error=reply.error||'';if(!reply.error){view.goals=reply.goals||[];view.usage=reply.usage||{};}
 }
 // The drawer reads the selected goal or task; the dock reads its goal and the
 // lead's conversation for that goal.
 async function readDetail(view){
  const token=view.detailRead=Symbol();
  const ids=new Set(),sel=selected();
  if(sel)ids.add(Number(sel.id));
  if(view.dockGoalId)ids.add(view.dockGoalId);
  await Promise.all([...ids].map(async id=>{
   try{
    const reply=await api('/api/teams/tasks/'+id,'GET',undefined,{readCurrent:true});
    if(state.view===view&&view.detailRead===token)view.details[id]=reply.error?{error:reply.error}:reply;
   }catch(error){
    if(state.view===view&&view.detailRead===token&&error.code!=='request_superseded')view.details[id]={error:error.message};
   }
  }));
  const chatId=view.dockGoalId&&view.details[view.dockGoalId]?.task?.chat_id;
  if(!chatId||state.view!==view||view.detailRead!==token)return;
  try{
   const session=await readConversationSession(chatId);
   if(state.view===view&&view.detailRead===token&&session&&!session.error)view.chats[chatId]=session;
  }catch(error){if(error.code!=='request_superseded'&&view.detailRead===token)view.error=error.message;}
 }
 async function readView(){
  const view=state.view;if(!view||view.kind!=='board')return;
  await Promise.all([readBoard(view),readDetail(view)]);
  view.loading=false;
 }
 function stopPolling(){if(state.poll){clearTimeout(state.poll);state.poll=null;}}
 function schedulePoll(){
  stopPolling();
  const view=state.view;if(!view||view.kind!=='board')return;
  state.poll=setTimeout(async()=>{
   if(state.view!==view||S.surface!=='team-goals')return;
   const before=JSON.stringify([view.goals,view.error,view.details,view.chats]);
   try{await readView();if(state.view===view)await syncDock(view);}catch{}
   if(state.view===view&&before!==JSON.stringify([view.goals,view.error,view.details,view.chats])&&!editing())paint();
   schedulePoll();
  },POLL_MS);
 }
 // A refresh waits while an answer is half written or the team name is being
 // edited; paint() carries the dock and drawer fields across a repaint.
 const editing=()=>!!state.nameEdit||[...document.querySelectorAll('.team-questions textarea,.team-questions input:checked')].some(el=>el.type==='radio'||el.value.trim());
 function paint(){
  hideRole();
  const filtersLeft=document.querySelector('.team-filters')?.scrollLeft||0;
  const boardScroll=document.querySelector('.team-grid-scroll')?.scrollTop||0;
  const scroll=document.getElementById('conversation_scroll');
  const stick=!scroll||scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight<60,top=scroll?.scrollTop||0,chat=scroll?.dataset.conversationChat||'';
  const active=document.activeElement,focusId=active?.id&&active.closest?.('.team-board-dock,.unified-task-detail-drawer')?active.id:'';
  const range=focusId&&'selectionStart' in active?[active.selectionStart,active.selectionEnd]:null;
  const owner=S.sel?S.sel.type+':'+S.sel.id:'',values={};
  const picked=new Map([...document.querySelectorAll('.team-questions input:checked')].map(el=>[el.name,el.value]));
  document.querySelectorAll('.unified-task-detail-drawer textarea[id]').forEach(el=>{values[el.id]=el.value;});
  render();
  const filters=document.querySelector('.team-filters');
  if(filters&&filtersLeft)filters.scrollLeft=filtersLeft;
  const list=document.querySelector('.team-grid-scroll');
  if(list&&boardScroll){list.scrollTop=boardScroll;scrollBoard(list);}
  if(owner===(S.sel?S.sel.type+':'+S.sel.id:''))for(const [id,value] of Object.entries(values)){const el=document.getElementById(id);if(el&&!el.value&&value)el.value=value;}
  document.querySelectorAll('.team-questions').forEach(box=>{
   box.querySelectorAll('input').forEach(el=>{if(picked.get(el.name)===el.value)el.checked=true;});
   box.querySelectorAll('details').forEach(el=>{if(el.querySelector('textarea')?.value)el.open=true;});
   checkAnswer(box);
  });
  const next=document.getElementById('conversation_scroll');
  if(next)next.scrollTop=stick||next.dataset.conversationChat!==chat?next.scrollHeight:top;
  if(focusId){const el=document.getElementById(focusId);if(el&&document.activeElement!==el){el.focus({preventScroll:true});if(range)try{el.setSelectionRange(...range);}catch{}}}
 }

 // -- routing ---------------------------------------------------------------
 async function go(path){await setAppUrl(path);await applyAppRoute();}
 async function openRoute(route){
  cancelPageTransition();leaveConversationModeForPage();resetDetailWorkspace();
  S.surface='team-goals';S.chatId=null;S.chatMode='';
  const board=['team','team-goal'].includes(route.kind);
  const previous=state.view;
  const reuse=board&&previous?.kind==='board'&&previous.teamKey===route.teamKey;
  const view=reuse?previous:{kind:board?'board':route.kind,teamKey:route.teamKey||'',loading:true,error:'',goals:null,details:{},chats:{},file:null,dockGoalId:0,collapsed:true,draft:''};
  state.view=view;state.editor=null;
  if(route.kind==='team-new')state.editor=newEditor();
  if(board&&route.goalId){view.dockGoalId=Number(route.goalId);select({type:'team-goal',id:String(route.goalId)},false);}
  else if(board&&RunTeamsAssetOverview.preferred('team'))select(overviewSelection(view),false);
  paint();
  RunTeamsEmployeeDirectory.refresh().then(()=>{if(state.view===view)paint();},()=>{});
  try{
   if(!state.teamsLoaded||!reuse)await readTeams();
   if(route.kind==='team-edit'){const team=teamFor(route.teamKey);if(team)state.editor=editorFor(team);}
   await readView();
  }catch(error){view.error=error.message;}
  view.loading=false;
  if(state.view===view){paint();schedulePoll();if(board&&guideWorkspace())void globalThis.RunTeamsUsageGuide?.load(view,!view.goals?.length);}
 }
 function leave(){hideRole();stopPolling();state.view=null;state.editor=null;}
 function refreshRail(){if(S.surface!=='team-goals')paint();}

 // -- selection (right drawer) ----------------------------------------------
 function select(selection,url=true){
  const view=state.view;if(!view||view.kind!=='board')return;
  view.detailRead=null;view.file=null;
  if(selection&&selection.type!=='team-overview')selection.workflow={id:Number(selection.id)};
  selectDetailWorkspace(selection);
  if(url)setAppUrl(goalPath(view.teamKey,selection?.type==='team-goal'?selection.id:selection?.goalId||''),true);
 }
 // The header button is the shared overview trigger: it opens the team overview, or
 // closes whatever the right panel shows.
 function toggleOverview(){
  const view=state.view;if(!view||view.kind!=='board')return;
  const open=!!S._selKey;
  RunTeamsAssetOverview.remember('team',!open);
  if(open){selectDetailWorkspace(null);setAppUrl(goalPath(view.teamKey,''),true);}
  else select(overviewSelection(view));
  paint();
 }
 function openRecord(key){const id=Number(String(key).replace(/^goal-/,''));if(id)return openCard('team-goal',id);}

 async function openMember(key){
  const view=state.view,team=teamFor(view?.teamKey);
  const member=team&&roleOf(team,key),entry=memberEntry(member);
  if(!entry)return toast(L('memberMissing','绑定的员工已不在资料库中，这名成员无法接任务。'),'info');
  try{await RunTeamsEmployeeConfiguration.open(entry);}catch(error){toast(error.message,'err');}
 }
 // Right-click on a card: the same actions its drawer offers.
 function cardMenu(event,kind,id,goalId){
  event.preventDefault();event.stopPropagation();
  const view=state.view,goal=(view?.goals||[]).find(row=>row.id===Number(kind==='team-goal'?id:goalId));if(!goal)return;
  const task=kind==='team-goal'?goal:(goal.children||[]).find(row=>row.id===Number(id));if(!task)return;
  const open=!FINISHED.has(task.status);
  const items=[{label:L('openDetail','查看详情'),labelKey:'teamGoals.openDetail',icon:'panel-right',fn:()=>openCard(kind,id,goalId)}];
  if(task.chat_id)items.push({label:kind==='team-goal'?L('openLeadChat','查看负责人对话'):L('openChat','查看对话'),labelKey:kind==='team-goal'?'teamGoals.openLeadChat':'teamGoals.openChat',icon:'message-circle-more',fn:()=>openChat(task.chat_id)});
  if(kind==='team-goal')items.push({label:L('talkToLead','在下方和负责人对话'),labelKey:'teamGoals.talkToLead',icon:'message-circle-plus',fn:()=>focusDock(Number(id))});
  if(open)items.push({divider:true},{label:kind==='team-goal'?L('cancelGoal','取消目标'):L('cancelTask','取消任务'),labelKey:kind==='team-goal'?'teamGoals.cancelGoal':'teamGoals.cancelTask',icon:'x',danger:true,fn:()=>cancel(Number(id))});
  openMenu(event.currentTarget,items,{variant:'columnAction',at:{x:event.clientX,y:event.clientY},align:'left'});
 }
 async function openCard(kind,id,goalId){
  const view=state.view;if(!view)return;
  const current=selected();
  if(current&&current.type===kind&&Number(current.id)===Number(id)){closeDetailWorkspace();paint();return;}
  select(kind==='team-goal'?{type:kind,id:String(id)}:{type:kind,id:String(id),goalId:String(goalId)});
  view.dockGoalId=Number(kind==='team-goal'?id:goalId);
  paint();
  await readDetail(view);
  if(state.view===view)paint();
 }
 // Called by the drawer host when a team selection leaves the drawer.
 function drawerLeft(previous,next,reason){
  const view=state.view;
  if(!view||reason==='context'||['team-goal','team-task','team-overview'].includes(next?.type))return;
  view.file=null;
  if(S.surface==='team-goals')setAppUrl(goalPath(view.teamKey,''),true);
 }

 // -- sidebar ---------------------------------------------------------------
 function teamIcon(item,head=false){
  const cls=head?'team-head-icon':'team-rail-icon';
  return item?.avatar_src?`<span class="${cls} av has-image"><img src="${esc(item.avatar_src)}" alt=""></span>`:`<span class="${cls}">${ICON('flow')}</span>`;
 }
 function sidebar(){
  const active=S.surface==='team-goals'?state.view?.teamKey:'';
  const rows=state.teams.filter(item=>!globalThis.RunTeamsHost?.assets?.placeholderPipeline?.({asset_type:'team',listing_id:item.definition.market?.listing_id})).map(item=>{
   const team=item.definition,on=team.key===active;
   const badge=item.open_goals?`<span class="team-rail-count">${item.open_goals}</span>`:'';
   const more=`<button type="button" class="rail-source-pipeline-more" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(team.name)}" onclick="RunTeamsTeams.railMenu(event,'${esc(team.key)}')">${ICON('more')}</button>`;
   return `<div class="rl rail-source-pipeline-row" data-team-row="${esc(team.key)}" oncontextmenu="RunTeamsTeams.railMenu(event,'${esc(team.key)}')"><a class="pl${on?' on':''}" aria-current="${on?'page':'false'}" href="/teams/${esc(team.key)}" onclick="event.preventDefault();RunTeamsTeams.go('/teams/${esc(team.key)}')"><span class="rail-pipeline-main">${teamIcon(item)}<span class="nm rail-marquee"><span class="rail-marquee-text">${esc(team.name)}</span></span></span>${badge}</a>${more}</div>`;
  }).join('')+(globalThis.RunTeamsHost?.assets?.marketRows?.('team')||'');
  const creating=S.surface==='team-goals'&&state.view?.kind==='team-new';
  return rows+`<div class="rl rail-source-pipeline-row"><a class="pl team-rail-new${creating?' on':''}" href="/teams/new" onclick="event.preventDefault();RunTeamsTeams.go('/teams/new')"><span class="rail-pipeline-main"><span class="team-rail-icon">${ICON('plus')}</span><span class="nm">${tag('newTeam','新建团队')}</span></span></a></div>`;
 }
 function railMenu(event,teamKey){
  event.preventDefault();event.stopPropagation();
  const item=teamFor(teamKey);if(!item)return;
  const team=item.definition,items=[];
  if(team.market){
   items.push({label:L('openListing','查看商店详情'),labelKey:'teamGoals.openListing',icon:'store',fn:()=>RunTeamsHost.teams.openListing?.(team.market.listing_id)});
   const extra=globalThis.RunTeamsHost?.assets?.uninstallAction?.('team',team,false);
   if(extra)items.push({divider:true},extra);
  }else{
   items.push({label:L('teamSettings','团队设置'),labelKey:'teamGoals.teamSettings',icon:'sliders',fn:()=>go('/teams/'+team.key+'/settings')});
   if(team.source||state.view?.teamKey===team.key&&state.view?.source)
    items.push({label:L('readSource','从源码同步'),labelKey:'teamGoals.readSource',icon:'refresh',fn:()=>readSource(team.key)});
   items.push({label:L('exportTeam','导出团队'),labelKey:'teamGoals.exportTeam',icon:'download',fn:()=>exportTeam(team.key)});
  }
  const anchor=event.currentTarget?.closest?.('[data-team-row]')?.querySelector('.rail-source-pipeline-more')||event.currentTarget;
  const options=event.type==='contextmenu'?{at:{x:event.clientX,y:event.clientY}}:{align:'right'};
  openMenu(anchor,items,{variant:'railItem',dismissOnScroll:'#rgRail .railmid',...options});
 }
 async function ensureTeams(){if(state.teamsLoaded)return;try{await readTeams();}catch{}refreshRail();}

 // -- header ----------------------------------------------------------------
 function header(){
  const view=state.view;if(!view)return '';
  const team=teamFor(view.teamKey);
  const canEditIcon=!!(team&&!team.definition.market&&typeof openWorkerAvatarPicker==='function');
  const icon=canEditIcon?`<button type="button" class="conversation-panel-context-icon bot worker-avatar-button" aria-label="${esc(L('changeIcon','更换团队图标'))}" aria-haspopup="dialog" aria-expanded="false" onclick="RunTeamsTeams.editIcon(event)">${teamIcon(team,true)}</button>`:
   `<span class="conversation-panel-context-icon bot">${teamIcon(team,true)}</span>`;
  let title,controls='',trailing='',editable=false;
  if(view.kind==='team-new')title=L('newTeam','新建团队');
  else if(!team)title=L('teams','团队');
  else if(view.kind==='team-edit'){
   title=team.definition.name;
   controls=RunTeamsShell.headerAction({label:L('backToBoard','返回看板'),labelKey:'teamGoals.backToBoard',icon:ICON('flow'),action:`RunTeamsTeams.go('/teams/${esc(team.definition.key)}')`});
  }else{
   title=team.definition.name;editable=!team.definition.market;
   trailing=`<button data-menu-trigger="quiet" type="button" class="conversation-header-action conversation-employee-session conversation-session-switcher" title="${esc(L('goalHistory','目标对话'))}" aria-label="${esc(L('goalHistory','目标对话'))}" data-app-i18n-title="teamGoals.goalHistory" data-app-i18n-aria-label="teamGoals.goalHistory" aria-haspopup="menu" aria-expanded="false" onclick="RunTeamsTeams.goalMenu(event)">${ICON('message-circle-more')}</button>`;
   controls=(guideWorkspace()&&globalThis.RunTeamsUsageGuide?.trigger(view)||'')+RunTeamsShell.headerAction({label:RunTeamsLocale.t('pipelineRuntime.roles'),labelKey:'pipelineRuntime.roles',icon:ICON('sliders'),
    action:'RunTeamsTeams.models()',className:'pipeline-models-trigger'})+RunTeamsAssetOverview.trigger(!view.goals);
  }
  const attributes=editable?` role="button" tabindex="0" aria-label="${esc(L('renameTeam','{name}，编辑团队名称',{name:title}))}" onclick="RunTeamsTeams.rename(event)" onkeydown="RunTeamsTeams.rename(event)"`:'';
  return RunTeamsShell.pageHeader(icon+RunTeamsShell.workspaceHeading(title,attributes,trailing,editable),`<div class="conversation-panel-controls">${controls}</div>`,true);
 }
 async function refreshCatalog(){await readTeams();refreshRail();}
 async function ensurePublishSources(){
  await readTeams();
  if(state.teamsError)throw Error(state.teamsError);
  await Promise.all(state.teams.filter(item=>!item.definition.market).map(async item=>{
   const reply=await api('/api/teams/t/'+encodeURIComponent(item.definition.key)+'/source','POST',{});
   if(!reply.error&&reply.reference)item.definition.source=reply.reference;
  }));
  refreshRail();
 }
 // Goals are the team's conversations with the lead: the switcher picks which
 // one the dock shows, and "new" turns the dock back to giving a new goal.
 function goalMenu(event){
  event.stopPropagation();
  const view=state.view;if(!view?.goals)return;
  openConversationSessionMenu(event.currentTarget,{
   rows:view.goals,selectedId:view.dockGoalId||'',isCurrent:()=>state.view===view,
   titleFor:goal=>goal.title,
   select:goal=>focusDock(goal.id),
   create:()=>newGoalMode()
  });
 }
 function editIcon(event){
  const view=state.view,team=teamFor(view?.teamKey);
  if(!team||team.definition.market||typeof openWorkerAvatarPicker!=='function')return;
  return openWorkerAvatarPicker(event,{
   kind:'team',
   current:()=>state.view===view&&!!teamFor(view.teamKey)&&!teamFor(view.teamKey).definition.market,
   identity:()=>{const cur=teamFor(view.teamKey);return {avatar:cur?.avatar||'',avatar_src:cur?.avatar_src||''};},
   async save(avatar){
    const reply=await api('/api/teams/t/'+encodeURIComponent(view.teamKey)+'/avatar','POST',{avatar,operation_id:'avatar-'+opId().replace(/-/g,'')});
    if(reply.error)throw Error(reply.error);
    if(state.view===view&&reply.reference)view.source=reply.reference;
    await readTeams();refreshRail();if(state.view===view)paint();
   }
  });
 }
 function rename(event){
  if(event.type==='keydown'&&(event.isComposing||!['Enter',' '].includes(event.key)))return;
  event.preventDefault();
  const heading=event.currentTarget,view=state.view,team=teamFor(view?.teamKey);
  if(!team||state.nameEdit||state.busy)return;
  const input=document.createElement('input'),original=team.definition.name;
  input.type='text';input.id=heading.id;input.className='conversation-panel-name pipeline-title pipeline-title-input';input.value=original;
  if(typeof sizeInlineHeaderName==='function')sizeInlineHeaderName(input,heading);
  input.maxLength=80;input.setAttribute('aria-label',L('teamName','团队名称'));state.nameEdit=input;
  let cancelled=false;
  input.onkeydown=key=>{
   if(key.isComposing||key.keyCode===229||!['Enter','Escape'].includes(key.key))return;
   key.preventDefault();cancelled=key.key==='Escape';input.blur();
  };
  input.onblur=async()=>{
   state.nameEdit=null;
   const name=input.value.trim();
   if(input.isConnected)input.replaceWith(heading);
   if(cancelled||!name||name===original){paint();return;}
   await updateBoardTeam(team,{name});
  };
  heading.replaceWith(input);input.focus({preventScroll:true});input.setSelectionRange(input.value.length,input.value.length);
 }
 async function updateBoardTeam(team,changes){
  const definition={...team.definition,...changes};
  const reply=await act(()=>api('/api/teams/t/'+definition.key,'POST',{definition,revision:team.revision}));
  if(!reply)return;
  await readTeams();
  if(state.view?.teamKey===definition.key)state.view.source=undefined;
  paint();
 }

 // -- workspace ---------------------------------------------------------------
 function workspace(){
  const view=state.view;if(!view)return '';
  if(state.editor||view.kind!=='board'){
   const body=state.editor?editorPage():view.error?`<p class="team-error">${esc(view.error)}</p>`:`<p class="team-muted">${tag('teamMissing','团队不存在或已删除。')}</p>`;
   return `<main class="home-workspace team-page-scroll"><div class="team-goals">${body}</div></main>`;
  }
  return `<div class="source-pipeline-layers"><div class="source-pipeline-board-layer">${board()}</div>${dock()}</div>`;
 }

 // The board groups goals, never individual assignments. These categories are exclusive.
 const categories=[
  ['all','allTasks','全部'],['active','statusWorking','进行中'],['attention','needsYou','需要你处理'],
  ['paused','paused','已暂停'],['done','statusDone','已完成']
 ];
 const statusOrder=['attention','active','paused','done','canceled'];
 const updated=g=>(g.children||[]).reduce((date,t)=>t.updated_at>date?t.updated_at:date,g.updated_at||'');
 const recentFirst=(a,b)=>updated(b).localeCompare(updated(a));
 const orders=[
  {label:['byStatus','任务状态'],compare:(a,b)=>statusOrder.indexOf(category(a))-statusOrder.indexOf(category(b))||recentFirst(a,b)},
  {label:['recent','最近更新'],compare:recentFirst},
  {label:['oldest','最早创建'],compare:(a,b)=>a.id-b.id},
  {label:['byTitle','任务名称'],compare:(a,b)=>a.title.localeCompare(b.title)}
 ];
 function category(goal){
  if(FINISHED.has(goal.status))return goal.status;
  if(goal.paused==='user')return 'paused';
  return goal.open_questions||goal.paused||['user','stalled'].includes(goal.waiting?.kind)?'attention':'active';
 }
 function goalNeed(goal){
  if(FINISHED.has(goal.status))return '';
  if(goal.paused==='user')return L('paused','已暂停');
  if(goal.open_questions||goal.waiting?.kind==='user')return goal.question||L('needAnswer','等你回答问题');
  if(goal.paused==='rounds')return L('needRounds','轮数用完，等你决定是否继续');
  if(goal.waiting?.kind==='stalled')return L('needStalled','负责人停下了，等你给出指示');
  return '';
 }
 function memberEntry(member){return member?.employee?RunTeamsEmployeeDirectory.entryFor(member.employee):null;}
 function roleOf(team,key){
  return key==='lead'?team.definition.lead:team.definition.members.find(item=>item.key===key);
 }
 function avatar(member){
  const entry=memberEntry(member);
  if(entry)return workerAvatarMarkup(entry.record);
  // Instruction-only roles don't have an employee profile. Use the built-in portraits.
  const team=teamFor(state.view?.teamKey);
  const index=team?.definition.members.findIndex(m=>m.key===member?.key)??-1;
  const preset=index<0?4:[1,2,7,3,5,6,8,9][index%8];
  return workerAvatarMarkup({avatar:'preset:colleague:colleague-'+String(preset).padStart(3,'0')});
 }
 const jobStates={
  answer:['awaiting','等你回复'],partial:['outcomePartial','部分完成'],failed:['outcomeFailed','未完成'],
  working:['statusWorking','进行中'],waiting:['statusWaiting','等待中'],pending:['statusPending','排队中'],
  paused:['paused','已暂停'],done:['reported','已汇报'],canceled:['statusCanceled','已取消']
 };
 const jobLabel=key=>L(...(jobStates[key]||jobStates.pending));
 function jobState(task,goal){
  if(goal.paused==='user'&&!FINISHED.has(task.status))return 'paused';
  if(!FINISHED.has(goal.status)&&goal.question_task_ids?.includes(task.id))return 'answer';
  const outcome=task.outcome||task.report?.outcome;
  if(task.status==='done'&&['partial','failed'].includes(outcome))return outcome;
  return task.status;
 }
 function summary(goal){
  const kind=category(goal),children=goal.children||[];
  if(kind==='canceled')return L('statusCanceled','已取消');
  if(kind==='done')return goal.progress_summary||goal.delivery||L('statusDone','已完成');
  if(kind==='attention')return goalNeed(goal);
  if(kind==='paused')return goal.progress_summary?L('pausedWith','已暂停，{summary}',{summary:goal.progress_summary}):goalNeed(goal);
  const issue=children.find(t=>['partial','failed'].includes(jobState(t,goal)));
  if(issue)return issue.summary||issue.report?.summary||goal.progress_summary||L('issueAt','{name}：{status}',{name:issue.title,status:jobLabel(jobState(issue,goal))});
  if(goal.progress_summary)return goal.progress_summary;
  const live=children.filter(t=>t.status==='working');
  if(live.length)return L('doing','正在处理：{work}',{work:live.map(t=>t.title).join(L('listSeparator','、'))});
  if(goal.status==='working')return children.length?L('reviewing','负责人正在汇总成员的汇报'):L('leadPlanning','负责人正在拆分任务');
  return goal.status==='waiting'?waitingText(goal):jobLabel(goal.status);
 }
 function roleGroups(goal){
  const groups=new Map(),rank=Object.keys(jobStates);
  const add=(key,task,status)=>{
   const row=groups.get(key)||{key,status,jobs:[]};
   if(rank.indexOf(status)<rank.indexOf(row.status))row.status=status;
   row.jobs.push(task);groups.set(key,row);
  };
  for(const child of goal.children||[]){
   const status=jobState(child,goal);
   if(child.owner_kind==='member'&&!['done','canceled'].includes(status))add(child.owner_key,child,status);
  }
  if(!groups.size||goal.status==='working'){
   const status=category(goal)==='attention'?'answer':goal.paused?'paused':goal.status;
   add('lead',{title:summary(goal)},status);
  }
  return [...groups.values()].sort((a,b)=>rank.indexOf(a.status)-rank.indexOf(b.status));
 }
 function roleName(team,name){
  const tail=name.split(/[与及和、]/u).at(-1);
  const short=tail.length>4&&/^[\p{Script=Han}]+[员师]$/u.test(tail)?tail.slice(-3):tail;
  const concise=short.length>=2&&short.length<=4&&team.definition.members.filter(m=>m.name.endsWith(short)).length===1;
  return concise?short:name;
 }
 function roleChip(team,row,layer=0){
  const member=roleOf(team,row.key),name=member?.name||row.key;
  const label=jobLabel(row.status),work=row.jobs.map(task=>task.title).join(L('listSeparator','、'));
  const clickable=!!memberEntry(member);
  const attrs=clickable?`data-role="${esc(row.key)}" onclick="event.stopPropagation();RunTeamsTeams.openMember(this.dataset.role)"`:'tabindex="0"';
  const el=clickable?'button':'span';
  const portrait=avatar(member);
  const content=layer?portrait:`<span class="team-portrait">${portrait}</span><span class="team-role-name">${esc(roleName(team,name))}</span>`;
  return `<${el} class="team-position${layer?' bot-list-group-avatar':''}" ${layer?`style="--layer:${layer}"`:''} ${attrs} data-state="${row.status}" aria-label="${esc([name,label,work].join(' '))}"
    onmouseenter="RunTeamsTeams.showRole(this)" onmouseleave="RunTeamsTeams.hideRole()" onfocus="RunTeamsTeams.showRole(this)" onblur="RunTeamsTeams.hideRole()"
    data-name="${esc(name)}" data-label="${esc(label)}" data-work="${esc(work)}">
    ${content}</${el}>`;
 }
 // The card and the localized caption can resize independently.
 function fitAvatars(row){
  const [stack,more,caption]=row.children;
  if(!caption||!row.clientWidth)return;
  const total=stack.childElementCount;
  const diameter=24,minStep=10,maxStep=12;
  const minimum=diameter+(total-1)*minStep;
  let room=row.clientWidth-caption.offsetWidth-8;
  // An overflow count can replace a people count, never a requested action.
  const compact=row.hasAttribute('data-count')&&room<minimum;
  caption.classList.toggle('is-compact',compact);
  if(compact)room=row.clientWidth;
  if(room<minimum)room-=36;
  const visible=Math.max(1,Math.min(total,1+Math.floor((room-diameter)/minStep)));
  const step=visible>1?Math.min(maxStep,(room-diameter)/(visible-1)):maxStep;
  stack.style.setProperty('--step',step+'px');
  Array.from(stack.children).forEach((item,index)=>{item.hidden=index>=visible;});
  more.textContent=visible<total?'+'+(total-visible):'';
 }
 if(window.customElements){
  const sizes=new ResizeObserver(entries=>{
   const rows=new Set(entries.map(entry=>entry.target.closest('rt-team-avatars')));
   for(const row of rows)if(row?.isConnected)fitAvatars(row);
  });
  customElements.define('rt-team-avatars',class extends HTMLElement{
   connectedCallback(){
    sizes.observe(this);
    sizes.observe(this.lastElementChild);
   }
   disconnectedCallback(){
    sizes.unobserve(this);
    sizes.unobserve(this.lastElementChild);
   }
  });
 }
 function roleCaption(status,roles,goal){
  if(status==='paused'||status==='answer')return jobLabel(status);
  if(status==='partial'||status==='failed'){
   const count=goal.children.filter(task=>task.owner_kind==='member'&&['partial','failed'].includes(jobState(task,goal))).length;
   return L('incompleteTasks','{count} 项未完成',{count});
  }
  if(status==='pending')return L('queuedCaption','等待开始');
  if(status==='waiting')return L('waitingCaption','等待结果');
  const count=roles.filter(row=>row.status==='working').length;
  return L('workingCount','{count} 人正在处理',{count});
 }
 function roleStack(team,goal){
  const roles=roleGroups(goal);
  if(roles.length===1)return roleChip(team,roles[0]);
  const status=goal.paused==='user'?'paused':goal.open_questions||goal.waiting?.kind==='user'?'answer':roles[0].status;
  const avatars=roles.map((row,i)=>roleChip(team,row,roles.length-i)).join('');
  const label=roleCaption(status,roles,goal);
  return `<rt-team-avatars data-state="${status}" style="--total:${roles.length}"${status==='working'?' data-count':''}>
    <span class="team-portrait bot-list-group-avatars">${avatars}</span><span class="team-overflow"></span>
    <span class="team-role-count">${esc(label)}</span></rt-team-avatars>`;
 }
 function hideRole(){document.getElementById('team-role-tip')?.remove();}
 function showRole(anchor){
  hideRole();
  const tip=document.createElement('div'),{name,label,work}=anchor.dataset;
  tip.id='team-role-tip';tip.setAttribute('role','tooltip');
  tip.innerHTML=`<div><strong>${esc(name)}</strong><span>${esc(label)}</span></div><p>${esc(work)}</p>`;
  anchor.closest('.team-board').appendChild(tip);
  const rect=anchor.getBoundingClientRect();
  tip.style.left=Math.max(8,Math.min(innerWidth-tip.offsetWidth-8,rect.left+(rect.width-tip.offsetWidth)/2))+'px';
  tip.style.top=(rect.bottom+tip.offsetHeight+10>innerHeight?rect.top-tip.offsetHeight-8:rect.bottom+8)+'px';
 }
 function goalCard(goal,team){
  const id=Number(goal.id),kind=category(goal),sel=selected();
  const on=Number(sel?.goalId||sel?.id)===id,finished=FINISHED.has(goal.status);
  const marker=kind==='done'?'completed':kind==='active'?(goal.status==='pending'?'ready':'running'):kind;
  const text=summary(goal);
  const footer=finished?(kind==='done'?`<span class="team-delivery">${ICON('file')}<span>${esc(goal.delivery?.split('/').pop()||L('taskReport','任务报告'))}</span></span>`:''):
   roleStack(team,goal);
  const mark=kind==='canceled'?ICON('x'):coreWorkflowCardStatus(marker,'','team-'+id,marker==='running'?'running':'');
  return `<article class="team-card${on?' sel':''}" data-kind="${kind}" data-goal="${id}" oncontextmenu="RunTeamsTeams.cardMenu(event,'team-goal',${id})">
    <button class="team-open" type="button" onclick="RunTeamsTeams.openCard('team-goal',${id})" aria-pressed="${on}">
      <span class="team-title"><strong title="${esc(goal.title)}">${esc(goal.title)}</strong>${mark}</span>
      <span class="team-fact" title="${esc(text)}">${esc(text)}</span>
    </button><div class="team-roles">${footer}</div></article>`;
 }
 function scrollBoard(list){
  hideRole();
  list.toggleAttribute('data-fade-top',list.scrollTop>0);
 }
 function filterBoard(filter){
  const view=state.view;
  view.filter=filter;paint();
  const list=document.querySelector('.team-grid-scroll');
  if(list){list.scrollTop=0;scrollBoard(list);}
  document.querySelector('.team-filters [aria-pressed=true]')?.focus({preventScroll:true});
 }
 function orderBoard(anchor){
  const view=state.view;
  openMenu(anchor,orders.map(order=>({label:L(...order.label),selected:order===(view.order||orders[0]),
   fn:()=>{if(view===state.view){view.order=order;filterBoard(view.filter||'all');}}
  })),{align:'right',variant:'teamOrder'});
 }
 function board(){
  const view=state.view,team=teamFor(view.teamKey);
  const shell=body=>`<main class="home-workspace team-board" aria-label="${esc(L('board','任务看板'))}">${body}</main>`;
  if(view.error&&!view.goals)return shell(`<div class="team-board-note team-error">${esc(view.error)} <button class="btn" onclick="RunTeamsTeams.retryBoard()">${tag('retryBoard','重试')}</button></div>`);
  if(!team&&!view.loading)return shell(`<p class="team-error team-board-note">${tag('teamMissing','团队不存在或已删除。')}</p>`);
  if(!team||!view.goals)return shell(`<p class="team-muted team-board-note">${tag('loading','正在读取…')}</p>`);
  const filter=view.filter||'all',counts={all:view.goals.length,active:0,attention:0,paused:0,done:0,canceled:0};
  const goals=view.goals.filter(goal=>{
   const kind=category(goal);counts[kind]++;
   return filter==='all'||kind===filter;
  });
  const order=view.order||orders[0];
  goals.sort((a,b)=>order.compare(a,b)||b.id-a.id);
  const chips=categories.map(([key,copy,label])=>`<button type="button" aria-pressed="${filter===key}" onclick="RunTeamsTeams.filterBoard('${key}')">${esc(L(copy,label))}<span>${counts[key]}</span></button>`).join('');
  const empty=filter==='all'?tag('noGoalsShort','在下方交代目标'):tag('emptyCategory','此分类暂无任务');
  return shell(`<div class="team-toolbar"><div class="team-filters">${chips}</div>
    <button class="team-order" type="button" aria-haspopup="menu" onclick="RunTeamsTeams.orderBoard(this)" title="${esc(L(...order.label))}">${tag('sort','排序')}${ICON('chev')}</button></div>
   ${view.error?`<p role="status" class="team-error">${esc(view.error)}</p>`:''}
   <div class="team-grid-scroll" onscroll="RunTeamsTeams.scrollBoard(this)">${goals.length?`<div class="team-grid">${goals.map(g=>goalCard(g,team)).join('')}</div>`:`<p class="team-muted team-empty">${empty}</p>`}</div>`);
 }
 async function retryBoard(){
  const view=state.view;
  view.loading=true;view.error='';paint();
  try{await readTeams();await readBoard(view);}catch(error){view.error=error.message;}
  view.loading=false;if(view===state.view)paint();
 }

 function dockGoal(view){
  const id=view.dockGoalId;if(!id)return null;
  return view.details[id]?.task?view.details[id]:{task:(view.goals||[]).find(goal=>goal.id===id)||null,pending:true};
 }
 // The dock is the conversation panel every page uses, bound to the lead's chat of the
 // selected goal (or to an empty draft when the next message starts a new goal). Two
 // small seams in the chat core hand the pieces that differ to this file: sending
 // goes to the team core (takeSend), and the lead chat's stored wake prompts are shown
 // as what they stand for (messageView).
 const dockHost={
  hideRuntime:true,
  stillCurrent:()=>S.surface==='team-goals'&&state.view?.kind==='board',
  get messagesCollapsed(){return !!state.view?.collapsed;},
  host:{messageToggle:()=>dockToggle(),quickQuestionChips:()=>dockChips()}
 };
 function dockToggle(){
  const view=state.view,goal=dockGoal(view)?.task,expanded=!view.collapsed;
  const [key,label]=expanded?['pipelineBoard.collapseMessages','收起消息']:['pipelineBoard.expandMessages','展开消息'];
  const target=goal?`<button type="button" class="team-dock-target" title="${esc(L('newGoalInstead','改为交代新目标'))}" onclick="RunTeamsTeams.newGoalMode()">${ICON('flow')}<span>${esc(goal.title)}</span>${ICON('x')}</button>`:'';
  return `${target}<button type="button" class="pipeline-messages-toggle" aria-expanded="${expanded}" aria-controls="conversation_scroll" aria-label="${label}" title="${label}" data-app-i18n-aria-label="${key}" data-app-i18n-title="${key}" onclick="RunTeamsTeams.toggleMessages()">${ICON('chev')}</button>`;
 }
 function dockChips(){
  const team=teamFor(state.view.teamKey),definition=team?.definition,questions=team?.quick_questions||definition?.quick_questions||[];
  if(state.view.dockGoalId||(questions.length&&S.sel?.type==='team-overview'))return '';
  const playbooks=(definition?.playbooks||[]).filter(item=>item.name).map(item=>({title:item.name,prompt:L('usePlaybook','按「{name}」：',{name:item.name})}));
  const items=questions.length?questions:playbooks;
  return items.length?RunTeamsAssetOverview.exampleChips(items,{action:'RunTeamsTeams.insertPlaybook(this)'}):'';
 }
 function teamMessages(view,messages){
  const turns=new Map((dockGoal(view)?.turns||[]).map(turn=>[String(turn.prompt).trim(),turn.display]));
  if(!turns.size)return messages;
  const out=[];
  for(const message of messages){
   const display=message.role==='user'&&turns.get(String(message.text||'').trim());
   if(!display){out.push(message);continue;}
   for(const item of display)out.push(item.kind==='user'?{...message,text:item.text,attachments:[],capabilities:[]}:{role:'debug',text:item.text});
  }
  return out;
 }
 const dockChat=view=>dockGoal(view)?.task?.chat_id||null;
 // True when the rail's panel is the one this board's dock should show.
 function dockReady(view){
  const chatId=dockChat(view),panel=S.conversationPanel;
  if(chatId)return !!panel&&!panel.loading&&!panel.error&&String(panel.id)===String(chatId);
  return !!panel&&panel===view.draftPanel;
 }
 async function syncDock(view){
  const chatId=dockChat(view);
  if(chatId){
   const session=view.chats[chatId];if(!session)return;
   const panel=S.conversationPanel;
   if(panel&&!panel.loading&&String(panel.id)===String(chatId)){
    panel.messages=conversationPanelFromSession(session,{railHosted:true}).messages;
   }else await loadConversationPanelSession(chatId,{embedded:dockHost,session,railHosted:true,focus:false,expand:false,render:false,restoreWorkspace:false});
  }else{
   view.draftPanel??=newRailConversationPanel();
   S.conversationPanel=view.draftPanel;
  }
  const panel=S.conversationPanel;
  if(state.view===view&&panel){
   panel.hostRuntime=true;
   // The panel shows "thinking" and a stop button while the lead or a member is running.
   const detail=dockGoal(view);
   panel.busy=detail?.task?.status==='working'||(detail?.children||[]).some(child=>child.status==='working');
   panel.messageView=messages=>teamMessages(view,messages);
   panel.placeholderCopy=()=>{
    const goal=dockGoal(view)?.task;
    if(!goal)return {key:'teamGoals.goalPlaceholder',text:L('goalPlaceholder','交代一个目标，负责人会拆分给成员并行去做')};
    return FINISHED.has(goal.status)?{key:'teamGoals.continueGoalHint',text:L('continueGoalHint','继续这个目标，负责人会接着做')}:{key:'teamGoals.messageLeadHint',text:L('messageLeadHint','给负责人留言，补充要求或调整方向')};
   };
  }
 }
 function dock(){
  const view=state.view,team=teamFor(view.teamKey);if(!team||!view.goals)return '';
  if(!view.draftPanel&&!dockChat(view))syncDock(view);
  if(!dockReady(view)){
   if(!view.syncing){view.syncing=true;syncDock(view).finally(()=>{view.syncing=false;if(state.view===view&&dockReady(view))paint();});}
   return '';
  }
  return `<div class="pipeline-chat-dock team-board-dock" data-session="${esc(String(S.conversationPanel.id||''))}">${railConversation({includeHeader:false,pipelineDock:dockHost})}</div>`;
 }
 const ownsPanel=panel=>{const view=state.view;return !!panel&&S.surface==='team-goals'&&view?.kind==='board'&&(panel===view.draftPanel||!!dockChat(view)&&String(panel.id)===String(dockChat(view)));};
 // Called first thing by sendConversationPanel: returns true when the team took the message.
 function takeSend(panel){
  if(!ownsPanel(panel))return false;
  const box=document.getElementById('conversation_box');
  const text=String(box?conversationInputValue(box):panel.input||'').replace(CAPABILITY_MARKER_RE,'').trim();
  if(!text||state.busy)return true;
  setConversationDraftValue('panel','');
  if(box){box.textContent='';box.dataset.empty='true';}
  conversationSyncSendState('panel');
  sendDock(text).then(accepted=>{if(!accepted&&S.conversationPanel===panel){setConversationDraftValue('panel',text);paint();}});
  return true;
 }
 // The panel's stop button pauses the goal; it resumes by message or from the drawer.
 function takeStop(panel){
  if(!ownsPanel(panel)||!state.view.dockGoalId)return false;
  const goalId=state.view.dockGoalId;
  void pause(goalId);
  return true;
 }
 function toggleMessages(){const view=state.view;if(!view)return;view.collapsed=!view.collapsed;paint();}
 async function focusDock(goalId){
  const view=state.view;if(!view)return;
  view.dockGoalId=Number(goalId)||0;view.collapsed=false;paint();
  if(view.dockGoalId){await readDetail(view);if(state.view===view){await syncDock(view);paint();}}
  document.getElementById('conversation_box')?.focus({preventScroll:true});
 }
 function newGoalMode(){focusDock(0);}
 function insertPlaybook(button){
  const {prompt}=JSON.parse(button.dataset.workExample);
  conversationPanelStarter(prompt,null);
 }

 // -- drawer ----------------------------------------------------------------
 // The detail drawer is the task drawer every other page uses
 // (RunTeamsWorkRecords.taskFrame): same header, sections, rows and badges.
 // Only the data differs. The old state vocabulary below is the seam.
 const WORK_STATE={pending:'ready',waiting:'ready',working:'running',done:'completed',canceled:'canceled'};
 // Waiting on members still counts as running: the goal is moving, just not by the lead.
 const workState=item=>item.paused&&item.status!=='done'&&item.status!=='canceled'?'paused':item.status==='waiting'&&item.waiting?.kind==='children'?'running':WORK_STATE[item.status]||'ready';
 function reportBadge(report){
  const outcome=report?.outcome;
  if(outcome==='partial')return {state:'paused',stateCopy:{key:'teamGoals.outcomePartial',label:jobLabel(outcome)}};
  return {state:outcome==='failed'?'failed':'completed'};
 }
 function taskBadge(work,report){
  if(work.state!=='completed'||!report)return wr().taskStatus(work,'');
  const {state,stateCopy}=reportBadge(report);
  return wr().stateMarkup(state,undefined,{copyOverride:stateCopy});
 }
 const wr=()=>RunTeamsWorkRecords;
 function drawerView(selection){
  if(S.surface!=='team-goals'||state.view?.kind!=='board')return null;
  return {key:selection.type+':'+selection.id,content:drawer};
 }
 function closeDrawer(){closeDetailWorkspace();paint();}
 function drawer(){
  const view=state.view;if(!view)return '';
  if(S.sel?.type==='team-overview')return overviewDrawer();
  const sel=selected();if(!sel)return '';
  const detail=view.details[Number(sel.id)];
  if(!detail||detail.error){
   const heading=RunTeamsEmployeeDrawerHeader.identity({title:'',namePlaceholder:detail?'':RunTeamsSkeletons.shapes.line('name')});
   const body=detail?RunTeamsLoadFailure.markup({variant:'section',title:detail.error,retry:'RunTeamsTeams.reload()'}):RunTeamsSkeletons.region('task-detail',undefined,'pipelineWork.loading');
   return wr().taskFrame({heading,body,workflowId:Number(sel.id)});
  }
  return sel.type==='team-goal'?goalDrawer(sel,detail):taskDrawer(sel,detail);
 }
 // The team overview is the shared asset overview: identity, team standard and the
 // team's goals as work records. A team has no configuration form or version yet.
 // The saved source is what the market publishes; opening the overview makes sure it matches the team.
 async function loadSource(view){
  const [reply,modelsReply]=await Promise.all([
   api('/api/teams/t/'+encodeURIComponent(view.teamKey)+'/source','POST',{}),
   api('/api/teams/t/'+encodeURIComponent(view.teamKey)+'/models','GET',undefined,{readCurrent:true}).catch(()=>null),
  ]);
  if(state.view===view){
   if(modelsReply&&!modelsReply.error)view.modelsReply=modelsReply;
   if(!reply.error){view.source=reply.reference;if(S.sel?.type==='team-overview')paint();}
  }
 }
 function publish(){
  const view=state.view,team=view&&teamFor(view.teamKey);
  const action=team&&RunTeamsHost.teams.publicationAction(team.definition,view.source);
  if(action&&!action.disabled)action.onPress?.();
 }
 function overviewDrawer(){
  const view=state.view,team=teamFor(view.teamKey);
  if(!team||!view.goals)return RunTeamsAssetOverview.shell({identityLoading:true,title:'',avatar:''});
  if(view.source===undefined&&!team.definition.market){view.source=null;void loadSource(view);}
  const publication=RunTeamsHost.teams.publicationAction(team.definition,view.source);
  const definition=team.definition,sel=S.sel,standard=definition.standard||'';
  const standardId='overview-team-standard',collapsed=sel.standardSections??=new Set([standardId]);
  const standardSection=standard?RunTeamsEmployeeDrawerHeader.section({id:standardId,collapsedSections:collapsed,
   body:`<div class="overview-standard markdown-compact">${renderMarkdown(standard)}</div>`,title:'<span data-app-i18n="pipelineSettings.standards">团队规范</span>',
   className:'overview-section overview-team-standard',action:'RunTeamsTeams.toggleStandard'}):'';
  const lead=definition.lead.name||L('lead','负责人');
  const records=view.goals.map(goal=>({key:'goal-'+goal.id,title:goal.title,summary:summary(goal),
   state:category(goal)==='attention'?'needs_human':workState(goal),
   updated_at:goal.updated_at,created_at:goal.created_at,executionRole:lead}));
  // Tools and third-party settings come from the employees bound to the members.
  const entries=definition.members.map(memberEntry).filter(Boolean);
  const configuration=RunTeamsEmployeeConfiguration;
  requestAnimationFrame(()=>{if(S.sel===sel&&state.view===view)configuration.mountGroup(entries,sel,undefined,false);});
  const fields=entries.map(entry=>configuration.groupParts(entry.key,{...entry.record,qualifyGroups:entries.length>1})).join('');
  const questions=team.quick_questions||definition.quick_questions||[];
  const guideSection=guideWorkspace()&&globalThis.RunTeamsUsageGuide?.section(view)||'';
  const uninstall=definition.market&&globalThis.RunTeamsHost?.assets?.uninstallAction?.('team',definition,false);
  const marketFooter=definition.market?`<div class="team-brief-foot" style="margin-top:8px"><button type="button" class="btn sm" onclick="RunTeamsTeams.openMarketListing()">${tag('openListing','查看商店详情')}</button>${uninstall?`<button type="button" class="btn sm" onclick="RunTeamsTeams.uninstall()">${tag('uninstallTeam','移除')}</button>`:''}</div>`:'';
  return RunTeamsAssetOverview.shell({title:definition.name,description:definition.description||definition.members.map(member=>member.name).join('、'),
   examples:questions.length?RunTeamsAssetOverview.exampleChips(questions,{action:'RunTeamsTeams.insertPlaybook(this)'}):'',
   avatar:teamIcon(team,true),standardSection,records,pending:guideSection+teamRoster(team)+marketFooter,
   version:publication?.version||'',publication:publication&&{...publication,action:'RunTeamsTeams.publish()'},
   interfaces:{needs:entries.flatMap(entry=>entry.source?.needs||[])},configuration:fields?`<div class="settings-section-stack">${fields}</div>`:''});
 }
 function guideWorkspace(){
  const view=state.view,team=view?.kind==='board'&&teamFor(view.teamKey);
  if(!team)return null;
  view.team=team;
  view.avatarMarkup=teamIcon(team,false);
  view.memberEntries=team.definition.members.map(member=>({member,entry:memberEntry(member)})).filter(m=>m.entry);
  return view;
 }
 function authoringSelection(sourceId,entry){
  const view=state.view,team=teamFor(view?.teamKey)||state.teams.find(t=>t.definition.source?.source_id===sourceId);
  const src=team?.definition.source||(team&&view?.teamKey===team.definition.key?view?.source:null);
  if(!team||src?.source_id!==sourceId||(entry&&src?.team_source&&src.team_source!==entry))return null;
  const lead=view?.teamKey===team.definition.key&&(view.modelsReply?.effective?.lead||view.modelsReply?.models?.lead);
  if(lead?.channel_id&&lead?.model){
   const ch=(S.channels||[]).find(c=>Number(c.id)===Number(lead.channel_id));
   if(!ch||typeof modelChannelAvailable!=='function'||modelChannelAvailable(ch))
    return {channel_id:Number(lead.channel_id),model:String(lead.model),effort:String(lead.effort||lead.reasoning_effort||'')};
  }
  const ch=typeof preferredModelChannel==='function'?preferredModelChannel(S.chatModelPrefs?.channel_id):null;
  const model=ch&&typeof latestFlagshipModel==='function'?latestFlagshipModel(ch):'';
  if(!ch||!model)return null;
  const effort=typeof defaultEffort==='function'?(defaultEffort(ch,model)||''):'';
  return {channel_id:Number(ch.id),model:String(model),effort:String(effort)};
 }
 function openMarketListing(){
  const team=teamFor(state.view?.teamKey);
  if(team?.definition.market?.listing_id)RunTeamsHost.teams.openListing?.(team.definition.market.listing_id);
 }
 function uninstall(teamKey){
  const team=teamFor(teamKey||state.view?.teamKey);
  if(!team?.definition.market)return;
  globalThis.RunTeamsHost?.assets?.uninstallAction?.('team',team.definition,false)?.fn?.();
 }
 async function readSource(teamKey){
  const item=teamFor(teamKey||state.view?.teamKey);
  if(!item||item.definition.market)return;
  const source=item.definition.source||(state.view?.teamKey===item.definition.key?state.view?.source:null);
  if(!source)return toast(L('noSavedSource','尚未生成团队源码。'),'info');
  const reply=await act(()=>api('/api/teams/t/'+encodeURIComponent(item.definition.key)+'/read-source','POST',{source,revision:item.revision}));
  if(!reply)return;
  await Promise.all([readTeams(),RunTeamsEmployeeDirectory.refresh()]);
  refreshRail();if(state.view)await readView();paint();
  toast(L('sourceSynced','已从源码同步团队定义。'),'ok');
 }
 function currentKey(){return state.view?.teamKey||'';}
 function teamName(key){return teamFor(key)?.definition.name||'';}
 function toggleStandard(button){if(S.sel?.type==='team-overview'&&button.isConnected)RunTeamsEmployeeDrawerHeader.toggleSection(button,S.sel.standardSections);}
 async function reload(){const view=state.view;if(!view)return;await readDetail(view);if(state.view===view)paint();}
 function frame(sel,{title,owner='',brief='',actions='',back='',sections}){
  const work={id:Number(sel.id),task:{title,payload_json:{objective:brief}}};
  const heading=RunTeamsEmployeeDrawerHeader.identity({title,avatar:'',runtime:actions,descriptionDetails:wr().taskDescriptionMarkup(work,title)});
  return wr().taskFrame({heading,back,body:`<div class="source-work-content settings-section-stack">${sections}</div>`,workflowId:Number(sel.id)});
 }
 const backToGoal=goalId=>`<button type="button" class="run-back" aria-label="${esc(L('backToGoal','返回目标'))}" title="${esc(L('backToGoal','返回目标'))}" onclick="RunTeamsTeams.openCard('team-goal',${Number(goalId)})">${ICON('back')}</button>`;
 const button=(command,key,label,icon,primary=false)=>wr().taskButton(command,{copy:['teamGoals.'+key,L(key,label)],icon,primary});
 // The progress block: what is happening now, or the latest report.
 function progress(task,report,extra='',actions=''){
  const mapped=workState(task);
  const work={id:task.id,state:mapped};
  const waiting=task.status==='waiting'?waitingText(task):'';
  const content=report?wr().prose(report.summary||''):waiting?`<p>${esc(waiting)}</p>`:'';
  return wr().taskProgressMarkup(work,{content:content+extra,project:'',actions,status:taskBadge(work,report)});
 }
 function waitingText(task){
  const kind=task.waiting?.kind;
  if(kind==='children')return L('waitingMembers','等成员汇报');
  if(kind==='user')return L('needAnswer','等你回答问题');
  if(kind==='stalled')return L('needStalled','负责人停下了，等你给出指示');
  return L('statusWaiting','等待中');
 }
 function fileRows(paths){
  return paths.map(path=>wr().deliveryFileRowMarkup({name:path.split('/').pop(),key:'team-file-'+path,icon:'file',style:'document',
   action:'RunTeamsTeams.openFile(this.dataset.path)',attributes:`data-path="${esc(path)}" title="${esc(path)}"`,
   metadata:`<small>${esc(path)}</small>`})).join('');
 }
 function filesSection(sel,paths){
  if(!paths.length&&!state.view.file)return '';
  const {title,listAttrs}=wr().sectionCopy('deliveries');
  return wr().taskSection(sel,'deliveries',title,`${paths.length?`<div class="work-deliverable-list" role="list" ${listAttrs}>${fileRows(paths)}</div>`:''}${filePreview()}`,true);
 }
 function historySection(sel,rows,title,key){
  if(!rows)return '';
  return wr().taskSection(sel,key,esc(title),`<div class="work-record-list" role="list">${rows}</div>`);
 }
 function reportRows(task,reports){
  return reports.slice().reverse().map(report=>{
   return wr().rowMarkup({key:'report-'+report.id,title:L('report','汇报'),summary:report.summary||'',...reportBadge(report),updated_at:report.created_at},
    'void 0',`data-report="${report.id}"`);
  }).join('');
 }
 function taskDrawer(sel,detail){
  const task=detail.task,reports=detail.reports||[],latest=detail.report||reports.at(-1)||null;
  const open=!FINISHED.has(task.status);
  const files=[...new Set([...(latest?.outputs||[]),...((detail.workspace?.files||[]).filter(path=>path.startsWith('tasks/'+task.id+'/')))])];
  const actions=[task.chat_id?button(`RunTeamsTeams.openChat(${task.chat_id})`,'openChat','查看对话','chat'):'',
   open?button(`RunTeamsTeams.cancel(${task.id})`,'cancelTask','取消任务','x'):''].join('');
  const sections=progress(task,latest,'',actions+tokenBadge(task.tokens))+filesSection(sel,files)+
   historySection(sel,reports.length>1?reportRows(task,reports.slice(0,-1)):'',L('earlierReportsTitle','较早的汇报'),'reports');
  return frame(sel,{title:task.title,brief:task.brief,back:backToGoal(sel.goalId||task.parent_id),sections});
 }
 // Reuse the pipeline model picker. Selections belong to this team and role only.
 function models(){
  const view=state.view,team=teamFor(view?.teamKey);
  if(!team)return;
  const url='/api/teams/t/'+encodeURIComponent(view.teamKey)+'/models';
  const {lead,members}=team.definition;
  let pending;
  const read=()=>{
   if(!pending)pending=api(url,'GET',undefined,{readCurrent:true}).finally(()=>{pending=null;});
   return pending;
  };
  const validate=reply=>{
   if(reply.error)throw Error(reply.error);
   if(reply.revision!==team.revision)throw Error(L('reloadModels','团队已更新，请刷新后再试。'));
   return reply;
  };
  RunTeamsSourcePipelinePanels.roleModels({
   columns:[{...lead,key:'lead'},...members],
   active:()=>state.view===view,
   stale:()=>teamFor(view.teamKey)?.revision!==team.revision,
   avatar,
   hint:L('futureModels','仅应用于本团队新建的任务对话'),
   async load(key){
    const reply=validate(await read());
    return {selection:reply.models[key]||null,effective:reply.effective?.[key]||null};
   },
   async save(key,original,selection){
    return validate(await api(url,'POST',{role:key,revision:team.revision,expected:original.selection,selection}));
   }
  });
 }

 function toggleRoster(){
  if(S.sel?.type!=='team-overview')return;
  S.sel.rosterExpanded=!S.sel.rosterExpanded;
  paint();
  document.querySelector('.overview-team-roster .settings-section-action')?.focus({preventScroll:true});
 }
 function memberMenu(event){
  event.preventDefault();event.stopPropagation();
  const anchor=event.currentTarget,view=state.view,team=teamFor(view?.teamKey);
  if(state.busy||S.sel?.type!=='team-overview'||!team||team.definition.market)return;
  const members=team.definition.members,member=members.find(m=>m.key===anchor.dataset.key);
  if(!member)return;
  const action=L('removeMember','移除成员'),actionKey='teamGoals.removeMember';
  const remove=()=>{
   if(state.view!==view||S.sel?.type!=='team-overview')return;
   if(members.length===1)return toast(L('lastMember','除管理员外，团队至少需要保留一名成员。'),'info','teamGoals.lastMember');
   if(view.goals.some(goal=>goal.children?.some(t=>t.owner_kind==='member'&&t.owner_key===member.key&&!FINISHED.has(t.status))))
    return toast(L('memberBusy','该成员还有未完成的任务，暂时无法移除。'),'info','teamGoals.memberBusy');
   const titleVars={name:member.name};
   confirmModal(L('removeMemberTitle','从团队移除「{name}」？',titleVars),
    L('removeMemberNote','移除后，该成员将不再接收这个团队的任务。已有工作记录会保留。'),()=>{
     if(state.view===view&&S.sel?.type==='team-overview')return updateBoardTeam(team,{members:members.filter(m=>m.key!==member.key)});
    },true,{titleKey:'teamGoals.removeMemberTitle',titleVars,messageKey:'teamGoals.removeMemberNote',action,actionKey,focusCancel:true});
  };
  openMenu(anchor,[{label:action,labelKey:actionKey,icon:'x',danger:true,fn:remove}],
   {variant:'workerAction',at:{x:event.clientX,y:event.clientY},dismissOnScroll:'.overview-scroll',keyboardReturn:()=>anchor});
 }
 // Model tokens without the part served from the prompt cache.
 const tokenText=count=>L('tokensValue','{count} tokens',{count:RunTeamsLocale.formatNumber(count,{notation:'compact',maximumFractionDigits:1})});
 function tokenBadge(count){
  if(!count)return '';
  return `<span class="team-admin" title="${esc(L('tokensHint','模型用量，不含缓存读取'))}">${esc(tokenText(count))}</span>`;
 }
 function teamRoster(team){
  const {definition}=team;
  const people=[['lead',definition.lead],...definition.members.map(m=>[m.key,m])];
  const limit=3,expanded=!!S.sel.rosterExpanded,controls='overview-team-members';
  const toggle=people.length>limit?RunTeamsEmployeeDrawerHeader.listToggle({expanded,controls,action:'RunTeamsTeams.toggleRoster()'}):'';
  const rows=(expanded?people:people.slice(0,limit)).map(([key,member])=>{
   const bound=memberEntry(member);
   const name=`${avatar(member)}<strong>${esc(member.name)}</strong>${key==='lead'?`<span class="team-admin">${tag('administrator','管理员')}</span>`:''}${tokenBadge(state.view?.usage?.[key])}`;
   const menu=key==='lead'||definition.market?'':' oncontextmenu="RunTeamsTeams.memberMenu(event)"';
   const attrs=`data-key="${esc(key)}"${menu}`;
   return bound?`<button type="button" ${attrs} onclick="RunTeamsTeams.openMember(this.dataset.key)">${name}${ICON('chev')}</button>`:
    `<div ${attrs}${menu?' tabindex="0"':''}>${name}</div>`;
  }).join('');
  return RunTeamsAssetOverview.section(tag('roster','团队成员'),toggle,
   `<div class="team-roster" id="${controls}">${rows}</div>`,'overview-team-roster',{id:'overview-team-roster-section'});
 }
 function assignment(child,goal,team){
  const status=jobState(child,goal),label=jobLabel(status);
  const member=roleOf(team,child.owner_key);
  return `<button type="button" class="team-assignment" onclick="RunTeamsTeams.openCard('team-task',${Number(child.id)},${Number(goal.id)})">
   ${avatar(member)}<span><strong>${esc(memberName(child))}</strong><span title="${esc(child.title)}">${esc([child.tokens?tokenText(child.tokens):'',child.title].filter(Boolean).join(L('listSeparator','、')))}</span></span>
   <span class="team-badge" data-state="${status}">${esc(label)}</span>${ICON('chev')}</button>`;
 }
 // Who spent how much on this goal, the lead first.
 function usageSection(sel,detail,team){
  if(!detail.tokens||!team)return '';
  const spent=new Map();
  for(const task of [detail.task,...detail.children])spent.set(task.owner_key,(spent.get(task.owner_key)||0)+task.tokens);
  const rows=[...spent].filter(([,count])=>count).map(([key,count])=>{
   const member=roleOf(team,key);
   return `<div>${avatar(member)}<strong>${esc(member?.name||key)}</strong>${tokenBadge(count)}</div>`;
  }).join('');
  return wr().taskSection(sel,'usage',`${esc(L('usage','模型用量'))} ${tokenBadge(detail.tokens)}`,`<div class="team-roster">${rows}</div>`);
 }
 function goalDrawer(sel,detail){
  const {task,goal={},children=[]}=detail,open=!FINISHED.has(task.status);
  const team=teamFor(state.view.teamKey);
  const questions=open?(detail.questions||[]).filter(item=>!item.answers):[];
  const row={...task,paused:goal.paused,children,progress_summary:goal.progress_summary,
   open_questions:questions.length,question_task_ids:questions.flatMap(item=>item.questions.map(q=>q.member_task_id))};
  const files=[...new Set([...(detail.report?.outputs||[]),...((detail.workspace?.files||[]).filter(path=>path.startsWith('deliverable/')))])];
  const members=team?children.map(child=>assignment(child,row,team)).join(''):'';
  const history=children.filter(c=>c.report).sort((a,b)=>String(b.report.created_at||'').localeCompare(String(a.report.created_at||'')))
   .map(child=>wr().rowMarkup({key:'report-'+child.id,title:child.title,summary:child.report.summary||'',
    ...reportBadge(child.report),executionRole:memberName(child),updated_at:child.report.created_at||child.updated_at},
    `RunTeamsTeams.openCard('team-task',${child.id},${task.id})`,'')).join('');
  const acceptance=goal.acceptance?.length?`<ol class="team-acceptance">${goal.acceptance.map(item=>`<li>${esc(item)}</li>`).join('')}</ol>`:'';
  const actions=`<button class="detail-head-more team-drawer-menu" type="button" aria-label="${esc(L('taskActions','任务操作'))}" onclick="RunTeamsTeams.cardMenu(event,'team-goal',${task.id})">${ICON('more')}</button>`;
  const controls=!open?'':goal.paused?button(`RunTeamsTeams.resume(${task.id},'${goal.paused}')`,'resumeNow','继续','play',true):
   open&&!questions.length?button(`RunTeamsTeams.pause(${task.id})`,'pauseTask','暂停','pause'):'';
  const current={id:task.id,state:workState(row)};
  const content=detail.report&&task.status==='done'?wr().prose(detail.report.summary||''):`<p>${esc(summary(row))}</p>`;
  const status=taskBadge(current,detail.report);
  const sections=(questions.length&&!goal.paused?'':wr().taskProgressMarkup(current,{content,project:'',actions:controls,status}))+
   questions.map(item=>questionForm(item,task.id)).join('')+
   historySection(sel,members,L('members','成员任务'),'members')+filesSection(sel,files)+
   historySection(sel,history,L('records','工作记录'),'reports')+historySection(sel,acceptance,L('criteria','验收标准'),'criteria')+usageSection(sel,detail,team);
  return frame(sel,{title:task.title,brief:goal.request||task.brief,sections,actions});
 }

 function memberName(task){
  const team=teamFor(task.team_key||state.view?.teamKey);
  if(task.owner_kind==='lead')return team?.definition.lead.name||L('lead','负责人');
  return team?.definition.members.find(item=>item.key===task.owner_key)?.name||task.owner_key;
 }
 function filePreview(){
  const file=state.view?.file;if(!file)return '';
  const close=`<button type="button" class="btn sm" onclick="RunTeamsTeams.openFile('')">${tag('closeFile','关闭')}</button>`;
  let body;
  if(file.error)body=`<p class="team-error">${esc(file.error)}</p>`;
  else if(!file.data)body=`<p class="team-muted">${tag('loading','正在读取…')}</p>`;
  else if(file.data.binary)body=`<p class="team-muted">${tag('binaryFile','这个文件不是文本，无法在这里预览。')}</p>`;
  else body=/\.(md|markdown)$/i.test(file.path)?wr().prose(file.data.text):`<pre class="team-file-text">${esc(file.data.text)}</pre>`;
  return `<div class="team-file-preview" id="teamFilePreview"><div class="team-brief-foot"><code>${esc(file.path)}</code>${close}</div>${body}</div>`;
 }
 function goalIdOfSelection(){const sel=selected();return sel?Number(sel.type==='team-goal'?sel.id:sel.goalId):0;}
 async function openFile(path){
  const view=state.view,goalId=goalIdOfSelection();if(!view||!goalId)return;
  if(!path||view.file?.path===path){view.file=null;paint();return;}
  view.file={path};paint();
  const reply=await api(`/api/teams/goals/${goalId}/file?path=${encodeURIComponent(path)}`);
  if(state.view!==view||view.file?.path!==path)return;
  view.file=reply.error?{path,error:reply.error}:{path,data:reply};paint();
  document.getElementById('teamFilePreview')?.scrollIntoView({block:'nearest',behavior:'smooth'});
 }
 function questionForm(item,goalId){
  const fields=item.questions.map((question,index)=>{
   const options=Array.isArray(question.options)&&question.options.length?`<div class="team-options">${question.options.map(option=>`<label><input type="radio" name="tq${item.id}_${index}" value="${esc(option)}"> ${esc(option)}</label>`).join('')}</div>`:'';
   const field=`<textarea class="ta" rows="2" id="answer-${item.id}-${index}" data-answer="${index}" placeholder="${esc(L('answerPlaceholder','你的回答'))}" aria-label="${esc(question.prompt)}"></textarea>`;
   return `<div class="team-question"><p>${esc(question.prompt)}</p>${options}${options?`<details><summary>${tag('customReply','补充说明')}</summary>${field}</details>`:field}</div>`;
  }).join('');
  const confirm=wr().taskConfirmButton(`RunTeamsTeams.answer(${item.id})`,{disabled:true});
  return `<section class="source-work-context source-work-execution is-current team-questions" data-question="${item.id}" oninput="RunTeamsTeams.checkAnswer(this)">${fields}
   <div class="team-brief-foot">${button(`RunTeamsTeams.talkToLead(${goalId})`,'talkToLead','和负责人对话','chat')}${confirm}</div></section>`;
 }
 function checkAnswer(box){
  box.querySelector('.task-action.pri').disabled=![...box.querySelectorAll('input:checked,textarea')].some(el=>el.value.trim());
 }

 // -- editor ----------------------------------------------------------------
 const memberKey=()=>'member-'+Math.random().toString(16).slice(2,10);
 function newEditor(){return {key:'',revision:0,name:'',lead:{name:L('lead','负责人'),instructions:''},standard:'',description:'',quick_questions:[],members:[],playbooks:[],limits:{max_parallel:4,max_rounds:5}};}
 function editorFor(item){const d=item.definition;return {key:d.key,revision:item.revision,name:d.name,lead:{name:d.lead.name,instructions:d.lead.instructions},standard:d.standard,description:d.description||'',quick_questions:(d.quick_questions||[]).map(q=>({...q})),
  members:d.members.map(m=>({...m})),playbooks:d.playbooks.map(p=>({...p})),limits:{...d.limits}};}
 const refKey=ref=>RunTeamsEmployeeDirectory.referenceKey(ref);
 function candidates(){
  return RunTeamsEmployeeDirectory.current().filter(entry=>!entry.team&&entry.source?.reference?.schema==='runteams.local-employee-reference/1');
 }
 function editorPage(){
  const e=state.editor,bound=new Set(e.members.map(m=>refKey(m.employee)));
  const members=e.members.map((m,i)=>{
   const entry=m.employee?RunTeamsEmployeeDirectory.entryFor(m.employee):null;
   return `<div class="team-edit-member">${entry?workerAvatarMarkup(entry.record):''}<div class="team-edit-member-body"><b>${esc(m.name)}</b>
    <input class="inp" value="${esc(m.description||'')}" placeholder="${esc(L('memberRole','负责什么、擅长什么（负责人据此派活）'))}" data-app-i18n-placeholder="teamGoals.memberRole" oninput="RunTeamsTeams.edit('members.${i}.description',this.value)"></div>
    <button type="button" class="btn sm" onclick="RunTeamsTeams.removeMember(${i})">${tag('remove','移除')}</button></div>`;
  }).join('');
  const options=candidates().filter(entry=>!bound.has(refKey(entry.source.reference))).map(entry=>`<option value="${esc(entry.key)}">${esc(entry.record.name)}</option>`).join('');
  const playbooks=e.playbooks.map((p,i)=>`<div class="team-edit-playbook"><input class="inp" value="${esc(p.name)}" placeholder="${esc(L('playbookName','剧本名称'))}" data-app-i18n-placeholder="teamGoals.playbookName" oninput="RunTeamsTeams.edit('playbooks.${i}.name',this.value)">
    <textarea class="ta" rows="5" placeholder="${esc(L('playbookText','这类目标通常怎么做：先做什么、交给谁、怎么合并、交付什么'))}" data-app-i18n-placeholder="teamGoals.playbookText" oninput="RunTeamsTeams.edit('playbooks.${i}.text',this.value)">${esc(p.text)}</textarea>
    <button type="button" class="btn sm" onclick="RunTeamsTeams.removePlaybook(${i})">${tag('remove','移除')}</button></div>`).join('');
  const questions=e.quick_questions.map((q,i)=>`<div class="team-edit-playbook"><input class="inp" value="${esc(q.title)}" placeholder="${esc(L('questionTitle','标题'))}" data-app-i18n-placeholder="teamGoals.questionTitle" oninput="RunTeamsTeams.edit('quick_questions.${i}.title',this.value)">
    <textarea class="ta" rows="3" placeholder="${esc(L('questionPrompt','完整的目标描述'))}" data-app-i18n-placeholder="teamGoals.questionPrompt" oninput="RunTeamsTeams.edit('quick_questions.${i}.prompt',this.value)">${esc(q.prompt)}</textarea>
    <button type="button" class="btn sm" onclick="RunTeamsTeams.removeQuestion(${i})">${tag('remove','移除')}</button></div>`).join('');
  const del=e.key?`<span class="team-edit-side"><button type="button" class="btn" onclick="RunTeamsTeams.deleteTeam()">${tag('deleteTeam','删除团队')}</button> <button type="button" class="btn" onclick="RunTeamsTeams.exportTeam()">${tag('exportTeam','导出团队')}</button></span>`:`<span class="team-edit-side"><label class="btn">${tag('importTeam','从文件导入')}<input type="file" accept=".json,application/json" hidden onchange="RunTeamsTeams.importTeam(this)"></label></span>`;
  return `<form class="team-editor" onsubmit="event.preventDefault();RunTeamsTeams.saveTeam()">
   <label class="team-label">${tag('teamName','团队名称')}<input class="inp" value="${esc(e.name)}" oninput="RunTeamsTeams.edit('name',this.value)" required></label>
   <section><h2>${tag('membersSection','成员')}</h2>${members||`<p class="team-muted">${tag('noMembers','从员工里挑选成员。成员会用自己的技能和程序完成负责人派的任务。')}</p>`}
    ${options?`<div class="team-add-member"><select class="inp" id="teamAddMember">${options}</select><button type="button" class="btn sm" onclick="RunTeamsTeams.addMember()">${tag('addMember','加入团队')}</button></div>`:`<p class="team-muted">${tag('noCandidates','没有可加入的员工。先创建员工。')}</p>`}</section>
   <section><h2>${tag('descriptionSection','团队说明')}</h2><textarea class="ta" rows="3" placeholder="${esc(L('descriptionHint','这个团队做什么、适合什么目标（可不填）'))}" data-app-i18n-placeholder="teamGoals.descriptionHint" oninput="RunTeamsTeams.edit('description',this.value)">${esc(e.description)}</textarea></section>
   <section><h2>${tag('leadSection','负责人')}</h2><textarea class="ta" rows="4" placeholder="${esc(L('leadInstructions','负责人怎么拆分、什么时候问你、按什么标准验收（可不填）'))}" data-app-i18n-placeholder="teamGoals.leadInstructions" oninput="RunTeamsTeams.edit('lead.instructions',this.value)">${esc(e.lead.instructions)}</textarea></section>
   <section><h2>${tag('playbooks','剧本')}</h2>${playbooks}<button type="button" class="btn sm" onclick="RunTeamsTeams.addPlaybook()">${tag('addPlaybook','添加剧本')}</button></section>
   <section><h2>${tag('quickQuestions','快速提问')}</h2><p class="team-muted">${tag('quickQuestionsHint','显示在输入框上方，点一下就填好目标。填 2–3 条，或不填。')}</p>${questions}${e.quick_questions.length<3?`<button type="button" class="btn sm" onclick="RunTeamsTeams.addQuestion()">${tag('addQuestion','添加快速提问')}</button>`:''}</section>
   <section><h2>${tag('standard','团队规范')}</h2><textarea class="ta" rows="3" placeholder="${esc(L('standardHint','所有成员都要遵守的约定（可不填）'))}" data-app-i18n-placeholder="teamGoals.standardHint" oninput="RunTeamsTeams.edit('standard',this.value)">${esc(e.standard)}</textarea></section>
   <section class="team-edit-limits"><h2>${tag('limits','限制')}</h2>
    <label>${tag('maxParallel','同时进行的任务')}<input class="inp" type="number" min="1" max="16" value="${e.limits.max_parallel}" oninput="RunTeamsTeams.edit('limits.max_parallel',Number(this.value))"></label>
    <label>${tag('maxRounds','负责人最多轮次')}<input class="inp" type="number" min="1" max="20" value="${e.limits.max_rounds}" oninput="RunTeamsTeams.edit('limits.max_rounds',Number(this.value))"></label></section>
   <div class="team-brief-foot">${del}<button type="submit" class="btn pri"${state.busy?' disabled':''}>${tag('save','保存')}</button></div></form>`;
 }
 function edit(path,value){
  const parts=path.split('.');let target=state.editor;
  for(const part of parts.slice(0,-1))target=target[/^\d+$/.test(part)?Number(part):part];
  target[parts.at(-1)]=value;
 }
 function addMember(){
  const key=document.getElementById('teamAddMember')?.value,entry=RunTeamsEmployeeDirectory.current().find(row=>row.key===key);
  if(!entry)return;
  state.editor.members.push({key:memberKey(),name:entry.record.name,description:entry.record.description||'',employee:entry.source.reference});paint();
 }
 function removeMember(index){state.editor.members.splice(index,1);paint();}
 function addPlaybook(){state.editor.playbooks.push({key:'playbook-'+Math.random().toString(16).slice(2,8),name:'',text:'',checks:[]});paint();}
 function addQuestion(){state.editor.quick_questions.push({title:'',prompt:''});paint();}
 function removeQuestion(index){state.editor.quick_questions.splice(index,1);paint();}
 function removePlaybook(index){state.editor.playbooks.splice(index,1);paint();}
 function definition(){
  const e=state.editor;
  return {...(e.key?{key:e.key}:{}),name:e.name,description:e.description,quick_questions:e.quick_questions.map(q=>({title:q.title,prompt:q.prompt,...(q.icon?{icon:q.icon}:{}),...(q.translations?{translations:q.translations}:{}),...(q.materials?{materials:q.materials}:{})})),lead:{name:e.lead.name,instructions:e.lead.instructions},standard:e.standard,
   members:e.members.map(m=>({key:m.key,name:m.name,description:m.description,employee:m.employee})),
   playbooks:e.playbooks.map(p=>({key:p.key,name:p.name,text:p.text,checks:p.checks||[]})),limits:e.limits};
 }
 async function act(work){
  if(state.busy)return;state.busy=true;paint();
  try{const reply=await work();if(reply?.error){toast(reply.error,'err');return null;}return reply;}
  catch(error){toast(error.message,'err');return null;}
  finally{state.busy=false;paint();}
 }
 async function saveTeam(){
  const e=state.editor;
  if(!e.members.length)return toast(L('needMember','至少选择一名成员。'),'err');
  if(e.members.some(m=>!String(m.description||'').trim()))return toast(L('needRole','请写清每名成员负责什么。'),'err');
  const reply=await act(()=>e.key?api('/api/teams/t/'+e.key,'POST',{definition:definition(),revision:e.revision}):api('/api/teams','POST',{definition:definition(),operation_id:opId()}));
  if(!reply)return;
  state.teamsLoaded=false;await readTeams();refreshRail();go('/teams/'+reply.team);
 }
 async function exportTeam(){
  const e=state.editor;
  const reply=await act(()=>api('/api/teams/t/'+e.key+'/export','POST',{}));
  if(!reply)return;
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([JSON.stringify(reply.asset,null,1)],{type:'application/json'}));
  link.download=(e.name||e.key).replace(/[\\/:*?"<>|]+/g,'-')+'.runteams-team.json';
  document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
 }
 async function importTeam(input){
  const file=input.files?.[0];input.value='';
  if(!file)return;
  let asset;
  try{asset=JSON.parse(await file.text());}catch(_){return toast(L('importInvalid','这个文件不是团队文件。'),'err');}
  const reply=await act(()=>api('/api/teams/install','POST',{asset,operation_id:opId()}));
  if(!reply)return;
  state.teamsLoaded=false;await readTeams();refreshRail();go('/teams/'+reply.team);
 }
 async function deleteTeam(){
  const e=state.editor;
  const reply=await act(()=>api('/api/teams/t/'+e.key+'/delete','POST',{}));
  if(!reply)return;
  await readTeams();refreshRail();go('/chat/new');
 }

 // -- goal actions ----------------------------------------------------------
 async function refreshAfter(reply){if(!reply)return;const view=state.view;await readView();if(state.view===view){await syncDock(view);paint();}}
 async function sendDock(text){
  const view=state.view;if(!view||state.busy)return false;
  if(view.dockGoalId){
   const goalId=view.dockGoalId;
   const reply=await act(()=>api(`/api/teams/tasks/${goalId}/message`,'POST',{text,operation_id:opId()}));
   if(!reply||state.view!==view)return false;
   view.collapsed=false;
   await refreshAfter(reply);return true;
  }
  const reply=await act(()=>api('/api/teams/goals','POST',{team:view.teamKey,request:text,title:text.split('\n')[0].slice(0,80),operation_id:opId()}));
  if(!reply||state.view!==view)return false;
  view.collapsed=false;view.dockGoalId=Number(reply.goal_id);view.filter='all';
  select({type:'team-goal',id:String(reply.goal_id)});
  await refreshAfter(reply);return true;
 }
 async function message(taskId,fieldId){
  const field=document.getElementById(fieldId),text=(field?.value||'').trim();
  if(!text)return field?.focus();
  const reply=await act(()=>api(`/api/teams/tasks/${taskId}/message`,'POST',{text,operation_id:opId()}));
  if(reply&&field)field.value='';
  await refreshAfter(reply);
 }
 async function answer(questionId){
  const box=document.querySelector(`[data-question="${questionId}"]`);if(!box)return;
  const answers={};
  box.querySelectorAll('.team-question').forEach((node,index)=>{
   const picked=node.querySelector('input[type=radio]:checked')?.value||'',text=node.querySelector('textarea')?.value.trim()||'';
   const value=[picked,text].filter(Boolean).join('；');if(value)answers[String(index)]=value;
  });
  if(!Object.keys(answers).length)return toast(L('needAnswer','等你回答问题'),'err');
  await refreshAfter(await act(()=>api(`/api/teams/questions/${questionId}/answer`,'POST',{answers,operation_id:opId()})));
 }
 async function pause(goalId){
  await refreshAfter(await act(()=>api(`/api/teams/goals/${goalId}/pause`,'POST',{})));
 }
 async function resume(goalId,reason){
  await refreshAfter(await act(()=>api(`/api/teams/goals/${goalId}/resume`,'POST',{extra_rounds:reason==='user'?0:3})));
 }
 async function cancel(taskId){
  await refreshAfter(await act(()=>api(`/api/teams/tasks/${taskId}/cancel`,'POST',{reason:L('canceledByUser','用户取消')})));
 }
 function openChat(chatId){openConversationSession(chatId,'general');}

 window.RunTeamsTeams=Object.freeze({openRoute,leave,go,sidebar,railMenu,ensureTeams,refreshCatalog,ensurePublishSources,items:()=>state.teams,catalogState:()=>({ready:state.teamsLoaded,failed:!!state.teamsError}),header,editIcon,workspace,drawerView,drawerLeft,closeDrawer,reload,teamName,repaint:paint,publish,guideWorkspace,authoringSelection,openMarketListing,uninstall,readSource,toggleStandard,active,toggleOverview,openRecord,
  nameEditing:()=>!!state.nameEdit?.isConnected,rename,goalMenu,openMember,memberMenu,toggleRoster,cardMenu,models,filterBoard,orderBoard,scrollBoard,retryBoard,showRole,hideRole,pause,checkAnswer,
  openCard,takeSend,takeStop,ownsPanel,toggleMessages,newGoalMode,insertPlaybook,talkToLead:goalId=>focusDock(goalId),
  currentKey,exportTeam,importTeam,edit,addMember,removeMember,addPlaybook,removePlaybook,addQuestion,removeQuestion,saveTeam,deleteTeam,
  message,answer,resume,cancel,openChat,openFile});
})();
