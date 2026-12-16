/* Conversation windows: employee context, live replies, sessions, saved drafts and sending. */
// Work-level guidance has no owner, task state, execution action or access grant.
function workExampleItems(works,{includeDuplicates=false}={}){
  const examples=[];
  const choices=works.filter(work=>work.show_in_overview!==false).map(work=>({
    work,items:(work.examples||[]).filter(item=>item?.title&&item?.prompt),
  }));
  for(let n=0;n<6;n++)for(const {work,items} of choices){
    const example=items[n];if(!example||(!includeDuplicates&&examples.some(item=>item.prompt===example.prompt)))continue;
    const requirements=(example.materials??work.assets??[]).map(item=>({
      name:item.name,label:item.label||item.name,labels:item.labels,type:item.type||'folder',
      required:item.required!==false,hint:item.selection_hint||''
    }));
    examples.push({...example,work:work.name,skill_key:work.package_key||work.key,requirements});
  }
  return examples;
}
function workExamplePreview(prompt){
  const text=String(prompt||'').replace(/\s+/g,' ').trim(),first=text.match(/^.*?[。！？]|^.*?[.!?](?=\s|$)/);
  const preview=first?first[0].trim():text;
  return preview.length>48?preview.slice(0,48)+'…':preview;
}
function clearConversationExampleMaterials(){
  const panel=S.conversationPanel;if(!panel?.example_materials)return;
  panel.example_materials=null;
  refreshConversationDraftItems('panel');
  scheduleConversationPanelDraftSave();
}
function assignConversationExampleMaterial(index,value){
  const panel=S.conversationPanel,row=conversationExampleMaterialRows(panel)[index];
  if(!row||panel.busy||panel.example_materials_picking)return;
  const ref=row.candidates.find(item=>item.grant_id===Number(value));if(!ref)return;
  panel.example_materials.bindings[row.name]=ref.grant_id;
  refreshConversationDraftItems('panel');scheduleConversationPanelDraftSave();
}
function removeConversationExampleMaterial(index){
  const panel=S.conversationPanel,row=conversationExampleMaterialRows(panel)[index];
  if(!row?.selected||panel.busy||panel.example_materials_picking)return;
  delete panel.example_materials.bindings[row.name];
  setConversationAttachments('panel',panel.attachments.filter(item=>item!==row.selected));
  refreshConversationDraftItems('panel');
}
async function pickConversationExampleMaterial(index){
  const panel=S.conversationPanel,example=panel?.example_materials,row=conversationExampleMaterialRows(panel)[index];if(!row||panel.busy||panel.example_materials_picking)return;
  const library=S.localLibrary;
  const current=()=>S.conversationPanel===panel&&!panel.busy&&panel.example_materials===example&&S.localLibrary===library;
  panel.example_materials_picking=true;
  try{
    if(!S.appInfo)await accountSettingsReadAppInfo();
    if(!current())return;
    if(!S.appInfo?.native_attachment_picker)return toast('请在这台电脑上的 RunTeams 桌面端选择资料。','info','employeeMaterial.desktopOnly');
    const out=await api('/api/local-references/pick','POST',{kind:row.type});
    if(!current())return;
    if(out.error)throw Error(out.error);
    if(!(out.references||[]).length&&!(out.pending||[]).length)return;
    const selected=await prepareConversationLocalReferences('panel',out,panel,current,{selectOnly:true});
    if(!current()||!selected)return;
    const result=selected.find(ref=>ref.local_kind===row.type);
    if(!result)return toast(`请选择${row.type==='folder'?'文件夹':'文件'}。`,'err',row.type==='folder'?'employeeMaterial.wrongFolder':'employeeMaterial.wrongFile');
    const rows=conversationExampleMaterialRows(panel);
    if(rows.some(other=>other.index!==index&&other.selected?.grant_id===result.grant_id)){
      return toast('这份材料已选过，请选择另一份。','info','employeeMaterial.alreadyUsed');
    }
    const next=(panel.attachments||[]).filter(item=>item!==row.selected);
    if(!next.some(item=>item.grant_id===result.grant_id))next.push({...result,localId:'ref-'+result.grant_id});
    if(next.filter(item=>item.kind!=='folder_path').length>10)return toast('每次最多添加 10 项内容。','err','localReference.limit');
    example.bindings[row.name]=result.grant_id;
    setConversationAttachments('panel',next);
    refreshConversationDraftItems('panel');
  }catch(error){if(S.conversationPanel===panel&&panel.example_materials===example)toast(error.message||'资料未添加，请重试。','err',error.message?undefined:'employeeMaterial.pickFailed');}
  finally{panel.example_materials_picking=false;}
}
function validateConversationExampleMaterials(panel=S.conversationPanel){
  if(panel?.example_materials_picking)return false;
  const missing=conversationExampleMaterialRows(panel).filter(row=>row.required&&!row.selected);
  if(!missing.length)return true;
  const names=missing.map(row=>row.label||row.name).join('、');
  const composer=conversationInputElement('panel')?.closest?.('.ccomposer');
  const first=composer?.querySelector('.conversation-material.is-required .material-pick');
  if(first){
    panel.example_materials.showMissing=true;
    refreshConversationDraftItems('panel');
    composer.querySelector('.conversation-material.is-missing .material-pick')?.focus();
  }else toast(`请先选择${names}。`,'err','employeeMaterial.missing',{names});
  return false;
}

async function ensureConversationEmployeeGuidance(force=false){
 const panel=S.conversationPanel;if(!panel?.id||panel.kind!=='general'||!RunTeamsEmployeeDirectory.employeePanel(panel)||((panel.employee_binding||panel.guidanceError)&&!force)||panel.guidanceReading)return;
 panel.guidanceReading=true;panel.guidanceError='';
 try{const result=await api('/api/chat/'+panel.id,undefined,undefined,{readCurrent:true});if(S.conversationPanel!==panel)return;if(result.error||result.employee_error)throw Error(result.error||result.employee_error);if(!result.employee_binding)throw Error('员工信息无法读取。');panel.employee_binding=result.employee_binding;}
 catch(error){if(S.conversationPanel===panel)panel.guidanceError=error.message;}
 finally{panel.guidanceReading=false;if(S.conversationPanel===panel)render();}
}
function reconcileConversationWorkState(panel=S.conversationPanel){
  if(!panel||panel.kind!=='general')return;
  const reference=RunTeamsEmployeeDirectory.panelReference(panel);
  panel.work=(panel.work||[]).map(card=>{
    const workflow=(S.coreWorkflows||[]).find(row=>Number(row.id)===Number(card.workflow_id)&&Number(row.task_id)===Number(card.task_id));
    const owner=workflow?.employee_reference||workflow?.snapshot_json?.employee_reference;
    if(!workflow||reference&&owner&&RunTeamsEmployeeDirectory.referenceKey(reference)!==RunTeamsEmployeeDirectory.referenceKey(owner)||String(workflow.updated_at||'')<String(card.updated_at||''))return card;
    return {...card,state:workflow.state,updated_at:workflow.updated_at,
      ...(['completed','canceled'].includes(workflow.state)?{detail:'',recovery:'',human_request:null}:{})};
  });
}
let _conversationWorkSyncBusy=new Set();
async function syncConversationWork(force=false){
  const panel=S.conversationPanel,employee=RunTeamsEmployeeDirectory.forPanel(panel),employeeKey=employee?.key||'';
  if(!panel||panel.loading||panel.error||panel.kind!=='general'||!panel.id||document.hidden&&!force||_conversationWorkSyncBusy.has(panel))return;
  if(panel.storage_scope==='device'&&panel.work_storage_scope!=='device'&&!employeeKey&&!(panel.work||[]).length&&!(panel.messages||[]).some(message=>(message.runCards||[]).length||(message.applied||[]).length))return;
  const chatId=panel.id,actor=RunTeamsHost.session.actor(S),epoch=RunTeamsHost.session.epoch(S);
  const current=()=>panel.id===chatId&&S.conversationPanel===panel&&actor===RunTeamsHost.session.actor(S)&&epoch===(RunTeamsHost.session.epoch(S))&&employeeKey===(RunTeamsEmployeeDirectory.forPanel(panel)?.key||'');
  _conversationWorkSyncBusy.add(panel);
  try{
    const endpoint=panel.storage_scope==='device'||panel.work_storage_scope==='device'?`/api/device/work/chats/${chatId}`:`/api/chat/${chatId}/work`;
    const result=await api(endpoint);if(result.error)throw new Error(result.error);if(!current())return;
    const reportsChanged=typeof result.work_report_signature==='string'&&result.work_report_signature!==panel.workReportSignature&&(result.work_report_signature!=='none'||panel.workReportSignature!==undefined);
    if(typeof result.work_report_signature==='string')panel.workReportSignature=result.work_report_signature;
    const stateChanged=JSON.stringify((panel.work||[]).map(c=>[c.workflow_id,c.state]))!==JSON.stringify((result.work||[]).map(c=>[c.workflow_id,c.state]));
    const changed=JSON.stringify(panel.work||[])!==JSON.stringify(result.work||[])||!!panel.workError;
    const selectedId=S.sel?.type==='core-workflow'?Number(S.sel.id):S.sel?.type==='core-employee-run'?Number(S.sel.workflowId):0;
    const selectedCard=(result.work||[]).find(card=>Number(card.workflow_id)===selectedId);
    let detail=null;
    if(panel.work_storage_scope==='device'&&selectedCard&&(changed||selectedCard.state==='running')){
      detail=await api(`/api/device/work/workflows/${selectedId}`);if(detail.error)throw new Error(detail.error);if(!current())return;
    }
    for(const card of result.work||[]){const existing=(S.coreWorkflows||[]).find(w=>Number(w.id)===Number(card.workflow_id));if(existing){
      const previous=(panel.work||[]).find(row=>Number(row.workflow_id)===Number(card.workflow_id));
      if(panel.work_storage_scope==='device'&&JSON.stringify(previous)!==JSON.stringify(card))existing.summary_only=true;
      existing.state=card.state;existing.updated_at=card.updated_at;
    }}
    panel.work=result.work||[];panel.workError='';if(detail)replaceCoreWorkflowLocal(detail);
    if((changed||detail)&&S.conversationPanel===panel){
      const scroll=document.getElementById('conversation_scroll'),follow=conversationScrollNearBottom(scroll),top=scroll?.scrollTop||0;
      render();const next=document.getElementById('conversation_scroll');if(next){if(follow)next.scrollTop=next.scrollHeight;else next.scrollTop=top;syncConversationScrollState(next);}
      // Keep an already open result drawer in sync with the same actual work.
      if(S.sel?.type==='core-results'&&stateChanged)refreshContextResults();
    }
    if(reportsChanged&&current()){
      if(globalThis.RunTeamsAssetOverview?.employee())void RunTeamsAssetOverview.load();
      else void globalThis.RunTeamsWorkRecords?.refreshForPanel?.(panel);
    }
  }catch(error){if(current()&&!panel.workError){panel.workError='进展暂未更新';if(S.conversationPanel===panel)render();}}
  finally{_conversationWorkSyncBusy.delete(panel);}
}

