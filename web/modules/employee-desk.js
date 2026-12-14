/* Employee facts: desk rows, header name editing, skills, work inputs and file types. */
function coreEmployeeGoal(item){return (item?.skills||[]).map(skill=>skill.summary).filter(Boolean).join(' ')||'尚未选用工作技能';}
function employeeDirectAssignment(item){return !!item&&item.direct_assignment!==false;}
function employeeHasConversation(item){const chat=botListConversation(item?.id);return !!(chat&&(chat.has_conversation||chat.conversation_id||String(chat.last_message||"").trim()));}
function deskEmployees(){return inboxEmployees();}

function sameNativeAssetReference(a,b){return !!a&&!!b&&['schema','deployment_id','workspace_id','data_epoch','resource','id'].every(key=>a[key]===b[key]);}

function coreEmployeeHeaderNameCurrent(input){
  const edit=input?._employeeHeaderEdit;
  return !!edit&&input.isConnected&&edit.panel===S.conversationPanel&&edit.scope===_employeeBusinessScopeSequence&&workerAvatarEditableEntry()?.key===edit.key;
}
function restoreCoreEmployeeHeaderName(input){
  if(!coreEmployeeHeaderNameCurrent(input))return;
  const edit=input._employeeHeaderEdit,heading=edit.heading,name=RunTeamsEmployeeDirectory.entryFor(edit.key)?.record.name||input.dataset.original||'';
  heading.querySelector('.workspace-heading-label').textContent=name;heading.title=name;input.replaceWith(heading);
  if(edit.returnFocus)heading.focus({preventScroll:true});
}
async function saveCoreEmployeeHeaderName(input){
  if(!coreEmployeeHeaderNameCurrent(input)||input.dataset.saving==='1')return false;
  const edit=input._employeeHeaderEdit,original=input.dataset.original||'',name=String(input.value||'').trim();
  if(input.dataset.cancelled==='1'||!name||name===original){restoreCoreEmployeeHeaderName(input);return false;}
  input.dataset.saving='1';input.disabled=true;input.setAttribute('aria-busy','true');
  try{
    await employeeWrite(edit.key,value=>{value.name=name;});
    if(coreEmployeeHeaderNameCurrent(input))restoreCoreEmployeeHeaderName(input);
    if(edit.panel===S.conversationPanel&&edit.scope===_employeeBusinessScopeSequence&&workerAvatarEditableEntry()?.key===edit.key)render();
    return true;
  }catch(error){
    if(coreEmployeeHeaderNameCurrent(input)){
      input.disabled=false;input.dataset.saving='';input.removeAttribute('aria-busy');toast(error.message||'无法保存员工名称。请重试。','err',error.messageKey||(!error.message?'employeeSettings.nameFailed':undefined));
      if(document.activeElement===document.body)input.focus({preventScroll:true});
    }
    return false;
  }
}
function coreEmployeeHeaderNameKeydown(event,input){
  if(event.isComposing||event.keyCode===229)return;
  if(event.key==='Enter'){event.preventDefault();input.blur();}
  else if(event.key==='Escape'){event.preventDefault();input.dataset.cancelled='1';if(input._employeeHeaderEdit)input._employeeHeaderEdit.returnFocus=true;input.blur();}
}
function conversationPanelNameTriggerKeydown(event){
  if(event.isComposing||event.key!=='Enter'&&event.key!==' ')return;
  event.preventDefault();editCoreEmployeeHeaderName(event);
}
function sizeInlineHeaderName(input,heading,baselineOffset='-0.5px'){
  const style=getComputedStyle(heading),box=heading.getBoundingClientRect();
  Object.assign(input.style,{boxSizing:'border-box',width:box.width+'px',minWidth:'28px',maxWidth:'min(240px, 30vw)',height:box.height+'px',flex:'0 1 auto',padding:style.padding,margin:style.margin,lineHeight:style.lineHeight,fontFamily:style.fontFamily,fontStyle:style.fontStyle,letterSpacing:style.letterSpacing,position:'relative',top:baselineOffset});
  input.style.setProperty('font-size',style.fontSize,'important');
  input.style.setProperty('font-weight',style.fontWeight,'important');
  const measure=document.createElement('canvas').getContext('2d');
  measure.font=[style.fontStyle,style.fontWeight,style.fontSize,style.fontFamily].join(' ');
  const padding=parseFloat(style.paddingLeft)+parseFloat(style.paddingRight);
  const spacing=parseFloat(style.letterSpacing)||0;
  input.oninput=()=>{
   const width=measure.measureText(input.value).width+spacing*Array.from(input.value).length;
   input.style.width=Math.ceil(width+padding+2)+'px';
  };
}
function editCoreEmployeeHeaderName(event){
  const entry=workerAvatarEditableEntry();if(!entry)return;
  event?.preventDefault();event?.stopPropagation();
  const heading=event?.currentTarget||document.getElementById('conversation_panel_title');
  if(!heading?.isConnected||heading.id!=='conversation_panel_title'||heading.tagName!=='H2'||heading!==document.getElementById('conversation_panel_title'))return;
  const input=document.createElement('input');input.type='text';input.id='conversation_panel_title';input.className='conversation-panel-name pipeline-title pipeline-title-input';input.value=entry.record.name||heading.textContent||'';
  sizeInlineHeaderName(input,heading,'0px');
  input.dataset.original=input.value;input.maxLength=80;input.setAttribute('aria-label','员工名称');input.dataset.appI18nAriaLabel='employeeSettings.nameField';
  input._employeeHeaderEdit={key:entry.key,panel:S.conversationPanel,scope:_employeeBusinessScopeSequence,heading};
  input.onkeydown=event=>coreEmployeeHeaderNameKeydown(event,input);input.onblur=()=>void saveCoreEmployeeHeaderName(input);
  heading.replaceWith(input);input.focus({preventScroll:true});input.setSelectionRange(input.value.length,input.value.length);
}

