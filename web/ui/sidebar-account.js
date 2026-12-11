/* Live attention projection. Work data is memory-only; section visibility is a local display preference. */
(function(global){
  'use strict';
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const painted=new WeakMap();
  const initialSize=3;
  let host,timer,state={scope:null};
  const empty=scope=>({scope,localStatus:'idle',localData:null,localPending:null,localDue:0,expanded:false});
  function context(){const value=host?.context()||{},scope=value.signedIn?String(value.scope):'';if(state.scope!==scope)state=empty(scope);return value;}
  function workRow({id,title,name,kind,employee,pipeline_name},device=false){
    return {key:(device?'device-work:':'work:')+id,id,title,name,kind,employee,pipeline_name,
      storage_scope:device?'device':undefined};
  }
  function items(value){
    const rows=[],seen=new Set();
    for(const work of value.localReady?(state.localData?.work_items||[]):[]){
      if(!['needs_approval','needs_human'].includes(work.state))continue;
      rows.push(workRow(work,true));seen.add('device:'+work.id);
    }
    // Interventions already carry an explicit workflow destination.
    for(const item of host?.attention?.()||[]){
      if(item.workflow_id&&seen.has((item.storage_scope==='device'?'device:':'cloud:')+item.workflow_id))continue;
      if(!item.id||!item.workflow_id)continue;
      const kind=item.work_kind||(item.pipeline_id?'pipeline':'employee');
      rows.push({key:'attention:'+item.id,id:String(item.id),attention:true,storage_scope:item.storage_scope,
        title:item.card_title||item.title||item.reason,kind,pipeline_name:item.pipeline_name,
        employee:item.employee||{name:item.employee_name}});
    }
    return rows;
  }
  function row(item){
    const kind=item.kind,title=item.title||'等待处理';
    const titleCopy=item.title?'':' data-app-i18n="sidebarAttention.item" data-app-i18n-title="sidebarAttention.item"';
    const employee=host.employee?.(item.employee)||item.employee;
    const pipeline=kind==='pipeline'&&(item.pipeline_name||item.name);
    const subtitle=[employee?.name||(kind==='employee'?item.name:''),pipeline].filter(Boolean).join('\u2002');
    const fallback={pipeline:'团队',employee:'员工'}[kind]||'员工';
    const nameCopy=subtitle?` title="${escape(subtitle)}"`:` data-app-i18n="sidebarAttention.${kind}"`;
    const icon=employee?.name&&host.avatar?host.avatar(employee):host.icon(kind==='pipeline'?'flow':'user');
    return `<button type="button" class="rail-pending-item" data-pending-key="${escape(item.key)}" onclick="RunTeamsSidebar.openItem(this.dataset.pendingKey)"><span class="rail-pending-source-icon${kind==='pipeline'&&!employee?.name?' is-pipeline-fallback':''}" aria-hidden="true">${icon}</span><span class="rail-pending-copy"><span class="rail-pending-title" title="${escape(title)}"${titleCopy}>${escape(title)}</span><small${nameCopy}>${escape(subtitle||fallback)}</small></span></button>`;}
  function contents(values,value){
    const local=!!value.localReady&&!!host.localWork;
    const firstRead=local&&state.localStatus==='idle'&&!values.length;
    const failed=value.cloudWorkUnavailable||local&&state.localStatus==='error'||!value.deviceWorkOnly&&!value.ready&&state.localStatus==='ready';
    const stale=local&&state.localStatus==='error'&&values.some(item=>item.storage_scope==='device'&&!item.attention);
    const expanded=state.expanded,shown=expanded?values:values.slice(0,initialSize);
    const more=values.length>initialSize?`<button class="rail-section-more rail-pending-more" type="button" aria-expanded="${expanded}" aria-controls="rail-pending-items" onclick="RunTeamsSidebar.toggleMore()" data-app-i18n="sidebarAttention.${expanded?'showLess':'showMore'}">${expanded?'显示更少':'显示更多'}</button>`:'';
    const status=global.RunTeamsLoadFailure.sectionStatus({
      loadingLabel:'正在读取待处理事项',loadingKey:'sidebarAttention.loading',
      key:'rail-pending',title:failed?(stale?'待处理事项暂未更新。':values.length?'部分待处理事项无法读取。':'无法读取待处理事项。'):'',
      titleKey:stale?'sidebarAttention.refreshFailed':values.length?'sidebarAttention.partial':'sidebarAttention.failed',
      note:stale?'仍显示上次读取的待处理事项。':'',noteKey:stale?'sidebarAttention.cached':undefined,
      retry:'RunTeamsSidebar.refresh(true)',focusFallback:'[data-rail-section="pending"] > summary'
    });
    const emptyHint=local&&state.localStatus==='ready'&&!failed&&!values.length
      ?'<p class="rail-section-hint rail-section-empty" data-app-i18n="sidebarAttention.empty">暂无待处理事项</p>':'';
    const placeholder=firstRead&&!failed?global.RunTeamsLoadFailure.sectionPlaceholder({widths:[56],icon:true,loadingKey:'sidebarAttention.loading',loadingLabel:'正在读取待处理事项'}):'';
    const body=`<div id="rail-pending-items">${shown.map(row).join('')}${placeholder}${emptyHint}</div>`+more;
    return `<details class="rail-pending-section" data-rail-section="pending" ${host.sectionOpen()?'open':''}><summary class="rail-section-toggle" onclick="RunTeamsSidebar.toggle(event)"><span data-app-i18n="sidebarAttention.title">待处理</span><span class="rail-section-chevron" aria-hidden="true">${host.icon('chev')}</span></summary><div class="rail-pending-list">${body}</div></details>${status}`;
  }
  function markup(){const value=context(),html=value.signedIn?contents(items(value),value):'';return `<section data-sidebar-pending ${html?'':'hidden'} aria-label="待处理" data-app-i18n-aria-label="sidebarAttention.title">${html}</section>`;}
  function paint(){
    const value=context(),node=document.querySelector('[data-sidebar-pending]');if(!node)return;
    const values=value.signedIn?items(value):[];
    const html=value.signedIn?contents(values,value):'';node.hidden=!html;
    if(painted.get(node)===html)return;
    painted.set(node,html);
    if(node.innerHTML===html)return;
    const active=document.activeElement,key=active?.dataset?.pendingKey,inside=node.contains(active);
    const target=key?`[data-pending-key="${CSS.escape(key)}"]`:active?.matches('.rail-pending-more')?'.rail-pending-more':active?.matches('[data-read-retry]')?'[data-read-retry]':'summary';
    node.innerHTML=html;global.RunTeamsLocale?.apply(node);
    if(inside)(node.querySelector(target)||node.querySelector('summary'))?.focus({preventScroll:true});
  }
  async function refresh(force=false){
    const value=context(),current=state,scope=current.scope;
    if(!value.signedIn)return;
    if(value.cloudWorkUnavailable)paint();
    if(!value.localReady||!host.localWork)return;
    if(current.localPending)return current.localPending;
    if(!force&&Date.now()<current.localDue)return;
    current.localDue=Date.now()+15000;
    current.localPending=Promise.resolve().then(()=>host.localWork()).then(result=>{
      if(context().scope!==scope||state!==current)return;
      if(result?.schema!=='runteams.sidebar-activity/v1'||result.storage_scope!=='device'||!Array.isArray(result.work_items)||
        result.work_items.some(item=>!Number.isSafeInteger(item.id)||item.id<=0||typeof item.title!=='string'||typeof item.name!=='string'))throw Error('invalid device work projection');
      current.localData=result;current.localStatus='ready';
    }).catch(()=>{
      if(context().scope!==scope||state!==current)return;
      current.localStatus='error';current.localDue=Date.now()+30000;
    }).finally(()=>{if(state===current){current.localPending=null;paint();}});
    paint();
    return current.localPending;
  }
  function setOpen(open){context();host.setSectionOpen(!!open);}
  function toggle(event){event.preventDefault();context();setOpen(!host.sectionOpen());const details=event.currentTarget.closest('details');if(details)details.open=host.sectionOpen();}
  function openItem(key){const value=context(),item=items(value).find(row=>row.key===key);if(!value.signedIn||!item||(item.storage_scope==='device'?!value.localReady:!value.ready))return;return item.attention?host.openAttention(item.id):item.storage_scope==='device'?host.openWork(item.id,{storage_scope:'device'}):host.openWork(item.id);}
  function toggleMore(){
    const value=context();if(!value.signedIn||items(value).length<=initialSize)return;
    state.expanded=!state.expanded;
    paint();
    const section=document.querySelector('[data-sidebar-pending]');
    const target=state.expanded?section?.querySelectorAll('[data-pending-key]')[initialSize]:section?.querySelector('.rail-pending-more');
    target?.focus();
  }
  function sync(){context();paint();void refresh();if(!timer)timer=setInterval(()=>{if(!document.hidden){context();paint();void refresh();}},15000);}
  global.RunTeamsSidebar=Object.freeze({connect:value=>{host=value;},markup,sync,refresh,setOpen,toggle,openItem,toggleMore,
    open:id=>openItem('work:'+id),upgrade:()=>host.upgrade(),reset:()=>{state=empty('');paint();}});
})(window);
