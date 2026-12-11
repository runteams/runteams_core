/* The one progress presentation for installs, downloads, uploads, imports and exports. */
(global=>{
 'use strict';
 const labels={
  downloadPreparing:['准备中','Preparing'], downloading:['下载中','Downloading'], installing:['安装中','Installing'],
  uploadPreparing:['打包中','Packaging'], uploading:['上传中','Uploading'], publishing:['发布中','Publishing'],
  updating:['更新中','Updating'], exporting:['导出中','Exporting'], importing:['导入中','Importing'],
 };
 // Direction and phase pick the wording, so callers never spell their own.
 const wording={
  download:{preparing:'downloadPreparing',transferring:'downloading',finishing:'installing'},
  upload:{preparing:'uploadPreparing',transferring:'uploading',finishing:'publishing'},
  export:{preparing:'exporting',transferring:'exporting',finishing:'exporting'},
  import:{preparing:'importing',transferring:'importing',finishing:'importing'},
 };
 for(const [i,locale] of ['zh-CN','en'].entries())
  global.RunTeamsLocale?.register(locale,Object.fromEntries(Object.entries(labels).map(([key,copy])=>['transfer.'+key,copy[i]])));
 const copy=key=>global.RunTeamsLocale?.t('transfer.'+key,{},labels[key][0])??labels[key][0];
 const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
 const units=['B','KB','MB','GB'];
 const known=value=>Number.isSafeInteger(value)&&value>=0;
 const unit=bytes=>Math.min(units.length-1,Math.max(0,Math.floor(Math.log(bytes||1)/Math.log(1024))));
 const amount=(bytes,index)=>(bytes/1024**index).toFixed(index<2&&bytes/1024**index>=10||index===0?0:1);
 function size(bytes){
  if(!known(bytes))return '';
  const index=unit(bytes);
  return amount(bytes,index)+' '+units[index];
 }
 function read({direction='download',phase,doneBytes,totalBytes,labelKey}){
  const total=known(totalBytes)&&totalBytes>0?totalBytes:null;
  const done=total&&known(doneBytes)?Math.min(doneBytes,total):null;
  phase=phase||(done===null?'preparing':done<total?'transferring':'finishing');
  const name=labelKey||wording[direction][phase];
  const percent=phase==='transferring'&&done!==null?Math.floor(100*done/total):null;
  const bytes=!total?'':percent===null?size(total):amount(done,unit(total))+' / '+size(total);
  return {name,text:copy(name),percent,total,bytes};
 }
 const ring=percent=>`<span class="transfer-ring${percent===null?'':' measured'}" aria-hidden="true"${percent===null?'':` style="--transfer-progress:${percent}%"`}></span>`;
 const word=state=>`<span data-app-i18n="transfer.${state.name}">${escape(state.text)}</span>`;
 const progress=state=>`role="progressbar" aria-label="${escape(state.text)}" data-app-i18n-aria-label="transfer.${state.name}"`+
  (state.percent===null?'':` aria-valuemin="0" aria-valuemax="100" aria-valuenow="${state.percent}"`)+
  (state.bytes?` aria-valuetext="${escape((state.percent===null?'':state.percent+'%, ')+state.bytes)}"`:'');
 /* Contents for a button the caller already owns. */
 function content(options){
  const state=read(options);
  const parts=state.percent===null?word(state):`${word(state)}<span class="transfer-percent">${state.percent}%</span>`;
  return ring(state.percent)+parts+(options.withSize&&state.bytes?`<span class="transfer-bytes">${escape(state.bytes)}</span>`:'');
 }
 function markup(options){
  const state=read(options),variant=options.variant||'button';
  if(variant==='button'){
   return `<span class="transfer"><span class="btn transfer-button" ${progress(state)}>${content(options)}</span>`+
    (state.bytes?`<small class="transfer-bytes">${escape(state.bytes)}</small>`:'')+'</span>';
  }
  // Narrow places keep the number and drop the word once there is one to show.
  const bytes=variant==='rail'&&state.total?size(state.total):state.bytes;
  const text=state.percent!==null?`<span>${state.percent}%${bytes?' · '+escape(bytes):''}</span>`:
   word(state)+(bytes?`<span>· ${escape(bytes)}</span>`:'');
  return `<span class="transfer-inline transfer-${variant}" ${progress(state)}>${ring(state.percent)}${text}</span>`;
 }
 /* Show progress inside an existing button until restore() is called. */
 function hold(button,options){
  if(!button?.isConnected||button.dataset.transferHeld)return null;
  const html=button.innerHTML,disabled=button.disabled,width=button.style.minWidth;
  button.dataset.transferHeld='1';
  button.style.minWidth=button.offsetWidth+'px';
  button.classList.add('transfer-held');
  button.setAttribute('aria-busy','true');
  if('disabled' in button)button.disabled=true;
  const paint=next=>{button.innerHTML=content({...next,withSize:true});};
  paint(options);
  return {
   update:next=>paint({...options,...next}),
   restore(){
    delete button.dataset.transferHeld;
    button.classList.remove('transfer-held');
    button.removeAttribute('aria-busy');
    button.style.minWidth=width;
    if('disabled' in button)button.disabled=disabled;
    button.innerHTML=html;
    global.RunTeamsLocale?.apply(button);
   },
  };
 }
 /* Poll a {progress:{available_bytes,total_bytes}} endpoint while a request runs. */
 function watch(load,onProgress,{current=()=>true}={}){
  let stopped=false,timer,shown='';
  const active=()=>!stopped&&current();
  async function poll(){
   if(!active())return;
   try{
    const {available_bytes:done,total_bytes:total}=(await load())?.progress||{};
    if(active()&&known(done)&&known(total)&&total>0&&done<=total){
     const next=Math.floor(100*done/total)+':'+total+':'+(done===total);
     if(next!==shown){shown=next;onProgress(done,total);}
    }
   }catch{/* The request being watched owns failures and retries. */}
   if(active())timer=global.setTimeout?.(poll,700);
  }
  timer=global.setTimeout?.(poll,300);
  return ()=>{stopped=true;global.clearTimeout?.(timer);};
 }
 global.RunTeamsTransfer=Object.freeze({markup,content,hold,watch,size,copy});
})(globalThis);