function corePublishedEmployees(){return RunTeamsEmployeeDirectory.assets().filter(item=>Number(item.active_release?.id)>0);}

function coreEmployeeAssetSlots(employee){
  return employee?.active_release?.snapshot_json?.assets||[];
}

function employeeSkillsResourceRows(resources,empty){
  if(!resources.length)return empty?`<div class="employee-skills-empty-inline">${esc(empty)}</div>`:"";
  return resources.map(item=>{
    const optional=item.required===false;
    const name=String(item.name||"").trim(),type=employeeWorkResourceTypeCopy(item.type);
    return `<article class="employee-skills-field"><b class="employee-skills-type">${type}</b><span class="employee-skills-field-copy">${name?esc(name):type}${optional?`<em class="is-optional" data-app-i18n="employeeWork.optionalResource">选填</em>`:""}</span></article>`;
  }).join("");
}
function employeeSkillsTypeChips(resources){
  const seen=new Set();
  return resources.filter(item=>{if(seen.has(item.type))return false;seen.add(item.type);return true;})
    .map(item=>`<b class="employee-skills-type">${employeeWorkResourceTypeCopy(item.type)}</b>`).join("");
}
function employeeSkillsTypeMarkup(skill){
  const input=employeeSkillsTypeChips(skill.input||[]),output=employeeSkillsTypeChips(skill.output||[]);
  if(!input&&!output)return "";
  return `<span class="employee-skills-io-line">${input}${input&&output?`<em>→</em>`:""}${output}</span>`;
}
function employeeWorkActionsMarkup(work){
  return work.actions?.length?`<section class="employee-skills-section"><h3 data-app-i18n="employeeWork.followUp">后续工作</h3>${work.actions.map(a=>`<p class="employee-skills-usage"><b>${esc(a.label)}</b> ${esc(a.description)}</p>`).join('')}</section>`:'';
}
async function refreshCoreEmployeeWorkResults(){if(S.sel?.type==='core-results')return refreshContextResults(true);}

function coreLines(value){return String(value||"").split(/\n+/).map(item=>item.trim()).filter(Boolean);}