function activateCreatedChat(){if(S.chatId==="new"||S.chatId==null)return;if(!S.chats.some(ch=>String(ch.id)===String(S.chatId)))S.chats.unshift({id:S.chatId,title:"新对话",title_source:"pending",kind:"general"});if(new URL(RunTeamsRoutes.unmount(location.href),location.origin).pathname==="/chats/new")setAppUrl(routeWithRailState(`/chat/${encodeURIComponent(S.chatId)}`,S.chatId),true);render();requestAnimationFrame(scrollChat);}
function newAgentTrace(){return {steps:[],activity:[],reasoning:"",plan:"",current:"",startedAt:Date.now(),complete:false};}
function restoredAgentTrace(metadata){
  const saved=metadata&&metadata.trace;if(!saved||!Array.isArray(saved.events)||!saved.events.length)return null;const holder={text:"",trace:newAgentTrace()};for(const item of saved.events){if(item&&item.type==="agent_event")applyAgentStreamEvent(holder,item.event);}holder.trace.complete=saved.complete!==false;holder.trace.cancelled=!!saved.cancelled;holder.trace.failed=!!saved.failed;if(typeof saved.duration_sec==='number'&&Number.isFinite(saved.duration_sec))holder.trace.durationSec=saved.duration_sec;holder.trace.truncated=!!saved.truncated;holder.trace.startedAt=null;holder.trace.finishedAt=null;return holder.trace;
}
function applyAgentStreamEvent(message,event){
  if(!message||!event)return;const trace=message.trace||(message.trace=newAgentTrace());
  if(conversationApplyInteractionEvent(message,event))return;
  if(event.kind==='employee_mcp_approval'){void RunTeamsWorkAuthorization.notify(event.chat_id);return;}
  if(event.kind==="reply_delta"){message.text+=(event.delta||"");setAgentTraceCurrent(trace,"正在生成回复");return;}
  if(event.kind==="work_delta"){const id=String(event.id||`work-${(trace.activity||[]).length}`);trace.activity=trace.activity||[];let item=trace.activity.find(entry=>entry.type==="text"&&entry.id===id);if(!item){item={type:"text",id,text:""};trace.activity.push(item);}item.text=item.text+(event.delta||"");setAgentTraceCurrent(trace,"正在继续处理","conversationDetail.continuing");return;}
  if(event.kind==="reasoning_delta"){trace.reasoning=(trace.reasoning+(event.delta||"")).slice(-4000);setAgentTraceCurrent(trace,"正在思考");return;}
  if(event.kind==="plan_delta"){trace.plan=(trace.plan+(event.delta||"")).slice(-4000);setAgentTraceCurrent(trace,"正在规划");return;}
  if(event.kind==="step"){
    if(!agentWorkStepVisible({label:event.label||"",stepKind:event.step_kind||""}))return;
    const id=String(event.id||`step-${trace.steps.length}`);let step=trace.steps.find(item=>item.id===id);
    if(!step){step={id,label:event.label||"执行步骤",stepKind:event.step_kind||"",meta:event.meta||{},status:event.status||"running",detail:event.detail||"",output:event.output||""};trace.steps.push(step);trace.activity=trace.activity||[];trace.activity.push({type:"step",id});}else Object.assign(step,{label:event.label||step.label,stepKind:event.step_kind||step.stepKind||"",meta:event.meta||step.meta||{},status:event.status||step.status,detail:event.detail||step.detail,output:event.output||step.output});
    const runningStep=step.status==="running"?step:trace.steps.find(item=>item.status==="running");
    if(runningStep)setAgentTraceCurrent(trace,runningStep.label);
    else setAgentTraceCurrent(trace,"正在继续处理","conversationDetail.continuing");return;
  }
  if(event.kind==="step_output"){const id=String(event.id||"");let step=trace.steps.find(item=>item.id===id);if(!step){step={id:id||`step-${trace.steps.length}`,label:"运行命令",status:"running",detail:"",output:""};trace.steps.push(step);}step.output=(step.output+(event.delta||"")).slice(-6000);setAgentTraceCurrent(trace,step.label);}
}
const _liveAgentRenderPending=new Set();
async function changeChatSession(cid,action,body,apply,copy){
  const token=workspaceAccountCacheToken(),generation=_workspaceBusinessGeneration;
  const current=()=>token===workspaceAccountCacheToken()&&generation===_workspaceBusinessGeneration;
  let result,rejected=false;
  try{result=await api("/api/chat/"+cid+"/"+action,"POST",body);}
  catch(error){rejected=[400,403,404,409,422].includes(error.status);}
  if(!current())return;
  if(result?.ok!==true){
    const [text,key]=copy[rejected?'failed':'unknown'];toast(text,"err","conversationDetail."+key);return;
  }
  await apply();
  if(!current())return;
  render();
  try{
    const directory=await conversationChatDirectory(cid);
    if(!Array.isArray(directory?.chats)||directory.error)throw Error("Conversation directory unavailable");
    if(!current())return;
    S.chats=directory.chats;render();const [text,key]=copy.done;toast(text,"ok","conversationDetail."+key);
  }catch{
    if(!current())return;
    const [text,key]=copy.stale;toast(text,"info","conversationDetail."+key);
  }
}
function renameChatSession(cid){
  const ch=S.chats.find(c=>c.id===cid);
  inputModal({title:"重命名对话",titleKey:"conversationDetail.renameTitle",closeLabelKey:"conversationDetail.close",variant:"rename",label:"名称",labelKey:"conversationDetail.name",v1:ch?ch.title:"",ok:"保存",okKey:"conversationDetail.save",cancelKey:"trash.cancel"}, nm=>{
    return changeChatSession(cid,"rename",{title:nm},()=>{
      S.chats=S.chats.map(chat=>Number(chat.id)===Number(cid)?{...chat,title:nm}:chat);
    },{
      failed:["无法重命名对话。请检查名称后重试。","renameFailed"],
      unknown:["暂时无法确认名称是否已保存。请刷新对话列表。","renameUnknown"],
      done:["已重命名对话","renamed"],
      stale:["已保存名称。对话列表暂未更新。","renameListStale"],
    });
  });
}
function deleteChatSession(cid){
  const local=deviceChatKnown(cid);
  confirmModal("删除这段对话？",local?"本机消息和附件将被删除。已有备份会保留。":"所有消息都将永久删除。",()=>{
    return changeChatSession(cid,"delete",undefined,async()=>{
      S.chats=S.chats.filter(chat=>Number(chat.id)!==Number(cid));
      RunTeamsEmployeeDirectory.forgetConversation(cid);
      S.railPinnedChats=S.railPinnedChats.filter(id=>Number(id)!==Number(cid));saveRailPinnedChats();
      if(S.chatId===cid){S.chatId=null;S.chatMsgs=[];S.chatCfg=defaultChatConfig();}
      if(S.conversationPanel?.id===cid)await dismissConversationPanel({render:false,forget:true});
    },{
      failed:["无法删除对话。请重试。","deleteFailed"],
      unknown:["暂时无法确认对话是否已删除。请刷新对话列表。","deleteUnknown"],
      done:["已删除对话","deleted"],
      stale:["已删除对话。对话列表暂未更新。","deleteListStale"],
    });
  },true,{titleKey:"conversationDetail.deleteTitle",messageKey:local?"conversationDetail.deleteLocal":"conversationDetail.deleteAll",action:"删除对话",actionKey:"conversationDetail.delete",cancelKey:"trash.cancel",closeKey:"conversationDetail.close"});
}

// ---- 统一侧栏对话：团队编排与员工/任务/能力设计只切换会话策略，共用状态、UI、发送和恢复 ----
const CONVERSATION_CONTEXT_TYPES=new Set(["general","pipeline","worker","standard","card"]);
function normalizedConversationContext(session={}){
  const context={...(session.context||{})},kind=session.kind||"general",scopePipelineId=session.scope_pipeline_id||context.pipeline_id||null;
  let type=CONVERSATION_CONTEXT_TYPES.has(context.context_type)?context.context_type:"";
  if(!type){
    if(kind==="employee_design")type="worker";
    else if(context.intent==="pipeline-create"||scopePipelineId!=null&&scopePipelineId!=="")type="pipeline";
    else type="general";
  }
  let intent=String(context.intent||"").trim();
  if(intent==="pipeline-create")intent="create";
  if(!intent){
    if(type==="pipeline")intent=scopePipelineId!=null&&scopePipelineId!==""?"manage":"create";
    else if(type==="worker")intent=context.mode_title&&/修复/.test(context.mode_title)?"repair":context.target_employee_id?"edit":"create";
    else if(type==="standard")intent=context.skill_key?"edit":"create";
    else if(type==="card")intent="edit";
    else intent="general";
  }
  return {...context,context_type:type,intent};
}
const CONVERSATION_DEBUG_PREVIEWS=[
{key:"message-gallery",label:"查看消息状态",group:"消息",type:"general",intent:"general",icon:"sliders",gallery:true},
  {key:"general",label:"通用对话",group:"通用",type:"general",intent:"general",icon:"chat"},
  {key:"worker-create",label:"创建员工",group:"员工",type:"worker",intent:"create",icon:"user"},
  {key:"worker-edit",label:"调整员工",group:"员工",type:"worker",intent:"edit",icon:"edit"},
  {key:"worker-repair",label:"修复员工",group:"员工",type:"worker",intent:"repair",icon:"shield"},
  {key:"pipeline-create",label:"创建团队",group:"团队",type:"pipeline",intent:"create",icon:"flow"},
  {key:"pipeline-manage",label:"调整团队",group:"团队",type:"pipeline",intent:"manage",icon:"flow"},
  {key:"card-edit",label:"调整任务",group:"任务",type:"card",intent:"edit",icon:"doc"},
  {key:"card-repair",label:"继续任务",group:"任务",type:"card",intent:"repair",icon:"shield"},
];
function setConversationDebugType(value){S.conversationDebugType=String(value||"");closePop();render();}
function newRailConversationPanel(purpose=''){const settled=S.modelCatalogReady&&!S._modelCatalogPendingIds?.size&&(S.settingsPreferencesState==='ready'||!!S.localLibrary),cfg=settled?defaultChatConfig(null,"rail"):{channel_id:null,model:'',reasoning_effort:'',scope_pipeline_id:null,extensions_enabled:false},context={context_type:"general",intent:"general",ambient_disabled:true,...(purpose==='create-employee'?{purpose}:{})};return conversationPanelFromSession({...cfg,kind:"general",title:"新对话",context,messages:[]},{newDraftKey:Date.now()});}

async function restoreWorkspaceForRailChat(options={}){const standalone=["chat","chat-new"].includes(parseAppRoute().kind);if(!options.forceWorkspace&&S.chatId==null&&!standalone)return true;clearConversationAttachments("chat");clearConversationCapabilities("chat");S.chatId=null;S.chatMode="";S.chatMsgs=[];S.chatDraft="";resetDetailWorkspace();S.surface="team";const chat=S.conversationPanel?.id??"new";setAppUrl(routeWithRailState("/chat/new",chat),options.replace!==false);render();return true;}

