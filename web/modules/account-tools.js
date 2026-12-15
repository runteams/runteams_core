/* Settings tools: skills, plugins and MCP servers, their details, folders and extension commands. */

function toolsAttrs(key,vars,attribute=''){return ` data-app-i18n${attribute}="settingsTools.${key}"${vars?` data-app-i18n-vars="${esc(JSON.stringify(vars))}"`:''}`;}
function toolsCopy(key,text,vars){return `<span${toolsAttrs(key,vars)}>${esc(text)}</span>`;}
function toolsStatusCopy(status){const key=({'未更新':'stale','读取失败':'readFailed','已停用':'disabled','需要登录':'signInRequired','来源待确认':'unknownSource','渠道不可用':'channelUnavailable','未连接':'notConnected','加载失败':'loadFailed','待授权':'permissionRequired','可用':'available','已启用':'enabled','已安装':'installed','已连接':'connected','已配置':'configured','待安装':'notInstalled'})[status];return key?toolsCopy(key,status):esc(status);}
function accountToolsView(){
 const context=settingsContext();if(S.settingsToolsView?.context!==context)S.settingsToolsView={context,tab:'plugins',catalog:false,queries:{},limit:50};return S.settingsToolsView;
}
function accountToolsCategories(){return [['plugins','插件'],['mcp_servers','MCP'],['skills','技能']];}
function accountToolsKey(){const view=accountToolsView();return view.catalog?'available_plugins':view.tab;}
function accountToolsRows(){
 const key=accountToolsKey(),view=accountToolsView(),query=String(view.queries[key]||'').trim().toLocaleLowerCase();
 return (S.settingsExtensions?.[key]||[]).map((item,index)=>({item,index})).filter(({item})=>!query||[item.display_name,item.name,item.id,item.description,item.channel_name,item.provider,item.marketplace].some(value=>String(value||'').toLocaleLowerCase().includes(query)));
}
function accountToolsStatus(){
 const key=accountToolsKey(),sourceKey=key==='available_plugins'?'plugins':key,env=S.settingsExtensions;
 return {loading:S.settingsExtensionsState==='loading',error:S.settingsExtensionsState==='error',failed:(env?.channels||[]).some(channel=>['error','partial'].includes(channel.read_states?.[sourceKey]))};
}
function accountToolsReadStatus(){
 const {loading,error,failed}=accountToolsStatus(),env=S.settingsExtensions;
 const refreshing=loading&&!!env&&!(accountToolsKey()==='mcp_servers'&&accountToolsMcpDeferred(env));
 const partial=failed&&!error;
 return RunTeamsLoadFailure.sectionStatus({
  loading:refreshing,loadingLabel:'刷新工具清单',loadingKey:'settingsRecovery.toolsLoading',
  title:error||failed?(partial?'部分工具读取失败':'工具读取失败'):'',
  titleKey:partial?'settingsRecovery.toolsPartial':'settingsRecovery.toolsFailed',
  key:'settings-tools-inventory',retry:'accountReadSettingsExtensions(true)',focusFallback:'#settingsToolsSearch'
 });
}
function accountToolsNotice(){
 const {loading,error,failed}=accountToolsStatus(),env=S.settingsExtensions;
 if(loading||error||failed)return '';
 if(env?.channels?.some(channel=>!channel.ready))return `<div class="settings-tools-notice">${toolsCopy('channelsUnavailable','部分模型渠道暂不可用。相关工具状态待确认。')}<button class="btn"${toolsAttrs('checkChannels')} onclick="openSettingsPage(&quot;channels&quot;)">检查模型渠道</button></div>`;
 return '';
}
function accountToolsMcpDeferred(env){
 return env?.channels?.some(row=>row.read_states?.mcp_servers==='deferred');
}
function accountToolsTabs(){
 const view=accountToolsView(),env=S.settingsExtensions;
 return accountToolsCategories().map(([key,label])=>`<button type="button" id="toolsTab_${key}" role="tab" aria-selected="${view.tab===key}" aria-controls="settingsToolsList" tabindex="${view.tab===key?'0':'-1'}" onclick="accountToolsSelect('${key}')" onkeydown="accountToolsTabKey(event,'${key}')">${toolsCopy(key,label)}${env&&!(key==='mcp_servers'&&accountToolsMcpDeferred(env))?`<small>${(env[key]||[]).length}</small>`:''}</button>`).join('');
}
function accountToolsIcon(item,key){
 const parent=key==='skills'&&(S.settingsExtensions?.plugins||[]).find(row=>String(row.channel_id)===String(item.channel_id)&&row.id===item.plugin_id),url=item.icon_url||parent?.icon_url||'';
 return /^\/api\/environment\/plugin-icon\/[a-f0-9]{24}$/.test(url)?`<img src="${esc(url)}" alt="" loading="lazy" onerror="this.hidden=true;this.nextElementSibling.hidden=false"><span hidden>${ICON(key==='mcp_servers'?'plug':'package')}</span>`:ICON(key==='mcp_servers'?'plug':'package');
}
function accountToolsSkeleton(key){
 const bone=kind=>`<span class="skeleton-block tools-skeleton-${kind}"></span>`,actions=(key==='skills'?bone('scope'):'')+(key==='mcp_servers'?bone('gear'):'')+(key==='available_plugins'?'':bone('switch'))+(key==='mcp_servers'?'':bone('arrow'));
 const rows=Array.from({length:4},()=>key==='mcp_servers'?`<div class="tools-mcp-row"><div class="tools-mcp-name">${bone('title')}${bone('logo')}</div><div class="settings-tool-actions">${actions}</div></div>`:`<div class="settings-tool-row ${key==='skills'?'settings-skill-row':''}"><div class="settings-tool-identity">${bone('icon')}<span class="settings-tool-copy">${bone('title')}${bone('description')}</span></div><div class="settings-tool-actions">${actions}</div></div>`).join('');
 return `<span class="sr-only" role="status"${toolsAttrs('loading')}>正在读取工具清单</span><div data-settings-skeleton data-skeleton-list aria-hidden="true" inert>${key==='mcp_servers'?`<section class="tools-section"><h3>${bone('title')}</h3><div class="tools-row-group">${rows}</div></section>`:rows}</div>`;
}
function accountToolsList(){
 const view=accountToolsView(),key=accountToolsKey(),env=S.settingsExtensions,{loading,error,failed}=accountToolsStatus();
 if(!env||key==='mcp_servers'&&accountToolsMcpDeferred(env))return loading?accountToolsSkeleton(key):'';
 const rows=accountToolsRows(),query=String(view.queries[key]||'').trim();
 if(!rows.length){
  if(error||failed||loading&&S.settingsExtensionsConfirmedScope!==S.settingsExtensionsScope)return '';
  const [empty,heading]=query?['noMatches','未找到匹配项']:({available_plugins:['catalogEmpty','暂无可用插件'],plugins:['pluginsEmpty','暂无插件'],skills:['skillsEmpty','暂无技能'],mcp_servers:['mcpEmpty','暂无 MCP 连接']})[key];
  const hint=query?toolsCopy('searchHint','试试其他名称、简介或来源。'):key==='available_plugins'?(env.channels?.some(channel=>channel.ready)?toolsCopy('catalogEmptyConnected','已连接的 Agent 暂无可用插件。'):toolsCopy('catalogEmptyHint','连接模型渠道后，即可查看对应 Agent 提供的插件。')):key==='plugins'&&RunTeamsHost.settings.localToolImport?toolsCopy('pluginsEmptyHint','选择本地插件文件夹并导入。'):'';
  const action=query?`<button class="btn"${toolsAttrs('clearSearch')} onclick="accountToolsClearSearch()">清除搜索</button>`:key==='plugins'&&RunTeamsHost.settings.localToolImport?`<button class="btn"${toolsAttrs('browse')} onclick="accountToolsBrowseFolder(this)">浏览文件夹</button>`:'';
  return `<div class="settings-tools-empty"><h3>${toolsCopy(empty,heading)}</h3>${hint?`<p>${hint}</p>`:''}${action}</div>`;
 }
 const shown=rows.slice(0,view.limit),html=key==='mcp_servers'?accountToolsMcpGroups(shown):shown.map(({item,index})=>accountToolsRow(item,key,index)).join('');
 const count=rows.length,results=query?toolsCopy(count===1?'oneResult':'results','找到 '+count+' 项',{count}):'';
 return html+(count>view.limit?`<button class="btn settings-tools-more"${toolsAttrs('showMore')} onclick="accountToolsMore()">显示更多</button>`:'')+`<span class="settings-tools-results" role="status">${results}</span>`;
}
function accountToolsSettings(){
 const view=accountToolsView();if(view.mcpTests)return accountMcpTestPage();if(view.detail)return accountToolsDetailPage(view.detail);
 const key=accountToolsKey(),label=accountToolsCategories().find(row=>row[0]===view.tab)?.[1]||'插件',query=view.queries[key]||'';
 const searchKey=key==='available_plugins'?'search_plugins':'search_'+key,search='搜索'+(view.catalog?'插件':label);
 const title=view.catalog?toolsCopy('catalog','插件目录'):`<span data-app-i18n="settingsNav.tools">技能与工具</span>`;
 const browse=view.catalog?`<button class="btn"${toolsAttrs('installedPlugins')} onclick="accountToolsCatalog(false)">返回已安装</button>`:key==='mcp_servers'?`<button class="btn" onclick="accountMcpTestOpen()">${toolsCopy('mcpTests','连接与测试')}</button>`:RunTeamsHost.settings.localToolImport?`<button class="btn"${toolsAttrs('browse')} onclick="accountToolsBrowseFolder(this)">浏览文件夹</button>`:'';
 return `<div class="settings-tools" data-tools-view="${view.catalog?'catalog':view.tab}"><div class="settings-tools-heading">${settingsPageHead(title,view.catalog?toolsCopy('catalogHint','来自已连接 Agent 的可用插件'):'')}<div class="settings-tools-heading-actions"><span id="settingsToolsReadStatus">${accountToolsReadStatus()}</span>${browse}<button type="button" id="settingsToolsAdd" class="btn pri" data-menu-trigger="primary" aria-haspopup="menu" onclick="accountToolsAddMenu(this)">${toolsCopy('add','添加')} ${ICON('chev')}</button></div></div><div class="settings-tools-toolbar">${view.catalog?`<span class="settings-tools-catalog-label"${toolsAttrs('availablePlugins')}>可用插件</span>`:`<div class="settings-tools-tabs" role="tablist" aria-label="工具分类"${toolsAttrs('categories',null,'-aria-label')}>${accountToolsTabs()}</div>`}<label class="settings-tools-search rt-search-field rt-search-field--compact">${ICON('search')}<input id="settingsToolsSearch" type="search" value="${esc(query)}" placeholder="${search}" aria-label="${search}"${toolsAttrs(searchKey,null,'-placeholder')}${toolsAttrs(searchKey,null,'-aria-label')} oninput="accountToolsSearch(this.value)" onkeydown="if(event.key==='Escape'&&!event.isComposing){event.stopPropagation();accountToolsClearSearch()}"></label></div><div id="settingsToolsNotice">${accountToolsNotice()}</div><div id="settingsToolsList" role="tabpanel" aria-busy="${S.settingsExtensionsState==='loading'}" ${view.catalog?`aria-label="插件目录"${toolsAttrs('catalog',null,'-aria-label')}`:`aria-labelledby="toolsTab_${view.tab}"`}>${accountToolsList()}</div></div>`;
}
function accountToolsSelect(key){if(!accountToolsCategories().some(row=>row[0]===key))return;const view=accountToolsView(),wasCatalog=view.catalog;view.tab=key;view.catalog=false;view.detail=null;view.limit=50;if(wasCatalog||key==='mcp_servers')accountReadSettingsExtensions();accountSettingsPaint();accountSettingsSetRoute('tools',false);document.getElementById('settingsPanel').scrollTop=0;document.getElementById('toolsTab_'+key)?.focus({preventScroll:true});}
function accountToolsTabKey(event,key){if(event.isComposing||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const keys=accountToolsCategories().map(row=>row[0]),index=keys.indexOf(key);accountToolsSelect(keys[event.key==='Home'?0:event.key==='End'?keys.length-1:(index+(event.key==='ArrowRight'?1:-1)+keys.length)%keys.length]);}
function accountToolsCatalog(show){const view=accountToolsView();view.catalog=show;view.detail=null;view.limit=50;accountReadSettingsExtensions();accountSettingsPaint();document.getElementById('settingsPanel').scrollTop=0;document.getElementById('settingsToolsSearch')?.focus({preventScroll:true});}
function accountToolsSearch(value){const view=accountToolsView();view.queries[accountToolsKey()]=String(value);view.limit=50;const list=document.getElementById('settingsToolsList');if(list)list.innerHTML=accountToolsList();}
function accountToolsClearSearch(){const input=document.getElementById('settingsToolsSearch');if(input){input.value='';accountToolsSearch('');input.focus();}}
function accountToolsMore(){const view=accountToolsView(),list=document.getElementById('settingsToolsList');view.limit+=50;if(list)list.innerHTML=accountToolsList();}
function accountToolsPatch(panel,html){
 const current=panel.querySelector('.settings-tools');if(!current)return false;const next=panel.cloneNode(false);next.innerHTML=html;globalThis.RunTeamsLocale?.apply(next);const tools=next.querySelector('.settings-tools');if(!tools)return false;if(current.dataset.mcpTests&&tools.dataset.mcpTests)return current.dataset.mcpTests===tools.dataset.mcpTests;if(current.dataset.mcpTests||tools.dataset.mcpTests)return false;if(current.dataset.toolsDetail||tools.dataset.toolsDetail)return current.outerHTML===tools.outerHTML;if(tools.dataset.toolsView!==current.dataset.toolsView)return false;
 for(const selector of ['.settings-tools-tabs','#settingsToolsReadStatus','#settingsToolsNotice','#settingsToolsList']){const a=current.querySelector(selector),b=tools.querySelector(selector);if(a&&b){if(a.innerHTML!==b.innerHTML)a.innerHTML=b.innerHTML;if(b.hasAttribute('aria-busy'))a.setAttribute('aria-busy',b.getAttribute('aria-busy'));}}return true;
}
async function accountToolsBrowseFolder(button){
 if(!RunTeamsHost.settings.localToolImport||S.settingsToolsPicking)return;
 const context=settingsContext(),focused=document.activeElement===button;S.settingsToolsPicking=true;
 if(button){button.disabled=true;button.setAttribute('aria-busy','true');}
 try{
  const picked=await api('/api/environment/local/pick','POST',{});
  if(context!==settingsContext()||picked.cancelled)return;
  if(picked.error||!picked.token||!picked.channels?.length||!['plugin','skill'].includes(picked.kind)){
   const detailKey=window.RunTeamsLocale?.errorKey?.(picked.error);
   toast(detailKey?picked.error:'请选择技能或插件的根文件夹，确认对应渠道已连接。','err',detailKey||'settingsTools.folderInvalid');
   return;
  }
  const detail={key:'local-import',context,token:(S.settingsExtensionDialogSequence||0)+1,picked};S.settingsExtensionDialogSequence=detail.token;S.settingsExtensionDetail=detail;
  const skill=picked.kind==='skill',title=skill?'导入技能':'导入插件',titleKey=skill?'importSkill':'importPlugin';
  const targets=picked.channels.map(row=>`<option value="${esc(row.id)}">${esc(row.name)}</option>`).join('');
  const host=openChildDialog({manageFocus:true,className:'settings-extension-dialog',title,titleKey:'settingsTools.'+titleKey,closeLabelKey:'settingsTools.close',attrs:`role="dialog" aria-modal="true" aria-label="${title}"${toolsAttrs(titleKey,null,'-aria-label')} data-settings-extension-dialog="${detail.token}" onkeydown="accountSettingsExtensionKeydown(event)"`,
   body:`<p>${esc(picked.name)}</p><label class="tools-import-target">${toolsCopy('importTo','导入到')}<span class="tools-import-control"><select id="toolsImportChannel">${targets}</select>${ICON('chev')}</span></label><p id="toolsImportStatus" role="status" tabindex="-1"></p><p id="toolsImportError" class="rt-error-detail" translate="no" hidden></p>`,
   footer:`<button class="btn"${toolsAttrs('cancel')} onclick="closeChildDialog()">取消</button><button id="toolsImportConfirm" class="btn pri"${toolsAttrs('import')} onclick="accountToolsImportFolder(${detail.token})">导入</button>`});
  if(host&&focused&&button?.isConnected)host._returnFocus=button;
 }catch(error){if(context===settingsContext())toast('无法打开文件夹。请重试。','err','settingsTools.folderOpenFailed');}
 finally{S.settingsToolsPicking=false;if(button?.isConnected){button.disabled=false;button.removeAttribute('aria-busy');if(focused&&document.activeElement===document.body)button.focus({preventScroll:true});}}
}
async function accountToolsImportFolder(token){
 const detail=accountSettingsExtensionDialogCurrent(token);if(!detail||detail.submitted)return;
 detail.submitted=true;
 const channel=document.getElementById('toolsImportChannel'),button=document.getElementById('toolsImportConfirm'),status=document.getElementById('toolsImportStatus');
 const setStatus=(key,text)=>{status.textContent=text;status.setAttribute('data-app-i18n','settingsTools.'+key);globalThis.RunTeamsLocale?.apply(status);};
 const focused=document.activeElement===button;
 button.disabled=true;channel.disabled=true;setStatus('importing','正在导入');
 if(focused)status.focus({preventScroll:true});
 try{
  const result=await api('/api/environment/local/import','POST',{token:detail.picked.token,channel_id:channel.value});
  if(detail.context!==settingsContext())return;
  if(result?.error)throw Object.assign(Error(result.error),{code:result.code});
  if(result?.ok!==true||result.kind!==detail.picked.kind||typeof result.name!=='string'||!result.name)throw Object.assign(Error(),{code:'mutation_outcome_unknown'});
  S.channelMutationVersion=(S.channelMutationVersion||0)+1;
  const view=accountToolsView();view.catalog=false;view.detail=null;view.tab=result.kind==='skill'?'skills':'plugins';view.queries[view.tab]='';
  if(accountSettingsExtensionDialogCurrent(token))closeChildDialog();
  await accountReadSettingsExtensions(true);
  if(detail.context===settingsContext())toast('已导入 '+result.name,'ok','settingsTools.imported',{name:result.name});
 }catch(error){
  if(!accountSettingsExtensionDialogCurrent(token))return;
  const unknown=error.code==='mutation_outcome_unknown';
  setStatus(unknown?'importUnknown':'importFailed',unknown?'导入尚未确认。请关闭弹窗，重新加载列表。':'未能完成导入。请关闭弹窗并重新读取清单后再试。');
  const diagnostics=document.getElementById('toolsImportError');
  if(error.message&&diagnostics){
   const locale=window.RunTeamsLocale,key=locale?.errorKey?.(error.message);
   const message=key?locale.t(key,{},error.message):error.message;
   diagnostics.hidden=message===status.textContent;
   diagnostics.textContent=message;
   if(key){diagnostics.dataset.appI18n=key;diagnostics.removeAttribute('translate');}
   else{delete diagnostics.dataset.appI18n;diagnostics.setAttribute('translate','no');}
  }
  button.textContent='已提交';button.setAttribute('data-app-i18n','settingsTools.submitted');
 }
}
function accountToolsAddMenu(anchor){
 openMenu(anchor,[{label:'浏览插件目录',labelKey:'settingsTools.browseCatalog',fn:()=>accountToolsCatalog(true)},{label:'添加 MCP 服务器',labelKey:'settingsTools.addMcp',fn:()=>accountMcpTestOpen(true)},{label:'添加渠道 MCP',labelKey:'settingsTools.addChannelMcp',fn:()=>accountToolsAddGuide('mcp')},{label:'添加技能',labelKey:'settingsTools.addSkill',fn:()=>accountToolsAddGuide('skills')},{divider:true},{label:'重新读取',labelKey:'settingsTools.reload',fn:()=>accountReadSettingsExtensions(true)}],{variant:'settingsSelect',align:'right'});
 const menu=document.getElementById('popmenu');
 menu?.querySelectorAll('[role="menuitemradio"]').forEach(item=>{item.setAttribute('role','menuitem');item.removeAttribute('aria-checked');});
}
function accountToolsAddGuide(kind){
 const detail={key:'guide',context:settingsContext(),token:(S.settingsExtensionDialogSequence||0)+1,commands:[]};S.settingsExtensionDialogSequence=detail.token;S.settingsExtensionDetail=detail;
 const sources=(S.settingsExtensions?.channels||[]).filter(row=>row.ready&&['codex','claude-code'].includes(row.provider));
 if(kind==='mcp')detail.commands=sources.map(row=>({label:row.name||providerDefinition(row.provider)?.label||row.provider,command:accountExtensionCommand(row.runtime?.executable||(row.provider==='codex'?'codex':'claude'),'mcp add --help')}));
 const skill=kind==='skills',title=skill?'添加技能':'添加 MCP 连接',titleKey=skill?'addSkill':'addMcp';
 const body=skill?`<p>${toolsCopy('addSkillHint','将技能放进对应 Agent 的技能目录，再重新加载。')}</p><p>${toolsCopy('addSkillDiscovery','Agent 会自动发现原生技能。插件技能可从插件目录添加。')}</p>`:`<p>${toolsCopy('addMcpHint','在对应 Agent 中添加 MCP 服务器，再重新加载。')}</p>`;
 const commands=detail.commands.map((command,index)=>`<p>${esc(command.label)} <button class="btn"${toolsAttrs('copyCommand')} onclick="accountCopySettingsExtensionCommand(${detail.token},${index})">复制命令</button></p><code class="install-command">${esc(command.command)}</code>`).join('');
 const hint=sources.length?'':`<p>${toolsCopy('connectFirst','请先连接模型渠道。')}</p>`;
 openChildDialog({manageFocus:true,className:'settings-extension-dialog',title,titleKey:'settingsTools.'+titleKey,closeLabelKey:'settingsTools.close',attrs:`role="dialog" aria-modal="true" aria-label="${title}"${toolsAttrs(titleKey,null,'-aria-label')} data-settings-extension-dialog="${detail.token}" onkeydown="accountSettingsExtensionKeydown(event)"`,body:body+commands+hint+'<p id="settingsExtensionCopyStatus" role="status"></p>',footer:`<button class="btn"${toolsAttrs('reload')} onclick="closeChildDialog();accountReadSettingsExtensions(true)">重新读取</button><button class="btn"${toolsAttrs('done')} onclick="closeChildDialog()">完成</button>`});
}
function accountToolsReadonlyState(item,key){
 const status=accountSettingsExtensionStatus(item,key),known=typeof item.enabled==='boolean'&&!item._settingsStale&&S.settingsExtensionsState==='ready'&&!['来源待确认','读取失败','未更新','渠道不可用'].includes(status);
 const name=item.display_name||item.name||item.id||'';
 return known?`<span class="tools-state-control" title="启停由来源 Agent 管理"${toolsAttrs('managed',null,'-title')}><button type="button" class="settings-switch tools-readonly-switch" role="switch" aria-label="${esc(name)}：${item.enabled?'已启用':'已停用'}，由来源 Agent 管理"${toolsAttrs(item.enabled?'managedEnabled':'managedDisabled',{name},'-aria-label')} aria-checked="${item.enabled}" disabled><span></span></button></span>`:`<span class="settings-extension-status">${toolsStatusCopy(status)}</span>`;
}
function accountToolsSourceName(item){
 const channel=accountSettingsExtensionSource(item);
 const name=item.channel_name||channel.name;
 const key=channel.default_name_key==='tools.codexSubscription'&&name===channel.name?channel.default_name_key:'';
 return {name:key?RunTeamsLocale.t(key,{},name):name,key};
}
function accountToolsSourceCopy(item){
 const {name,key}=accountToolsSourceName(item);
 return key?accountAppearanceLabel(key,name):esc(name||'');
}
function accountToolsSourceLogo(item){
 const provider=accountSettingsExtensionProvider(item),{name:source,key}=accountToolsSourceName(item),icon=providerBrandIcon(provider);
 return `<span class="tools-source-logo" role="img" aria-label="${esc(source||'来源待确认')}" title="${esc(source||'来源待确认')}"${key?` data-app-i18n-aria-label="${key}" data-app-i18n-title="${key}"`:source?'':toolsAttrs('unknownSource',null,'-aria-label')+toolsAttrs('unknownSource',null,'-title')}>${icon||ICON('plug')}</span>`;
}
function accountToolsRow(item,key,index){
 const name=item.display_name||item.name||item.id,source=accountToolsSourceName(item).name,skill=key==='skills';
 const origin=({personal:['personal','个人'],system:['system','系统'],project:['project','项目'],plugin:['plugins','插件']})[item.source||item.scope],action=`accountSettingsExtensionDetail('${key}',${index})`;
 const vars={name:name||'',source:source||''},label=name?(source?'viewWithSource':'viewNamed'):'details';
 const detailKey=skill?'skillDetails':'details';
 return `<div class="settings-tool-row ${skill?'settings-skill-row':''}"><button type="button" class="settings-tool-identity" aria-label="查看 ${esc(name||'详情')}"${toolsAttrs(label,vars,'-aria-label')} onclick="${action}"><span class="settings-tool-icon" aria-hidden="true">${accountToolsIcon(item,key)}</span><span class="settings-tool-copy"><span class="settings-tool-name">${name?esc(name):toolsCopy('unnamed','未命名工具')}${accountToolsSourceLogo(item)}</span><span class="settings-tool-description">${item.description?esc(item.description):toolsCopy('noDescription','暂无简介')}</span></span></button><div class="settings-tool-actions">${skill&&origin?`<span class="settings-extension-status">${toolsCopy(...origin)}</span>`:''}${skill||key==='plugins'?accountToolsReadonlyState(item,key):''}<button type="button" class="tools-icon-button" aria-label="查看 ${esc(name||'详情')}" title="${skill?'技能详情':'详情'}"${toolsAttrs(name?'detailsNamed':'details',vars,'-aria-label')}${toolsAttrs(detailKey,null,'-title')} onclick="${action}">${ICON('chev')}</button></div></div>`;
}
function accountToolsMcpGroups(rows){
 const group=(title,items)=>items.length?`<section class="tools-section"><h3>${title}</h3><div class="tools-row-group">${items.map(({item,index})=>{
  const name=item.name||item.id||'';
  return `<div class="tools-mcp-row"><button type="button" class="tools-mcp-name" onclick="accountSettingsExtensionDetail('mcp_servers',${index})"><span>${esc(name)}</span>${accountToolsSourceLogo(item)}</button><div class="settings-tool-actions"><button type="button" class="tools-icon-button" aria-label="查看 ${esc(name)} MCP 配置"${toolsAttrs('mcpConfiguration',{name},'-aria-label')} onclick="accountSettingsExtensionDetail('mcp_servers',${index})">${ICON('settings')}</button>${accountToolsReadonlyState(item,'mcp_servers')}</div></div>`;
 }).join('')}</div></section>`:'';
 return group(toolsCopy('servers','服务器'),rows.filter(({item})=>!item.plugin_id))+group(toolsCopy('fromPlugins','来自插件'),rows.filter(({item})=>item.plugin_id));
}
function accountToolsBack(){const view=accountToolsView(),detail=view.detail;view.detail=null;accountSettingsPaint();const panel=document.getElementById('settingsPanel');if(panel){panel.scrollTop=view.listScroll||0;const index=S.settingsExtensions?.[detail?.key]?.findIndex(item=>accountSettingsExtensionIdentity(item)===detail.identity),action=`accountSettingsExtensionDetail('${detail?.key}',${index})`;[...panel.querySelectorAll('button')].find(button=>button.getAttribute('onclick')===action)?.focus({preventScroll:true});}}
function accountToolsSafeLink(url,label,key){
 try{const u=new URL(url);if(!['https:','http:'].includes(u.protocol))return '';return `<a href="${esc(u.href)}" target="_blank" rel="noopener noreferrer"${key?toolsAttrs(key):''}>${esc(label||u.href)}</a>`;}catch{return '';}
}
function accountToolsDetailPage(detail){
 const item=S.settingsExtensions?.[detail.key]?.find(row=>accountSettingsExtensionIdentity(row)===detail.identity),mcp=detail.key==='mcp_servers',name=item?.display_name||item?.name||item?.id;
 const displayName=name?esc(name):toolsCopy('toolDetails','工具详情');
 const back=mcp?toolsCopy('mcp_servers','MCP'):detail.key==='available_plugins'?toolsCopy('catalog','插件目录'):toolsCopy('plugins','插件');
 const breadcrumb=`<div class="tools-breadcrumb"><button type="button" class="settings-tools-back" onclick="accountToolsBack()">${back}</button>${ICON('chev')}<span>${displayName}</span></div>`;
 if(!item)return `<div class="settings-tools" data-tools-detail="true">${breadcrumb}<div class="settings-tools-empty">${toolsCopy('toolGone','此工具已不在当前清单中。')}</div></div>`;
 const status=['error','loading'].includes(S.settingsExtensionsState)||item._settingsStale?'未更新':detail.key==='available_plugins'?'待安装':accountSettingsExtensionStatus(item,detail.key);
 const facts=rows=>`<div class="tools-row-group tools-facts">${rows.filter(([,value])=>value).map(([label,value])=>`<div class="tools-fact-row"><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</div>`;
 const skills=(S.settingsExtensions?.skills||[]).map((skill,index)=>({skill,index})).filter(({skill})=>String(skill.channel_id)===String(item.channel_id)&&skill.plugin_id===item.id);
 const skillRows=skills.map(({skill,index})=>`<div class="tools-contained-skill"><button type="button" class="settings-tool-identity" onclick="accountSettingsExtensionDetail('skills',${index})"><span class="settings-tool-copy"><span class="settings-tool-name">${esc(skill.name)}</span><span class="settings-tool-description">${skill.description?esc(skill.description):toolsCopy('noDescription','暂无简介')}</span></span></button>${accountToolsReadonlyState(skill,'skills')}<button type="button" class="tools-icon-button" aria-label="查看 ${esc(skill.name)}"${toolsAttrs('detailsNamed',{name:skill.name},'-aria-label')} onclick="accountSettingsExtensionDetail('skills',${index})">${ICON('chev')}</button></div>`).join('');
 const sourceName=accountToolsSourceCopy(item);
 const about=[[toolsCopy('channel','渠道'),sourceName||toolsCopy('unknownSource','来源待确认')],[toolsCopy('status','状态'),toolsStatusCopy(status)]];
 if(mcp)about.push([toolsCopy('transport','连接类型'),item.transport?esc(item.transport):toolsCopy('notProvided','未提供')]);
 else about.push([toolsCopy('category','类别'),esc(item.category||'')],[toolsCopy('developer','开发者'),esc(item.developer_name||'')],[toolsCopy('version','版本'),esc(item.version||'')],[toolsCopy('website','网站'),accountToolsSafeLink(item.homepage_url)],[toolsCopy('privacy','隐私政策'),accountToolsSafeLink(item.privacy_policy_url,'查看隐私政策','viewPrivacy')],[toolsCopy('terms','服务条款'),accountToolsSafeLink(item.terms_url,'查看服务条款','viewTerms')]);
 return `<div class="settings-tools tools-detail-page" data-tools-detail="true">${breadcrumb}<div class="tools-detail-content"><div class="tools-detail-hero">${mcp?'':`<span class="settings-tool-icon tools-hero-icon">${accountToolsIcon(item,detail.key)}</span>`}<div class="tools-detail-title"><h2>${displayName}${mcp?' MCP':''}</h2><p>${item.description?esc(item.description):toolsCopy('noDescription','暂无简介')}</p></div><div class="tools-detail-actions">${!mcp&&item.homepage_url?accountToolsSafeLink(item.homepage_url,'访问网站','visitWebsite'):''}<button class="btn"${toolsAttrs('management')} onclick="accountToolsManageCurrent()">管理方式</button></div></div>${!mcp&&skills.length?`<section class="tools-section"><h3>${toolsCopy('skills','技能')}</h3><div class="tools-row-group">${skillRows}</div></section>`:''}<section class="tools-section"><h3>${mcp?toolsCopy('connectionSettings','连接配置'):toolsCopy('about','关于')}</h3>${facts(about)}</section>${mcp?`<p class="settings-footnote tools-config-note">${toolsCopy('mcpConfigHint','请在对应 Agent 中查看或修改完整配置。')}</p>`:''}${accountToolsNotice()}</div></div>`;
}
function accountToolsManageCurrent(){const page=accountToolsView().detail;if(!page)return;const detail={...page,context:settingsContext(),token:(S.settingsExtensionDialogSequence||0)+1};S.settingsExtensionDialogSequence=detail.token;S.settingsExtensionDetail=detail;accountPaintSettingsExtensionDetail(detail);}
function accountToolsMarkdownSkeleton(){
 return `<span class="sr-only" role="status" data-app-i18n="settingsTools.loadingSkill">正在读取技能正文</span><div class="tools-markdown-skeleton" data-settings-skeleton aria-hidden="true" inert>${Array.from({length:6},()=>'<span class="skeleton-block"></span>').join('')}</div>`;
}
function accountToolsSkillDialog(detail){
 const item=S.settingsExtensions?.skills?.find(row=>accountSettingsExtensionIdentity(row)===detail.identity);if(!item)return;
 const parent=item.plugin_id&&(S.settingsExtensions.plugins||[]).find(row=>String(row.channel_id)===String(item.channel_id)&&row.id===item.plugin_id);detail.resource=parent;detail.commands=[];
 const name=item.display_name||item.name||item.id,available=RunTeamsHost.settings.toolResources&&parent?.has_resources&&!item._settingsStale&&S.settingsExtensionsState==='ready';
 const origin=({personal:['personal','个人'],system:['system','系统'],project:['project','项目'],plugin:['fromPlugins','来自插件']})[item.source];
 const source=[esc(item.channel_name||''),origin?toolsCopy(...origin):''].filter(Boolean).join(' / ');
 const empty=`<div class="tools-skill-unavailable"><p>${toolsCopy('skillBodyUnavailable','技能正文暂不可用')}</p><small>${toolsCopy('skillBodyHint','你仍可查看技能名称和简介。')}</small></div>`;
 openChildDialog({manageFocus:true,className:'settings-extension-dialog tools-skill-dialog',title:name,
  headerHtml:`<span class="settings-tool-icon tools-skill-hero-icon">${accountToolsIcon(item,'skills')}</span><div class="tools-skill-header-actions">${accountToolsReadonlyState(item,'skills')}<button type="button" class="tools-icon-button" aria-label="技能操作"${toolsAttrs('skillActions',null,'-aria-label')} aria-haspopup="menu" onclick="accountToolsSkillMenu(this,${detail.token})">${ICON('more')}</button><button type="button" class="x modal-x" aria-label="关闭技能详情"${toolsAttrs('closeSkill',null,'-aria-label')} onclick="closeChildDialog()">${ICON('x')}</button></div>`,
  attrs:`role="dialog" aria-modal="true" aria-labelledby="settingsSkillTitle" data-settings-extension-dialog="${detail.token}" onkeydown="accountSettingsExtensionKeydown(event)"`,
  body:`<div class="tools-skill-intro"><h2 id="settingsSkillTitle">${esc(name)} ${toolsCopy('skill','技能')}</h2><p>${item.description?esc(item.description):toolsCopy('noDescription','暂无简介')}</p>${source?`<small>${source}</small>`:''}</div><div id="settingsSkillMarkdown" class="tools-skill-markdown doc-reader-prose" aria-busy="${!!available}">${available?accountToolsMarkdownSkeleton():empty}</div><p id="settingsExtensionCopyStatus" class="settings-footnote" role="status"></p>`});
 if(available)accountToolsLoadSkillMarkdown(detail.token);
}
async function accountToolsLoadSkillMarkdown(token){
 const detail=accountSettingsExtensionDialogCurrent(token);if(!detail||detail.key!=='skills')return;const item=S.settingsExtensions?.skills?.find(row=>accountSettingsExtensionIdentity(row)===detail.identity),parent=detail.resource;if(!item||!parent?.has_resources)return;
 const sequence=(detail.readSequence||0)+1;detail.readSequence=sequence;const mutation=S.channelMutationVersion||0;
 const current=()=>detail.readSequence===sequence&&mutation===(S.channelMutationVersion||0)&&accountSettingsExtensionDialogCurrent(token)===detail&&S.settingsExtensions?.skills?.some(row=>accountSettingsExtensionIdentity(row)===detail.identity);
 const host=document.getElementById('settingsSkillMarkdown');if(!host)return;host.setAttribute('aria-busy','true');host.innerHTML=accountToolsMarkdownSkeleton();
 try{const payload=await installedPluginResourcePayload(item.channel_id,parent.id);if(!current())return;const prefix=String(item.plugin_id)+':',folder=String(item.id).startsWith(prefix)?String(item.id).slice(prefix.length):'',path=`/skills/${folder}/SKILL.md`;if(!folder||!Object.hasOwn(payload.files,path))throw Error('missing skill resource');const file=await payload.loadFile(path.slice(1));if(!current()||!host.isConnected)return;if(typeof file?.code!=='string')throw Error('not text');detail.markdown=file.code;const body=file.code.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/,'');const template=document.createElement('template');template.innerHTML=renderMarkdown(body);template.content.querySelectorAll('img').forEach(image=>image.remove());template.content.querySelectorAll('a').forEach(link=>{const href=link.getAttribute('href')||'';if(/^https?:\/\//i.test(href)){link.target='_blank';link.rel='noopener noreferrer';}else{link.replaceWith(...link.childNodes);}});host.replaceChildren(template.content);}
 catch(error){if(current()&&host.isConnected)host.innerHTML=RunTeamsLoadFailure.markup({variant:'section',title:'暂时无法读取技能正文。',
  titleKey:'settingsTools.skillLoadFailed',labelKey:'settingsTools.reload',retry:`accountToolsLoadSkillMarkdown(${token})`});}
 finally{if(current()&&host.isConnected)host.setAttribute('aria-busy','false');}
}
function accountToolsSkillMenu(anchor,token){const detail=accountSettingsExtensionDialogCurrent(token);if(!detail)return;openMenu(anchor,[{label:'复制 Markdown',labelKey:'settingsTools.copyMarkdown',disabled:typeof detail.markdown!=='string',fn:()=>accountToolsCopyMarkdown(token)}],{variant:'settingsSelect'});const menu=document.getElementById('popmenu'),item=menu?.querySelector('[role="menuitemradio"]');item?.setAttribute('role','menuitem');item?.removeAttribute('aria-checked');menu?.addEventListener('keydown',event=>{if(event.key==='Escape'&&!event.isComposing){event.preventDefault();event.stopPropagation();closePop();}});}
async function accountToolsCopyMarkdown(token){
 const detail=accountSettingsExtensionDialogCurrent(token);
 if(typeof detail?.markdown!=='string')return;
 let key='markdownCopied',text='Markdown 已复制';
 try{await navigator.clipboard.writeText(detail.markdown);}
 catch{key='markdownCopyFailed';text='复制失败。请选中正文后手动复制。';}
 if(accountSettingsExtensionDialogCurrent(token)!==detail)return;
 const status=document.getElementById('settingsExtensionCopyStatus');if(!status)return;
 status.textContent=text;status.setAttribute('data-app-i18n','settingsTools.'+key);
 globalThis.RunTeamsLocale?.apply(status);
}
function accountMergeSettingsExtensions(result,previous){
 const merged={...result};for(const key of ['skills','plugins','mcp_servers','available_plugins']){merged[key]=(result[key]||[]).map(item=>({...item}));for(const channel of result.channels||[]){if(!['error','partial'].includes(channel.read_states?.[key==='available_plugins'?'plugins':key]))continue;for(const old of previous?.[key]||[]){if(String(old.channel_id)!==String(channel.id))continue;const same=merged[key].some(item=>String(item.channel_id)===String(old.channel_id)&&String(item.id||item.name)===String(old.id||old.name));if(!same)merged[key].push({...old,_settingsStale:true});}}}return merged;
}
function accountFilterSettingsExtensions(value,selection){
 if(!value)return value;const ids=new Set(selection.split(',').filter(Boolean)),result={...value};
 for(const key of ['channels','skills','plugins','mcp_servers','available_plugins','issues'])result[key]=(value[key]||[]).filter(row=>ids.has(String(key==='channels'?row.id:row.channel_id)));
 return result;
}
async function accountReadSettingsExtensions(force=false){
 const context=settingsContext(),mutation=S.channelMutationVersion||0,selection=environmentConnectedChannelIds().join(','),catalog=S.settingsToolsView?.context===context&&S.settingsToolsView?.catalog===true;
 const scopeKey=deferred=>JSON.stringify([modelChannelData().identity('extensions'),catalog,deferred]);
 const fullScope=scopeKey(false);
 const deferMcp=!force&&!catalog&&S.settingsToolsView?.tab!=='mcp_servers'&&
  S.settingsExtensionsConfirmedScope!==fullScope&&S.settingsExtensionsRead?.scope!==fullScope;
 const scope=scopeKey(deferMcp);
 const pending=S.settingsExtensionsRead;
 if(pending?.scope===scope){
  if(!force||pending.force)return pending.promise;
  await pending.promise;
  if(context!==settingsContext()||mutation!==(S.channelMutationVersion||0))return false;
  return accountReadSettingsExtensions(true);
 }
 if(!force&&S.settingsExtensionsScope===scope&&['ready','error'].includes(S.settingsExtensionsState))return S.settingsExtensionsState==='ready';
 const read={context,mutation,selection,scope,force};S.settingsExtensionsRead=read;S.settingsExtensionsScope=scope;S.settingsExtensions=accountFilterSettingsExtensions(S.settingsExtensions,selection);S.settingsExtensionsState='loading';accountSettingsPaint();
 read.promise=(async()=>{try{const result=await modelChannelData().extensions(force,{settings:true,catalog,deferMcp});if(!result){if(S.settingsExtensionsRead===read){S.settingsExtensionsState='error';S.settingsExtensionsScope='';}return false;}if(context!==settingsContext()||S.settingsExtensionsRead!==read)return false;if(result.error)throw Error(result.error);if(read.mutation!==(S.channelMutationVersion||0))throw Error('渠道已改变，请重新读取');const confirmedSelection=environmentConnectedChannelIds().join(',');S.settingsExtensions=accountMergeSettingsExtensions(accountFilterSettingsExtensions(result,confirmedSelection),S.settingsExtensions);S.settingsExtensionsScope=scopeKey(deferMcp&&result.channels?.some(row=>row.read_states?.mcp_servers==='deferred')===true);S.settingsExtensionsState='ready';S.settingsExtensionsConfirmedScope=S.settingsExtensionsScope;return true;}catch(error){if(context===settingsContext()&&S.settingsExtensionsRead===read)S.settingsExtensionsState='error';return false;}finally{if(S.settingsExtensionsRead===read)S.settingsExtensionsRead=null;if(context===settingsContext())accountSettingsPaint();}})();return read.promise;
}
function accountExtensionCommand(executable,subcommand,argument){
 const windows=/^(?:[a-z]:[\\/]|\\\\)/i.test(executable)||(!executable.startsWith('/')&&/^Win/i.test(globalThis.navigator?.platform||''));
 // PowerShell also treats typographic single quotes as string delimiters.
 const quote=value=>"'"+(windows?String(value).replace(/['\u2018-\u201b]/g,"'$&"):String(value).replaceAll("'","'\"'\"'"))+"'";
 const invocation=(windows?'& ':'')+quote(executable)+' '+subcommand;
 return argument===undefined?invocation:invocation+' -- '+quote(argument);
}
function accountSettingsExtensionCommands(item,key){
 const source=accountSettingsExtensionSource(item),provider=accountSettingsExtensionProvider(item),exe=source.runtime?.executable||({codex:'codex','claude-code':'claude'}[provider]);if(!exe||!['codex','claude-code'].includes(provider)||key==='skills'||item._settingsStale||['error','loading'].includes(S.settingsExtensionsState))return [];
 const id=item.id||item.name;if(!id)return [];
 const command=(subcommand,argument)=>accountExtensionCommand(exe,subcommand,argument);
 if(key==='available_plugins'&&(source.ready!==true||source.read_states?.plugins!=='ready'))return [];
 if(key==='available_plugins')return [{label:'安装插件',labelKey:'installPlugin',command:command(provider==='codex'?'plugin add':'plugin install',id)},{label:'查看管理方式',labelKey:'viewManagement',command:command('plugin --help')}];
 if(key==='plugins')return [{label:'查看管理方式',labelKey:'viewManagement',command:command('plugin --help')},...(provider==='claude-code'?[{label:item.enabled===false?'启用插件':'停用插件',labelKey:item.enabled===false?'enablePlugin':'disablePlugin',command:command(item.enabled===false?'plugin enable':'plugin disable',id)}]:[]),{label:'卸载插件',labelKey:'removePlugin',command:command(provider==='codex'?'plugin remove':'plugin uninstall',id)}];
 return [{label:'查看连接配置',labelKey:'viewConnection',command:command('mcp get',id)},...(accountSettingsExtensionStatus(item,key)==='需要登录'?[{label:'登录此连接',labelKey:'signInConnection',command:command('mcp login',id)}]:[]),{label:'查看管理方式',labelKey:'viewManagement',command:command('mcp --help')}];
}
function accountSettingsExtensionIdentity(item){return JSON.stringify([String(item.channel_id),String(item.id||item.name),String(item.plugin_id||'')]);}
function accountSettingsExtensionDetail(key,index){
 const item=S.settingsExtensions?.[key]?.[index];if(!item)return;if(key!=='skills'){const view=accountToolsView();view.listScroll=document.getElementById('settingsPanel')?.scrollTop||0;view.detail={key,identity:accountSettingsExtensionIdentity(item)};accountSettingsPaint();document.getElementById('settingsPanel').scrollTop=0;document.querySelector('.settings-tools-back')?.focus({preventScroll:true});return;}const detail={key,identity:accountSettingsExtensionIdentity(item),context:settingsContext(),token:(S.settingsExtensionDialogSequence||0)+1};S.settingsExtensionDialogSequence=detail.token;S.settingsExtensionDetail=detail;accountPaintSettingsExtensionDetail(detail);
}
function accountPaintSettingsExtensionDetail(detail){
 if(S.settingsExtensionDetail!==detail||detail.context!==settingsContext())return;
 if(detail.key==='skills'){accountToolsSkillDialog(detail);return;}
 const item=S.settingsExtensions?.[detail.key]?.find(row=>accountSettingsExtensionIdentity(row)===detail.identity),name=item?.display_name||item?.name||item?.id;
 const stale=item&&(['error','loading'].includes(S.settingsExtensionsState)||item._settingsStale);
 const status=item&&(stale?'未更新':detail.key==='available_plugins'?'待安装':accountSettingsExtensionStatus(item,detail.key));
 const commands=item?accountSettingsExtensionCommands(item,detail.key):[];detail.commands=commands;
 const parent=item?.plugin_id&&(S.settingsExtensions?.plugins||[]).find(row=>String(row.channel_id)===String(item.channel_id)&&row.id===item.plugin_id);detail.resource=detail.key==='plugins'?item:parent;
 const channel=item&&(accountToolsSourceCopy(item)||esc(providerDefinition(accountSettingsExtensionProvider(item))?.label||''));
 const version=item?.version?toolsCopy('versionValue','版本 '+item.version,{version:item.version}):'';
 const facts=item?[channel,toolsStatusCopy(status),version].filter(Boolean):[];
 const instruction=detail.key==='mcp_servers'&&status==='需要登录'?toolsCopy('signInAgent','在对应 Agent 中登录，然后重新读取。'):toolsCopy('runCommand','在对应 Agent 的终端中运行命令，然后重新读取。');
 const commandRows=commands.map((command,index)=>`<p>${toolsCopy(command.labelKey,command.label)} <button class="btn"${toolsAttrs('copyCommand')} onclick="accountCopySettingsExtensionCommand(${detail.token},${index})">复制命令</button></p><code class="install-command">${esc(command.command)}</code>`).join('');
 const content=!item?`<p>${toolsCopy('toolGone','此工具已不在当前清单中。')}</p>`:`<p>${item.description?esc(item.description):toolsCopy('noDescription','暂无简介')}</p>${facts.map(value=>'<p class="settings-footnote">'+value+'</p>').join('')}${stale?`<p class="settings-inline-error" role="alert">${toolsCopy('managementStale','清单未更新。请重新读取后再管理。')}</p>`:''}${commands.length?'<p>'+instruction+'</p>':''}${commandRows}`;
 const title=name||'工具详情',loading=S.settingsExtensionsState==='loading';
 const host=openChildDialog({manageFocus:true,className:'settings-extension-dialog',title,titleKey:name?undefined:'settingsTools.toolDetails',closeLabelKey:'settingsTools.close',
  attrs:`role="dialog" aria-modal="true" aria-label="${esc(title)}"${name?'':toolsAttrs('toolDetails',null,'-aria-label')} onkeydown="accountSettingsExtensionKeydown(event)" data-settings-extension-dialog="${detail.token}"`,
  body:content+'<p id="settingsExtensionCopyStatus" class="settings-footnote" role="status"></p>',
  footer:`${RunTeamsHost.settings.toolResources&&detail.resource?.has_resources&&!stale?`<button class="btn"${toolsAttrs('openResources')} onclick="accountSettingsExtensionResources(${detail.token})">打开资源</button>`:''}<button class="btn"${toolsAttrs(loading?'loading':'reload')} onclick="accountRecheckSettingsExtension(${detail.token})" ${loading?'disabled aria-busy="true"':''}>${loading?'正在读取':'重新读取'}</button><button class="btn"${toolsAttrs('close')} onclick="closeChildDialog()">关闭</button>`});
 if(host){const anchor=document.querySelector('.tools-detail-actions button')||document.querySelector('.settings-sidebar [data-settings-tab="tools"]');if(anchor)host._returnFocus=anchor;}
}
function accountSettingsExtensionKeydown(event){if(event.key==='Escape'&&!event.isComposing){event.preventDefault();event.stopPropagation();if(document.getElementById('popmenu'))closePop();else closeChildDialog();}}
function accountSettingsExtensionDocumentKeydown(event){if(document.querySelector('[data-settings-extension-dialog]'))accountSettingsExtensionKeydown(event);}
if(typeof window!=='undefined')window.addEventListener?.('keydown',accountSettingsExtensionDocumentKeydown,true);
function accountSettingsExtensionDialogCurrent(token){const detail=S.settingsExtensionDetail;return detail?.token===token&&detail.context===settingsContext()&&!!document.querySelector('[data-settings-extension-dialog="'+token+'"]')?detail:null;}
async function accountCopySettingsExtensionCommand(token,index){
 const detail=accountSettingsExtensionDialogCurrent(token),command=detail?.commands?.[index]?.command;
 if(!command)return;
 let key='commandCopied',message='命令已复制';
 try{await navigator.clipboard.writeText(command);}
 catch{key='commandCopyFailed';message='无法复制命令。请手动选择并复制。';}
 if(!accountSettingsExtensionDialogCurrent(token))return;
 const status=document.getElementById('settingsExtensionCopyStatus');if(!status)return;
 status.textContent=message;
 status.setAttribute?.('data-app-i18n','settingsTools.'+key);
 globalThis.RunTeamsLocale?.apply(status);
}
async function accountRecheckSettingsExtension(token){const detail=accountSettingsExtensionDialogCurrent(token);if(!detail)return;const pending=accountReadSettingsExtensions(true);accountPaintSettingsExtensionDetail(detail);await pending;if(accountSettingsExtensionDialogCurrent(token))accountPaintSettingsExtensionDetail(detail);}
function accountSettingsExtensionResources(token){const detail=accountSettingsExtensionDialogCurrent(token),item=detail?.resource;if(!RunTeamsHost.settings.toolResources||!item?.has_resources)return;S.environment=S.settingsExtensions;openInstalledPluginResources(item.channel_id,item.id);document.querySelector('.core-package-resources-modal')?.setAttribute('data-settings-tools-resource','');}