function coreRunStateText(state){return {completed:"已完成",failed:"失败",running:"运行中",ready:"排队中",needs_human:"需要你处理",blocked:"卡住了",canceled:"已取消"}[state]||"未知";}
/* 员工设置面板：先展示工作内容与技能，再提供职责、指令和版本管理。 */
function coreShortText(text,limit=14){const value=String(text||"").trim();return value.length>limit?`${value.slice(0,limit)}…`:value;}
function workflowOccupyingEmployeeId(workflow){
  if(workflow?.summary_only&&Number(workflow.occupying_employee_id)>0)return Number(workflow.occupying_employee_id);
  const snapshot=workflow?.snapshot_json||{},positions=snapshot.definition?.positions||[],runs=typeof coreWorkflowCurrentRuns==="function"?coreWorkflowCurrentRuns(workflow):[],active=[...runs].reverse().find(item=>item.state==="running")||runs[runs.length-1];
  const cursor=String(workflow?.cursor_key||active?.position_key||"");
  let position=positions.find(item=>String(item.key)===cursor)||positions.find(item=>item.key===active?.position_key);
  if((position&&(position.kind==="approval"||position.kind==="gate"))||(!position&&["needs_approval","needs_human"].includes(workflow?.state))){
    const prior=[...runs].reverse().find(item=>item.position_key&&item.position_key!==cursor);
    position=positions.find(item=>item.key===prior?.position_key)||position;
  }
  return Number(position?.employee_id||position?.employee?.id||snapshot.task?.employee_id||workflow?.task?.employee_id||0);
}
function employeeDeskNowMarkup(employeeId,previous=null){
  const entry=RunTeamsEmployeeDirectory.entryFor(employeeId)||RunTeamsEmployeeDirectory.assetEntry(employeeId);
  if(!entry)return "";
  const statuses=RunTeamsEmployeeDirectory.statuses(entry);
  const tasks=RunTeamsWorkStatus.selectTasks(statuses.filter(now=>'workflowId' in now));
  const items=[...statuses.filter(now=>'chatId' in now),...tasks].map(now=>({
      id:now.workflowId?`work:${now.workflowId}`:now.chatId?`chat:${now.chatId}`:'',
      state:now.state,text:now.taskTitle||now.text,label:now.text,textKey:now.taskTitle?undefined:now.textKey,labelKey:now.textKey,labelVars:now.textVars,
      action:now.workflowId?`openCoreWorkflow(${Number(now.workflowId)})`:
        now.chatId&&String(now.chatId)!==String(S.conversationPanel?.id)?
          "openConversationSession(this.dataset.statusId.slice(5),'general')":'',
    }));
  return RunTeamsHeaderStatus.markup(employeeId,items,{employee:true,previous});
}

function employeeRawSkills(employee){return Array.isArray(employee?.skills)?employee.skills:[];}
function employeeDeskSkills(employee){return employeeRawSkills(employee).map(skill=>({id:skill.package_key,name:skill.name,missing:false}));}
function employeeWorkUsage(employee){return (employee?.skills||[]).map(skill=>skill.summary).filter(Boolean).join(' ');}