function newEmployeeConversation(){return newRailChat({context:{context_type:"general",intent:"general",ambient_disabled:true,purpose:"create-employee"}});}
async function newRailChat(options={}){
  if(S.conversationPanel?.loading)++_conversationPanelLoadSequence;
  captureConversationPanelDraft();rememberConversationPanel();closePop();
  const genericNew=!options.context||options.context.context_type==="general";

  if(requestDetailWorkspaceLeave(()=>newRailChat(options)))return;
  if(genericNew&&S.surface==='source-pipeline'){workspaceCaptureCurrent({beforeRoute:true});S.surface='team';}
  if(genericNew&&S.surface==='docs'){
    const reader=S.docReader;if(!await flushDocument()||S.docReader!==reader)return;
    workspaceCaptureCurrent({beforeRoute:true});teardownDocumentReader();S.surface='team';
  }
  resetDetailWorkspace();
  const panel=newRailConversationPanel();

  panel.input=String(options.draft||"");panel.context=normalizedConversationContext({...panel,context:{...(panel.context||{}),...(options.context||{})}});S.conversationPanel=panel;if(options.restoreDraft)restoreConversationPanelDraft(panel);hostConversationInRail(panel);
  const newRoute=conversationNewRoute(panel.context.purpose);
  setAppUrl(genericNew?newRoute:routeWithRailState(location.pathname+location.search,"new"),!!options.replace);
  const alreadyAssistant=activeRailMode()==="assistant",workspacePromise=genericNew?Promise.resolve(true):restoreWorkspaceForRailChat(options);
  if(genericNew){S.railMode="assistant";S._pendingRailMode="";}
  render();
  if(alreadyAssistant){if(options.focus!==false)setTimeout(()=>document.getElementById("conversation_box")?.focus(),30);}
  else requestAnimationFrame(()=>genericNew?(S.railMode="assistant",render()):setRailMode("assistant"));
  // Bot 对话不需要等待工作区快照恢复；后台恢复完成后再同步状态，避免首屏一直停在骨架。
  await workspacePromise;if(genericNew){setAppUrl(newRoute,true);return;}syncRailRoute("new",true);
}
function rememberConversationPanel(panel=S.conversationPanel){if(!panel||S.workspaceStartup?.existing&&S.workspaceStartup.panel===panel)return;if(panel.id!=null)S.conversationPanelsByChat[String(panel.id)]=panel;if(S.conversationPanel===panel)S.conversationPanelsByWorkspace[conversationPanelWorkspaceKey(panel)]=panel;}
function replaceConversationWindowKey(panel,sourceKey,key,route,expectedGeneration){
  if(expectedGeneration!==_workspaceBusinessGeneration||sourceKey===key)return false;
  const snapshot=_workspaceStateByKey.get(sourceKey),active=S.conversationPanel===panel&&S.activeWorkspaceKey===sourceKey;
  // A different blank conversation may have been opened while creation waited.
  if(!active&&snapshot?.conversationPanel!==panel)return false;
  S.workspaceWindows=(S.workspaceWindows||[]).map(item=>item.key===sourceKey?{...item,key,route}:item).filter((item,index,rows)=>rows.findIndex(row=>row.key===item.key)===index);
  if(snapshot){snapshot.route=route;_workspaceStateByKey.set(key,snapshot);_workspaceStateByKey.delete(sourceKey);}
  if(_workspaceOverlayByKey.has(sourceKey)){_workspaceOverlayByKey.set(key,_workspaceOverlayByKey.get(sourceKey));_workspaceOverlayByKey.delete(sourceKey);}
  if(active){S.activeWorkspaceKey=key;setAppUrl(route,true);}
  synchronizeWorkspaceWindowIdentities();saveWorkspaceWindows();return true;
}
function cachedConversationPanel(id){return id==null?null:S.conversationPanelsByChat[String(id)]||null;}
function forgetConversationPanel(panel=S.conversationPanel){if(!panel)return;clearConversationPanelDraft(panel);if(panel.id!=null&&S.conversationPanelsByChat[String(panel.id)]===panel)delete S.conversationPanelsByChat[String(panel.id)];Object.keys(S.conversationPanelsByWorkspace).forEach(key=>{if(S.conversationPanelsByWorkspace[key]===panel||panel.id!=null&&String(S.conversationPanelsByWorkspace[key]?.id)===String(panel.id))delete S.conversationPanelsByWorkspace[key];});}
function railConversationIsVisible(panel=S.conversationPanel){return !!(panel&&conversationPanelIsVisibleHere(panel));}
function serializableConversationDraftValue(value,fallback){try{return JSON.parse(JSON.stringify(value));}catch(e){return fallback;}}
function serializableConversationDraftAttachment(item){if(!item||item.file||(!item.pickToken&&!item.reuseId&&item.kind!=="local_asset"&&item.kind!=="folder_path"))return null;return serializableConversationDraftValue(item,null);}
function conversationLocalTurnSnapshot(recovery){
  const generation=S.localLibrary?.generation;
  if(!generation||recovery?.generation!==generation||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(recovery.operationId))return null;
  const pending=recovery.draft;
  let draft=null;
  if(pending){
    const attachments=[];
    let missingAttachments=pending.missingAttachments===true;
    for(const item of Array.isArray(pending.attachments)?pending.attachments:[]){
      const saved=serializableConversationDraftAttachment(item);
      if(saved){delete saved.preview;attachments.push(saved);}
      else if(item)missingAttachments=true;
    }
    draft={input:String(pending.input||""),attachments,missingAttachments,
      capabilities:serializableConversationDraftValue(pending.capabilities||[],[]),
      example_materials:serializableConversationDraftValue(pending.example_materials,null),
      editRewind:serializableConversationDraftValue(pending.editRewind,null)};
  }
  return {operationId:recovery.operationId,generation,accepted:recovery.accepted===true,draft,
    queuedId:typeof recovery.queuedId==="string"?recovery.queuedId:null};
}
function saveConversationPanelDrafts(){
  const entries=Object.entries(S.conversationPanelDrafts||{}).sort((a,b)=>Number(b[1]?.saved_at||0)-Number(a[1]?.saved_at||0)).slice(0,30);
  S.conversationPanelDrafts=Object.fromEntries(entries);
  const raw=JSON.stringify(S.conversationPanelDrafts);
  try{workspaceBusinessStorage.setItem(CONVERSATION_DRAFTS_KEY,raw);}catch(error){}
  RunTeamsHost.workspace.saveDrafts(raw);
}
let _conversationPanelDraftSaveTimer=null;
function scheduleConversationPanelDraftSave(){clearTimeout(_conversationPanelDraftSaveTimer);_conversationPanelDraftSaveTimer=setTimeout(()=>captureConversationPanelDraft(),180);}
function captureConversationPanelDraft(options={}){
  const panel=options.panel||S.conversationPanel;
  if(!panel||panel.loading||panel.error||S.workspaceStartup?.pending&&!S.workspaceStartup.contentReady&&!S.workspaceStartup.navigationDetached||S.workspaceStartup?.existing&&S.workspaceStartup.panel===panel)return;
  const key=conversationPanelDraftKey(panel),box=document.getElementById("conversation_box");
  if(box&&box.dataset?.composing!=='true'&&!options.fromState&&panel===S.conversationPanel)panel.input=conversationInputValue(box);
  const input=panel.input||"",attachments=(panel.attachments||[]).map(serializableConversationDraftAttachment).filter(Boolean),
    capabilities=serializableConversationDraftValue(panel.capabilities||[],[]),queue=conversationQueueSnapshot(panel),
    localTurnRecovery=conversationLocalTurnSnapshot(panel.localTurnRecovery);
  const editId=panel.id!=null&&!panel.busy&&!panel.localTurnRecovery?panel.editRewind?.messageId:null;
  if(!input.trim()&&!attachments.length&&!capabilities.length&&!queue&&!localTurnRecovery&&!editId)delete S.conversationPanelDrafts[key];
  else{
    const draft={input,attachments,capabilities,queue,localTurnRecovery,example_materials:serializableConversationDraftValue(panel.example_materials,null)};
    if(editId)draft.editRewind={messageId:editId};
    const previous=S.conversationPanelDrafts[key],{saved_at,...content}=previous||{};
    if(JSON.stringify(content)!==JSON.stringify(draft))S.conversationPanelDrafts[key]={...draft,saved_at:Date.now()};
  }
  const replaced=options.replacedDraft;
  if(replaced?.snapshot&&replaced.key!==key&&S.conversationPanelDrafts[replaced.key]===replaced.snapshot)delete S.conversationPanelDrafts[replaced.key];
  saveConversationPanelDrafts();
}
function clearConversationPanelDraft(panel=S.conversationPanel,key=conversationPanelDraftKey(panel)){if(!key)return;delete S.conversationPanelDrafts[key];saveConversationPanelDrafts();}
function restoreConversationPanelDraft(panel=S.conversationPanel){
  if(!panel)return false;
  const saved=S.conversationPanelDrafts[conversationPanelDraftKey(panel)];
  if(!saved)return false;
  conversationQueueRestore(panel,saved.queue);
  if(panel.id!=null&&saved.localTurnRecovery&&!panel.localTurnRecovery){
    const recovery=conversationLocalTurnSnapshot(saved.localTurnRecovery);
    if(recovery)panel.localTurnRecovery=recovery;
  }
  const editId=saved.editRewind?.messageId;
  if(panel.id!=null&&!panel.busy&&!panel.localTurnRecovery&&Number.isSafeInteger(editId)&&editId>0){
    panel.editRewind={messageId:editId};
    const index=panel.messages.findIndex(message=>message.id===editId&&message.role==="user");
    if(index>=0)panel.messages=panel.messages.slice(0,index);
    else if(panel.historyPage?.has_more&&panel.messages[0]?.id>editId)panel.messages=[];
  }
  panel.attachments=(saved.attachments||[]).slice();
  panel.input=String(saved.input||"");
  panel.capabilities=(saved.capabilities||[]).slice();
  panel.example_materials=serializableConversationDraftValue(saved.example_materials,null);
  panel.draft_restored=true;
  return !!(panel.input||panel.attachments.length||panel.capabilities.length);
}

function conversationFixedContext(panel=S.conversationPanel){
  if(!panel)return null;const context=conversationContext(panel),type=context.context_type;
  if(type==="card")return fixedContextDisplay('task','任务',context.card_title||context.label,'未命名任务','clipboard-check');
  if(type==="worker")return fixedContextDisplay('employee','员工',context.worker_name||context.label||context.node_name,'未命名员工','user-guide');
  if(type==="standard")return fixedContextDisplay('standard','规范',context.skill_name||context.label,'未命名规范','doc');
  return null;
}

function fixedContextDisplay(type,kind,name,fallback,icon){
  return {kind,label:name||fallback,icon,
    tooltipKey:'conversationContext.'+(name?type:'untitled'+type[0].toUpperCase()+type.slice(1)),
    tooltipVars:name?{name}:{}};
}
function conversationAmbientContext(panel=S.conversationPanel){
  if(!panel||conversationFixedContext(panel)||(conversationContext(panel).ambient_disabled))return null;
  const page=currentPageContext();if(!page||!page.surface||page.surface==="chat")return null;
  const types={pipeline:["团队","flow"],workflow:["任务","clipboard-check"],worker:["员工","user-guide"],activity:["动态","history"],settings:["设置","settings"],team:["团队","users"],automations:["自动化","clock"],extensions:["可执行技能","plug"],"design-system":["设计系统","sliders"]},meta=types[page.surface]||["页面","panel-right-open"];
  return {kind:meta[0],label:page.label||meta[0],icon:meta[1],page};
}
function conversationViewContext(panel=S.conversationPanel){
  const ambient=conversationAmbientContext(panel);return ambient?ambient.page:{};
}
async function restoreConversationAmbientContext(){const panel=S.conversationPanel;if(!panel||panel.busy||panel.runtimeSaving||panel.runtimeUnconfirmed)return;panel.context={...conversationContext(panel),ambient_disabled:false};render();await persistConversationPanelConfig();}

