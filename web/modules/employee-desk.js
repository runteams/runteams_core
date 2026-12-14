/* Employee facts: desk status and header name editing. */
function employeeDirectAssignment(item){return !!item&&item.direct_assignment!==false;}
function employeeHasConversation(item){const chat=botListConversation(item?.id);return !!(chat&&(chat.has_conversation||chat.conversation_id||String(chat.last_message||"").trim()));}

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

async function refreshCoreEmployeeWorkResults(){if(S.sel?.type==='core-results')return refreshContextResults(true);}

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

