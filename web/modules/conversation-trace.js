/* The work trace shown beside a reply: steps, groups, durations and live updates. */

function agentWorkStepDescription(step){
  const kind=step.stepKind||'',meta=step.meta||{},raw=String(step.label||'');
  const nativeTool=String(meta.arguments?.tool_id||meta.tool||'').split(/__|\//).at(-1).match(/^runteams_[a-z0-9_]+$/)?.[0],args=meta.arguments?.tool_id&&meta.arguments.arguments&&typeof meta.arguments.arguments==='object'?meta.arguments.arguments:meta.arguments||{};
  if(kind==='image'||['imageView','image_view','view_image'].includes(raw)||['view_image','image_view'].includes(meta.tool))return {label:'查看图像',icon:'image',group:'image',category:'image'};
  if(nativeTool==='runteams_configure_work'){
    const label={inspect:'查看工作配置',save:'更新工作配置',read_credential:'读取密钥',save_credential:'保存密钥',
      clear_credential:'解除密钥绑定',list_apps:'查看应用连接',connect_app:'连接应用',disconnect_app:'解除应用绑定'}[args.operation];
    const read=['inspect','list_apps','read_credential'].includes(args.operation);
    if(typeof label==='string')return {label,icon:read?'search':'edit',category:'operation'};
  }
  if(nativeTool==='runteams_edit_profiles'&&['inspect_section','save_section'].includes(args.operation)){
    const name={team_standard:'团队规范',quick_questions:'快捷提问',usage_guide:'使用指南'}[args.section];
    const read=args.operation==='inspect_section';
    if(typeof name==='string')return {label:(read?'查看':'更新')+name,icon:read?'search':'edit',category:'operation'};
  }
  if(nativeTool==='runteams_manage_market_contents'&&['inspect_sample','save_sample','remove_sample'].includes(args.operation)){
    const read=args.operation==='inspect_sample';
    return {label:read?'查看作品示例':args.operation==='remove_sample'?'移除作品示例':'更新作品示例',icon:read?'search':'edit',category:'operation'};
  }
  if(nativeTool==='runteams_manage_market_contents'&&args.operation==='inspect')return {label:'查看发布内容',icon:'search',category:'inspect'};
  if(nativeTool==='runteams_creator_source'){
    if(['schema','reference'].includes(args.action))return {label:'查看资料',icon:'search',group:'explore',category:'inspect'};
    if(args.action==='import')return {label:'导入资料',icon:'folder',group:'import',category:'import'};
    return {label:'处理资源',icon:'edit',group:'resource',category:'resource'};
  }
  if(meta.server==='cua_repl'&&meta.tool==='js')return {label:'操作浏览器',icon:'wrench',category:'operation'};
  const teamActions={
    runteams_edit_profiles:{inspect:['查看团队和员工资料','search'],receipt:['核对保存结果','search'],other:['更新团队和员工资料','edit']},
    runteams_pipeline_position_models:{inspect:['查看员工模型','search'],other:['设置员工模型','edit']},
    runteams_pipeline_avatars:{inspect:['查看头像','search'],receipt:['核对保存结果','search'],other:['更新头像','image']},
    runteams_control_pipeline_runtime:{
      inspect_draft:['查看流程草稿','search'],save_draft:['保存流程草稿','edit'],draft_receipt:['核对保存结果','search'],
      save_staffing:['更新岗位员工','edit'],add_member:['添加团队成员','edit'],staffing_choices:['查看可用员工','search'],
      other:['管理团队运行','wrench']},
    runteams_pipeline_work:{submit:['提交岗位结果','edit'],link_delivery:['登记交付文件','folder'],temporary_directory:['准备临时目录','folder'],other:['查看岗位交接','search']},
    runteams_work_report:{read:['读取工作汇报','search'],other:['保存工作汇报','edit']},
    runteams_pipeline_workspace:{other:['查看团队任务','search']},
    runteams_propose_pipeline_work:{other:['安排团队任务','edit']},
    runteams_handle_pipeline_work:{other:['处理团队任务','wrench']},
  }[nativeTool];
  if(teamActions){const [label,icon]=teamActions[Object.hasOwn(teamActions,args.operation)?args.operation:'other'];return {label,icon,category:'operation'};}
  if(['runteams_get_context','runteams_get_environment','runteams_get_employee','runteams_get_task'].includes(nativeTool))return {label:'查看资料',icon:'search',group:'explore',category:'inspect'};
  const native=String(meta.tool||raw),known={Read:['读取文件','search','read'],Glob:['查看文件','folder','list'],Grep:['搜索资料','search','search'],Bash:['运行命令','term','command'],Edit:['更新文件','edit','edit'],Write:['更新文件','edit','edit'],MultiEdit:['更新文件','edit','edit'],WebSearch:['搜索资料','search','search'],WebFetch:['浏览网页','globe','browse']};
  if(kind==='tool'&&known[native]){const [label,icon,category]=known[native];return {label,icon,group:'explore',category};}
  if(kind==='command'){
    const actions=Array.isArray(meta.commandActions)?meta.commandActions:[],type=actions[0]?.type;
    if(actions.length&&actions.every(action=>action?.type===type)){
      if(type==='read')return {label:'读取文件',icon:'search',group:'explore',category:'read'};
      if(type==='listFiles')return {label:'查看文件',icon:'folder',group:'explore',category:'list'};
      if(type==='search')return {label:'搜索资料',icon:'search',group:'search',category:'search'};
    }
    return {label:'运行命令',icon:'term',group:'explore',category:'command'};
  }
  if(kind==='file')return {label:'更新文件',icon:'edit',group:'file-change',category:'edit'};
  if(kind==='search')return {label:'搜索资料',icon:'search',group:'search',category:'search'};
  return {label:'执行操作',icon:'wrench',category:'operation'};
}

function agentWorkStepIcon(step){return ICON(agentWorkStepDescription(step).icon);}

function agentWorkStepLabel(step){const info=agentWorkStepDescription(step);return info.category==='image'?'查看 1 张图像':info.label;}

function agentWorkActionContext(step){
  const meta=step.meta||{},wrapped=meta.arguments||{},args=wrapped.tool_id&&wrapped.arguments&&typeof wrapped.arguments==='object'?wrapped.arguments:wrapped;
  const tool=String(wrapped.tool_id||meta.tool||''),native=tool.split(/__|\//).at(-1).match(/^runteams_[a-z0-9_]+$/)?.[0],info=agentWorkStepDescription(step);
  const text=value=>{
    if(typeof value!=='string')return '';
    const clean=value.replace(/[\u0000-\u001f\u007f]+/g,' ').replace(/\s+/g,' ').trim();
    if(/(?:api[_-]?key|access[_-]?token|authorization|password|secret)\s*[:=]|\bBearer\s+\S+|\bsk-[A-Za-z0-9_-]{12,}/i.test(clean))return '';
    return clean.length>140?clean.slice(0,139)+'…':clean;
  };
  const target=(key,text)=>({key,text});
  const currentFolder=target('currentFolder','当前文件夹');
  const basename=value=>{if(typeof value!=='string')return '';if(value==='.')return currentFolder;return text(value.replace(/[\\/]+$/,'').split(/[\\/]/).at(-1));};
  const host=value=>{try{const url=new URL(value);return ['http:','https:'].includes(url.protocol)?text(url.hostname):'';}catch(error){return '';}};
  const title=value=>text(value).replace(/https?:\/\/[^\s]+/g,url=>host(url)).replace(/(^|\s)((?:[A-Za-z]:)?[\\/][^\s"'<>]+)/g,(_,space,path)=>space+basename(path));
  const join=values=>{const items=[...new Set(values.filter(Boolean))];return items.length?{items:items.slice(0,2),count:items.length}:'';};
  const result={label:agentWorkStepLabel(step),target:''};
  if(native==='runteams_creator_source'){
    const schemas={employee:target('employeeSchema','员工规范'),skill:target('skillSchema','技能规范'),pipeline:target('pipelineSchema','团队规范'),project:target('projectSchema','项目规范')},references={project:target('projectStructure','项目结构'),dependencies:target('dependencies','依赖约定'),authoring:target('authoring','创作指南')};
    if(args.action==='schema')result.target=Object.hasOwn(schemas,args.kind)?schemas[args.kind]:'';
    else if(args.action==='reference')result.target=Object.hasOwn(references,args.kind)?references[args.kind]:'';
    else if(args.action==='submit'){
      result.label='提交';result.target=Object.keys(args.files||{}).some(path=>/(?:^|\/)employee\.json$/.test(path))?target('employeeSource','员工源码'):target('assetSource','作品源码');
    }else if(args.action==='import')result.target=basename(args.path);
    return result;
  }
  const subjects={runteams_get_context:target('workContext','当前工作上下文'),runteams_get_environment:target('workEnvironment','工作环境'),runteams_get_employee:target('employeeInfo','员工资料'),runteams_get_task:target('taskInfo','任务资料'),runteams_get_pipeline:target('pipelineInfo','团队资料'),runteams_list_pipelines:target('pipelineList','团队目录')};
  if(subjects[native]){result.label='查看资料';result.target=subjects[native];return result;}
  const actions=Array.isArray(meta.commandActions)?meta.commandActions:[];
  if(info.category==='read'){
    const paths=actions.filter(action=>action?.type==='read').map(action=>action.path||action.name);
    if(tool==='Read')paths.push(args.file_path);
    const skills=paths.filter(path=>typeof path==='string'&&/(?:^|[\\/])(?:agent_skills|skills)[\\/].*[\\/]SKILL\.md$/i.test(path));
    if(skills.length&&skills.length===paths.length){result.label='读取技能';result.target=join(skills.map(path=>basename(path.replace(/[\\/]SKILL\.md$/i,''))));}
    else result.target=join(paths.map(basename));
  }else if(info.category==='list'){
    result.target=tool==='Glob'?text(args.pattern):join(actions.filter(action=>action?.type==='listFiles').map(action=>basename(action.path)));
  }else if(info.category==='search'){
    const action=actions.find(action=>action?.type==='search'),query=text(action?.query||args.pattern||args.query||meta.query||(step.stepKind==='search'&&String(step.label||'').startsWith('搜索 ')?String(step.label).slice(3):'')),where=basename(action?.path||args.path);
    result.target=query?{where,query}:where;
  }else if(info.category==='edit'){
    const changes=Array.isArray(meta.changes)?meta.changes:[];
    result.target=join([...changes.map(change=>basename(change?.path)),basename(args.file_path)]);
  }else if(info.category==='browse')result.target=host(args.url);
  else if(info.category==='image')result.target=basename(meta.path||args.path);
  else if(tool==='Bash')result.target=title(args.description);
  // A tool-supplied action title is an input, unlike output/error/status.
  if(!result.target&&info.category==='operation')result.target=title(args.title);
  return result;
}

function agentWorkStepVisible(step){const key=String(step?.label||"").replace(/[\s_-]+/g,"").toLowerCase();return !["usermessage","agentmessage","reasoning","plan"].includes(key);}

function agentWorkTextVisible(value,streaming){
  const text=String(value||'').trimEnd();
  if(!text)return false;
  // Codex emits this host control as standalone commentary, including streamed prefixes.
  const prefix='::browser-complete{title="';
  if(streaming&&prefix.startsWith(text))return false;
  if(!text.startsWith(prefix))return true;
  const marker=/^(?:[^"\\\r\n]|\\[^\r\n])*(\\|"|"\})?$/.exec(text.slice(prefix.length));
  return !marker||(!streaming&&marker[1]!=='"}');
}

function agentTraceActivity(trace,streaming=false){
  const steps=(trace.steps||[]).filter(agentWorkStepVisible),byId=new Map(steps.map(step=>[String(step.id),step]));
  const activity=(trace.activity||[]).map(item=>item.type==='step'?{...item,step:byId.get(String(item.id))}:item)
    .filter(item=>item.type==='text'?agentWorkTextVisible(item.text,streaming):item.step);
  return activity.length?activity:steps.map(step=>({type:'step',id:step.id,step}));
}

/* Claude streams its answer as work text and then repeats it as the reply; show it once. */
function agentTraceBesideReply(trace,text){
  const reply=String(text||'').trim(),activity=trace?.activity;
  if(!reply||!activity?.length)return trace;
  const index=activity.findLastIndex(item=>item.type==='text'&&String(item.text||'').trim());
  return index>=0&&activity[index].text.trim()===reply?{...trace,activity:activity.filter((item,position)=>position!==index)}:trace;
}

function agentTraceGroups(trace,streaming){
  const items=[];
  for(const item of agentTraceActivity(trace,streaming)){
    if(item.type==='text'){items.push(item);continue;}
    const step=trace.cancelled&&item.step.status==='running'?{...item.step,status:'cancelled'}:item.step;
    const stopped=step.status==='cancelled'||(trace.failed&&step.status==='running');
    const empty=step.stepKind==='command'&&step.status==='failed'&&step.meta?.exitCode===1&&
      ['no_matching_files','no_matching_text'].includes(step.meta.outcome)&&!String(step.output||'').trim()&&!String(step.detail||'').trim();
    const last=items.at(-1),group=stopped?'stopped':empty?'noMatches':step.status==='failed'?'failed':agentWorkStepDescription(step).category==='image'?'image':'activity';
    if((group==='activity'||group==='image')&&last?.type==='steps'&&last.group===group)last.steps.push(step);
    else items.push({type:'steps',group,steps:[step]});
  }
  return items;
}

const agentWorkVerbKeys=new Map([
  ["查看团队规范", "standardRead"],
  ["更新团队规范", "standardSave"],
  ["查看快捷提问", "startersRead"],
  ["更新快捷提问", "startersSave"],
  ["查看使用指南", "usageGuideRead"],
  ["更新使用指南", "usageGuideSave"],
  ["查看工作配置", "setupInspect"],
  ["更新工作配置", "setupSave"],
  ["读取密钥", "credentialRead"],
  ["保存密钥", "credentialSave"],
  ["解除密钥绑定", "credentialClear"],
  ["查看应用连接", "appList"],
  ["连接应用", "appConnect"],
  ["解除应用绑定", "appDisconnect"],
  ["查看作品示例", "sampleRead"],
  ["更新作品示例", "sampleSave"],
  ["移除作品示例", "sampleRemove"],
  ["查看团队和员工资料", "profileRead"],
  ["更新团队和员工资料", "profileSave"],
  ["核对保存结果", "verifySave"],
  ["操作浏览器", "browserAction"],
  ["查看头像", "avatarRead"],
  ["查看员工模型", "employeeModelRead"],
  ["设置员工模型", "employeeModelSave"],
  ["更新头像", "avatarSave"],
  ["查看流程草稿", "draftRead"],
  ["保存流程草稿", "draftSave"],
  ["更新岗位员工", "staffSave"],
  ["添加团队成员", "memberAdd"],
  ["查看可用员工", "staffRead"],
  ["管理团队运行", "teamControl"],
  ["查看图像", "image"],
  ["查看资料", "inspect"],
  ["查看发布内容", "inspectPublication"],
  ["导入资料", "import"],
  ["处理资源", "resource"],
  ["读取文件", "read"],
  ["查看文件", "list"],
  ["浏览文件", "browseFiles"],
  ["搜索资料", "search"],
  ["运行命令", "command"],
  ["更新文件", "edit"],
  ["浏览网页", "browse"],
  ["执行操作", "operation"],
  ["提交岗位结果", "stageSubmit"],
  ["登记交付文件", "stageDelivery"],
  ["准备临时目录", "stageDirectory"],
  ["查看岗位交接", "stageRead"],
  ["读取工作汇报", "reportRead"],
  ["保存工作汇报", "reportSave"],
  ["查看团队任务", "teamRead"],
  ["安排团队任务", "teamPropose"],
  ["处理团队任务", "teamHandle"],
  ["提交", "submit"],
  ["读取技能", "readSkill"],
]);
function agentWorkSummaryLabel(summary){
  const locale=globalThis.RunTeamsLocale;
  if(!locale)return summary.label;
  if(summary.images){
    const action=locale.t(summary.images===1?'conversationTrace.oneImage':'conversationTrace.images',{count:summary.images});
    return summary.running?locale.t('conversationTrace.running',{action}):action;
  }
  const actions=(summary.verbs||[]).map(label=>locale.t('conversationTrace.'+agentWorkVerbKeys.get(label),{},label));
  if(!actions.length)return summary.label;
  if(summary.running||summary.outcome)return locale.t('conversationTrace.'+(summary.running?'running':summary.outcome),{action:actions[0]});
  const list=new Intl.ListFormat(locale.language,{type:'conjunction',style:'short'}).format(actions);
  return summary.count?locale.t('conversationTrace.many',{actions:list,count:summary.count}):list;
}
function agentWorkGroupSummary(item,active,live=false){
  // Between two calls of a live reply the latest action stays, so the heading does not flip to a summary and back.
  const running=item.steps.findLast(step=>(step.status||'running')==='running')||(live?item.steps.at(-1):null);
  if(running&&active){
    const {label,icon,category}=agentWorkStepDescription(running);
    return {label:`正在${agentWorkStepLabel(running)}`,icon,running:true,verbs:[label],images:category==='image'?1:0};
  }
  if(item.group==='noMatches'){
    const {label,icon}=agentWorkStepDescription(item.steps[0]);
    return {label:label+'，未找到匹配项',icon,verbs:[label],outcome:item.group};
  }
  if(item.group==='stopped'||item.group==='failed'){
    const step=item.steps[0],{label,icon}=agentWorkStepDescription(step);
    const prefix=item.group==='stopped'?'已停止':'失败';
    return {label:prefix+'：'+agentWorkStepLabel(step),icon,verbs:[label],outcome:item.group};
  }
  if(item.group==='image')return {label:`查看 ${item.steps.length} 张图像`,icon:'image',images:item.steps.length};
  // This describes attempted actions, not the success of a command or the turn.
  let labels=[...new Set(item.steps.map(step=>agentWorkStepDescription(step).label))];
  if(labels.includes('读取文件')&&labels.includes('查看文件'))labels=labels.filter(label=>label!=='查看文件').map(label=>label==='读取文件'?'浏览文件':label);
  return {label:labels.length<=3?labels.join('、'):`${labels.slice(0,2).join('、')}等 ${item.steps.length} 项操作`,icon:agentWorkStepDescription(item.steps[0]).icon,verbs:labels.length<=3?labels:labels.slice(0,2),count:labels.length>3?item.steps.length:0};
}

function agentWorkTargetLabel(target){
  if(typeof target==='string')return target;
  const locale=globalThis.RunTeamsLocale;
  if(target.key)return locale?.t('conversationTrace.'+target.key,{},target.text)??target.text;
  if(target.items){
    const values=target.items.map(agentWorkTargetLabel);
    const items=locale?new Intl.ListFormat(locale.language,{type:'conjunction',style:'short'}).format(values):values.join('、');
    const count=target.count;
    return count>2?(locale?.t('conversationTrace.moreTargets',{items,count})??`${items}等 ${count} 项`):items;
  }
  const where=agentWorkTargetLabel(target.where);
  return where?`${where} · “${target.query}”`:`“${target.query}”`;
}

function agentWorkStepMarkup(step){
  const action=agentWorkActionContext(step),verbKey=agentWorkVerbKeys.get(action.label);
  // RunTeams tools can return private host records. Keep those out of the disclosure.
  const native=/(?:^|__|\/)runteams_/i.test(String(step.meta?.tool||step.label||''));
  const diagnostic=(step.status==='failed'||step.status==='cancelled')&&!native
    ?[...new Set([step.detail,step.output].filter(value=>typeof value==='string'&&value.trim()))].join('\n')
    :'';
  const output=diagnostic?`<pre class="agent-work-output"><code>${esc(diagnostic)}</code></pre>`:'';
  return `<div class="agent-work-step"><span class="agent-work-icon">${agentWorkStepIcon(step)}</span><span class="agent-work-label"><span class="agent-work-verb"${verbKey?` data-app-i18n="conversationTrace.${verbKey}"`:action.label==='查看 1 张图像'?` data-app-i18n="conversationTrace.oneImage" data-app-i18n-vars="${esc(JSON.stringify({count:1}))}"`:""}>${esc(action.label)}</span>${action.target?` <span class="agent-work-target"${typeof action.target==='object'?` data-agent-work-target="${esc(JSON.stringify(action.target))}"`:""}>${esc(agentWorkTargetLabel(action.target))}</span>`:''}</span></div>${output}`;
}

/* The trailing actions of a reply that has not moved on to text yet. */
function agentTraceLiveGroup(groups){
  const last=groups.at(-1);
  return last?.type==='steps'&&(last.group==='activity'||last.group==='image')?last:null;
}

function agentTraceActivityMarkup(trace,active=true,between=false){
  const groups=agentTraceGroups(trace,active),live=between?agentTraceLiveGroup(groups):null;
  return groups.map(item=>{
    if(item.type==='text')return `<div class="agent-work-text">${conversationMarkdown(item.text||'')}</div>`;
    const summary=agentWorkGroupSummary(item,active,item===live),status=summary.running?'running':summary.outcome==='stopped'?'cancelled':summary.outcome||'ended',label=agentWorkSummaryLabel(summary);
    return `<details class="agent-work-group" data-agent-disclosure="group:${esc(item.steps[0].id)}" ontoggle="conversationSyncActionLists(this)"><summary class="agent-work-action ${status}" data-agent-work-summary="${esc(JSON.stringify(summary))}" aria-label="${esc(label+'，展开或收起动作')}" data-app-i18n-aria-label="conversationDetail.toggleActions" data-app-i18n-vars="${esc(JSON.stringify({label}))}"><span class="agent-work-icon">${ICON(summary.icon)}</span><span class="agent-work-label">${summary.running?conversationProgressLabel(label):esc(label)}</span>${ICON('chev')}</summary><div class="agent-work-group-body" role="region" aria-label="动作列表" data-app-i18n-aria-label="conversationDetail.actionList" tabindex="-1" onscroll="conversationSyncActionList(this)">${item.steps.map(step=>agentWorkStepMarkup(step)).join('')}</div></details>`;
  }).join('');
}

function conversationSyncActionList(list){
  if(!list||!list.closest('.agent-work-group')?.open||list.clientHeight<1)return;
  if(Number.isFinite(list.__agentRestoreScrollTop)){const top=list.__agentRestoreScrollTop;delete list.__agentRestoreScrollTop;list.scrollTop=top;}
  const overflow=list.scrollHeight>list.clientHeight+1;
  list.dataset.scrollable=String(overflow);
  list.style.setProperty('--agent-fade-top',overflow&&list.scrollTop>1?'12px':'0px');
  list.style.setProperty('--agent-fade-bottom',overflow&&list.scrollTop+list.clientHeight<list.scrollHeight-1?'12px':'0px');
  list.tabIndex=overflow?0:-1;
}

function conversationSyncActionLists(root){
  if(!root)return;
  requestAnimationFrame(()=>{if(root.isConnected===false)return;root.querySelectorAll('.agent-work-group-body').forEach(conversationSyncActionList);});
}

function conversationCaptureProcessState(root){
  if(!root)return null;
  const nodes=[...root.querySelectorAll('[data-agent-disclosure]')],active=document.activeElement;
  return {known:nodes.map(node=>node.dataset.agentDisclosure),opened:nodes.filter(node=>node.open).map(node=>node.dataset.agentDisclosure),
    focus:nodes.find(node=>node.querySelector(':scope > summary')===active)?.dataset.agentDisclosure,
    listFocus:nodes.find(node=>node.querySelector(':scope > .agent-work-group-body')===active)?.dataset.agentDisclosure,
    scrolls:nodes.flatMap(node=>{const list=node.querySelector(':scope > .agent-work-group-body');return list?[[node.dataset.agentDisclosure,Number.isFinite(list.__agentRestoreScrollTop)?list.__agentRestoreScrollTop:list.scrollTop]]:[];})};
}

function conversationRestoreProcessState(root,state){
  if(!root||!state)return;
  const nodes=new Map([...root.querySelectorAll('[data-agent-disclosure]')].map(node=>[node.dataset.agentDisclosure,node]));
  for(const key of state.opened)if(nodes.has(key))nodes.get(key).open=true;
  // Preserve an inspected action list when completion adds an outer history.
  // A history the user explicitly collapsed must stay closed.
  for(const key of state.opened){const history=nodes.get(key)?.closest('.agent-work-history');if(history&&!(state.known||[]).includes(history.dataset.agentDisclosure))history.open=true;}
  for(const [key,top] of state.scrolls||[]){const list=nodes.get(key)?.querySelector(':scope > .agent-work-group-body');if(list){list.__agentRestoreScrollTop=top;conversationSyncActionList(list);}}
  conversationSyncActionLists(root);
  if(state.focus)nodes.get(state.focus)?.querySelector(':scope > summary')?.focus({preventScroll:true});
  else if(state.listFocus)nodes.get(state.listFocus)?.querySelector(':scope > .agent-work-group-body')?.focus({preventScroll:true});
}

function agentTraceSeconds(trace){
  const raw=trace?.durationSec;let seconds=raw!==undefined&&raw!==null&&raw!==''?Number(raw):NaN;
  if(!Number.isFinite(seconds)){const started=Number(trace?.startedAt),finished=Number(trace?.finishedAt);seconds=started>0&&finished>=started?(finished-started)/1000:NaN;}
  return Number.isFinite(seconds)&&seconds>=0?Math.floor(seconds):null;
}
function agentTraceDuration(trace){
  const seconds=agentTraceSeconds(trace);if(seconds===null)return '';
  const hours=Math.floor(seconds/3600),minutes=Math.floor(seconds%3600/60),rest=seconds%60,parts=[];
  if(hours)parts.push(`${hours}小时`);if(minutes)parts.push(`${minutes}分钟`);if(rest||!parts.length)parts.push(`${rest}秒`);return parts.join(' ');
}

function agentTraceLocalizedDuration(seconds){
  const locale=globalThis.RunTeamsLocale?.language||'zh-CN';
  const units=[['hour',Math.floor(seconds/3600)],['minute',Math.floor(seconds%3600/60)],['second',seconds%60]];
  const parts=units.filter(([,value])=>value>0);
  if(!parts.length)parts.push(['second',0]);
  return parts.map(([unit,value])=>new Intl.NumberFormat(locale,{style:'unit',unit,unitDisplay:'short'}).format(value)).join(' ');
}
globalThis.RunTeamsLocale?.onChange(()=>{
  for(const node of document.querySelectorAll('[data-agent-work-target]')){
    node.textContent=agentWorkTargetLabel(JSON.parse(node.dataset.agentWorkTarget));
  }
  for(const node of document.querySelectorAll('[data-agent-work-summary]')){
    const label=agentWorkSummaryLabel(JSON.parse(node.dataset.agentWorkSummary));
    const text=node.querySelector('.conversation-progress-label')||node.querySelector('.agent-work-label');
    if(text)text.textContent=label;
    node.dataset.appI18nVars=JSON.stringify({label});
    globalThis.RunTeamsLocale.apply(node);
  }
  for(const node of document.querySelectorAll('[data-agent-elapsed]')){
    node.dataset.appI18nVars=JSON.stringify({duration:agentTraceLocalizedDuration(Number(node.dataset.agentElapsed))});
    globalThis.RunTeamsLocale.apply(node);
  }
});

function setAgentTraceCurrent(trace,label,key=''){
  trace.current=label;
  trace.currentKey=key;
}

function agentTraceMarkup(trace,streaming,surface=null,stopping=false,hasReply=false,messageKey=''){
  if(!trace)return streaming?conversationWaitingMarkup(''):'';
  const active=!!streaming&&!trace.complete&&!trace.failed&&!trace.cancelled,seconds=agentTraceSeconds(trace),waiting=(trace.requests||[]).some(request=>request.status==='pending')&&!trace.runtimeStatus;
  const between=active&&!waiting&&!stopping&&!hasReply&&trace.runtimeStatus?.phase!=='compacting';
  const rows=agentTraceActivityMarkup(trace,active,between);
  if(streaming){
    const phase=trace.runtimeStatus?.phase;
    const [status,statusKey]=stopping?['正在停止','conversationDetail.stopping']:phase==='compacting'?['正在整理对话上下文','conversationDetail.compacting']:phase==='thinking'?['正在思考','conversationDetail.thinking']:[String(trace.current||''),trace.currentKey||''];
    const hasRunning=(trace.steps||[]).some(step=>(step.status||'running')==='running')||(between&&!!agentTraceLiveGroup(agentTraceGroups(trace,active)));
    return `<div class="agent-work-stream" aria-label="工作过程" data-app-i18n-aria-label="conversationDetail.workStream">${rows}${!waiting&&(!hasRunning||stopping||trace.runtimeStatus?.phase==='compacting')&&(!hasReply||stopping||trace.runtimeStatus?.phase==='compacting')?conversationWaitingMarkup(status,trace.startedAt,statusKey):''}</div>`;
  }
  const answered=(trace.requests||[]).map(request=>`<div class="agent-question-record">${request.questions.map(q=>`<p><b>${esc(conversationQuestionText(q))}</b><span>${esc((request.answers?.[q.id]?.answers||[]).join('、'))}</span></p>`).join('')}</div>`).join('');
  if(!rows&&!answered)return '';
  if(trace.cancelled||trace.failed||trace.complete!==true)return `<div class="agent-work-stream">${rows}${answered}</div>`;
  const duration=seconds===null?'':agentTraceLocalizedDuration(seconds);
  const summary=duration?`<span data-agent-elapsed="${seconds}" data-app-i18n="conversationDetail.workElapsed" data-app-i18n-vars="${esc(JSON.stringify({duration}))}">用时 ${esc(duration)}</span>`:'<span data-app-i18n="conversationDetail.workHistory">工作过程</span>';
  return `<details class="agent-work-history" data-agent-history="complete" data-agent-disclosure="history:${esc(trace.steps?.[0]?.id||messageKey||trace.startedAt||'complete')}" ontoggle="conversationSyncActionLists(this)"><summary>${summary}${ICON('chev')}</summary><div class="agent-work-history-body">${rows}${answered}${trace.truncated?'<p class="agent-trace-note" aria-label="系统提示" data-app-i18n-aria-label="conversationDetail.systemNotice" data-app-i18n="conversationDetail.traceIncomplete">此处保存的过程记录不完整。</p>':''}</div></details>`;
}

function agentTraceHasDetails(trace,streaming=false){return !!(trace&&agentTraceActivity(trace,streaming).length);}
