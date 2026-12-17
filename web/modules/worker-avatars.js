/* Employee and pipeline avatars: display, picker, selection and upload. */
// ---- 团队：可复用成员的统一名册（一处维护、编入任意团队） ----
function workerAvatarSrc(avatar,worker){return RunTeamsEmployeeAvatars.src(avatar,worker);}
function workerAvatarLoadFailed(image){const avatar=image?.parentElement;if(!avatar?.classList.contains('av'))return;avatar.classList.remove('has-image');avatar.classList.add('is-default');image.outerHTML=ICON(avatar.classList.contains('pipeline-avatar')?'flow':'user');}
function workerAvatarMarkup(worker,{id="",editor=false}={}){const avatar=String(worker?.avatar||DEFAULT_EMPLOYEE_AVATAR),src=workerAvatarSrc(avatar,worker),live=id==='conversation_worker_avatar'?RunTeamsEmployeeAvatars.liveMarkup(avatar,worker):'',tag=editor?"button":"span",attrs=editor?` type="button" onclick="openWorkerAvatarPicker(event)" aria-label="更换头像" data-app-i18n-aria-label="employeeSettings.avatarChange" aria-haspopup="dialog" aria-expanded="false"`:"";return `<${tag}${id?` id="${id}"`:""} class="av ${src?'has-image':'is-default'}${editor?' worker-avatar-button':''}" data-avatar="${esc(avatar)}"${attrs}>${live||(src?`<img src="${esc(src)}" alt="" onerror="workerAvatarLoadFailed(this)">`:ICON("user"))}</${tag}>`;}
let _workerAvatarPresets=null,_workerAvatarPicker=null,_workerAvatarAnchor=null,_workerAvatarTarget=null,_workerAvatarListeners=null;
let _pipelineAvatarPresets=null;
function closeWorkerAvatarPicker(){
  _workerAvatarListeners?.abort();_workerAvatarListeners=null;
  _workerAvatarPicker?.remove();_workerAvatarPicker=null;
  _workerAvatarAnchor?.setAttribute('aria-expanded','false');_workerAvatarAnchor=null;_workerAvatarTarget=null;
}
function positionWorkerAvatarPicker(anchor,panel){
  if(!anchor.isConnected)return;
  const view=anchor.ownerDocument.defaultView,margin=10,gap=7;
  panel.style.maxHeight=`${Math.max(48,view.innerHeight-2*margin)}px`;
  const rect=anchor.getBoundingClientRect(),width=panel.offsetWidth,height=panel.offsetHeight;
  const left=Math.max(margin,Math.min(rect.left,view.innerWidth-width-margin));
  const below=rect.bottom+gap,top=below+height<=view.innerHeight-margin?below:Math.max(margin,rect.top-height-gap);
  panel.style.left=`${Math.round(left)}px`;panel.style.top=`${Math.round(top)}px`;
}
function workerAvatarEditableEntry(panel=S.conversationPanel){
  if((!S.localLibrary&&!RunTeamsHost.session.ready(S))||!panel||panel.loading||panel.error||panel.debug_preview||RunTeamsHost.session.workspace(S))return null;
  const entry=RunTeamsEmployeeDirectory.forPanel(panel);
  return entry&&(entry.source||employeeCanEdit(entry.record))?entry:null;
}
function workerAvatarTargetCurrent(target){
  return !!target&&_workerAvatarTarget===target&&target.current();
}
async function selectWorkerAvatar(avatar,target=_workerAvatarTarget){
  if(!workerAvatarTargetCurrent(target)||target.saving)return false;
  const next=avatar||DEFAULT_EMPLOYEE_AVATAR,button=_workerAvatarAnchor,panel=_workerAvatarPicker;
  const doc=button?.ownerDocument||document;
  const active=doc.activeElement,focusedControl=panel?.contains(active)?active:null;
  target.saving=true;button?.setAttribute('aria-busy','true');panel?.querySelectorAll('button').forEach(item=>item.disabled=true);
  try{
    await target.save(next);
    if(workerAvatarTargetCurrent(target)){
      const restoreFocus=focusedControl&&(panel.contains(doc.activeElement)||doc.activeElement===doc.body);
      closeWorkerAvatarPicker();if(doc===document)render();
      if(restoreFocus)(button?.isConnected?button:doc.getElementById(button?.id))?.focus({preventScroll:true});
    }
    return true;
  }catch(error){if(workerAvatarTargetCurrent(target))toast(error.message||'无法更新头像。请重试。','err',error.messageKey||(!error.message?'employeeSettings.avatarFailed':undefined));return false;}
  finally{target.saving=false;button?.removeAttribute('aria-busy');panel?.querySelectorAll('button').forEach(item=>item.disabled=false);if(focusedControl?.isConnected&&doc.activeElement===doc.body)focusedControl.focus({preventScroll:true});}
}
function workerAvatarFileData(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||"").split(",").pop());reader.onerror=()=>reject(employeeIdentityError("avatarReadFailed","无法读取图片。请重新选择。"));reader.readAsDataURL(file);});}
async function uploadWorkerAvatar(input){
  const file=input?.files?.[0],target=_workerAvatarTarget;if(!file||!workerAvatarTargetCurrent(target)||target.saving)return;
  if(!/^image\/(png|jpe?g|webp)$/i.test(file.type||'')||file.size>5*1024*1024){toast('请选择不超过 5 MB 的 PNG、JPEG 或 WebP 图片。','err','employeeSettings.avatarFormats');input.value='';return;}
  const panel=_workerAvatarPicker,button=panel?.querySelector('.worker-avatar-upload');
  const doc=input.ownerDocument||document;
  const returnFocus=doc.activeElement===button;
  target.saving=true;panel?.querySelectorAll('button').forEach(item=>item.disabled=true);
  if(button){button.classList.add('busy');button.setAttribute('aria-busy','true');button.dataset.appI18nAriaLabel='employeeSettings.avatarProcessing';button.setAttribute('aria-label','正在处理头像');RunTeamsLocale.apply(button);}
  try{
    const data=await workerAvatarFileData(file);if(!workerAvatarTargetCurrent(target))return;
    target.saving=false;await selectWorkerAvatar({content_base64:data},target);
  }catch(error){if(workerAvatarTargetCurrent(target))toast(error.message||'无法更新头像。请重试。','err',error.messageKey||(!error.message?'employeeSettings.avatarFailed':undefined));}
  finally{target.saving=false;panel?.querySelectorAll('button').forEach(item=>item.disabled=false);if(button){button.classList.remove('busy');button.removeAttribute('aria-busy');button.dataset.appI18nAriaLabel='employeeSettings.avatarUpload';button.setAttribute('aria-label','选择图片');RunTeamsLocale.apply(button);if(returnFocus&&button.isConnected&&doc.activeElement===doc.body)button.focus({preventScroll:true});}input.value='';}
}
async function openWorkerAvatarPicker(event,assetTarget){
  event?.preventDefault();event?.stopPropagation();const anchor=event?.currentTarget||document.getElementById('worker_avatar');if(!anchor)return;
  if(_workerAvatarTarget){const same=_workerAvatarAnchor===anchor&&workerAvatarTargetCurrent(_workerAvatarTarget);closeWorkerAvatarPicker();if(same)return;}
  const entry=assetTarget?null:workerAvatarEditableEntry();if(!assetTarget&&!entry)return;
  const scope=_employeeBusinessScopeSequence,owner=S.conversationPanel,pipeline=assetTarget?.kind==='pipeline'||assetTarget?.kind==='team';
  const target=assetTarget||{
    current:()=>scope===_employeeBusinessScopeSequence&&owner===S.conversationPanel&&workerAvatarEditableEntry()?.key===entry.key,
    identity:()=>RunTeamsEmployeeDirectory.entryFor(entry.key)?.record,
    save:avatar=>employeeWrite(entry.key,edit=>{edit.avatar=avatar;}),
  };
  closePop();_workerAvatarAnchor=anchor;_workerAvatarTarget=target;
  const doc=anchor.ownerDocument,view=doc.defaultView;
  _workerAvatarListeners=new AbortController();
  const {signal}=_workerAvatarListeners;
  view.addEventListener('pagehide',closeWorkerAvatarPicker,{signal});
  anchor.setAttribute('aria-expanded','true');
  let presets=pipeline?_pipelineAvatarPresets:_workerAvatarPresets;
  if(!presets){
    anchor.setAttribute('aria-busy','true');
    try{
      const out=await api(pipeline?'/api/pipeline-avatars':'/api/employee-avatars');
      if(!workerAvatarTargetCurrent(target))return;
      if(out.error)throw new Error(out.error);
      presets=out.presets||[];
      if(pipeline)_pipelineAvatarPresets=presets;else _workerAvatarPresets=presets;
    }
    catch(error){if(workerAvatarTargetCurrent(target)){closeWorkerAvatarPicker();toast('无法载入头像。请重试。','err','employeeSettings.avatarLoadFailed');}return;}
    finally{anchor.removeAttribute('aria-busy');}
  }
  if(!anchor.isConnected||!workerAvatarTargetCurrent(target)){if(_workerAvatarTarget===target)closeWorkerAvatarPicker();return;}
  const identity=target.identity(),current=String(identity?.avatar||(assetTarget?'':DEFAULT_EMPLOYEE_AVATAR)),panel=doc.createElement('div');
  panel.id='workerAvatarPicker';panel.className=pipeline?'worker-avatar-picker pipeline-avatar-picker':'worker-avatar-picker';panel.setAttribute('role','dialog');
  panel.setAttribute('aria-label',pipeline?'选择团队图标':'选择员工头像');
  panel.dataset.appI18nAriaLabel=pipeline?'pipelineBoard.iconPicker':'employeeSettings.avatarPicker';
  panel.innerHTML=`<div class="worker-avatar-grid">${presets.map((item,index)=>{
    const selected=pipeline?(current?[item.avatar,item.asset_avatar].includes(current):identity?.avatar_src===item.src):RunTeamsEmployeeAvatars.matches(item,current,identity);
    const label=pipeline?item.label:`选择头像 ${index+1}`;
    const labelKey=pipeline?`pipelineAvatar.${item.id}`:'employeeSettings.avatarOption';
    return `<button type="button" data-avatar="${esc(item.avatar)}" class="${selected?'selected':''}" aria-label="${esc(label)}" data-app-i18n-aria-label="${esc(labelKey)}" data-app-i18n-vars="${esc(JSON.stringify({index:index+1}))}" aria-pressed="${selected}"><img src="${esc(item.src)}" alt="">${pipeline?'':`<span>${ICON('check')}</span>`}</button>`;
  }).join('')}<button type="button" class="worker-avatar-upload worker-avatar-upload-tile" aria-label="选择图片" data-app-i18n-aria-label="employeeSettings.avatarUpload">${ICON('plus')}</button><input type="file" accept="image/png,image/jpeg,image/webp" hidden></div>`;
  const file=panel.querySelector('input[type="file"]');
  panel.querySelector('.worker-avatar-grid').addEventListener('click',e=>{
    const choice=e.target.closest('button');if(!choice)return;
    e.preventDefault();e.stopPropagation();
    if(choice.dataset.avatar)void selectWorkerAvatar(choice.dataset.avatar,target);
    else file.click();
  });
  file.addEventListener('change',()=>uploadWorkerAvatar(file));
  if(target.footer)panel.appendChild(target.footer(()=>{
    if(_workerAvatarTarget!==target)return;
    closeWorkerAvatarPicker();if(anchor.isConnected)anchor.focus({preventScroll:true});
  }));
  panel.addEventListener('pointerdown',e=>e.stopPropagation());doc.body.appendChild(panel);RunTeamsLocale.apply(panel);
  _workerAvatarPicker=panel;positionWorkerAvatarPicker(anchor,panel);
  const position=()=>{
    if(!workerAvatarTargetCurrent(target)||!anchor.isConnected){closeWorkerAvatarPicker();return;}
    positionWorkerAvatarPicker(anchor,panel);
  };
  const outside=e=>{if(!panel.contains(e.target)&&!anchor.contains(e.target))closeWorkerAvatarPicker();};
  view.addEventListener('resize',position,{signal});view.addEventListener('scroll',position,{capture:true,signal});
  doc.addEventListener('pointerdown',outside,{capture:true,signal});
  if(doc!==document)document.addEventListener('pointerdown',outside,{capture:true,signal});
  doc.addEventListener('keydown',e=>{
    if(e.key==='Escape'){e.preventDefault();closeWorkerAvatarPicker();if(anchor.isConnected)anchor.focus({preventScroll:true});}
  },{signal});
  const selected=panel.querySelector('button.selected')||panel.querySelector('button');
  selected?.focus({preventScroll:true});selected?.scrollIntoView({block:'nearest'});
}