function conversationEmployeeSessionControl(panel=S.conversationPanel){
 if(!panel||panel.loading||panel.error||panel.debug_preview)return '';
 const pipeline=panel.context?.source_pipeline_workspace&&S.surface==='source-pipeline';
 if(!pipeline&&!RunTeamsEmployeeDirectory.employeePanel(panel))return '';
 const action=pipeline?'RunTeamsSourcePipelines.sessionMenu(event)':'conversationSessionMenu(event)';
 return `<button data-menu-trigger="quiet" type="button" class="conversation-header-action conversation-employee-session conversation-session-switcher" title="历史对话" aria-label="历史对话" data-app-i18n-title="employeeChat.history" data-app-i18n-aria-label="employeeChat.history" aria-haspopup="menu" aria-expanded="false" onclick="${action}">${ICON('message-circle-more')}${pipeline?'<span class="pipeline-session-unread" id="pipeline_session_unread" hidden><span class="sr-only" data-app-i18n="conversationDetail.activityUnread">有未读回复</span></span>':''}</button>`;
}

function openConversationSessionMenu(anchor,{rows,selectedId,titleFor,select,isCurrent,create,creating=false}){
 const action=create?{label:'新对话',labelKey:'employeeChat.newChat',icon:'message-circle-plus',disabled:creating,fn:()=>{if(isCurrent())create();}}:undefined;
 const items=[{head:true,label:'历史对话',labelKey:'employeeChat.historyHeading',action}];
 for(const row of rows.slice(0,20)){
  const title=titleFor(row),selected=String(row.id)===String(selectedId);
  items.push({label:title||'未命名对话',labelKey:title?undefined:'globalSearch.untitledChat',selected,fn:()=>{if(isCurrent())select(row,selected);}});
 }
 if(!rows.length)items.push({empty:true,label:'还没有其他对话',labelKey:'employeeChat.noHistory'});
 const keyboardReturn=()=>isCurrent()?document.querySelector('.conversation-session-switcher'):null;
 openMenu(anchor,items,{variant:'conversationSessions',align:'left',boundary:'workspace',keyboardReturn});
}

function conversationPanelHeaderControls(panel){
 if(panel?.loading||panel?.error||!RunTeamsAssetOverview.employeeEligible(panel))return '';
 return `<div class="conversation-panel-controls">${window.RunTeamsUsageGuide?.trigger(panel)||''}${RunTeamsAssetOverview.trigger()}</div>`;
}

function conversationPanelHeader(panel=S.conversationPanel,controls=""){
  if(panel?.error&&RunTeamsStaticPages.localConversationRoute())return RunTeamsStaticPages.conversationPendingHeader({route:location.href,failed:true});
  if(panel?.loading||S.workspaceStartup?.deferChrome&&!S.workspaceStartup.chromeReady&&!S.workspaceStartup.navigationDetached&&S.workspaceStartup.panel===panel)return RunTeamsSkeletons.workspaceHeader();
  if(S.workspaceStartup?.panel===panel&&S.workspaceStartup.chromeError){
    if(RunTeamsEmployeeDirectory.employeePanel(panel))S.workspaceStartup.chromeError='';
    else return RunTeamsShell.pageHeader(RunTeamsLoadFailure.markup({variant:'local',compact:true,className:'conversation-header-read-error',title:'员工信息暂时无法读取',titleKey:'conversationContext.readFailed',error:S.workspaceStartup.chromeError,retry:'retryConversationChrome()'}),'',false);
  }
  if(!panel?.error&&!panel?.debug_preview&&conversationSessionTitle(panel)==='新对话'&&conversationHomeAvailable(panel))return controls?RunTeamsShell.pageHeader('',controls,false):'';
  const context=conversationFixedContext(panel),entry=RunTeamsEmployeeDirectory.forPanel(panel),workerId=entry?.key||'',worker=entry?.record||panel.employee_binding||null,displayWorker=worker||RunTeamsEmployeeDirectory.overviewEntry(panel)?.record||RunTeamsEmployeeDirectory.historyDisplay(panel),title=displayWorker?.name||conversationSessionTitle(panel),workerLocked=!worker||!workerAvatarEditableEntry(panel),contextIcon=context?`<span class="conversation-panel-context-icon ${context.kind==='员工'?'bot':''}" title="${esc(context.kind+' '+context.label)}" data-app-i18n-title="${context.tooltipKey}" data-app-i18n-vars="${esc(JSON.stringify(context.tooltipVars))}">${displayWorker?workerAvatarMarkup(displayWorker,{id:'conversation_worker_avatar',editor:!!workerAvatarEditableEntry(panel)}):ICON(context.icon)}</span>`:'',workerConversation=!!worker&&RunTeamsEmployeeDirectory.employeePanel(panel);
  const canRename=!!worker&&!workerLocked;
  const titleKey=displayWorker?.name?'':title==='新对话'?'shell.newChat':title==='员工'&&panel.kind==='employee_design'&&panel.context?.creator_local_source_id&&!panel.identity?.name?'conversationContext.employeeLabel':'';
  const titleAttributes=` title="${esc(title)}"${titleKey?` data-app-i18n-title="${titleKey}"${canRename?'':` data-app-i18n="${titleKey}"`}`:''}${canRename?` role="button" tabindex="0" onclick="editCoreEmployeeHeaderName(event)" onkeydown="conversationPanelNameTriggerKeydown(event)"`:""}`;
  const status=workerConversation&&(panel.messages?.length||!conversationEmployeeGuidance(panel)?.loading)?employeeDeskNowMarkup(workerId):"";
  const heading=RunTeamsShell.workspaceHeading(title,titleAttributes,conversationEmployeeSessionControl(panel)+status,canRename);
  return RunTeamsShell.pageHeader(contextIcon+heading,controls,workerConversation);
}
function currentPageContext(){
  if(S.sel?.type==="core-workflow"){const workflow=S.sel.workflow||{},task=workflow.snapshot_json?.task||{};return {surface:"workflow",label:task.title||workflow.task?.title||`任务 #${S.sel.id}`,workflow_id:Number(S.sel.id)};}
  if(S.surface==='source-pipeline'){const current=RunTeamsSourcePipelines.current();return {surface:"pipeline",label:current?.data?.pipeline?.name||"团队",source_pipeline_reference:current?.reference||null};}
  if(S.surface==="design-system")return {surface:"design-system",label:"设计系统"};
  const chat=S.chats.find(item=>String(item.id)===String(S.chatId));return {surface:"chat",label:chat&&chat.title||"对话",chat_id:Number.isFinite(Number(S.chatId))?Number(S.chatId):null};
}
let _conversationPanelLoadSequence=0;
function retryConversationPanelLoad(){const retry=S.conversationPanel&&S.conversationPanel.retry;if(!retry)return;if(retry.kind=="employee-source")return openEmployeeSourceConversation(retry.employeeId,{force:true,runtime:retry.runtime});else return loadConversationPanelSession(retry.id,{title:retry.title,refresh:true});}
async function persistConversationPanelConfig(){const panel=S.conversationPanel;if(!panel||!panel.id)return;const result=await api(`/api/chat/${panel.id}/config`,"POST",conversationPanelConfig(panel));if(result.error&&!handleAgentChannelError(result.error,{channelId:panel.channel_id,model:panel.model}))toast(result.error,"err");}
function localConversationLayout(id){
  if(!deviceChatKnown(id))return '';
  if((S.chats||[]).some(row=>String(row.id)===String(id)&&row.storage_scope==='device'&&row.last_message_id))return 'history';
  const cached=cachedConversationPanel(id);
  if(cached&&!cached.loading&&!cached.error&&cached.storage_scope==='device'){
    if(cached.messages?.length||cached.work?.length||cached.busy)return 'history';
    const context=cached.context||{};
    return context.source_pipeline_workspace?'pipeline':context.context_type==='worker'?'employee':context.purpose==='create-employee'?'create-employee':'general';
  }
  return '';
}
function readConversationSession(id,readCurrent=false){
  return api('/api/chat/'+id+'?messages_limit=30','GET',undefined,{readCurrent});
}
async function loadConversationPanelSession(id,options={}){
  const embedded=options.embedded;
  const stillHere=()=>!embedded||(embedded.stillCurrent?embedded.stillCurrent():RunTeamsSourcePipelines.current()===embedded);
  const mount=(panel,settings)=>{
    if(embedded){panel.rail_hosted=true;rememberConversationPanel(panel);}
    else{
      hostConversationInRail(panel,settings);closePop();
      if(RunTeamsEmployeeDirectory.employeePanel(panel)){
        if(!S.modelCatalogReady&&!S.workspaceStartup?.channelsPending)void conversationRefreshRuntime();
        else if(!panel.model&&S.settingsPreferencesState!=='ready'&&S.settingsPreferencesState!=='error'){
          void accountSettingsReadPreferences().then(()=>{if(S.conversationPanel===panel)render();});
        }
      }
    }
  };
  const employeeOpen=S.workspaceSwitchPending?.employeeOpen;
  if(employeeOpen)workspaceFinishSwitchPending();
  const targetPanel=String(S.conversationPanel?.id)===String(id)?S.conversationPanel:cachedConversationPanel(id);
  if((options.readCurrent&&targetPanel&&!targetPanel.busy)||typeof RunTeamsChatActivity!=='undefined'&&RunTeamsChatActivity.needsRefresh(S,id,targetPanel))options={...options,refresh:true};
  const current=S.conversationPanel;if(!options.refresh&&current&&!current.loading&&String(current.id)===String(id)){mount(current,{save:false,expand:options.expand});if(options.render!==false)render();if(options.focus!==false&&!current.busy)setTimeout(()=>document.getElementById("conversation_box")?.focus(),30);return current;}
  const sequence=++_conversationPanelLoadSequence,summary=S.chats.find(item=>String(item.id)===String(id));
  captureConversationPanelDraft();rememberConversationPanel(current);
  const changingChat=!!current&&String(current.id)!==String(id);
  if(changingChat&&!employeeOpen&&!current.loading&&S.activeWorkspaceKey==='chat:'+current.id)workspaceCaptureCurrent({beforeRoute:true});
  const targetSnapshot=_workspaceStateByKey.get('chat:'+id);
  const cached=cachedConversationPanel(id),cachedAllowed=!options.refresh&&cached&&!cached.loading;
  if(cachedAllowed){S.conversationPanel=cached;if(!cached.busy)restoreConversationPanelDraft(cached);mount(cached,{save:false,expand:options.expand});if(changingChat&&options.restoreWorkspace!==false)restoreConversationWorkspace(cached,targetSnapshot);if(options.render!==false)render();if(options.focus!==false&&!cached.busy)setTimeout(()=>document.getElementById("conversation_box")?.focus(),30);return cached;}
  if(!options.session?.id||options.session.error){
    const employeeListKey=options.employeeKey||RunTeamsEmployeeDirectory.forPanel(summary)?.key||RunTeamsEmployeeDirectory.forPanel(cached)?.key||
      RunTeamsEmployeeDirectory.entryFor(workspaceEmployeeWindowIdentity('chat:'+id)?.reference)?.key||
      (String(current?.id)===String(id)?current?.employeeListKey:undefined);
    S.conversationPanel={...conversationPanelLoadingState({id,title:options.title||(summary&&summary.title)||"正在准备",railHosted:true}),loading:true,loadingLayout:employeeOpen?.layout,employeeListKey,retry:{id,title:options.title||(summary&&summary.title)||""}};mount(S.conversationPanel,{expand:options.expand});
    if(options.render!==false)render();
  }
  const applyActivity=options.employeeHome&&!options.session&&options.render!==false
    ?RunTeamsAssetOverview.beginEmployeeActivity(RunTeamsEmployeeDirectory.entryFor(options.employeeKey),id,options.homeActivity):null;
  let session;try{session=options.session||await (options.readSession||readConversationSession)(id,options.readCurrent);}catch(error){session={error:error.status===404?"这段对话已不存在":error.message||error};}if(sequence!==_conversationPanelLoadSequence||!stillHere())return;
  if(session.error||!session.id){S.conversationPanel={...S.conversationPanel,loading:false,error:session.error||"这段对话已不存在"};rememberConversationPanel();if(options.render!==false)render();return;}
  S.conversationPanel=conversationPanelFromSession(session,{railHosted:options.railHosted!==false});restoreConversationPanelDraft();mount(S.conversationPanel,{save:false,expand:options.expand});if(changingChat&&options.restoreWorkspace!==false)restoreConversationWorkspace(S.conversationPanel,targetSnapshot);
  if(options.render!==false)render();applyActivity?.();if(options.focus!==false)setTimeout(()=>document.getElementById("conversation_box")?.focus(),30);return S.conversationPanel;
}

