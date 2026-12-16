/* Lead-managed teams on the board shell the pipeline workspace used.
 * Columns are people, not stages: the lead's column holds the open goals, each
 * member's column holds the tasks that member is working on, so one goal shows
 * up in several columns at once while members work on it in parallel. Finished
 * goals collect in the last column. Cards and column heads open goal, task or
 * member detail in the right drawer. The dock at the bottom shows the chosen
 * goal's conversation with the lead and writes to it, or gives a new goal.
 * Data comes from /api/teams/*; nothing here runs work itself. */
(()=>{
 'use strict';
 const POLL_MS=3000,DONE_LIMIT=30;
 const L=(key,fallback,vars)=>RunTeamsLocale.t('teamGoals.'+key,vars||{},fallback);
 const tag=(key,fallback)=>`<span data-app-i18n="teamGoals.${key}">${esc(fallback)}</span>`;
 const state={teams:[],teamsLoaded:false,teamsError:'',view:null,poll:null,busy:false,editor:null};
 const STATUS={pending:['statusPending','排队中'],working:['statusWorking','进行中'],waiting:['statusWaiting','等待中'],
  done:['statusDone','已完成'],canceled:['statusCanceled','已取消']};
 const OUTCOME={complete:['outcomeComplete','完成'],partial:['outcomePartial','部分完成'],failed:['outcomeFailed','未完成']};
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
  const reply=await api('/api/teams/goals?team='+encodeURIComponent(view.teamKey));
  if(state.view!==view)return;
  view.error=reply.error||'';if(!reply.error)view.goals=reply.goals||[];
 }
 // The drawer reads the selected goal or task; the dock reads its goal and the
 // lead's conversation for that goal.
 async function readDetail(view){
  const ids=new Set(),sel=selected();
  if(sel)ids.add(Number(sel.id));
  if(view.dockGoalId)ids.add(view.dockGoalId);
  await Promise.all([...ids].map(async id=>{
   const reply=await api('/api/teams/tasks/'+id);
   if(state.view===view)view.details[id]=reply.error?{error:reply.error}:reply;
  }));
  const chatId=view.dockGoalId&&view.details[view.dockGoalId]?.task?.chat_id;
  if(!chatId||state.view!==view)return;
  const session=await readConversationSession(chatId);
  if(state.view===view&&session&&!session.error)view.chats[chatId]=session;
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
   const before=JSON.stringify([view.goals,view.details,view.chats]);
   try{await readView();if(state.view===view)await syncDock(view);}catch{}
   if(state.view===view&&before!==JSON.stringify([view.goals,view.details,view.chats])&&!editing())paint();
   schedulePoll();
  },POLL_MS);
 }
 // A refresh waits while an answer is half written or the team name is being
 // edited; paint() carries the dock and drawer fields across a repaint.
 const editing=()=>!!state.nameEdit||[...document.querySelectorAll('.team-questions textarea,.team-questions input:checked')].some(el=>el.type==='radio'||el.value.trim());
 function paint(){
  const scroll=document.getElementById('conversation_scroll');
  const stick=!scroll||scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight<60,top=scroll?.scrollTop||0,chat=scroll?.dataset.conversationChat||'';
  const active=document.activeElement,focusId=active?.id&&active.closest?.('.team-board-dock,.unified-task-detail-drawer')?active.id:'';
  const range=focusId&&'selectionStart' in active?[active.selectionStart,active.selectionEnd]:null;
  const owner=S.sel?S.sel.type+':'+S.sel.id:'',values={};
  document.querySelectorAll('.unified-task-detail-drawer textarea[id]').forEach(el=>{values[el.id]=el.value;});
  render();
  if(owner===(S.sel?S.sel.type+':'+S.sel.id:''))for(const [id,value] of Object.entries(values)){const el=document.getElementById(id);if(el&&!el.value&&value)el.value=value;}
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
  const view=reuse?previous:{kind:board?'board':route.kind,teamKey:route.teamKey||'',loading:true,error:'',goals:null,details:{},chats:{},file:null,dockGoalId:0,collapsed:false,draft:''};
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
  if(state.view===view){paint();schedulePoll();}
 }
 function leave(){stopPolling();state.view=null;state.editor=null;}
 function refreshRail(){if(S.surface!=='team-goals')paint();}

 // -- selection (right drawer) ----------------------------------------------
 function select(selection,url=true){
  const view=state.view;if(!view||view.kind!=='board')return;
  view.file=null;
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
 // A member's column head opens that employee's own configuration drawer,
 // the same one the pipeline board's position heads open.
 async function openMember(key){
  const view=state.view,team=teamFor(view?.teamKey);
  const member=team?.definition.members.find(item=>item.key===key),entry=memberEntry(member);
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
 function cardKeydown(event){if(event.target===event.currentTarget&&(event.key==='Enter'||event.key===' ')){event.preventDefault();event.currentTarget.click();}}
 // Called by the drawer host when a team selection leaves the drawer.
 function drawerLeft(previous,next,reason){
  const view=state.view;
  if(!view||reason==='context'||['team-goal','team-task','team-overview'].includes(next?.type))return;
  view.file=null;
  if(S.surface==='team-goals')setAppUrl(goalPath(view.teamKey,''),true);
 }

 // -- sidebar ---------------------------------------------------------------
 function sidebar(){
  const active=S.surface==='team-goals'?state.view?.teamKey:'';
  const rows=state.teams.map(item=>{
   const team=item.definition,on=team.key===active;
   const badge=item.open_goals?`<span class="team-rail-count">${item.open_goals}</span>`:'';
   return `<div class="rl rail-source-pipeline-row"><a class="pl${on?' on':''}" aria-current="${on?'page':'false'}" href="/teams/${esc(team.key)}" onclick="event.preventDefault();RunTeamsTeams.go('/teams/${esc(team.key)}')"><span class="rail-pipeline-main"><span class="team-rail-icon">${ICON('flow')}</span><span class="nm rail-marquee"><span class="rail-marquee-text">${esc(team.name)}</span></span></span>${badge}</a></div>`;
  }).join('');
  const creating=S.surface==='team-goals'&&state.view?.kind==='team-new';
  return rows+`<div class="rl rail-source-pipeline-row"><a class="pl team-rail-new${creating?' on':''}" href="/teams/new" onclick="event.preventDefault();RunTeamsTeams.go('/teams/new')"><span class="rail-pipeline-main"><span class="team-rail-icon">${ICON('plus')}</span><span class="nm">${tag('newTeam','新建团队')}</span></span></a></div>`;
 }
 async function ensureTeams(){if(state.teamsLoaded)return;try{await readTeams();}catch{}refreshRail();}

 // -- header ----------------------------------------------------------------
 function header(){
  const view=state.view;if(!view)return '';
  const team=teamFor(view.teamKey);
  const icon=`<span class="conversation-panel-context-icon bot"><span class="team-head-icon">${ICON('flow')}</span></span>`;
  let title,controls='',trailing='',editable=false;
  if(view.kind==='team-new')title=L('newTeam','新建团队');
  else if(!team)title=L('teams','团队');
  else if(view.kind==='team-edit'){
   title=team.definition.name;
   controls=RunTeamsShell.headerAction({label:L('backToBoard','返回看板'),labelKey:'teamGoals.backToBoard',icon:ICON('flow'),action:`RunTeamsTeams.go('/teams/${esc(team.definition.key)}')`});
  }else{
   title=team.definition.name;editable=true;
   const goals=view.goals||[];
   trailing=`<button data-menu-trigger="quiet" type="button" class="conversation-header-action conversation-employee-session conversation-session-switcher" title="${esc(L('goalHistory','目标对话'))}" aria-label="${esc(L('goalHistory','目标对话'))}" data-app-i18n-title="teamGoals.goalHistory" data-app-i18n-aria-label="teamGoals.goalHistory" aria-haspopup="menu" aria-expanded="false" onclick="RunTeamsTeams.goalMenu(event)">${ICON('message-circle-more')}</button>`+statusMarkup(team,goals)+boardSummary(goals);
   controls=RunTeamsShell.headerAction({label:L('editTeam','团队设置'),labelKey:'teamGoals.editTeam',icon:ICON('sliders'),action:`RunTeamsTeams.go('/teams/${esc(team.definition.key)}/settings')`})+RunTeamsAssetOverview.trigger(!view.goals);
  }
  const attributes=editable?` role="button" tabindex="0" aria-label="${esc(L('renameTeam','{name}，编辑团队名称',{name:title}))}" onclick="RunTeamsTeams.rename(event)" onkeydown="RunTeamsTeams.rename(event)"`:'';
  return RunTeamsShell.pageHeader(icon+RunTeamsShell.workspaceHeading(title,attributes,trailing,editable),`<div class="conversation-panel-controls">${controls}</div>`,true);
 }
 // The header carousel cycles what needs you, then who is working, then what is queued.
 function statusMarkup(team,goals){
  const rows=[];
  for(const goal of goals){
   if(FINISHED.has(goal.status))continue;
   if(needsUser(goal))rows.push({id:'goal:'+goal.id,state:'attention',title:goal.title,label:goalNeed(goal)||L('needYou','等你处理')});
   else if(goal.status==='working')rows.push({id:'goal:'+goal.id,state:'running',title:goal.title,label:team.definition.lead.name||L('lead','负责人')});
   for(const task of goal.children||[]){
    const state={working:'running',pending:'ready'}[task.status];
    if(state)rows.push({id:`task:${task.id}:${goal.id}`,state,title:task.title,label:memberName({...task,team_key:team.definition.key})});
   }
  }
  const items=RunTeamsWorkStatus.rotatingTasks(rows).map(row=>({id:row.id,state:RunTeamsWorkStatus.taskStatus(row.state)?.state||row.state,
   text:row.title,label:`${row.label}：${row.title}`,action:'RunTeamsTeams.openStatus(this.dataset.statusId)'}));
  return RunTeamsHeaderStatus.markup('team:'+team.definition.key,items);
 }
 function openStatus(id){
  const [kind,taskId,goalId]=String(id).split(':');
  if(kind==='goal')return openCard('team-goal',Number(taskId));
  if(kind==='task')return openCard('team-task',Number(taskId),Number(goalId));
 }
 function boardSummary(goals){
  const open=goals.filter(goal=>!FINISHED.has(goal.status)),attention=open.filter(needsUser).length;
  if(!open.length)return '';
  const parts=[L('openGoals','{count} 个目标进行中',{count:open.length})];
  if(attention)parts.push(L('attentionCount','{count} 个等你处理',{count:attention}));
  return `<span class="team-head-summary${attention?' is-attention':''}">${esc(parts.join(' · '))}</span>`;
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
   const definition={...team.definition,name};
   const reply=await act(()=>api('/api/teams/t/'+team.definition.key,'POST',{definition,revision:team.revision}));
   if(reply){await readTeams();paint();}
  };
  heading.replaceWith(input);input.focus({preventScroll:true});input.setSelectionRange(input.value.length,input.value.length);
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

 function needsUser(goal){return !!(goal.open_questions||goal.paused||['user','stalled'].includes(goal.waiting?.kind));}
 function goalNeed(goal){
  if(goal.open_questions)return L('needAnswer','等你回答问题');
  if(goal.paused==='rounds')return L('needRounds','轮数用完，等你决定是否继续');
  if(goal.paused==='budget')return L('needBudget','预算用完，等你决定是否继续');
  if(goal.paused==='user')return L('needPausedUser','已暂停，等你继续');
  if(goal.waiting?.kind==='stalled')return L('needStalled','负责人停下了，等你给出指示');
  return '';
 }
 // Card status uses the board's shared indicators: queued, running, needs you, done.
 function cardStatus(listState,id){return coreWorkflowCardStatus(listState,'',`team-${id}`,listState==='running'?'running':'');}
 function card({kind,id,goalId,title,fact,listState,attention,extra=''}){
  const sel=selected(),on=sel&&sel.type===kind&&Number(sel.id)===Number(id);
  const running=listState==='running';
  const args=kind==='team-goal'?`'team-goal',${Number(id)}`:`'team-task',${Number(id)},${Number(goalId)}`;
  return `<div class="card core-workflow-card team-card${fact?'':' title-only'}${running?' run':''}${attention?' attention':''}${on?' sel':''}" role="button" tabindex="0" onclick="RunTeamsTeams.openCard(${args})" oncontextmenu="RunTeamsTeams.cardMenu(event,${args})" onkeydown="RunTeamsTeams.cardKeydown(event)"><div class="card-head">${cardTitleHtml(title,undefined,cardStatus(listState,id))}</div>${fact?`<div class="ex">${esc(fact)}</div>`:''}${extra}</div>`;
 }
 function goalCard(goal){
  const children=goal.children||[],done=children.filter(child=>FINISHED.has(child.status)).length;
  const need=goalNeed(goal),attention=!!need;
  let listState='ready';
  if(FINISHED.has(goal.status))listState='completed';
  else if(attention)listState='attention';
  else if(goal.status==='working'||children.some(child=>child.status==='working'))listState='running';
  else if(goal.status==='waiting')listState='running';
  const progress=children.length?L('progress','{done}/{total} 个任务',{done,total:children.length}):'';
  const fact=need||(goal.status==='canceled'?L('statusCanceled','已取消'):goal.status==='working'&&!children.length?L('leadPlanning','负责人正在拆分任务'):progress);
  const owners=[...new Set(children.filter(child=>child.owner_kind==='member').map(child=>child.owner_key))];
  const faces=owners.length?`<div class="team-card-members">${owners.slice(0,6).map(key=>memberAvatar(teamFor(goal.team_key),key)).join('')}${owners.length>6?`<span class="team-card-more">+${owners.length-6}</span>`:''}</div>`:'';
  return card({kind:'team-goal',id:goal.id,title:goal.title,fact,listState,attention,extra:faces});
 }
 function taskCard(goal,task){
  const listState={pending:'ready',working:'running',waiting:'ready',done:'completed',canceled:'paused'}[task.status]||'ready';
  const outcome=task.status==='done'&&task.outcome&&task.outcome!=='complete'?` · ${L(OUTCOME[task.outcome]?.[0]||'outcomeComplete',OUTCOME[task.outcome]?.[1]||'')}`:'';
  return card({kind:'team-task',id:task.id,goalId:goal.id,title:task.title,fact:goal.title+outcome,listState,attention:task.status==='done'&&task.outcome==='failed'});
 }
 function memberEntry(member){return member?.employee?RunTeamsEmployeeDirectory.entryFor(member.employee):null;}
 function memberAvatar(team,key){
  const member=team?.definition.members.find(item=>item.key===key),entry=memberEntry(member);
  const avatar=entry?workerAvatarMarkup(entry.record):`<span class="team-avatar-fallback">${esc((member?.name||key||'?').slice(0,1))}</span>`;
  return `<span class="team-card-face" title="${esc(member?.name||key)}">${avatar}</span>`;
 }
 function column({key,name,avatar,cards,empty,tone='default',status=false,description='',inert=status}){
  return `<div class="col ${status?'column-status core-state-column':'column-job'} column-color-${tone} core-pipeline-column team-column" data-team-column="${esc(key)}"><div class="col-surface"><div class="chd">${inert?`<div class="column-worker-title" title="${esc(description)}">`:`<button type="button" class="column-worker-title" title="${esc(description)}" data-member="${esc(key)}" onclick="RunTeamsTeams.openMember(this.dataset.member)">`}${avatar}<span class="t">${esc(name)}</span>${cards.length?`<span class="team-column-count">${cards.length}</span>`:''}${inert?'</div>':'</button>'}</div><div class="lane">${cards.join('')||`<p class="source-pipeline-column-empty">${esc(empty)}</p>`}</div></div></div>`;
 }
 function board(){
  const view=state.view,team=teamFor(view.teamKey);
  let body;
  if(!team&&!view.loading)body=`<p class="team-error team-board-note">${view.error?esc(view.error):tag('teamMissing','团队不存在或已删除。')}</p>`;
  else if(!view.goals)body=view.error?`<p class="team-error team-board-note">${esc(view.error)}</p>`:`<p class="team-muted team-board-note">${tag('loading','正在读取…')}</p>`;
  if(body)return `<main class="home-workspace source-pipeline-workspace team-board">${body}</main>`;
  const goals=view.goals,open=goals.filter(goal=>!FINISHED.has(goal.status));
  const finished=goals.filter(goal=>FINISHED.has(goal.status)).slice(0,DONE_LIMIT);
  const rank=goal=>needsUser(goal)?0:1;
  const leadCards=[...open].sort((a,b)=>rank(a)-rank(b)||b.id-a.id).map(goalCard);
  const definition=team.definition;
  const lead=column({key:'lead',name:definition.lead.name||L('lead','负责人'),description:definition.lead.instructions||'',
   avatar:`<span class="column-worker-avatar team-lead-avatar">${ICON('flow')}</span>`,cards:leadCards,
   empty:L('noGoalsShort','在下方交代目标'),inert:true});
  const order={working:0,waiting:1,pending:2,done:3,canceled:4};
  const members=definition.members.map(member=>{
   const items=[];
   for(const goal of open)for(const task of goal.children||[])if(task.owner_kind==='member'&&task.owner_key===member.key)items.push([goal,task]);
   items.sort((a,b)=>(order[a[1].status]??9)-(order[b[1].status]??9)||a[1].id-b[1].id);
   const entry=memberEntry(member);
   return column({key:member.key,name:member.name,description:member.description||'',
    avatar:`<span class="column-worker-avatar">${entry?workerAvatarMarkup(entry.record):ICON('user')}</span>`,
    cards:items.map(([goal,task])=>taskCard(goal,task)),empty:L('memberIdle','空闲')});
  });
  const done=column({key:'finished',name:L('groupFinished','已完成'),status:true,tone:'green',avatar:'',
   cards:finished.map(goalCard),empty:L('noFinished','还没有完成的目标')});
  return `<main class="home-workspace source-pipeline-workspace team-board" aria-label="团队工作区" data-app-i18n-aria-label="pipelineBoard.workspace"><section class="board core-pipeline-board" aria-label="任务看板" data-app-i18n-aria-label="pipelineBoard.taskBoard"><div class="cols">${lead}${members.join('')}${done}</div></section></main>`;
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
  const definition=teamFor(state.view.teamKey)?.definition,questions=definition?.quick_questions||[];
  if(state.view.dockGoalId)return '';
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
  void act(()=>api(`/api/teams/goals/${goalId}/pause`,'POST',{})).then(refreshAfter);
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
 const REPORT_STATE={complete:'completed',partial:'completed',failed:'failed'};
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
  const reply=await api('/api/teams/t/'+encodeURIComponent(view.teamKey)+'/source','POST',{});
  if(state.view===view&&!reply.error){view.source=reply.reference;paint();}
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
  const records=view.goals.map(goal=>({key:'goal-'+goal.id,title:goal.title,summary:goalNeed(goal)||'',state:workState(goal),
   updated_at:goal.updated_at,created_at:goal.created_at,executionRole:lead}));
  // Tools and third-party settings come from the employees bound to the members.
  const entries=definition.members.map(memberEntry).filter(Boolean);
  const configuration=RunTeamsEmployeeConfiguration;
  requestAnimationFrame(()=>{if(S.sel===sel&&state.view===view)configuration.mountGroup(entries,sel,undefined,false);});
  const fields=entries.map(entry=>configuration.groupParts(entry.key,{...entry.record,qualifyGroups:entries.length>1})).join('');
  const questions=definition.quick_questions||[];
  return RunTeamsAssetOverview.shell({title:definition.name,description:definition.description||definition.members.map(member=>member.name).join('、'),
   examples:questions.length?RunTeamsAssetOverview.exampleChips(questions,{action:'RunTeamsTeams.insertPlaybook(this)'}):'',
   avatar:`<span class="column-worker-avatar team-lead-avatar">${ICON('flow')}</span>`,standardSection,records,
   version:publication?.version||'',publication:publication&&{...publication,action:'RunTeamsTeams.publish()'},
   interfaces:{needs:entries.flatMap(entry=>entry.source?.needs||[])},configuration:fields?`<div class="settings-section-stack">${fields}</div>`:''});
 }
 function currentKey(){return state.view?.teamKey||'';}
 function teamName(key){return teamFor(key)?.definition.name||'';}
 function toggleStandard(button){if(S.sel?.type==='team-overview'&&button.isConnected)RunTeamsEmployeeDrawerHeader.toggleSection(button,S.sel.standardSections);}
 async function reload(){const view=state.view;if(!view)return;await readDetail(view);if(state.view===view)paint();}
 function frame(sel,{title,owner='',brief='',actions='',back='',sections}){
  const work={id:Number(sel.id),task:{title,payload_json:{objective:brief}}};
  const heading=RunTeamsEmployeeDrawerHeader.identity({title,avatar:'',descriptionDetails:wr().taskDescriptionMarkup(work,title)});
  return wr().taskFrame({heading,actions,back,body:`<div class="source-work-content settings-section-stack">${sections}</div>`,workflowId:Number(sel.id)});
 }
 const backToGoal=goalId=>`<button type="button" class="run-back" aria-label="${esc(L('backToGoal','返回目标'))}" title="${esc(L('backToGoal','返回目标'))}" onclick="RunTeamsTeams.openCard('team-goal',${Number(goalId)})">${ICON('back')}</button>`;
 const button=(command,key,label,icon,primary=false)=>wr().taskButton(command,{copy:['teamGoals.'+key,L(key,label)],icon,primary});
 // The progress block: what is happening now, or the latest report.
 function progress(task,report,extra='',actions=''){
  const mapped=workState(task);
  const work={id:task.id,state:mapped};
  const waiting=task.status==='waiting'?waitingText(task):'';
  const content=report?wr().prose(report.summary||''):waiting?`<p>${esc(waiting)}</p>`:'';
  return wr().taskProgressMarkup(work,{content:content+extra,project:'',actions,status:wr().taskStatus(work,'')});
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
  return RunTeamsEmployeeDrawerHeader.section({id:`team-${key}-${sel.id}`,stateKey:key,title:`<span>${esc(title)}</span>`,
   body:`<div class="work-record-list" role="list">${rows}</div>`,collapsedSections:new Set(),action:'RunTeamsWorkRecords.toggleTaskSection',className:'source-work-group work-execution-section'});
 }
 function reportRows(task,reports){
  return reports.slice().reverse().map(report=>{
   const [,text]=OUTCOME[report.outcome]||OUTCOME.complete;
   return wr().rowMarkup({key:'report-'+report.id,title:L('report','汇报'),summary:report.summary||'',state:REPORT_STATE[report.outcome]||'completed',
    executionRole:report.outcome==='complete'?undefined:L('outcome_'+report.outcome,text),updated_at:report.created_at},
    'void 0',`data-report="${report.id}"`);
  }).join('');
 }
 function taskDrawer(sel,detail){
  const task=detail.task,reports=detail.reports||[],latest=detail.report||reports.at(-1)||null;
  const open=!FINISHED.has(task.status);
  const files=[...new Set([...(latest?.outputs||[]),...((detail.workspace?.files||[]).filter(path=>path.startsWith('tasks/'+task.id+'/')))])];
  const actions=[task.chat_id?button(`RunTeamsTeams.openChat(${task.chat_id})`,'openChat','查看对话','chat'):'',
   open?button(`RunTeamsTeams.cancel(${task.id})`,'cancelTask','取消任务','x'):''].join('');
  const sections=progress(task,latest,'',actions)+filesSection(sel,files)+
   historySection(sel,reports.length>1?reportRows(task,reports.slice(0,-1)):'',L('earlierReportsTitle','较早的汇报'),'reports');
  return frame(sel,{title:task.title,brief:task.brief,back:backToGoal(sel.goalId||task.parent_id),sections});
 }
 function goalDrawer(sel,detail){
  const goal=detail.goal||{},task=detail.task,open=!FINISHED.has(task.status);
  const files=[...new Set([...(detail.report?.outputs||[]),...((detail.workspace?.files||[]).filter(path=>path.startsWith('deliverable/')))])];
  const questions=(detail.questions||[]).filter(item=>!item.answers).map(questionForm).join('');
  const paused=goal.paused?`<div class="team-callout"><p>${goal.paused==='user'?tag('needPausedUser','已暂停，等你继续'):goal.paused==='budget'?tag('needBudget','预算用完，等你决定是否继续'):tag('needRounds','轮数用完，等你决定是否继续')}</p><button type="button" class="btn pri sm" onclick="RunTeamsTeams.resume(${task.id},'${goal.paused}')">${goal.paused==='user'?tag('resumeNow','继续'):tag('resume','再给 3 轮继续')}</button></div>`:'';
  const members=(detail.children||[]).map(child=>wr().rowMarkup({key:'task-'+child.id,title:child.title,summary:child.report?.summary||'',
   state:workState(child),executionRole:memberName(child),updated_at:child.updated_at},
   `RunTeamsTeams.openCard('team-task',${child.id},${task.id})`,'')).join('');
  const acceptance=(goal.acceptance||[]).length?`<ol class="team-acceptance">${goal.acceptance.map(item=>`<li>${esc(item)}</li>`).join('')}</ol>`:'';
  const actions=[button(`RunTeamsTeams.talkToLead(${task.id})`,'talkToLead','和负责人对话','chat',true),
   task.chat_id?button(`RunTeamsTeams.openChat(${task.chat_id})`,'openLeadChat','查看负责人对话','chat'):'',
   open?button(`RunTeamsTeams.cancel(${task.id})`,'cancelGoal','取消目标','x'):''].join('');
  const sections=paused+questions+progress(task,detail.report,acceptance?`<div class="team-acceptance-block">${acceptance}</div>`:'',actions)+filesSection(sel,files)+
   historySection(sel,members,L('members','成员任务'),'members');
  return frame(sel,{title:task.title,brief:goal.request||task.brief,sections});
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
 function questionForm(item){
  const fields=item.questions.map((question,index)=>{
   const options=Array.isArray(question.options)&&question.options.length?`<div class="team-options">${question.options.map(option=>`<label><input type="radio" name="tq${item.id}_${index}" value="${esc(option)}"> ${esc(option)}</label>`).join('')}</div>`:'';
   return `<div class="team-question"><p>${esc(question.prompt)}</p>${options}<textarea class="ta" rows="2" data-answer="${index}" placeholder="${esc(L('answerPlaceholder','你的回答'))}" data-app-i18n-placeholder="teamGoals.answerPlaceholder"></textarea></div>`;
  }).join('');
  return `<section class="team-callout team-questions" data-question="${item.id}"><h2>${tag('questions','负责人的问题')}</h2>${fields}<div class="team-brief-foot"><span></span><button type="button" class="btn pri sm" onclick="RunTeamsTeams.answer(${item.id})">${tag('answer','回答')}</button></div></section>`;
 }

 // -- editor ----------------------------------------------------------------
 const memberKey=()=>'member-'+Math.random().toString(16).slice(2,10);
 function newEditor(){return {key:'',revision:0,name:'',lead:{name:L('lead','负责人'),instructions:''},standard:'',description:'',quick_questions:[],members:[],playbooks:[],limits:{max_parallel:4,max_rounds:5}};}
 function editorFor(item){const d=item.definition;return {key:d.key,revision:item.revision,name:d.name,lead:{name:d.lead.name,instructions:d.lead.instructions},standard:d.standard,description:d.description||'',quick_questions:(d.quick_questions||[]).map(q=>({...q})),
  members:d.members.map(m=>({...m})),playbooks:d.playbooks.map(p=>({...p})),limits:{max_parallel:d.limits.max_parallel,max_rounds:d.limits.max_rounds}};}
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
  view.collapsed=false;view.dockGoalId=Number(reply.goal_id);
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
 async function resume(goalId,reason){
  await refreshAfter(await act(()=>api(`/api/teams/goals/${goalId}/resume`,'POST',{extra_rounds:reason==='user'?0:3})));
 }
 async function cancel(taskId){
  await refreshAfter(await act(()=>api(`/api/teams/tasks/${taskId}/cancel`,'POST',{reason:L('canceledByUser','用户取消')})));
 }
 function openChat(chatId){openConversationSession(chatId,'general');}

 window.RunTeamsTeams=Object.freeze({openRoute,leave,go,sidebar,ensureTeams,header,workspace,drawerView,drawerLeft,closeDrawer,reload,teamName,repaint:paint,publish,toggleStandard,active,toggleOverview,openRecord,
  nameEditing:()=>!!state.nameEdit?.isConnected,rename,goalMenu,openStatus,openMember,cardMenu,
  openCard,cardKeydown,takeSend,takeStop,ownsPanel,toggleMessages,newGoalMode,insertPlaybook,talkToLead:goalId=>focusDock(goalId),
  currentKey,exportTeam,importTeam,edit,addMember,removeMember,addPlaybook,removePlaybook,addQuestion,removeQuestion,saveTeam,deleteTeam,
  message,answer,resume,cancel,openChat,openFile});
})();
