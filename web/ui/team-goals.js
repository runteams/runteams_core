/* Lead-managed teams: team list, team editor, team page (goals) and goal page.
 * A goal is given to the team lead; members work on delegated tasks in parallel
 * and report back. Data comes from /api/teams/*; nothing here runs work itself. */
(()=>{
 'use strict';
 const POLL_MS=3000;
 const L=(key,fallback,vars)=>RunTeamsLocale.t('teamGoals.'+key,vars||{},fallback);
 const tag=(key,fallback)=>`<span data-app-i18n="teamGoals.${key}">${esc(fallback)}</span>`;
 const state={teams:[],teamsLoaded:false,teamsError:'',view:null,poll:null,busy:false,editor:null};
 const STATUS={pending:['statusPending','排队中'],working:['statusWorking','进行中'],waiting:['statusWaiting','等待中'],
  done:['statusDone','已完成'],canceled:['statusCanceled','已取消']};
 const OUTCOME={complete:['outcomeComplete','完成'],partial:['outcomePartial','部分完成'],failed:['outcomeFailed','未完成']};
 const opId=()=>crypto.randomUUID();
 const teamFor=key=>state.teams.find(item=>item.definition.key===key)||null;
 const statusTag=status=>{const [key,text]=STATUS[status]||STATUS.pending;return `<span class="team-status is-${esc(status)}">${tag(key,text)}</span>`;};

 // -- data ------------------------------------------------------------------
 async function readTeams(){
  const reply=await api('/api/teams');
  if(reply.error){state.teamsError=reply.error;state.teamsLoaded=true;return;}
  state.teams=reply.teams||[];state.teamsError='';state.teamsLoaded=true;
 }
 async function readView(){
  const view=state.view;if(!view)return;
  if(view.kind==='team'){
   const reply=await api('/api/teams/goals?team='+encodeURIComponent(view.teamKey));
   if(state.view!==view)return;
   view.error=reply.error||'';if(!reply.error)view.goals=reply.goals||[];
  }else if(view.kind==='team-goal'){
   const reply=await api('/api/teams/tasks/'+view.goalId);
   if(state.view!==view)return;
   view.error=reply.error||'';if(!reply.error)view.overview=reply;
   if(view.taskId&&!reply.error){
    const task=await api('/api/teams/tasks/'+view.taskId);
    if(state.view!==view)return;
    view.task=task.error?null:task;
   }
  }
  view.loading=false;
 }
 function stopPolling(){if(state.poll){clearTimeout(state.poll);state.poll=null;}}
 function schedulePoll(){
  stopPolling();
  const view=state.view;if(!view||!['team','team-goal'].includes(view.kind))return;
  state.poll=setTimeout(async()=>{
   if(state.view!==view||S.surface!=='team-goals')return;
   const before=JSON.stringify([view.goals,view.overview,view.task]);
   try{await readView();}catch{}
   if(state.view===view&&before!==JSON.stringify([view.goals,view.overview,view.task])&&!editing())render();
   schedulePoll();
  },POLL_MS);
 }
 // Keep a half-written message or answer from being replaced by a refresh.
 const editing=()=>{const active=document.activeElement;return !!(active&&active.closest?.('.team-goals')&&/^(TEXTAREA|INPUT|SELECT)$/.test(active.tagName));};

 // -- routing ---------------------------------------------------------------
 async function go(path){await setAppUrl(path);await applyAppRoute();}
 async function openRoute(route){
  cancelPageTransition();leaveConversationModeForPage();resetDetailWorkspace();
  S.surface='team-goals';S.chatId=null;S.chatMode='';
  const view={kind:route.kind,teamKey:route.teamKey||'',goalId:route.goalId||0,taskId:0,loading:true,error:''};
  state.view=view;state.editor=null;
  if(route.kind==='team-new')state.editor=newEditor();
  render();
  if(['team-new','team-edit'].includes(route.kind))RunTeamsEmployeeDirectory.refresh().then(()=>{if(state.view===view)render();},()=>{});
  try{
   if(!state.teamsLoaded||route.kind!=='team-goal')await readTeams();
   if(route.kind==='team-edit'){const team=teamFor(route.teamKey);if(team)state.editor=editorFor(team);}
   await readView();
  }catch(error){view.error=error.message;}
  view.loading=false;
  if(state.view===view){render();schedulePoll();}
  refreshRail();
 }
 function leave(){stopPolling();state.view=null;state.editor=null;}
 function refreshRail(){if(S.surface!=='team-goals')render();}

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
  if(view.kind==='team-new')return `<header class="team-goals-head"><h1>${tag('newTeam','新建团队')}</h1></header>`;
  if(!team)return `<header class="team-goals-head"><h1>${tag('teams','团队')}</h1></header>`;
  const crumbs=view.kind==='team-goal'?`<a href="/teams/${esc(team.definition.key)}" onclick="event.preventDefault();RunTeamsTeams.go('/teams/${esc(team.definition.key)}')">${esc(team.definition.name)}</a><span aria-hidden="true">/</span>`:'';
  const title=view.kind==='team-goal'?esc(view.overview?.task?.title||''):esc(team.definition.name);
  const edit=view.kind==='team'?`<button type="button" class="btn sm" onclick="RunTeamsTeams.go('/teams/${esc(team.definition.key)}/settings')">${tag('editTeam','团队设置')}</button>`:'';
  return `<header class="team-goals-head"><div class="team-goals-title">${crumbs}<h1>${title}</h1></div>${edit}</header>`;
 }

 // -- pages -----------------------------------------------------------------
 function workspace(){
  const view=state.view;if(!view)return '';
  let body;
  if(state.editor)body=editorPage();
  else if(view.loading&&!view.goals&&!view.overview)body=`<p class="team-muted">${tag('loading','正在读取…')}</p>`;
  else if(view.error)body=`<p class="team-error">${esc(view.error)}</p>`;
  else if(view.kind==='team')body=teamPage();
  else if(view.kind==='team-goal')body=goalPage();
  else body='';
  return `<div class="team-goals">${header()}${body}</div>`;
 }

 function goalGroups(goals){
  const groups={attention:[],active:[],finished:[]};
  for(const goal of goals){
   if(['done','canceled'].includes(goal.status))groups.finished.push(goal);
   else if(goal.open_questions||goal.paused||['user','stalled'].includes(goal.waiting?.kind))groups.attention.push(goal);
   else groups.active.push(goal);
  }
  return groups;
 }
 function goalNeed(goal){
  if(goal.open_questions)return tag('needAnswer','等你回答问题');
  if(goal.paused==='rounds')return tag('needRounds','轮数用完，等你决定是否继续');
  if(goal.paused==='budget')return tag('needBudget','预算用完，等你决定是否继续');
  if(goal.waiting?.kind==='stalled')return tag('needStalled','负责人停下了，等你给出指示');
  if(goal.waiting?.kind==='children')return tag('waitingMembers','等成员汇报');
  return '';
 }
 function goalRow(goal){
  const p=goal.progress||{},total=Object.values(p).reduce((a,b)=>a+b,0),done=(p.done||0)+(p.canceled||0);
  const progress=total?`<span class="team-goal-progress">${esc(L('progress','{done}/{total} 个任务',{done,total}))}</span>`:'';
  const need=goalNeed(goal);
  return `<a class="team-goal-row" href="/teams/${esc(goal.team_key)}/goals/${goal.id}" onclick="event.preventDefault();RunTeamsTeams.go('/teams/${esc(goal.team_key)}/goals/${goal.id}')"><span class="team-goal-name">${esc(goal.title)}</span>${statusTag(goal.status)}${progress}${need?`<span class="team-goal-need">${need}</span>`:''}</a>`;
 }
 function teamPage(){
  const view=state.view,team=teamFor(view.teamKey);
  if(!team)return `<p class="team-error">${tag('teamMissing','团队不存在或已删除。')}</p>`;
  const groups=goalGroups(view.goals||[]);
  const section=(key,label,items)=>items.length?`<section class="team-goal-group"><h2>${tag(key,label)}</h2>${items.map(goalRow).join('')}</section>`:'';
  const empty=(view.goals||[]).length?'':`<p class="team-muted">${tag('noGoals','还没有目标。在上面写下要团队完成的事，负责人会拆分给成员并行去做。')}</p>`;
  const members=team.definition.members.map(memberChip).join('');
  return `<section class="team-brief"><label class="team-label" for="teamGoalRequest">${tag('giveGoal','交代一个目标')}</label>
   <textarea id="teamGoalRequest" class="ta team-request" rows="4" placeholder="${esc(L('goalPlaceholder','例如：调研三家竞品的定价并给出建议'))}" data-app-i18n-placeholder="teamGoals.goalPlaceholder"></textarea>
   <div class="team-brief-foot"><div class="team-members-inline">${members}</div><button type="button" class="btn pri" onclick="RunTeamsTeams.createGoal()"${state.busy?' disabled':''}>${tag('send','交给团队')}</button></div></section>
   ${section('groupAttention','需要你处理',groups.attention)}${section('groupActive','进行中',groups.active)}${section('groupFinished','已完成',groups.finished)}${empty}`;
 }
 function memberChip(member){
  const entry=member.employee?RunTeamsEmployeeDirectory.entryFor(member.employee):null;
  const avatar=entry?workerAvatarMarkup(entry.record):`<span class="team-avatar-fallback">${esc((member.name||'?').slice(0,1))}</span>`;
  return `<span class="team-member-chip" title="${esc(member.description||'')}">${avatar}<span>${esc(member.name)}</span></span>`;
 }
 function memberName(task){
  if(task.owner_kind==='lead')return teamFor(task.team_key)?.definition.lead.name||L('lead','负责人');
  return teamFor(task.team_key)?.definition.members.find(item=>item.key===task.owner_key)?.name||task.owner_key;
 }
 function reportBlock(report){
  if(!report)return '';
  const [key,text]=OUTCOME[report.outcome]||OUTCOME.complete;
  const outputs=(report.outputs||[]).map(fileItem).join('');
  const extra=[['findings','发现'],['assumptions','假设与待确认']].filter(([name])=>report[name]).map(([name,label])=>
   `<details class="team-report-more"><summary>${tag('report_'+name,label)}</summary><div class="team-md">${renderMarkdown(report[name])}</div></details>`).join('');
  return `<div class="team-report is-${esc(report.outcome)}"><div class="team-report-head"><span class="team-outcome">${tag(key,text)}</span></div><div class="team-md">${renderMarkdown(report.summary||'')}</div>${outputs?`<ul class="team-outputs">${outputs}</ul>`:''}${extra}</div>`;
 }
 function goalPage(){
  const view=state.view,o=view.overview;if(!o)return '';
  const goal=o.goal||{},task=o.task,open=!['done','canceled'].includes(task.status);
  const acceptance=(goal.acceptance||[]).map(item=>`<li>${esc(item)}</li>`).join('');
  const limits=`<span>${esc(L('rounds','负责人轮次 {used}/{max}',{used:goal.rounds||0,max:goal.max_rounds||0}))}</span>${goal.budget_tokens?`<span>${esc(L('budget','预算 {used}/{max} tokens',{used:goal.tokens||0,max:goal.budget_tokens}))}</span>`:''}`;
  const paused=goal.paused?`<div class="team-callout"><p>${goal.paused==='budget'?tag('needBudget','预算用完，等你决定是否继续'):tag('needRounds','轮数用完，等你决定是否继续')}</p><button type="button" class="btn pri sm" onclick="RunTeamsTeams.resume()">${tag('resume','再给 3 轮继续')}</button></div>`:'';
  const questions=(o.questions||[]).filter(item=>!item.answers).map(questionForm).join('');
  const children=o.children||[];
  const rows=children.map(child=>`<button type="button" class="team-task-row${view.taskId===child.id?' on':''}" onclick="RunTeamsTeams.selectTask(${child.id})"><span class="team-task-owner">${esc(memberName(child))}</span><span class="team-task-title">${esc(child.title)}</span>${statusTag(child.status)}</button>`).join('');
  const final=o.report?`<section class="team-final"><h2>${tag('deliverable','最终交付')}</h2>${reportBlock(o.report)}</section>`:'';
  const files=(o.workspace?.files||[]).filter(path=>path.startsWith('deliverable/'));
  const reported=new Set(o.report?.outputs||[]);
  const extraFiles=files.filter(path=>!reported.has(path));
  const deliverables=extraFiles.length?`<ul class="team-outputs">${extraFiles.map(fileItem).join('')}</ul>`:'';
  const leadChat=task.chat_id?`<button type="button" class="btn sm" onclick="RunTeamsTeams.openChat(${task.chat_id})">${tag('openLeadChat','查看负责人对话')}</button>`:'';
  const cancel=open?`<button type="button" class="btn sm" onclick="RunTeamsTeams.cancel(${task.id})">${tag('cancelGoal','取消目标')}</button>`:'';
  return `<div class="team-goal-layout"><div class="team-goal-main">
    <section class="team-goal-summary"><div class="team-goal-meta">${statusTag(task.status)}${limits}</div>
     <h2>${tag('request','你的要求')}</h2><div class="team-md">${renderMarkdown(goal.request||task.brief||'')}</div>
     ${acceptance?`<h2>${tag('acceptance','验收标准')}</h2><ul class="team-acceptance">${acceptance}</ul>`:''}</section>
    ${paused}${questions}${final}${deliverables}${filePreview()}
    <section class="team-message"><label class="team-label" for="teamGoalMessage">${open?tag('messageLead','给负责人留言'):tag('continueGoal','继续这个目标')}</label>
     <textarea id="teamGoalMessage" class="ta" rows="3"></textarea>
     <div class="team-brief-foot"><span>${leadChat}${cancel}</span><button type="button" class="btn pri sm" onclick="RunTeamsTeams.message(${task.id},'teamGoalMessage')">${tag('sendMessage','发送')}</button></div></section>
   </div>
   <aside class="team-goal-side"><h2>${tag('members','成员任务')}</h2>${rows||`<p class="team-muted">${tag('noTasks','负责人还没有分派任务。')}</p>`}${view.task?taskDetail(view.task):''}</aside></div>`;
 }
 function fileItem(path){
  const on=state.view?.file?.path===path;
  return `<li><button type="button" class="team-file${on?' on':''}" data-path="${esc(path)}" onclick="RunTeamsTeams.openFile(this.dataset.path)">${esc(path)}</button></li>`;
 }
 function filePreview(){
  const file=state.view?.file;if(!file)return '';
  const close=`<button type="button" class="btn sm" onclick="RunTeamsTeams.openFile('')">${tag('closeFile','关闭')}</button>`;
  let body;
  if(file.error)body=`<p class="team-error">${esc(file.error)}</p>`;
  else if(!file.data)body=`<p class="team-muted">${tag('loading','正在读取…')}</p>`;
  else if(file.data.binary)body=`<p class="team-muted">${tag('binaryFile','这个文件不是文本，无法在这里预览。')}</p>`;
  else body=/\.(md|markdown)$/i.test(file.path)?`<div class="team-md">${renderMarkdown(file.data.text)}</div>`:`<pre class="team-file-text">${esc(file.data.text)}</pre>`;
  return `<section class="team-file-preview" id="teamFilePreview"><div class="team-brief-foot"><code>${esc(file.path)}</code>${close}</div>${body}</section>`;
 }
 async function openFile(path){
  const view=state.view;if(!view)return;
  if(!path||view.file?.path===path){view.file=null;render();return;}
  view.file={path};render();
  const reply=await api(`/api/teams/goals/${view.goalId}/file?path=${encodeURIComponent(path)}`);
  if(state.view!==view||view.file?.path!==path)return;
  view.file=reply.error?{path,error:reply.error}:{path,data:reply};render();
  document.getElementById('teamFilePreview')?.scrollIntoView({block:'nearest',behavior:'smooth'});
 }
 function questionForm(item){
  const fields=item.questions.map((question,index)=>{
   const options=Array.isArray(question.options)&&question.options.length?`<div class="team-options">${question.options.map(option=>`<label><input type="radio" name="tq${item.id}_${index}" value="${esc(option)}"> ${esc(option)}</label>`).join('')}</div>`:'';
   return `<div class="team-question"><p>${esc(question.prompt)}</p>${options}<textarea class="ta" rows="2" data-answer="${index}" placeholder="${esc(L('answerPlaceholder','你的回答'))}" data-app-i18n-placeholder="teamGoals.answerPlaceholder"></textarea></div>`;
  }).join('');
  return `<section class="team-callout team-questions" data-question="${item.id}"><h2>${tag('questions','负责人的问题')}</h2>${fields}<div class="team-brief-foot"><span></span><button type="button" class="btn pri sm" onclick="RunTeamsTeams.answer(${item.id})">${tag('answer','回答')}</button></div></section>`;
 }
 function taskDetail(detail){
  const task=detail.task,reports=detail.reports||[];
  const history=reports.length>1?`<details class="team-report-more"><summary>${esc(L('earlierReports','更早的 {count} 次汇报',{count:reports.length-1}))}</summary>${reports.slice(0,-1).reverse().map(reportBlock).join('')}</details>`:'';
  const chat=task.chat_id?`<button type="button" class="btn sm" onclick="RunTeamsTeams.openChat(${task.chat_id})">${tag('openChat','查看对话')}</button>`:'';
  const cancel=!['done','canceled'].includes(task.status)?`<button type="button" class="btn sm" onclick="RunTeamsTeams.cancel(${task.id})">${tag('cancelTask','取消任务')}</button>`:'';
  return `<section class="team-task-detail"><h3>${esc(task.title)}</h3><p class="team-muted">${esc(memberName(task))} · ${statusTag(task.status)}</p>
   <details open class="team-report-more"><summary>${tag('brief','派活说明')}</summary><div class="team-md">${renderMarkdown(task.brief||'')}</div></details>
   ${detail.report?reportBlock(detail.report):`<p class="team-muted">${tag('noReport','还没有汇报。')}</p>`}${history}
   <label class="team-label" for="teamTaskMessage">${tag('messageMember','给这名成员留言')}</label><textarea id="teamTaskMessage" class="ta" rows="2"></textarea>
   <div class="team-brief-foot"><span>${chat}${cancel}</span><button type="button" class="btn sm" onclick="RunTeamsTeams.message(${task.id},'teamTaskMessage')">${tag('sendMessage','发送')}</button></div></section>`;
 }

 // -- editor ----------------------------------------------------------------
 const memberKey=()=>'member-'+Math.random().toString(16).slice(2,10);
 function newEditor(){return {key:'',revision:0,name:'',lead:{name:L('lead','负责人'),instructions:''},standard:'',members:[],playbooks:[],limits:{max_parallel:4,max_rounds:5}};}
 function editorFor(item){const d=item.definition;return {key:d.key,revision:item.revision,name:d.name,lead:{name:d.lead.name,instructions:d.lead.instructions},standard:d.standard,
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
  const del=e.key?`<button type="button" class="btn" onclick="RunTeamsTeams.deleteTeam()">${tag('deleteTeam','删除团队')}</button>`:'<span></span>';
  return `<form class="team-editor" onsubmit="event.preventDefault();RunTeamsTeams.saveTeam()">
   <label class="team-label">${tag('teamName','团队名称')}<input class="inp" value="${esc(e.name)}" oninput="RunTeamsTeams.edit('name',this.value)" required></label>
   <section><h2>${tag('membersSection','成员')}</h2>${members||`<p class="team-muted">${tag('noMembers','从员工里挑选成员。成员会用自己的技能和程序完成负责人派的任务。')}</p>`}
    ${options?`<div class="team-add-member"><select class="inp" id="teamAddMember">${options}</select><button type="button" class="btn sm" onclick="RunTeamsTeams.addMember()">${tag('addMember','加入团队')}</button></div>`:`<p class="team-muted">${tag('noCandidates','没有可加入的员工。先创建员工。')}</p>`}</section>
   <section><h2>${tag('leadSection','负责人')}</h2><textarea class="ta" rows="4" placeholder="${esc(L('leadInstructions','负责人怎么拆分、什么时候问你、按什么标准验收（可不填）'))}" data-app-i18n-placeholder="teamGoals.leadInstructions" oninput="RunTeamsTeams.edit('lead.instructions',this.value)">${esc(e.lead.instructions)}</textarea></section>
   <section><h2>${tag('playbooks','剧本')}</h2>${playbooks}<button type="button" class="btn sm" onclick="RunTeamsTeams.addPlaybook()">${tag('addPlaybook','添加剧本')}</button></section>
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
  state.editor.members.push({key:memberKey(),name:entry.record.name,description:entry.record.description||'',employee:entry.source.reference});render();
 }
 function removeMember(index){state.editor.members.splice(index,1);render();}
 function addPlaybook(){state.editor.playbooks.push({key:'playbook-'+Math.random().toString(16).slice(2,8),name:'',text:'',checks:[]});render();}
 function removePlaybook(index){state.editor.playbooks.splice(index,1);render();}
 function definition(){
  const e=state.editor;
  return {...(e.key?{key:e.key}:{}),name:e.name,lead:{name:e.lead.name,instructions:e.lead.instructions},standard:e.standard,
   members:e.members.map(m=>({key:m.key,name:m.name,description:m.description,employee:m.employee})),
   playbooks:e.playbooks.map(p=>({key:p.key,name:p.name,text:p.text,checks:p.checks||[]})),limits:e.limits};
 }
 async function act(work){
  if(state.busy)return;state.busy=true;render();
  try{const reply=await work();if(reply?.error){toast(reply.error,'err');return null;}return reply;}
  catch(error){toast(error.message,'err');return null;}
  finally{state.busy=false;render();}
 }
 async function saveTeam(){
  const e=state.editor;
  if(!e.members.length)return toast(L('needMember','至少选择一名成员。'),'err');
  if(e.members.some(m=>!String(m.description||'').trim()))return toast(L('needRole','请写清每名成员负责什么。'),'err');
  const reply=await act(()=>e.key?api('/api/teams/t/'+e.key,'POST',{definition:definition(),revision:e.revision}):api('/api/teams','POST',{definition:definition(),operation_id:opId()}));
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
 async function createGoal(){
  const field=document.getElementById('teamGoalRequest'),request=(field?.value||'').trim();
  if(!request)return field?.focus();
  const view=state.view;
  const title=request.split('\n')[0].slice(0,80);
  const reply=await act(()=>api('/api/teams/goals','POST',{team:view.teamKey,request,title,operation_id:opId()}));
  if(!reply)return;
  go(`/teams/${view.teamKey}/goals/${reply.goal_id}`);
 }
 async function message(taskId,fieldId){
  const field=document.getElementById(fieldId),text=(field?.value||'').trim();
  if(!text)return field?.focus();
  const reply=await act(()=>api(`/api/teams/tasks/${taskId}/message`,'POST',{text,operation_id:opId()}));
  if(!reply)return;
  field.value='';await readView();render();
 }
 async function answer(questionId){
  const box=document.querySelector(`[data-question="${questionId}"]`);if(!box)return;
  const answers={};
  box.querySelectorAll('.team-question').forEach((node,index)=>{
   const picked=node.querySelector('input[type=radio]:checked')?.value||'',text=node.querySelector('textarea')?.value.trim()||'';
   const value=[picked,text].filter(Boolean).join('；');if(value)answers[String(index)]=value;
  });
  if(!Object.keys(answers).length)return toast(L('needAnswer','等你回答问题'),'err');
  const reply=await act(()=>api(`/api/teams/questions/${questionId}/answer`,'POST',{answers,operation_id:opId()}));
  if(reply){await readView();render();}
 }
 async function resume(){
  const view=state.view;
  const reply=await act(()=>api(`/api/teams/goals/${view.goalId}/resume`,'POST',{extra_rounds:3}));
  if(reply){await readView();render();}
 }
 async function cancel(taskId){
  const reply=await act(()=>api(`/api/teams/tasks/${taskId}/cancel`,'POST',{reason:L('canceledByUser','用户取消')}));
  if(reply){await readView();render();}
 }
 async function selectTask(taskId){
  const view=state.view;if(!view)return;
  view.taskId=view.taskId===taskId?0:taskId;view.task=null;render();
  if(view.taskId){await readView();render();}
 }
 function openChat(chatId){openConversationSession(chatId,'general');}

 window.RunTeamsTeams=Object.freeze({openRoute,leave,go,sidebar,ensureTeams,header,workspace,
  edit,addMember,removeMember,addPlaybook,removePlaybook,saveTeam,deleteTeam,
  createGoal,message,answer,resume,cancel,selectTask,openChat,openFile});
})();