const _employeeDispatchContracts=new Map();
function dispatchSchemaFields(schema,group){const required=new Set(schema?.required||[]);return Object.entries(schema?.properties||{}).map(([key,field])=>({key,label:field.title||key,note:field.description||'',required:required.has(key),type:field.type==='string'?'text':field.type==='object'||field.type==='array'?'json':field.type||'text',group}));}
function employeeDispatchKey(employee,skill){return `${Number(employee.id)}:${Number(employee.active_release?.id)}:${skill.package_key}`;}
function loadEmployeeDispatchContract(employee,skill){
 const key=employeeDispatchKey(employee,skill),cached=_employeeDispatchContracts.get(key);if(cached)return cached;
 const release=employee.active_release?.snapshot_json,unit=release?.work_units?.find(item=>item.skill_key===skill.package_key),revision=release?.skill_revisions?.find(item=>item.package_key===skill.package_key),work=revision?.work||skill;
 const data=unit?{...work,input_schema:unit.work.input_schema,output_schema:unit.work.output_schema}:work;
 const state={loading:false,data,error:''};_employeeDispatchContracts.set(key,state);return state;
}
async function retryEmployeeDispatchContract(employeeId,skillKey){
 const employee=RunTeamsEmployeeDirectory.assets().find(item=>Number(item.id)===Number(employeeId)),skill=employeeRawSkills(employee).find(item=>item.package_key===skillKey);if(!employee||!skill)return;
 _employeeDispatchContracts.delete(employeeDispatchKey(employee,skill));const state=loadEmployeeDispatchContract(employee,skill);render();return state?.pending;
}
function employeeWorkContract(employee,skill){const source=skill||employeeRawSkills(employee)[0];if(!source)return {summary:'',usage:'',input:[],output:[],intake:[],results:[],actions:[],acceptance:[],packages:[],loading:false,error:''};const state=loadEmployeeDispatchContract(employee,source),data=state?.data;return {summary:source.summary||'',usage:'',input:data?dispatchSchemaFields(data.input_schema,'parameters'):[],output:data?dispatchSchemaFields(data.output_schema,'output'):[],intake:data?.assets||[],results:data?.deliverables||[],actions:[],acceptance:data?.acceptance_labels||[],packages:[],loading:!!state?.loading,error:state?.error||'',unpublished:!employee.active_release};}
const RESOURCE_HANDOFF_TYPES=[
  {id:"text",kind:"value",label:"文本"},
  {id:"number",kind:"value",label:"数字"},
  {id:"url",kind:"value",label:"链接"},
  {id:"boolean",kind:"value",label:"是/否"},
  {id:"date",kind:"value",label:"日期"},
  {id:"markdown",kind:"file",label:"Markdown",extensions:[".md",".markdown"]},
  {id:"word",kind:"file",label:"Word",extensions:[".doc",".docx"]},
  {id:"pdf",kind:"file",label:"PDF",extensions:[".pdf"]},
  {id:"image",kind:"file",label:"图片",extensions:[".png",".jpg",".jpeg",".gif",".webp",".svg"]},
  {id:"table",kind:"file",label:"表格",extensions:[".csv",".tsv",".xls",".xlsx"]},
  {id:"json",kind:"file",label:"JSON",extensions:[".json"]},
  {id:"txt",kind:"file",label:"TXT",extensions:[".txt",".log"]},
  {id:"folder",kind:"file",label:"文件夹"}
];
const RESOURCE_HANDOFF_BY_ID=Object.fromEntries(RESOURCE_HANDOFF_TYPES.map(item=>[item.id,item]));
const RESOURCE_HANDOFF_BY_EXT={};
RESOURCE_HANDOFF_TYPES.forEach(item=>(item.extensions||[]).forEach(ext=>{RESOURCE_HANDOFF_BY_EXT[ext]=item.id;}));
function resourceHandoffTypeLabel(type){return type==="file"?"文件":RESOURCE_HANDOFF_BY_ID[type]?.label||RESOURCE_HANDOFF_BY_ID.text.label;}
function resourceHandoffKind(type){return type==="file"?"file":RESOURCE_HANDOFF_BY_ID[type]?.kind||"";}
function resourceHandoffTypeFromName(value){
  const text=String(value||"").trim().toLowerCase();
  if(!text)return "";
  if(text==="folder"||text.endsWith("/"))return "folder";
  const match=text.match(/\.[a-z0-9]+$/);
  return match?RESOURCE_HANDOFF_BY_EXT[match[0]]||"":"";
}
function resourceHandoffTypeFromMime(value){
  const mime=String(value||"").toLowerCase();
  if(!mime)return "";
  if(mime==="inode/directory")return "folder";
  if(mime.startsWith("image/"))return "image";
  if(mime==="text/markdown"||mime==="text/x-markdown")return "markdown";
  if(mime==="application/pdf")return "pdf";
  if(mime==="application/json")return "json";
  if(mime==="text/plain")return "txt";
  if(mime==="text/csv"||mime.includes("spreadsheet")||mime.includes("excel"))return "table";
  if(mime.includes("wordprocessingml")||mime==="application/msword")return "word";
  return "";
}
function employeeWorkResourceTypeCopy(type){
  const fallback=resourceHandoffTypeLabel(type);
  const key='employeeWork.resourceType.'+(type==='file'||Object.hasOwn(RESOURCE_HANDOFF_BY_ID,type)?type:'text');
  return `<span${RunTeamsLocale.messageLocale(key)?` data-app-i18n="${key}"`:''}>${esc(fallback)}</span>`;
}
function employeeWorkFileHint(value){
  const extensions=Object.keys(RESOURCE_HANDOFF_BY_EXT).map(ext=>ext.replace(".","\\.")).join("|");
  const match=String(value||"").match(new RegExp(`[A-Za-z0-9._-]+(?:${extensions})`,"i"));
  return match?match[0]:"";
}
function employeeWorkOneLine(value){return String(value||"").trim().split(/[。；\n]/)[0].replace(/[，,]+$/u,"").trim();}
function employeeWorkInputTopic(work){
  const text=`${work.summary||""} ${work.usage||""}`;
  if(/机会/.test(text))return "已筛机会";
  if(/简报|brief/i.test(text))return "产品简报";
  if(/代码|审查/.test(text))return "代码与文档";
  return "工作对象";
}
function employeeWorkResourceFromField(field){
  if(!field)return null;
  if(field.group==="acceptance"||field.group==="expected_output")return null;
  const blob=`${field.key||""} ${field.label||""} ${field.note||""}`;
  const file=employeeWorkFileHint(blob);
  const fromName=resourceHandoffTypeFromName(file||field.key||field.label||"");
  if(field.group==="deliverable")return {type:fromName||"markdown",name:file||field.label};
  if(field.type==="files"||field.group==="inputs"){
    if(/文件夹|目录|folder/.test(blob)&&!fromName)return {type:"folder",name:file||field.label||"文件夹"};
    const type=fromName||(file?"markdown":"");
    if(!type)return null;
    return {type,name:file||""};
  }
  if(field.type==="number")return {type:"number",name:field.label||""};
  if(field.type==="checkbox")return {type:"boolean",name:field.label||""};
  if(field.type==="date")return {type:"date",name:field.label||""};
  if(["select","list","object","textarea"].includes(String(field.type||"")))return null;
  if(/^(url|uri|link)$/i.test(field.key||"")||/(^|[^A-Za-z])url([^A-Za-z]|$)|链接/i.test(`${field.key||""} ${field.label||""}`))return {type:"url",name:field.label||""};
  if(field.group==="objective"||field.group==="context")return {type:"text",name:field.label||""};
  return fromName?{type:fromName,name:file||field.label||""}:null;
}