function restoreConversationWorkspace(panel,snapshot=_workspaceStateByKey.get('chat:'+panel.id)){
 if(S.conversationPanel!==panel||panel.id==null)return;
 if(!snapshot||String(snapshot.conversationPanel?.id)!==String(panel.id))return;
 const before=RunTeamsEmployeeWindows.identity(snapshot.conversationPanel,S,null),after=RunTeamsEmployeeWindows.identity(panel,S,null);
 if(before?.key!==after?.key)return;
 if(!panel.readingPosition&&snapshot.conversationPanel.readingPosition)panel.readingPosition={...snapshot.conversationPanel.readingPosition};
 detailWorkspaceController().restore(snapshot.sel);
 const selection=S.sel;
 requestAnimationFrame(()=>{if(S.conversationPanel===panel&&S.sel===selection)restoreRightWorkspacePosition(snapshot.detailPosition);});
}
function captureConversationReadingPosition(){
 const panel=S.conversationPanel,scroll=document.getElementById('conversation_scroll');
 if(!panel||panel.loading||!scroll||!scroll.clientHeight||scroll.closest('.conversation-scroll-shell[inert]')||scroll.dataset?.conversationChat!==String(panel.id??panel.newDraftKey??''))return;
 panel.readingPosition={top:scroll.scrollTop,left:scroll.scrollLeft,followLatest:conversationScrollNearBottom(scroll)};
}
function restoreConversationReadingPosition(panel=S.conversationPanel){
 if(S.conversationPanel!==panel)return;
 const scroll=document.getElementById('conversation_scroll'),position=panel?.readingPosition;
 if(scroll&&scroll.dataset?.conversationChat!==String(panel.id??panel.newDraftKey??''))return;
 if(!position||!scroll){scrollConversationPanel();return;}
 scroll.scrollTop=position.followLatest?scroll.scrollHeight:Number(position.top)||0;
 scroll.scrollLeft=Number(position.left)||0;syncConversationScrollState(scroll);
}
let _railConversationEnsuring=false;
async function ensureRailConversation(options={}){
  if(_railConversationEnsuring)return;
  const pid=null;
  const current=S.conversationPanel;
  if(current&&conversationPanelIsVisibleHere(current)){hostConversationInRail(current,{save:false,expand:false});if(options.focus!==false&&!S.railCollapsed)setTimeout(()=>document.getElementById("conversation_box")?.focus(),30);return;}
  _railConversationEnsuring=true;
  try{
    captureConversationPanelDraft();rememberConversationPanel(current);
    if(current?.loading){++_conversationPanelLoadSequence;const staleKey=conversationPanelWorkspaceKey(current);if(S.conversationPanelsByWorkspace[staleKey]===current)delete S.conversationPanelsByWorkspace[staleKey];}
    const purpose=RunTeamsRoutes.preview(location.href).purpose,cacheKey=purpose==='create-employee'?'global:create-employee':'global';
    const cached=S.conversationPanelsByWorkspace[cacheKey];
    if(cached&&cached!==current&&!cached.loading){S.conversationPanel=cached;restoreConversationPanelDraft(cached);hostConversationInRail(cached,{save:false});render();if(options.focus!==false)setTimeout(()=>document.getElementById("conversation_box")?.focus(),30);return;}
    const recent=!purpose&&(S.chats||[]).find(ch=>String(ch.kind||"general")==="general"&&String(ch.scope_pipeline_id||"")===String(pid||""));
    if(recent){await loadConversationPanelSession(recent.id,{pipelineId:pid,focus:options.focus!==false,railHosted:true});return;}
    S.conversationPanel=newRailConversationPanel(purpose);restoreConversationPanelDraft();hostConversationInRail(S.conversationPanel,{save:false});render();if(options.focus!==false)setTimeout(()=>document.getElementById("conversation_box")?.focus(),40);
  }finally{_railConversationEnsuring=false;}
}

function hostConversationInRail(panel=S.conversationPanel,options={}){if(panel){panel.rail_hosted=true;rememberConversationPanel(panel);}if(options.expand!==false)S.railCollapsed=false;if(activeRailMode()!=="assistant")S._pendingRailMode="assistant";if(options.save!==false)saveRailLayout();return panel;}

async function dismissConversationPanel(options={}){if(!S.conversationPanel)return;if(S.conversationPanel.loading)++_conversationPanelLoadSequence;captureConversationPanelDraft();if(options.forget)forgetConversationPanel();S.conversationPanel=null;if(options.render!==false)render();}
function conversationHeaderMarkup(panel=S.conversationPanel){
  if(!panel)return RunTeamsStaticPages.conversationPendingHeader();
  const headerPanel=conversationDebugPanel(panel)||panel;
  return conversationPanelHeader(headerPanel,conversationPanelHeaderControls(headerPanel));
}
function conversationPageHeader(){return conversationHeaderMarkup(S.conversationPanel);}
function railConversation(options={}){
  const sourcePanel=S.conversationPanel,debugPreview=!!conversationDebugDescriptor(),panel=conversationDebugPanel(sourcePanel);
  const employee=options.employee===true||options.pipelineDock?.hideRuntime===true;
  const startup=S.workspaceStartup,awaitingSavedChat=startup?.existing&&!startup.navigationDetached&&sourcePanel===startup.panel&&sourcePanel?.id==null;
  const ready=debugPreview||(!awaitingSavedChat&&railConversationIsVisible(sourcePanel));
  const header=options.includeHeader===false?"":conversationHeaderMarkup(sourcePanel);
  const route=parseAppRoute();
  const waiting=S.railRouteHydrating||!ready||panel?.loading&&!panel?.error;
  if(!debugPreview&&waiting&&RunTeamsStaticPages.localConversationRoute()){
    const targetId=route.id||(!route.pending&&route.chatId);
    const layout=(targetId?localConversationLayout(targetId):'')||RunTeamsStaticPages.localConversationLayout();
    if(!layout)return RunTeamsStaticPages.conversationAwaitingLocal(header);
    if(layout!=='history')return RunTeamsStaticPages.conversationWelcome(layout,header);
  }
  if(!debugPreview&&waiting){
    const kind=bootSkeletonKind(route);
    if(kind==='employee-examples'&&!panel?.messages?.length){
      const layout=(panel?.id&&localConversationLayout(panel.id))||panel?.loadingLayout;
      if(layout!=='history')return RunTeamsStaticPages.conversationWelcome('employee',header);
    }else if(sourcePanel?.context?.source_pipeline_workspace)return RunTeamsStaticPages.conversationWelcome('pipeline',header);
    else if(route.kind==='chat-new')return RunTeamsStaticPages.conversationWelcome(route.purpose==='create-employee'?'create-employee':'general',header);
  }
  if(S.railRouteHydrating&&!debugPreview||!ready){const body=`<div class="conversation-scroll-shell"><div class="rail-assistant-scroll">${RunTeamsSkeletons.region('conversation-messages')}</div></div>`;return `<section class="rail-assistant loading" aria-live="polite" aria-busy="true" aria-label="正在读取对话" data-app-i18n-aria-label="conversationDetail.loading">${header}${body}<div class="rail-assistant-input">${RunTeamsStaticPages.composer(null,{runtime:!employee})}</div></section>`;}
  const disabled=!!(panel.loading||panel.error);
  if(disabled){const failed=!!panel.error,missing=panel.error==="这段对话已不存在",body=panel.loading&&RunTeamsLoadFailure.pending('retryConversationPanelLoad()')?RunTeamsLoadFailure.pending('retryConversationPanelLoad()'):failed?RunTeamsLoadFailure.markup({variant:'modal',title:missing?'这段对话已不存在':'无法读取对话',titleKey:missing?'conversationDetail.missing':'conversationDetail.loadFailed',label:'重试',labelKey:'conversationDetail.retry',busyLabelKey:'conversationDetail.loading',retry:'retryConversationPanelLoad()',error:panel.error}):RunTeamsSkeletons.region('conversation-messages');return `<section class="rail-assistant"${panel.loading?` aria-busy="true" aria-label="正在读取对话" data-app-i18n-aria-label="conversationDetail.loading"`:""}>${header}<div class="rail-assistant-scroll">${body}</div><div class="rail-assistant-input">${RunTeamsStaticPages.composer(null,{runtime:!employee})}</div></section>`;}
  const placeholderCopy=conversationPanelPlaceholderCopy(panel);
  const hasOptionsPrompt=!debugPreview&&panel.messages.some(message=>message.role!=="user"&&message.options&&message.options.length);
  const channel=S.channels.find(c=>String(c.id)===String(panel.channel_id)),efforts=effortItems(channel,panel.model,panel.reasoning_effort,true),historyControls=debugPreview?"":conversationHistoryControls(panel),msgs=debugPreview?conversationMessageGalleryMarkup(panel.debug_gallery_groups):historyControls+conversationMessages(conversationDisplayMessages(panel),{chatId:panel.id,surface:"panel"}),thinking=panel.busy&&!panel.stopRequested&&!panel.stopping&&!panel.messages.some(message=>message.streaming)&&!conversationReplyFinished(panel.messages)?conversationThinking(""):"",isEmpty=!panel.messages.length&&!panel.work?.length&&!historyControls&&!thinking,composer=conversationComposer({surface:"panel",inputId:"conversation_box",scopeControl:options.pipelineDock&&!isEmpty?(options.pipelineDock.host||RunTeamsSourcePipelines).messageToggle(options.pipelineDock):"",fileInputId:"conversation_files",busy:panel.busy,stopping:panel.stopping,placeholder:conversationPanelPlaceholder(panel,placeholderCopy),placeholderCopy,hideRuntime:employee,runtimeControl:employee?null:conversationRuntimeControl('panel',!!panel.busy),sendAction:"sendConversationPanel"});
  const debugDescriptor=conversationDebugDescriptor(),debugBar=debugPreview?`<div class="conversation-debug-banner"><span>${ICON("bug")}<span data-app-i18n="preview.debugLabel" data-app-i18n-vars="${esc(JSON.stringify({title:debugDescriptor.label}))}">预览：${esc(debugDescriptor.label)}</span></span><span><button type="button" onclick="setConversationDebugType('')"><span data-app-i18n="preview.debugExit">退出预览</span></button></span></div>`:"";
  const pending=debugPreview?'':conversationLocalTurnMarkup(panel.localTurnRecovery)+(typeof RunTeamsCreatorWork==='undefined'?'':RunTeamsCreatorWork.pendingMarkup(panel.id));
  if(!debugPreview&&panel.storage_scope==='device'){
    const match=new URL(RunTeamsRoutes.unmount(location.href),location.origin),publicId=match.pathname.match(/\/chats\/([0-9][a-z][a-z0-9]{6})\/?$/)?.[1]||match.searchParams.get('chat');
    if(publicId&&Number(route.id||route.chatId)===Number(panel.id)){
      const context=panel.context||{};
      const layout=!isEmpty||panel.busy||pending?'history':context.source_pipeline_workspace?'pipeline':context.context_type==='worker'?'employee':context.purpose==='create-employee'?'create-employee':panel.kind==='general'?'general':'';
      if(layout)RunTeamsStaticPages.rememberConversationLayouts({conversation_layouts:{[publicId]:layout}});
    }
  }
  const showStart=!debugPreview&&isEmpty&&!panel.busy&&!pending;
  if(showStart&&!options.pipelineDock){
    const label=conversationHomeAvailable(panel)&&conversationSessionTitle(panel)==='新对话'?'':' aria-labelledby="conversation_panel_title"';
    return `<section class="rail-assistant is-home-start"${label}>${header}<div class="rail-assistant-scroll conversation-start-scroll" id="conversation_scroll" data-conversation-chat="${esc(String(panel.id??panel.newDraftKey??''))}">${conversationPanelEmpty(panel,composer)}</div></section>`;
  }
  const emptyState=isEmpty&&!options.pipelineDock?conversationPanelEmpty(panel):"";
  const scrollArea=`<div class="conversation-scroll-shell"${options.pipelineDock?.messagesCollapsed?' inert':''}><div class="rail-assistant-scroll" id="conversation_scroll" data-conversation-chat="${esc(String(panel.id??panel.newDraftKey??''))}" role="log" aria-label="对话消息" data-app-i18n-aria-label="conversation.messageLog" aria-live="polite" aria-relevant="additions" aria-busy="${panel.busy?"true":"false"}" onscroll="syncConversationScrollState(this)"><div class="conversation-messages ${isEmpty?"is-empty":""} ${debugPreview?"is-debug-interactive is-debug-gallery":""}">${msgs}${emptyState}${thinking}</div></div><button type="button" class="conversation-jump-latest" hidden title="回到最新消息" aria-label="回到最新消息" data-app-i18n-title="conversation.jumpLatest" data-app-i18n-aria-label="conversation.jumpLatest" aria-controls="conversation_scroll" onclick="scrollConversationPanel({smooth:true})">${ICON("download")}<span data-app-i18n="conversation.latest">回到最新</span></button></div>`;
  if(options.pipelineDock){
    const shortcuts=showStart?(options.pipelineDock.host||RunTeamsSourcePipelines).quickQuestionChips(options.pipelineDock):'';
    return `<section class="rail-assistant conversation-main" aria-label="团队对话" data-app-i18n-aria-label="pipelineBoard.chat">${isEmpty?'':scrollArea}<div class="rail-assistant-input">${pending}${shortcuts}${composer}</div></section>`;
  }
  if(!debugPreview)return `<section class="rail-assistant ${hasOptionsPrompt?"has-options-prompt":""}" aria-labelledby="conversation_panel_title">${header}${scrollArea}<div class="rail-assistant-input">${pending}${composer}</div></section>`;
  return `<section class="rail-assistant is-debug-preview" aria-labelledby="conversation_panel_title">${header}${debugBar}${scrollArea}<div class="rail-assistant-input" inert aria-disabled="true">${composer}</div></section>`;
}
function syncConversationScrollState(scroll=document.getElementById("conversation_scroll")){if(!scroll)return;const button=scroll.closest(".conversation-scroll-shell")?.querySelector(".conversation-jump-latest"),away=!conversationScrollNearBottom(scroll);if(button)button.hidden=!away;scroll.dataset.followLatest=away?"false":"true";}
function scrollConversationPanel(options={}){
  const scroll=document.getElementById("conversation_scroll"),box=document.getElementById("conversation_box");
  if(box)autoSizeChatInput(box);
  if(!scroll)return;
  // A smooth scroll would target a stale height while the reply is growing.
  if(options.smooth&&!S.conversationPanel?.busy&&!matchMedia("(prefers-reduced-motion: reduce)").matches)
    scroll.scrollTo({top:scroll.scrollHeight,behavior:"smooth"});
  else scroll.scrollTop=scroll.scrollHeight;
  syncConversationScrollState(scroll);
}

