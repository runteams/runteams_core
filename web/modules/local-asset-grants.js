/* Local asset permissions and binding them to a task step. */
function localAssetCopy(key,value,vars){
  return `<span data-app-i18n="assetGrant.${key}"${vars?` data-app-i18n-vars="${esc(JSON.stringify(vars))}"`:''}>${esc(value)}</span>`;
}
async function addLocalAssetGrant(onCreated){
  try{
    const out=await api('/api/local-asset-grants/pick','POST',{language:RunTeamsLocale.language});
    if(out.cancelled)return;
    if(out.error||!out.pick)throw Error('Asset picker failed');
    openLocalAssetGrantConfirmCard(out.pick,onCreated);
  }catch{toast('无法打开文件夹选择器。请重试。','err','assetGrant.pickFailed');}
}
function openLocalAssetGrantConfirmCard(pick,onCreated){
  const restored=new Set(),excludes=pick.default_excludes||[];
  const rows=excludes.map(pattern=>`<label class="asset-exclude-row"><input type="checkbox" checked data-exclude="${esc(pattern)}"><code>${esc(pattern)}</code></label>`).join('');
  const identity=pick.is_git
    ?localAssetCopy('repository','Git 仓库')+(pick.branch?` · ${localAssetCopy('branch','分支 '+pick.branch,{name:pick.branch})}`:'')+
      (pick.uncommitted_count?` · ${localAssetCopy(pick.uncommitted_count===1?'oneUncommitted':'manyUncommitted',pick.uncommitted_count+' 个文件未提交',{count:pick.uncommitted_count})}`:'')
    :localAssetCopy('snapshot','文件夹快照');
  const body=`<div class="field"><label for="asset_grant_name">${localAssetCopy('name','名称')}</label><input class="inp" id="asset_grant_name" value="${esc(pick.name)}" maxlength="160"></div>
    <div class="asset-grant-identity"><b>${localAssetCopy('folderType','文件夹类型')}</b><span>${identity}</span></div>
    <div class="asset-grant-note" data-app-i18n="assetGrant.accessNote">工作所用的文件会发送给员工使用的模型服务。原文件夹保持原样，每次运行结束后会删除临时副本。</div>
    ${rows?`<div class="asset-grant-excludes"><b>${localAssetCopy('exclusions','默认排除。取消勾选可包含对应文件。')}</b>${rows}</div>`:''}
    <div data-asset-grant-error role="alert" tabindex="-1" hidden></div>`;
  const host=openChildDialog({className:'asset-grant-confirm-modal',title:'授权访问文件夹？',titleKey:'assetGrant.confirmTitle',
    closeLabelKey:'employeeSettings.closeDialog',manageFocus:true,attrs:'role="dialog" aria-modal="true" aria-label="授权访问文件夹？" data-app-i18n-aria-label="assetGrant.confirmTitle"',
    subtitle:pick.path,body,footer:`<div class="grow"></div><button type="button" class="btn" onclick="closeChildDialog()" data-app-i18n="employeeSettings.cancel">取消</button><button type="button" class="btn pri" data-asset-grant-submit data-app-i18n="assetGrant.allow">授权访问</button>`});
  host.querySelectorAll('[data-exclude]').forEach(input=>input.onchange=()=>input.checked?restored.delete(input.dataset.exclude):restored.add(input.dataset.exclude));
  const button=host.querySelector('[data-asset-grant-submit]'),error=host.querySelector('[data-asset-grant-error]');
  const label=(key,busy)=>{button.dataset.appI18n='assetGrant.'+key;button.setAttribute('aria-busy',String(busy));button.setAttribute('aria-disabled',String(busy));RunTeamsLocale.apply(button);};
  button.onclick=async()=>{
    if(button.getAttribute('aria-disabled')==='true')return;
    const name=host.querySelector('#asset_grant_name').value.trim();
    error.hidden=true;label('authorizing',true);
    try{
      const out=await api('/api/local-asset-grants/confirm','POST',{token:pick.token,name,restored_excludes:[...restored]});
      if(out.error||!out.grant)throw Error('Asset grant failed');
      S.localAssetGrants=out.grants?.grants??null;
      S.localAssetGrantsReadFailed=false;
      if(!host.isConnected)return;
      closeChildDialog();
      onCreated?.(out.grant);
      toast('已授权访问文件夹','ok','assetGrant.authorized');
    }catch{
      if(!host.isConnected)return;
      error.innerHTML=localAssetCopy('confirmFailed','无法确认授权。请关闭此窗口，重新选择文件夹。');
      error.hidden=false;RunTeamsLocale.apply(error);
      label('allow',false);button.setAttribute('aria-disabled','true');error.focus({preventScroll:true});
    }
  };
  RunTeamsLocale.apply(host);
  host.querySelector('button[data-app-i18n="employeeSettings.cancel"]')?.focus({preventScroll:true});
}
// --- 任务/工作流详情里的本地资产绑定（第一期只支持任务级绑定） ------------
let _localAssetGrantsLoadPromise=null;
const _assetBindingRetries=new Set();
function ensureLocalAssetGrantsLoaded(force=false){
  if(_localAssetGrantsLoadPromise||!force&&(S.localAssetGrants||S.localAssetGrantsReadFailed))return;
  S.localAssetGrantsReadFailed=false;
  _localAssetGrantsLoadPromise=api('/api/local-asset-grants').then(result=>{
    if(result.error||!Array.isArray(result.grants))throw Error('Asset list failed');
    S.localAssetGrants=result.grants;
  }).catch(()=>{S.localAssetGrantsReadFailed=true;}).finally(()=>{_localAssetGrantsLoadPromise=null;render();});
  if(force)render();
}
function coreWorkflowPositionAssets(workflow,positionKey){
  const positions=workflow.snapshot_json?.definition?.positions||[];
  const position=positions.find(item=>item.key===positionKey)||positions[0];
  const slots=[...((position?.employee?.assets)||[])];
  for(const item of workflow.snapshot_json?.task?.payload?.local_asset_inputs||[]){if(!slots.some(s=>s.name===item.name))slots.push({name:item.name,required:true});}
  return slots;
}
function coreWorkflowAssetBindSection(workflow,slots){
  ensureLocalAssetGrantsLoaded();
  const workflowId=Number(workflow.id),taskId=Number(workflow.task_id);
  const grants=(S.localAssetGrants||[]).filter(item=>!item.revoked);
  const payload=workflow.task?.payload_json||workflow.snapshot_json?.task?.payload||{},currentBindings={...(payload.asset_bindings||{})};
  for(const item of payload.local_asset_inputs||[]){if(currentBindings[item.name]==null)currentBindings[item.name]=item.grant_id;}
  const rows=slots.map((slot,index)=>{
    const options=grants.map(g=>`<option value="${Number(g.id)}" ${Number(currentBindings[slot.name])===Number(g.id)?'selected':''}>${esc(g.name)}</option>`).join('');
    const id=`core_asset_bind_${workflowId}_${index}`;
    return `<div class="core-asset-bind-row"><label for="${id}">${esc(slot.name)}${slot.required===false?`<em> ${localAssetCopy('optional','选填')}</em>`:''}</label><div class="core-asset-bind-controls"><select class="inp" id="${id}" data-slot="${esc(slot.name)}" data-required="${slot.required!==false}"><option value="" data-app-i18n="assetGrant.unbound">未绑定</option>${options}</select><button type="button" class="btn ghost sm" onclick="addLocalAssetGrant(grant=>{const sel=document.getElementById('${id}');if(sel){if(![...sel.options].some(option=>Number(option.value)===Number(grant.id))){const opt=document.createElement('option');opt.value=grant.id;opt.textContent=grant.name;sel.appendChild(opt);}sel.value=grant.id;sel.focus();}})">${ICON('plus')}${localAssetCopy('add','添加授权')}</button></div></div>`;
  }).join('');
  const notice=S.localAssetGrantsReadFailed?RunTeamsLoadFailure.markup({variant:grants.length?'local':'section',
    title:'无法读取已有的授权。',titleKey:'assetGrant.readFailed',retry:'ensureLocalAssetGrantsLoaded(true)'}):
    _localAssetGrantsLoadPromise?`<div role="status">${localAssetCopy('loading','正在读取本地资产授权')}</div>`:
    grants.length?'':`<div role="status">${localAssetCopy('empty','还没有授权的文件夹。')}</div>`;
  const busy=_assetBindingRetries.has(workflowId);
  return `<section class="core-workflow-section core-asset-bind-section"><div class="lbl" data-app-i18n="assetGrant.local">本地资产</div>${notice}${rows}<button type="button" class="btn pri core-asset-bind-submit" aria-busy="${busy}" aria-disabled="${busy}" data-app-i18n="assetGrant.${busy?'binding':'bind'}" onclick="saveTaskAssetBindingsAndRetry(${workflowId},${taskId},this)">${busy?'正在提交':'绑定并重新运行'}</button></section>`;
}
async function saveTaskAssetBindingsAndRetry(workflowId,taskId,button){
  if(_assetBindingRetries.has(workflowId))return;
  const rows=[...document.querySelectorAll(`.core-asset-bind-section select[id^="core_asset_bind_${workflowId}_"]`)];
  if(!rows.length)return;
  const missing=rows.find(row=>row.dataset.required==='true'&&!row.value);
  if(missing){missing.focus();return toast('请为必填的本地资产选择授权。','err','assetGrant.required');}
  const bindings={};
  for(const row of rows){if(row.value)bindings[row.dataset.slot]=Number(row.value);}
  _assetBindingRetries.add(workflowId);
  const setBusy=busy=>{
    if(!button?.isConnected)return;
    button.dataset.appI18n='assetGrant.'+(busy?'binding':'bind');
    button.setAttribute('aria-busy',String(busy));button.setAttribute('aria-disabled',String(busy));
    RunTeamsLocale.apply(button);
  };
  setBusy(true);
  let bound=false;
  try{
    const out=await api(`/api/core/tasks/${Number(taskId)}/asset-bindings`,'POST',{asset_bindings:bindings});
    if(out.code==='mutation_outcome_unknown')throw Error('Binding result unknown');
    if(out.error)return toast('无法保存资产绑定。请重试。','err','assetGrant.bindFailed');
    bound=true;
    const result=await api(`/api/core/workflows/${Number(workflowId)}/retry`,'POST',{});
    if(result.code==='mutation_outcome_unknown')throw Error('Run result unknown');
    if(result.error)return toast('资产已绑定，但无法重新运行。请重试。','err','assetGrant.runFailed');
    await Promise.allSettled([refreshCoreTeam(),refreshInterventions({render:false})]);
    render();toast('已提交重新运行请求','ok','assetGrant.queued');
  }catch{
    if(bound)toast('无法确认是否已重新运行。请先查看工作记录。','err','assetGrant.runUnknown');
    else toast('无法确认资产绑定结果。请重新打开任务查看。','err','assetGrant.bindUnknown');
  }finally{
    _assetBindingRetries.delete(workflowId);
    setBusy(false);
  }
}