function employeeWorkListResources(work,side,options={}){
  const declared=side==="input"?(work.intake||[]):(work.output.filter(field=>field.group==="deliverable"&&field.handoffType).map(field=>({type:field.handoffType,name:employeeWorkFileHint(`${field.note||""} ${field.key||""}`)||field.label||"",required:field.required!==false})).concat(work.results||[]));
  if(declared.length){
    const seen=new Set();
    const items=declared.filter(item=>{const key=`${item.type}:${item.name||""}`;if(seen.has(key))return false;seen.add(key);return true;});
    return options.all?items:items.slice(0,3);
  }
  const fields=side==="input"?work.input:work.output;
  let items=fields.map(employeeWorkResourceFromField).filter(item=>item&&item.type);
  const files=items.filter(item=>resourceHandoffKind(item.type)==="file");
  if(files.length)items=files;
  else if(side==="input")items=[{type:"text",name:"工作对象"}];
  else items=items.filter(item=>resourceHandoffKind(item.type)==="file");
  const seen=new Set();
  items=items.filter(item=>{const key=`${item.type}:${item.name||""}`;if(seen.has(key))return false;seen.add(key);return true;});
  if(!items.length){
    const doc=work.output.find(field=>field.group==="deliverable");
    items=side==="input"?[{type:"text",name:"工作对象"}]:doc?[{type:resourceHandoffTypeFromName(doc.note||doc.key)||"markdown",name:employeeWorkFileHint(`${doc.note||""} ${doc.key||""}`)||doc.label||"成果"}]:[{type:"text",name:"在对话里直接回复"}];
  }
  return options.all?items:items.slice(0,3);
}
function employeeWorkSkillEntry(employee,skill){const work=employeeWorkContract(employee,skill);return {id:skill.package_key,skill_key:skill.package_key,revision_id:skill.revision_id,name:skill.name,summary:skill.summary,input:work.loading?[]:employeeWorkListResources(work,'input'),output:work.loading?[]:employeeWorkListResources(work,'output'),missing:false,work};}
function employeeWorkSkills(employee){return employeeRawSkills(employee).map(skill=>employeeWorkSkillEntry(employee,skill));}