function conversationPanelSendConfig(panel,preferredSkillKey=""){
  const config=conversationPanelConfig(panel),context=config.context||conversationContext(panel);
  if(preferredSkillKey&&context?.context_type==="worker"&&["chat","work"].includes(context.intent||"chat"))
    config.context={...context,preferred_skill_key:preferredSkillKey};
  return config;
}
async function sendConversationPanel(options={}){
  if(S.workspaceStartup?.pending)return;
  // A team's lead conversation is answered by the team core, not the chat engine.
  if(!options.queued&&window.RunTeamsTeams?.takeSend(options.panel||S.conversationPanel))return;
  if(conversationEmployeeAssetMissing(options.panel||S.conversationPanel))return toast("请先恢复这名员工，再交办新工作。","err","employeeChat.restoreWork");
  if(!conversationRuntimeReady('panel',options.panel||S.conversationPanel)){if(!options.panel||options.panel===S.conversationPanel)conversationSyncSendState('panel');return;}
  const folderRefs=[];
  const panel=options.panel||S.conversationPanel,queued=options.queued,box=S.conversationPanel===panel?document.getElementById("conversation_box"):null;if(!panel||panel.busy||panel.localTurnRecovery)return;const rawDraft=String(queued?queued.text:box?conversationInputValue(box):panel.input||"").trim(),hasUserText=!!rawDraft.replace(CAPABILITY_MARKER_RE,"").trim(),creatingPipeline=panel.id==null&&conversationIs(panel,"pipeline","create"),pending=queued?(queued.folders||[]):(panel.attachments||[]).slice(),files=pending.filter(x=>x.kind!=="folder_path"),pendingCapabilities=queued?[]:conversationCapabilitiesForSend("panel",rawDraft),annotatedMessage=conversationMessageFromDraft(rawDraft,pendingCapabilities,folderRefs,conversationFolderAttachments(pending)),message=creatingPipeline&&hasUserText&&!/^\s*(?:请)?(?:帮我)?创(?:建|造)(?:一个|一支)?团队/.test(annotatedMessage)?`创建团队：${annotatedMessage}`:annotatedMessage,tokens=files.filter(x=>x.pickToken).map(x=>x.pickToken),pageContextAtSend=creatingPipeline?{surface:"pipeline-create",label:"创建团队"}:conversationViewContext(panel),businessGenerationAtSend=_workspaceBusinessGeneration,windowKeyAtSend=S.activeWorkspaceKey;if(!hasUserText&&!pending.length)return;
  if(conversationEmployeeGuidance(panel)?.unconfirmed)return;
  if(!queued&&!validateConversationExampleMaterials(panel))return;
  const exampleBindings=queued?{}:conversationExampleBindings(panel),exampleAtSend=queued?null:panel.example_materials,
    preferredSkillKey=String(exampleAtSend?.skill_key||"").trim();
  clearTimeout(_conversationPanelDraftSaveTimer);if(S.conversationPanel===panel)captureConversationPanelDraft();const draftKeyAtSend=conversationPanelDraftKey(panel),savedDraftAtSend=S.conversationPanelDrafts[draftKeyAtSend];
  if(S.surface==='source-pipeline'&&!queued)RunTeamsSourcePipelines.revealOnSend(panel);
  const sent={role:"user",ts:new Date().toISOString(),text:annotatedMessage,metadata:conversationFolderSendFields(folderRefs),state:"sending",localId:"pm"+Date.now(),capabilities:pendingCapabilities,attachments:files.map(x=>({id:x.localId,name:x.name,size:x.size,mime_type:x.mime_type,kind:x.kind,file_count:x.file_count,local_kind:x.local_kind,grant_id:x.grant_id,preview:x.preview}))},live=newLiveAgentMessage("panel-live-");if(!queued){panel.input="";panel.example_materials=null;panel.attachments=[];panel.capabilities=[];}panel.messages.push(sent,live);panel.busy=true;panel.canSteer=false;panel.stopping=false;panel.stopRequested=false;panel.sentTurn=null;render();
  if(!queued&&S.conversationPanel===panel)scrollConversationPanel();
  let accepted=false,result=null,succeeded=false,cancelled=false,attempted=false,configurationRequired=false;
  const wasEmployeeAuthoring=panel.kind==='employee_design',activityContextAtSend=typeof RunTeamsChatActivity==='undefined'?'':RunTeamsChatActivity.context(S);
  let createdSession=false,createdWindowKey=null;
  const sameScope=()=>businessGenerationAtSend===_workspaceBusinessGeneration;
  const current=()=>sameScope()&&!panel.stopRequested&&conversationRuntimeReady('panel',panel);
  try{
    const allowed=typeof RunTeamsCreatorWork==='undefined'||await RunTeamsCreatorWork.beforeSend(panel.id);
    const prepared=allowed&&await prepareConversationTurn('panel',panel.id,files,current,S.conversationPanel===panel);
    if(prepared&&current()){
      const {folder:folderAtSend,uploads}=prepared;
      const sendConfig=conversationPanelSendConfig(panel,preferredSkillKey);
      if(!panel.id){
        const sourceWindowKey=windowKeyAtSend,created=await api("/api/conversations","POST",{kind:"general",...sendConfig});
        if(created.error)throw new Error(created.error);
        const session=created.session;
        if(session.storage_scope==="device"&&businessGenerationAtSend===_workspaceBusinessGeneration)deviceChatRemember(session);
        panel.id=session.id;panel.storage_scope=session.storage_scope;panel.context=session.context||sendConfig.context||panel.context;
        createdSession=true;rememberConversationPanel(panel);
        if(sourceWindowKey===conversationNewWindowKey(panel.context?.purpose)&&replaceConversationWindowKey(panel,sourceWindowKey,`chat:${panel.id}`,`/chat/${Number(panel.id)}`,businessGenerationAtSend))createdWindowKey=`chat:${panel.id}`;
        if(S.conversationPanel===panel&&activeRailMode()==="assistant")syncRailRoute(panel.id,true);
      }
      else if((typeof RunTeamsCreatorWork==='undefined'||!RunTeamsCreatorWork.hasPending(panel.id))){const configured=await api(`/api/chat/${panel.id}/config`,"POST",sendConfig);if(configured.error)throw new Error(configured.error);if(sendConfig.context)panel.context=sendConfig.context;}
      if(folderAtSend&&current())await RunTeamsWorkFolders.bind(panel.id,folderAtSend);
      if(current()){
        const rewind=queued?null:panel.editRewind,reuseAttachmentIds=files.filter(x=>x.reuseId).map(x=>x.reuseId);
        attempted=true;await (typeof RunTeamsCreatorWork==='undefined'?streamApi:RunTeamsCreatorWork.send)(`/api/chat/${panel.id}/stream`,{message,...conversationFolderSendFields(folderRefs,message.length-annotatedMessage.length),attachments:uploads,attachment_tokens:tokens,local_asset_ids:files.filter(x=>x.kind==="local_asset"&&!x.reuseId).map(x=>x.grant_id),local_asset_bindings:exampleBindings,capabilities:pendingCapabilities,view_context:pageContextAtSend,rewind_message_id:rewind&&rewind.messageId,reuse_attachment_ids:reuseAttachmentIds},event=>{if(event.type==="accepted"){if(!accepted)window.RunTeamsAnalytics?.capture("work_request_accepted");accepted=true;panel.sentTurn=event;if(typeof RunTeamsChatActivity!=='undefined')RunTeamsChatActivity.started(S,panel.id,activityContextAtSend);if(queued)conversationQueueAccepted("panel",panel,queued.id);if(!queued&&savedDraftAtSend&&S.conversationPanelDrafts[draftKeyAtSend]===savedDraftAtSend)clearConversationPanelDraft(panel,draftKeyAtSend);if(S.conversationPanel===panel)captureConversationPanelDraft({fromState:true});conversationQueueSave("panel",panel);if(!queued)panel.editRewind=null;sent.id=event.message_id;sent.state="sent";sent.attachments=event.attachments||[];sent.capabilities=event.capabilities||pendingCapabilities;pending.forEach(x=>{if(x.preview)URL.revokeObjectURL(x.preview);});if(S.conversationPanel===panel&&businessGenerationAtSend===_workspaceBusinessGeneration)refreshSentConversationMessage(sent,panel.messages.indexOf(sent),"panel",panel.id);if(panel.stopRequested)requestConversationStop(panel.id,event).catch(()=>{});}else if(event.type==="steer_accepted"){conversationSteerAccepted("panel",event,panel);}else if(event.type==="agent_event"){if(panel.stopRequested)return;if(event.event?.kind==="turn_control"){panel.canSteer=!!event.event.can_steer;if(S.conversationPanel===panel)conversationSyncSendState("panel");return;}applyAgentStreamEvent(live,event.event);if(event.event?.message)conversationQuestionAnswerMessage("panel",event.event.message,panel,event.event.prefix_message);refreshLiveAgentMessage(live,"panel",panel);}else if(event.type==="result")result=event;else if(event.type==="cancelled")cancelled=true;else if(event.type==="error")throw event.message?new Error(event.message):Object.assign(new Error("模型没有响应。确认模型渠道已连接后再试"),{messageKey:"conversationDetail.modelNoResponse"});});
      }
    }
    if(!attempted||result?.withdrawn){
      const withdrawn=panel.stopRequested||!!result?.withdrawn;
      if(queued&&!accepted&&withdrawn)conversationQueueAccepted("panel",panel,queued.id);
      panel.messages=panel.messages.filter(message=>message!==sent&&message!==live);
      if((!queued||withdrawn)&&businessGenerationAtSend===_workspaceBusinessGeneration){
        restoreConversationSendDraft("panel",panel,result?.withdrawn||{},{text:rawDraft,attachments:pending,capabilities:pendingCapabilities,example:exampleAtSend});
        captureConversationPanelDraft({panel,fromState:true,replacedDraft:{key:draftKeyAtSend,snapshot:savedDraftAtSend}});
        if(accepted)void refreshChatDirectory({afterMutation:true}).catch(()=>{});
      }
    }else if(cancelled){
      const context=panel.context||{};
      const ordinaryChat=panel.kind==='general'&&!context.local_employee_package&&!context.source_pipeline_workspace&&
        !context.purpose&&conversationContextType(panel)==='general';
      delete sent.state;finalizeStoppedAgentMessage(live,ordinaryChat&&panel.stopRequested);refreshLiveAgentMessage(live,"panel",panel);
    }
    else{
    if(!result)throw Object.assign(new Error("模型没有返回最终回复"),{messageKey:"conversationDetail.modelNoFinal"});delete sent.state;
    live.id=result.message_id||live.id;live.text=conversationResultText(live,result);live.systemNotice=result.system_notice||null;live.health=result.health||null;live.contextRefs=Array.isArray(result.context_refs)?result.context_refs:[];live.streaming=false;live.stopped=live.systemNotice?.kind==="stopped";live.trace.cancelled=live.stopped;live.trace.complete=true;live.trace.failed=!live.stopped&&!!(result.failed||result.incomplete);live.trace.finishedAt=Date.now();
    succeeded=!result.failed&&!result.incomplete&&!panel.stopRequested;
    {live.applied=result.applied||[];live.runCards=result.run_cards||[];if(result.name||result.avatar)panel.identity={name:result.name||panel.identity?.name,avatar:result.avatar||panel.identity?.avatar};panel.status=result.status||"active";}refreshLiveAgentMessage(live,"panel",panel);
    const settle=async()=>{
    if(result.session?.context?.source_pipeline_workspace && !panel.context?.source_pipeline_workspace &&
       Number(panel.id)===Number(result.session.id) && businessGenerationAtSend===_workspaceBusinessGeneration){
      panel.context=result.session.context;deviceChatRemember(result.session);rememberConversationPanel(panel);
      await RunTeamsSourcePipelines.refreshCatalog({force:true});
    }
    if(result.session)adoptCreatedEmployeeConversation(panel,result.session,businessGenerationAtSend);
    try{await syncConversationWork(true);}catch(ignore){}
    try{const chats=await conversationChatDirectory(panel.id);if(chats.error)throw new Error(chats.error);S.chats=chats.chats||[];panel.title=conversationPanelTitle(panel);if(!S.localLibrary&&(!deviceChatKnown(panel.id)||(result.applied||[]).length||(result.run_cards||[]).length))await refreshCoreTeam();if(result.session){try{await RunTeamsHost.routes.readIndex?.({force:true});}catch(ignore){}adoptCreatedEmployeeConversation(panel,result.session,businessGenerationAtSend);}
    }catch(ignore){}
    };
    // The reply is on screen. Only a reply that created or adopted a conversation or employee must settle before
    // the send ends; the list and task refreshes land behind it.
    const adopting=!!result.session&&(!!result.session.employee||(!!result.session.context?.source_pipeline_workspace&&!panel.context?.source_pipeline_workspace));
    if(adopting)await settle();
    else void settle().then(()=>{if(businessGenerationAtSend===_workspaceBusinessGeneration&&!panel.busy)render();},()=>{});
    }
  }catch(e){
    if(!sameScope()){panel.busy=false;return {accepted,attempted,completed:false};}
    const interrupted=accepted&&finalizeInterruptedAgentReply(live);
    if(interrupted)refreshLiveAgentMessage(live,"panel",panel);
    if(e?.localTurnId&&panel.id){
      const draft=accepted||queued?null:{input:rawDraft,attachments:pending,capabilities:pendingCapabilities,example_materials:exampleAtSend,editRewind:panel.editRewind};
      panel.localTurnRecovery={operationId:e.localTurnId,generation:S.localLibrary?.generation,accepted,draft,queuedId:accepted?null:queued?.id,
        ...(interrupted?{interruptedReply:live.localId}:{})};
      panel.messages=panel.messages.filter(message=>(interrupted||message!==live)&&(accepted||message!==sent));
      captureConversationPanelDraft({panel,fromState:true,replacedDraft:draft?{key:draftKeyAtSend,snapshot:savedDraftAtSend}:null});
      setTimeout(()=>{if(S.conversationPanel===panel)void checkConversationLocalTurn();},0);
    }else{
      configurationRequired=e?.configurationRequired===true;
      const error=(e&&e.message)||String(e);
      const guided=configurationRequired||handleAgentChannelError(error,{channelId:panel.channel_id,model:panel.model,continuation:accepted||queued||e.localPending?null:()=>sendConversationPanel()});
      const failure={role:"bot",text:error,ephemeral:true,errorLocaleKey:e?.messageKey,retryAccepted:accepted,
        ...(!accepted?{retryDraft:{text:rawDraft,capabilities:pendingCapabilities,attachments:pending}}:{})};
      if((accepted||e.localPending)&&panel.id){
        try{
          const saved=await api("/api/chat/"+panel.id,"GET",undefined,{readCurrent:true});
          if(!sameScope()){panel.busy=false;return {accepted,attempted,completed:false};}
          panel.messages=conversationReadAfterTurnFailure(saved,panel.messages,sent,live);
          panel.draft=saved.draft||panel.draft;
          panel.identity=saved.context?.identity||panel.identity;
          panel.status=saved.status||panel.status;
        }catch(ignore){
          if(!interrupted)panel.messages=panel.messages.filter(message=>message!==live);
        }
        if(!interrupted&&!guided&&!e.creatorPending&&!conversationConfirmedReply(panel.messages,sent)&&
          !panel.messages.some(message=>message.ephemeral&&message.text===error))panel.messages.push(failure);
      }else{
        if(createdSession&&panel.id){
          try{await api(`/api/chat/${panel.id}/delete`,"POST");}catch(ignore){}
          if(createdWindowKey)replaceConversationWindowKey(panel,createdWindowKey,conversationNewWindowKey(panel.context?.purpose),conversationNewRoute(panel.context?.purpose),businessGenerationAtSend);
          panel.id=null;
          if(S.conversationPanel===panel&&activeRailMode()==="assistant")syncRailRoute("new",true);
        }
        panel.messages=panel.messages.filter(message=>message!==sent&&message!==live);
        if(!queued)restoreConversationSendDraft("panel",panel,{},{text:rawDraft,attachments:pending,capabilities:pendingCapabilities,example:exampleAtSend});
        if(!guided&&!e.creatorPending)panel.messages.push(failure);
      }
    }
  }
  if(!sameScope()){panel.busy=false;return {accepted,attempted,completed:false};}
  if(typeof RunTeamsCreatorAuthor!=='undefined'&&panel.context?.creator_local_source_id)queueMicrotask(()=>void RunTeamsCreatorAuthor.sync());
  const queueCompleted=succeeded&&!cancelled&&!panel.stopRequested;panel.busy=false;panel.canSteer=false;panel.stopping=false;panel.stopRequested=false;delete panel.sentTurn;if(S.conversationPanel===panel)captureConversationPanelDraft({fromState:!accepted||!!result?.withdrawn});rememberConversationPanel(panel);const stillCurrent=S.conversationPanel===panel;if(stillCurrent&&!conversationPanelIsVisibleHere(panel)){await ensureRailConversation({focus:false});if(succeeded)toast("后台处理已完成，可从对话列表继续查看","ok","conversationDetail.backgroundDoneHidden");}else if(stillCurrent){
    render();
    requestAnimationFrame(()=>{
      if(S.conversationPanel!==panel)return;
      if(configurationRequired){document.querySelector('#employee_configuration_form [aria-invalid="true"]')?.focus();return;}
      if(RunTeamsSourcePipelines.dockPanel()===panel&&RunTeamsSourcePipelines.current().messagesCollapsed)return;
      if(!conversationScrollNearBottom(document.getElementById("conversation_scroll")))return;
      const input=panel.messageQueue?.editing?document.querySelector('[data-conversation-queue="panel"] textarea'):document.getElementById("conversation_box");
      input?.focus({preventScroll:true});
    });
  }else if(succeeded)toast("处理已完成，可从对话列表继续查看","ok","conversationDetail.backgroundDone");
  if(accepted)RunTeamsAssetOverview.refreshKnowledgeAfterTurn(panel);
  if(accepted&&sameScope())RunTeamsAssetOverview.refreshDrawerAfterTurn(panel,live.trace?.steps);
  if(accepted&&panel.context?.source_pipeline_workspace&&RunTeamsSourcePipelines.dockPanel()===panel){
    void RunTeamsSourcePipelines.refresh({silent:true});
  }
  conversationQueueFinished("panel",panel,queueCompleted);
  if(queueCompleted&&!wasEmployeeAuthoring&&result?.session?.employee&&S.conversationPanel===panel&&businessGenerationAtSend===_workspaceBusinessGeneration){
    try{await RunTeamsEmployeeDirectory.finishCreation(panel,result.session);}catch(e){toast(e.message||'员工信息未能更新，请刷新当前对话。','err');}
  }
  return {accepted,attempted,completed:queueCompleted};
}
async function stopConversationPanel(){
  const panel=S.conversationPanel;if(!panel||!panel.busy||panel.stopping)return;
  // Stopping a team's lead conversation pauses the goal.
  if(window.RunTeamsTeams?.takeStop(panel))return;conversationQueueState("panel",panel).paused=true;panel.stopping=true;panel.stopRequested=true;if(typeof RunTeamsCreatorWork!=='undefined'&&RunTeamsCreatorWork.requestStop(panel.id)){render();return;}const snapshot=stopLiveAgentMessageImmediately(panel.messages);render();
  if(!panel.id||!panel.sentTurn&&!panel.interactionDetached)return;
  try{await requestConversationStop(panel.id,panel.sentTurn);}catch(error){panel.stopping=false;panel.stopRequested=false;restoreOptimisticallyStoppedMessage(snapshot);render();toast(error.message||"暂时无法确认是否已停止，请刷新任务状态。","err",!error.message?"conversationDetail.stopUnknown":undefined);}
}
async function openEmployeeSourceConversation(employeeId,options={}){
  employeeId=Number(employeeId)||0;if(!employeeId)return;
  ++_routeSequence;
  const nativeGeneration=_workspaceBusinessGeneration,nativeToken=workspaceAccountCacheToken();
  const current=S.conversationPanel;
  const sequence=++_conversationPanelLoadSequence,item=RunTeamsEmployeeDirectory.assets().find(row=>Number(row.id)===employeeId),runtime=options.runtime||draftRuntimeConfig();captureConversationPanelDraft();rememberConversationPanel(current);workspaceCaptureCurrent({beforeRoute:true});if(document.getElementById("modalHost"))closeModal();
  S.railMode="assistant";S._pendingRailMode="";S.railCollapsed=false;saveRailLayout();
  S.conversationPanel={...conversationPanelLoadingState({pipelineId:null,kind:"employee_design",runtime,title:item?`调整 ${item.name}`:"员工源码",context:{context_type:"worker",intent:"edit",phase:"design",label:item?.name||"员工",creator_authoring:true},railHosted:true}),loading:true,retry:{kind:"employee-source",employeeId,runtime}};hostConversationInRail(S.conversationPanel);render();
  const openingPanel=S.conversationPanel,openingWindowKey=S.activeWorkspaceKey;
  let result;try{result=await RunTeamsHost.assets.authoring(employeeId,runtime);}catch(error){result={error:error.message||error};}
  if(sequence!==_conversationPanelLoadSequence||nativeGeneration!==_workspaceBusinessGeneration||nativeToken!==workspaceAccountCacheToken()||S.conversationPanel!==openingPanel)return;
  if(result.error){S.conversationPanel={...S.conversationPanel,loading:false,error:result.error};rememberConversationPanel();render();handleAgentChannelError(result.error,{channelId:runtime.channel_id,model:runtime.model,continuation:()=>openEmployeeSourceConversation(employeeId,{...options,force:true})});return;}
  const session=result.session;deviceChatRemember(session);Object.assign(openingPanel,conversationPanelFromSession(session,{railHosted:true}),{loading:false,error:'',retry:null});
  replaceConversationWindowKey(openingPanel,openingWindowKey,`chat:${session.id}`,`/chat/${Number(session.id)}`,nativeGeneration);
  if(options.prompt)S.conversationPanel.input=String(options.prompt);hostConversationInRail(S.conversationPanel);setAppUrl('/chat/'+Number(session.id),true);render();
  setTimeout(()=>{document.getElementById("conversation_box")?.focus();if(options.autoSend&&options.prompt)sendConversationPanel();},40);
  api('/api/chats?device=1').then(chats=>{if(sequence===_conversationPanelLoadSequence&&nativeGeneration===_workspaceBusinessGeneration&&!chats.error){S.chats=chats.chats||[];render();}}).catch(()=>{});
}

async function openScopedConversationPanel(id,options={}){
  clearConversationAttachments("chat");clearConversationCapabilities("chat");syncRailWidthForMode("assistant");S.railMode="assistant";S.railCollapsed=false;saveRailLayout();S.chatId=null;S.chatMode="";S.chatMsgs=[];resetDetailWorkspace();
  const panel=await loadConversationPanelSession(id,{railHosted:true,focus:false,readCurrent:options.readCurrent});if(!panel)return;
  if(panel.storage_scope==='device'&&panel.context?.creator_local_source_id){setAppUrl('/chat/'+Number(id),true);render();}
  else{await restoreWorkspaceForRailChat({forceWorkspace:true,replace:true});syncRailRoute(id,true);}if(options.focus!==false)setTimeout(()=>document.getElementById("conversation_box")?.focus(),40);
}
async function openRailConversationSession(id,options={}){
  if(S.surface==='source-pipeline'&&requestDetailWorkspaceLeave(()=>openRailConversationSession(id,options)))return;
  if(S.surface==='source-pipeline'||String(S.conversationPanel?.id)!==String(id))workspaceCaptureCurrent({beforeRoute:true});
  if(S.surface==='source-pipeline'){resetDetailWorkspace();S.surface='team';}
  requestRailReveal("chats",id);
  const standalone=!!workspaceEmployeeWindowIdentity('chat:'+id)||/^\/(?:chats|employees)\//.test(new URL(RunTeamsRoutes.unmount(location.href),location.origin).pathname);
  const employeePage=options.employeeKey&&RunTeamsEmployeeDirectory.pageRoute(RunTeamsEmployeeDirectory.entryFor(options.employeeKey));
  const dedicated=options.session||employeePage||standalone||options.device;
  syncRailWidthForMode("assistant");S.railMode="assistant";S.railCollapsed=false;saveRailLayout();
  const knownOwner=options.ownerPath||employeePage;
  const home=options.employeeHome&&employeePage;
  const target=home|| (knownOwner?knownOwner+'/chats/'+Number(id):(dedicated?`/chat/${Number(id)}`:routeWithRailState(location.pathname+location.search,id)));
  const suffix=options.session&&!employeePage?location.search+location.hash:'';
  setAppUrl(target+suffix,!!options.replace);
  const workspacePromise=dedicated?Promise.resolve(true):restoreWorkspaceForRailChat(options);
  const loaded=await loadConversationPanelSession(id,{session:options.session,readCurrent:options.readCurrent,readSession:options.readSession,homeActivity:options.homeActivity,railHosted:true,focus:options.focus!==false,employeeKey:options.employeeKey,employeeHome:!!home});
  await workspacePromise;
  if(!loaded||S.conversationPanel!==loaded||S.railMode!=="assistant")return;
  const owner=loaded.owner_path;
  if(home&&home===owner)setAppUrl(home,true);
  else if(owner)setAppUrl(owner+'/chats/'+Number(id)+suffix,true);
  else syncRailRoute(id,true);
}
function openConversationSession(id,kind,options={}){
  const session=(S.chats||[]).find(row=>String(row.id)===String(id)),context=session?.context;
  if(context?.source_pipeline_workspace&&!context.source_pipeline_discussion)return RunTeamsSourcePipelines.openFromLink(publicAppRoute('/chat/'+id));
  if(context?.source_pipeline_discussion||session?.storage_scope==='device')return openRailConversationSession(id,{...options,device:true});
  requestRailReveal("chats",id);
  if(kind&&kind!=="general")return openScopedConversationPanel(id,options);
  return openRailConversationSession(id,{...options,forceWorkspace:true});
}

// 员工列表进入的是「和这个员工工作」的普通对话，不是员工配置/发布流程。
// 员工配置仍由团队页的编辑入口使用 openEmployeeSourceConversation。
async function openBotConversation(employeeId=0,options={}){
  const switchToken=Number(options.workspaceSwitchToken)||0,navigationSequence=_workspaceSwitchSequence,switchCurrent=()=>navigationSequence===_workspaceSwitchSequence&&(!switchToken||switchToken===_workspaceSwitchSequence)&&(!options.openCurrent||options.openCurrent());
  employeeId=Number(employeeId)||0;
  const entry=options.employeeKey?RunTeamsEmployeeDirectory.entryFor(options.employeeKey):null;
  const employee=options.employeeKey?[entry?.work,entry?.asset].find(item=>Number(item?.id)===employeeId):employeeWorkIdentity(employeeId);
  if(!employee)return toast("这个员工已不存在","err","employeeSettings.missingEmployee");
  if(employee.schema==='runteams.native-employee-summary/v1'&&!RunTeamsHost.session.workspace(S)){
    try{
      const generation=_workspaceBusinessGeneration,accountToken=workspaceAccountCacheToken();
      const local=await RunTeamsHost.assets.localWork(employee,RunTeamsEmployeeDirectory.downloaded());
      if(generation!==_workspaceBusinessGeneration||accountToken!==workspaceAccountCacheToken()||!switchCurrent())return;
      if(local.acquired)await refreshCoreTeam();
      if(generation!==_workspaceBusinessGeneration||accountToken!==workspaceAccountCacheToken()||!switchCurrent())return;
      return openBotConversation(local.employee_id,options);
    }catch(error){toast(error.message||'员工版本没有完整取得，请重试。','err');return;}
  }
  if(employee.history_only){
    if(options.forceNew||!employee.conversation_id)return toast("请先恢复这名员工，再开始新对话。","err","employeeChat.restoreChat");
    await openRailConversationSession(employee.conversation_id,{forceWorkspace:true,replace:true,device:true,employeeKey:options.employeeKey,employeeHome:options.employeeHome});return;
  }
  if(!RunTeamsHost.session.workspace(S)&&RunTeamsEmployeeDirectory.downloaded().some(item=>Number(item.id)===employeeId)){
    const recent=options.forceNew?null:RunTeamsEmployeeDirectory.workConversation(RunTeamsEmployeeDirectory.assetEntry(employeeId));
    if(recent){
      deviceChatRemember(recent);
      if(recent.public_id)RunTeamsStaticPages.rememberConversationLayouts({conversation_layouts:{[recent.public_id]:recent.last_message_id?'history':'employee'}});
      const readSession=options.savedHome?(id=>options.savedHome.readSession(id,entry)):undefined;
      await openRailConversationSession(recent.id,{forceWorkspace:true,replace:true,device:true,employeeKey:options.employeeKey,employeeHome:options.employeeHome,readSession,homeActivity:options.savedHome?.activity});
      if(String(S.conversationPanel?.id)!==String(recent.id))return;
    }else{
      const result=await api('/api/conversations','POST',{kind:'general',employee_id:employeeId,reuse_employee_conversation:!options.forceNew,
        context:{context_type:'worker',intent:'chat',target_employee_id:employeeId,worker_name:employee.name,label:employee.name}});
      if(!switchCurrent())return;
      if(result.error){toast(result.error,'err');return;}
      const session=result.session;
      deviceChatRemember(session);
      rememberConversationPanel({...conversationPanelFromSession(session,{railHosted:true}),employeeListKey:options.employeeKey});
      S.chats=[{...session,last_message_id:session.messages?.at(-1)?.id??null},...(S.chats||[]).filter(row=>Number(row.id)!==Number(session.id))];
      await openRailConversationSession(session.id,{forceWorkspace:true,replace:true,device:true,employeeKey:options.employeeKey,employeeHome:options.employeeHome});
      if(String(S.conversationPanel?.id)!==String(session.id))return;
    }
    void window.RunTeamsUsageGuide?.load(S.conversationPanel,true);
    return;
  }
  throw Error('请在个人工作区打开这名员工的工作对话。');
}
