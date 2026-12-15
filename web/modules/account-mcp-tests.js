/* Trying MCP servers from settings: tool runs, argument editing and Composio accounts. */

function accountMcpTestOpen(add=false){
 const view=accountToolsView();
 view.tab='mcp_servers';view.catalog=false;view.detail=null;
 const state={connections:[],loading:true};view.mcpTests=state;
 accountSettingsPaint();
 document.getElementById('settingsPanel').scrollTop=0;
 document.querySelector('[data-mcp-tests] h2')?.focus({preventScroll:true});
 accountMcpTestLoad(state);
 if(add)accountMcpTestEdit();
}
function accountMcpTestBack(){
 accountToolsView().mcpTests=null;accountSettingsPaint();
 document.querySelector('[onclick="accountMcpTestOpen()"]')?.focus();
}
function accountMcpTestCurrent(state){
 return S.settingsTab==='tools'&&accountToolsView().mcpTests===state&&document.getElementById('settingsMcpConnections');
}
function accountMcpTestPage(){
 if(accountToolsView().mcpTests.composio)return accountComposioPage();
 return `<div class="settings-tools" data-mcp-tests="true"><div class="tools-breadcrumb"><button type="button" class="settings-tools-back" onclick="accountMcpTestBack()">MCP</button>${ICON('chev')}${toolsCopy('mcpTests','连接与测试')}</div><div class="settings-tools-heading">${settingsPageHead(toolsCopy('mcpTests','连接与测试'))}<button type="button" class="btn pri" onclick="accountMcpTestEdit()">${toolsCopy('mcpAddCustom','添加自定义连接')}</button></div><div id="settingsMcpConnections">${accountMcpTestRows(accountToolsView().mcpTests)}</div></div>`;
}
function accountMcpTestRows(state){
 if(state.loading)return `<p role="status" class="settings-footnote">${toolsCopy('loading','正在读取工具清单')}</p>`;
 if(state.error)return RunTeamsLoadFailure.markup({variant:'section',title:'暂时无法读取连接',
  titleKey:'settingsTools.mcpConnectionsReadFailed',labelKey:'settingsTools.reload',
  retry:'accountMcpTestLoad(accountToolsView().mcpTests)'});
 return state.connections.map((row,index)=>{
  if(row.kind==='composio')return `<section class="settings-mcp-connection"><div class="settings-tool-row"><div class="settings-tool-identity"><span class="settings-tool-icon" aria-hidden="true">${ICON('plug')}</span><div class="settings-tool-copy"><h3 class="settings-tool-name">Composio</h3><span class="settings-tool-description">${toolsCopy('composioDescription','浏览应用、连接账号并测试功能')}</span></div></div><div class="settings-tool-actions"><button type="button" class="btn" onclick="accountComposioOpen()">${toolsCopy('composioBrowse','浏览应用')}</button></div></div></section>`;
  const label=row.kind==='sample'?toolsCopy('mcpLocalSample','本机示例 · 无需账号'):row.kind==='preset'?toolsCopy('mcpPreset','官方预置'):esc(row.url);
  const action=row.open?toolsCopy('mcpHideTools','收起'):toolsCopy('mcpViewTools','查看工具');
  return `<section class="settings-mcp-connection"><div class="settings-tool-row"><div class="settings-tool-identity"><span class="settings-tool-icon" aria-hidden="true">${ICON('plug')}</span><div class="settings-tool-copy"><h3 class="settings-tool-name">${row.kind==='sample'?toolsCopy('mcpSampleName',row.name):esc(row.name)}</h3><span class="settings-tool-description">${label}</span></div></div><div class="settings-tool-actions">${row.kind==='sample'?'':`<button type="button" class="btn" onclick="accountMcpTestEdit(${index})">${row.has_token?toolsCopy('mcpCredentials','凭据'):toolsCopy('mcpSetToken','设置令牌')}</button>`}<button type="button" class="btn" aria-expanded="${!!row.open}" aria-controls="settingsMcpDetails_${index}" onclick="accountMcpTestToggle(${index})">${action}</button></div></div><div id="settingsMcpDetails_${index}"${row.open?'':' hidden'}>${row.open?accountMcpTestDetails(row,index):''}</div></section>`;
 }).join('');
}
function accountMcpTestDetails(row,index){
 if(row.loading)return `<p class="settings-footnote" role="status">${toolsCopy('mcpReading','正在读取工具')}</p>`;
 if(row.error)return RunTeamsLoadFailure.markup({variant:'section',title:'暂时无法读取工具',
  titleKey:'settingsTools.mcpToolsReadFailed',labelKey:'settingsTools.reload',retry:`accountMcpTestInspect(${index})`});
 if(!row.tools?.length)return `<p class="settings-footnote">${toolsCopy('mcpNoTools','此连接没有开放工具。')}</p>`;
 return `<div class="settings-mcp-tools">${row.tools.map((tool,i)=>`<div class="settings-mcp-tool"><div class="settings-mcp-tool-heading"><div><strong>${esc(tool.title||tool.name)}</strong>${tool.description?`<p>${esc(tool.description)}</p>`:''}</div><button type="button" class="btn" aria-expanded="false" aria-controls="settingsMcpArgs_${index}_${i}" onclick="accountMcpTestArguments(this,${index},${i})">${toolsCopy('mcpTest','测试')}</button></div><div class="settings-mcp-arguments" id="settingsMcpArgs_${index}_${i}" hidden></div></div>`).join('')}</div>`;
}
async function accountMcpTestRequest(body){
 const result=await api('/api/mcp-connections',body?'POST':undefined,body);
 if(result.error)throw Error(result.error);
 return result;
}
function accountMcpTestUpdate(state,index){
 const host=accountMcpTestCurrent(state);if(!host)return;
 const row=state.connections[index];
 if(row){
  const details=document.getElementById('settingsMcpDetails_'+index);
  const button=details.previousElementSibling.querySelector('[aria-expanded]');
  details.hidden=!row.open;button.setAttribute('aria-expanded',String(!!row.open));
  button.innerHTML=row.open?toolsCopy('mcpHideTools','收起'):toolsCopy('mcpViewTools','查看工具');
  if(row.open&&(row.loading||row.error||!details.querySelector('.settings-mcp-tools')))details.innerHTML=accountMcpTestDetails(row,index);
 }else host.innerHTML=accountMcpTestRows(state);
 globalThis.RunTeamsLocale?.apply(host);
}
async function accountMcpTestLoad(state){
 state.loading=true;state.error='';accountMcpTestUpdate(state);
 try{const previous=state.connections;
  state.connections=(await accountMcpTestRequest()).connections;
  if(!previous.length)state.openSample=true;}
 catch(error){state.error=error.message;}
 finally{
  state.loading=false;accountMcpTestUpdate(state);
  if(state.openSample&&accountMcpTestCurrent(state)){
   state.openSample=false;
   const sample=state.connections.findIndex(row=>row.kind==='sample');
   if(sample>=0)accountMcpTestToggle(sample);
  }
 }
}
function accountMcpTestToggle(index){
 const state=accountToolsView().mcpTests,row=state.connections[index];
 row.open=!row.open;
 if(row.open&&!row.tools&&!row.loading)return accountMcpTestInspect(index);
 accountMcpTestUpdate(state,index);
}
async function accountMcpTestInspect(index){
 const state=accountToolsView().mcpTests,row=state.connections[index];
 row.loading=true;row.error='';accountMcpTestUpdate(state,index);
 try{row.tools=(await accountMcpTestRequest({action:'inspect',id:row.id})).result.tools;}
 catch(error){row.error=error.message;}
 finally{row.loading=false;if(state.connections[index]===row)accountMcpTestUpdate(state,index);}
}
function accountMcpTestArguments(button,index,i){
 const state=accountToolsView().mcpTests,row=state.connections[index],tool=row.tools[i];
 const host=button.closest('.settings-mcp-tool').querySelector('.settings-mcp-arguments');
 host.hidden=!host.hidden;button.setAttribute('aria-expanded',String(!host.hidden));if(host.hidden)return;
 if(!host.childElementCount){
  const properties=Object.entries(tool.inputSchema?.properties||{});
  const example=tool.example||Object.fromEntries(properties.filter(([,field])=>field&&Object.hasOwn(field,'default')).map(([name,field])=>[name,field.default]));
  host.innerHTML=`<form onsubmit="accountMcpTestRun(event,${index},${i})"><label>${toolsCopy('mcpArguments','测试参数（JSON）')}<textarea name="arguments" rows="3" spellcheck="false">${esc(JSON.stringify(example,null,2))}</textarea></label><details><summary>${toolsCopy('mcpSchema','参数说明')}</summary><pre>${esc(JSON.stringify(tool.inputSchema||{},null,2))}</pre></details><div class="settings-mcp-run">${row.kind==='sample'?'':`<span class="settings-footnote">${toolsCopy('mcpRealCall','执行会实际调用服务，可能修改数据。')}</span>`}<button type="submit" class="btn pri">${toolsCopy('mcpRun','执行测试')}</button></div></form><div class="settings-mcp-result" role="status" aria-live="polite"></div>`;
  globalThis.RunTeamsLocale?.apply(host);
 }
 host.querySelector('textarea').focus();
}
async function accountMcpTestRun(event,index,i){
 event.preventDefault();
 const form=event.currentTarget,button=form.querySelector('button[type=submit]'),host=form.nextElementSibling;
 if(button.disabled)return;
 const state=accountToolsView().mcpTests,row=state.connections[index],tool=row.tools[i];
 let args;
 try{args=JSON.parse(form.elements.arguments.value);if(!args||Array.isArray(args)||typeof args!=='object')throw Error();}
 catch{host.innerHTML=toolsCopy('mcpInvalidJson','请输入有效的 JSON 对象。');globalThis.RunTeamsLocale?.apply(host);return;}
 button.disabled=true;host.innerHTML=toolsCopy('mcpTesting','正在测试');globalThis.RunTeamsLocale?.apply(host);
 const started=performance.now();
 try{
  const {result}=await accountMcpTestRequest({action:'test',id:row.id,tool:tool.name,arguments:args});
  if(!host.isConnected||!accountMcpTestCurrent(state))return;
  host.innerHTML=`<strong>${result.isError?toolsCopy('mcpTestFailed','工具返回错误'):toolsCopy('mcpTestPassed','测试成功')}</strong> · ${Math.round(performance.now()-started)} ms<pre>${esc(JSON.stringify(result.structuredContent??result.content??result,null,2))}</pre>`;
 }catch(error){if(host.isConnected&&accountMcpTestCurrent(state))host.textContent=error.message;}
 finally{button.disabled=false;globalThis.RunTeamsLocale?.apply(host);}
}
function accountMcpTestEdit(index){
 const state=accountToolsView().mcpTests,row=state.connections[index];
 const host=openChildDialog({title:row?.name||'添加自定义连接',titleKey:row?undefined:'settingsTools.mcpAddCustom',manageFocus:true,attrs:'role="dialog" aria-modal="true" aria-label="MCP" data-mcp-connection-dialog',showClose:false,
  body:`<form class="settings-mcp-connection-form" id="settingsMcpConnectionForm">${row?`<p class="settings-footnote">${esc(row.url)}</p>`:`<label>${toolsCopy('mcpName','连接名称')}<input required maxlength="80" name="name"></label><label>${toolsCopy('mcpUrl','服务地址')}<input required type="url" name="url" maxlength="2048" placeholder="https://example.com/mcp"></label>`}<label>${toolsCopy('mcpToken','访问令牌（可选）')}<input name="token" type="password" maxlength="8192" autocomplete="off"></label>${row?.id==='slack'?'<p class="settings-footnote">'+toolsCopy('mcpSlackToken','使用已获准调用 Slack MCP 的用户访问令牌。')+'</p>':''}<p id="settingsMcpEditStatus" role="status" class="settings-footnote"></p></form>`,
  footer:`${row?.kind==='custom'?`<button class="btn" type="button" data-mcp-remove>${toolsCopy('mcpRemove','移除连接')}</button>`:''}<button type="button" class="btn" onclick="closeChildDialog()">${toolsCopy('done','完成')}</button><button type="submit" class="btn pri" form="settingsMcpConnectionForm">${toolsCopy('mcpSave','保存')}</button>`});
 globalThis.RunTeamsLocale?.apply(host);
 host.addEventListener('keydown',event=>{if(event.key==='Escape'&&!event.isComposing){event.stopPropagation();closeChildDialog();}});
 const form=host.querySelector('form'),status=host.querySelector('#settingsMcpEditStatus'),submit=host.querySelector('[type=submit]');
 form.querySelector('input')?.focus();
 const save=async body=>{
  if(submit.disabled||!accountMcpTestCurrent(state))return;
  submit.disabled=true;
  try{
   const result=await accountMcpTestRequest(body);
   if(!accountMcpTestCurrent(state))return;
   if(host.isConnected)closeChildDialog();
   await accountMcpTestLoad(state);
   if(result.connection){
    const i=state.connections.findIndex(item=>item.id===result.connection.id);
    if(i>=0&&accountMcpTestCurrent(state))accountMcpTestToggle(i);
   }
  }catch(error){status.textContent=error.message;}
  finally{submit.disabled=false;}
 };
 form.addEventListener('submit',event=>{
  event.preventDefault();const data=new FormData(form),token=data.get('token');
  if(row?.has_token&&!token){status.innerHTML=toolsCopy('mcpEnterToken','请输入新令牌，或选择清除令牌。');globalThis.RunTeamsLocale?.apply(status);return;}
  save(row?{action:'save',id:row.id,token}:{action:'save',name:data.get('name'),url:data.get('url'),token});
 });
 if(row?.has_token){
  const clear=document.createElement('button');clear.type='button';clear.className='btn';clear.innerHTML=toolsCopy('mcpClearToken','清除令牌');submit.before(clear);
  globalThis.RunTeamsLocale?.apply(clear);clear.addEventListener('click',()=>save({action:'save',id:row.id,token:''}));
 }
 host.querySelector('[data-mcp-remove]')?.addEventListener('click',()=>save({action:'remove',id:row.id}));
}

function toolsText(key,fallback){return globalThis.RunTeamsLocale?.t('settingsTools.'+key,{},fallback)??fallback;}

// Composio uses the same device-scoped connection endpoint as custom MCPs.
function accountComposioCurrent(state){return accountToolsView().mcpTests?.composio===state&&S.settingsTab==='tools';}
async function accountComposioRequest(state,action,fields={}){
 const body={id:'composio',action,...fields};
 if(!['status','save'].includes(action))body.revision=state.revision;
 const response=await api('/api/mcp-connections','POST',body);
 if(response.error)throw Object.assign(Error(response.error),{code:response.code||'request_rejected'});
 return response;
}
function accountComposioOpen(){
 const state={loading:true,configured:false,items:[],search:'',cursor:'',revision:''};
 accountToolsView().mcpTests.composio=state;accountSettingsPaint();
 accountComposioInitialize(state);
}
function accountComposioExit(){accountToolsView().mcpTests.composio=null;accountSettingsPaint();}
function accountComposioBack(){
 const state=accountToolsView().mcpTests.composio;
 if(state?.detail){state.detail=null;accountComposioPaint(state);return;}
 accountToolsView().mcpTests.composio=null;accountSettingsPaint();
}
function accountComposioPaint(state){
 if(!accountComposioCurrent(state))return;
 const host=document.getElementById('settingsComposio');if(!host)return;
 host.innerHTML=accountComposioContent(state);globalThis.RunTeamsLocale?.apply(host);
}
function accountComposioPage(){
 return `<div class="settings-tools" data-mcp-tests="composio"><div class="tools-breadcrumb"><button type="button" class="settings-tools-back" onclick="accountComposioExit()">${toolsCopy('mcpTests','连接与测试')}</button>${ICON('chev')}Composio</div><div id="settingsComposio">${accountComposioContent(accountToolsView().mcpTests.composio)}</div></div>`;
}
function accountComposioReadFailure(key,title,retry,retained=false,note=''){
 return RunTeamsLoadFailure.markup({variant:retained?'local':'section',compact:true,title,
  titleKey:'settingsTools.'+key,retry,note,noteKey:note?'settingsTools.composioReconnectHint':undefined});
}
const composioState='accountToolsView().mcpTests.composio';
const composioReload=`accountComposioInitialize(${composioState})`;
function accountComposioListFailure(error,key,title,retry,retained){
 const changed=['stale_connection','not_configured'].includes(error.code);
 return accountComposioReadFailure(key,title,changed?composioReload:retry,retained,changed?'API Key 已变化':'');
}
function accountComposioContent(state){
 if(state.loading)return `<p class="settings-footnote" role="status">${toolsCopy('composioLoading','正在读取 Composio')}</p>`;
 if(state.statusError)return `${settingsPageHead('Composio')}${accountComposioReadFailure('composioStatusFailed','无法读取 Composio 连接',composioReload)}`;
 if(state.detail)return accountComposioDetail(state);
 const setup=`<form class="settings-mcp-connection-form" onsubmit="accountComposioSave(event)"><label>Composio API Key<input name="key" type="password" required autocomplete="off" maxlength="8192" placeholder="${state.configured?'••••••••':'API Key'}"></label><p class="settings-footnote">${toolsCopy('composioKeyHint','密钥存于本机。应用授权和工具调用由 Composio 云端处理。')}</p><div class="settings-composio-actions"><a class="btn" href="https://dashboard.composio.dev/" target="_blank" rel="noopener noreferrer">${toolsCopy('composioGetKey','获取 API Key')}</a><button class="btn pri" type="submit">${toolsCopy('composioSaveKey','验证并保存')}</button>${state.configured?`<button class="btn" type="button" onclick="accountComposioEdit(false)">${toolsCopy('composioCancel','取消')}</button>`:''}</div><p role="status" data-composio-key-status class="settings-footnote"></p></form>`;
 return `<div class="settings-tools-heading">${settingsPageHead('Composio')}${state.configured?`<button class="btn" onclick="accountComposioEdit(true)">${toolsCopy('composioChangeKey','更换 API Key')}</button>`:''}</div>
 ${!state.configured||state.editKey?setup:''}
 ${state.error?`<p class="settings-tools-notice" role="alert">${esc(state.error)} <button class="btn" onclick="accountComposioInitialize(accountToolsView().mcpTests.composio)">${toolsCopy('reload','重新读取')}</button></p>`:''}
 ${state.configured&&!state.editKey?`<p class="settings-footnote">${toolsCopy('composioCatalogHint','目录来自 Composio。选择应用后可连接账号，并逐项测试功能。')}</p><form class="settings-composio-search" onsubmit="accountComposioSearch(event)"><input name="search" type="search" aria-label="${esc(toolsText('composioSearchApps','搜索应用'))}" placeholder="Gmail、Slack、Instagram、TikTok" value="${esc(state.search)}"><button class="btn" type="submit">${toolsCopy('composioSearch','搜索')}</button></form><div class="settings-composio-actions settings-composio-quick">${['gmail','slack','instagram','tiktok'].map(name=>`<button class="btn" onclick="accountComposioQuick('${name}')">${esc(name==='gmail'?'Gmail':name==='slack'?'Slack':name==='instagram'?'Instagram':'TikTok')}</button>`).join('')}</div><div id="settingsComposioCatalog">${accountComposioCatalog(state)}</div><button class="btn settings-composio-disconnect" onclick="accountComposioRemove(this)">${toolsCopy('composioRemoveKey','移除本机 API Key')}</button>`:''}`;
}
function accountComposioCatalog(state){
 const count=state.total==null?'':`<p class="settings-footnote">${toolsCopy('composioCount','已显示 {shown} / {total} 个应用',{shown:state.items.length,total:state.total})}</p>`;
 return `${count}${state.items.map((item,index)=>`<section class="settings-mcp-connection"><div class="settings-tool-row"><div class="settings-tool-identity"><span class="settings-tool-icon" aria-hidden="true">${esc(item.name.slice(0,1))}</span><div class="settings-tool-copy"><h3 class="settings-tool-name">${esc(item.name)}</h3><p class="settings-tool-description">${esc(item.description)}</p><span class="settings-footnote">${item.tools_count==null?'':toolsCopy('composioToolCount','{count} 个功能',{count:item.tools_count})} · ${item.no_auth?toolsCopy('composioNoAuth','无需应用账号'):item.managed_auth?toolsCopy('composioManaged','支持托管授权'):toolsCopy('composioOwnAuth','需要应用凭据或自有授权配置')}</span></div></div><button class="btn" onclick="accountComposioSelect(${index})">${toolsCopy('composioViewTools','查看功能')}</button></div></section>`).join('')}
 ${state.busy?`<p class="settings-footnote" role="status">${toolsCopy('composioLoading','正在读取 Composio')}</p>`:state.listError?accountComposioListFailure(state.listError,'composioCatalogFailed','无法读取应用目录',`accountComposioCatalogLoad(${composioState},${state.listError.more})`,!!state.items.length):!state.items.length?`<p class="settings-footnote">${toolsCopy('composioEmpty','没有找到应用，请换个关键词。')}</p>`:''}
 ${state.cursor&&!state.busy&&!state.listError?`<button class="btn" onclick="accountComposioCatalogLoad(accountToolsView().mcpTests.composio,true)">${toolsCopy('composioMore','加载更多')}</button>`:''}`;
}
async function accountComposioInitialize(state){
 state.loading=true;state.statusError=false;state.detail=null;state.requestGeneration=(state.requestGeneration||0)+1;
 accountComposioPaint(state);
 try{
  const value=await accountComposioRequest(state,'status');
  if(typeof value.configured!=='boolean'||typeof value.revision!=='string')throw Error();
  Object.assign(state,value,{error:'',items:[],cursor:'',listError:null,total:null,editKey:false,busy:false});
 }catch{state.statusError=true;}
 finally{state.loading=false;accountComposioPaint(state);}
 if(state.statusError||!accountComposioCurrent(state))return;
 if(state.configured)await accountComposioCatalogLoad(state);
}
function accountComposioEdit(edit){const state=accountToolsView().mcpTests.composio;state.editKey=edit;accountComposioPaint(state);}
async function accountComposioSave(event){
 event.preventDefault();const form=event.currentTarget,button=form.querySelector('[type=submit]'),status=form.querySelector('[data-composio-key-status]');
 const state=accountToolsView().mcpTests.composio;if(button.disabled)return;
 button.disabled=true;status.innerHTML=toolsCopy('composioValidating','正在验证 API Key');globalThis.RunTeamsLocale?.apply(status);
 try{const result=await accountComposioRequest(state,'save',{token:form.elements.key.value.trim()});
  form.elements.key.value='';if(!accountComposioCurrent(state))return;
  Object.assign(state,result,{editKey:false,error:'',items:[],cursor:''});accountComposioPaint(state);await accountComposioCatalogLoad(state);
 }catch(error){status.textContent=error.message;}finally{button.disabled=false;}
}
async function accountComposioRemove(button){
 const state=accountToolsView().mcpTests.composio;button.disabled=true;
 try{Object.assign(state,await accountComposioRequest(state,'remove'),{items:[],cursor:'',error:'',busy:false,requestGeneration:(state.requestGeneration||0)+1});accountComposioPaint(state);}
 catch(error){state.error=error.message;accountComposioPaint(state);}
}
async function accountComposioCatalogLoad(state,more=false){
 const generation=(state.requestGeneration||0)+1;state.requestGeneration=generation;
 state.busy=true;state.listError='';if(!more){state.items=[];state.cursor='';state.total=null;}
 const paint=()=>{if(!accountComposioCurrent(state)||state.detail)return;const host=document.getElementById('settingsComposioCatalog');if(host){host.innerHTML=accountComposioCatalog(state);globalThis.RunTeamsLocale?.apply(host);}};paint();
 try{const value=await accountComposioRequest(state,'catalog',{search:state.search,cursor:more?state.cursor:''});
  if(state.requestGeneration!==generation)return;
  if(!Array.isArray(value.items))throw Error();
  state.items=more?[...state.items,...value.items.filter(row=>!state.items.some(old=>old.slug===row.slug))]:value.items;state.cursor=value.next_cursor||'';state.total=value.total_items;
 }catch(error){if(state.requestGeneration===generation)state.listError={code:error.code,more};}
 finally{if(state.requestGeneration===generation){state.busy=false;paint();}}
}
function accountComposioSearch(event){event.preventDefault();const state=accountToolsView().mcpTests.composio;state.search=event.currentTarget.elements.search.value.trim();accountComposioCatalogLoad(state);}
function accountComposioQuick(name){const state=accountToolsView().mcpTests.composio;state.search=name;accountComposioPaint(state);accountComposioCatalogLoad(state);}
function accountComposioSelect(index){
 const state=accountToolsView().mcpTests.composio;
 state.detail={...state.items[index],tools:[],cursor:'',search:'',accounts:[],accountsLoading:true};
 accountComposioPaint(state);accountComposioLoadTools(state);accountComposioAccounts(state);
}
function accountComposioDetail(state){
 const item=state.detail;
 return `<button type="button" class="settings-tools-back" onclick="accountComposioBack()">${toolsCopy('composioAllApps','返回应用列表')}</button><div class="settings-tools-heading">${settingsPageHead(esc(item.name))}</div><p class="settings-footnote">${esc(item.description)}</p><div id="settingsComposioAccounts">${accountComposioAccountRows(item)}</div><form class="settings-composio-search" onsubmit="accountComposioToolSearch(event)"><input type="search" name="search" aria-label="${esc(toolsText('composioSearchTools','搜索功能'))}" placeholder="${esc(toolsText('composioSearchTools','搜索功能'))}" value="${esc(item.search)}"><button class="btn" type="submit">${toolsCopy('composioSearch','搜索')}</button></form><div id="settingsComposioTools">${accountComposioToolRows(item)}</div>`;
}
function accountComposioAccountRows(item){
 return `<div class="settings-composio-accounts"><div class="settings-composio-actions"><button type="button" class="btn" onclick="accountComposioConnect(this)">${toolsCopy('composioConnect','连接账号')}</button>${item.accountsError&&!item.accountsLoading?'':`<button type="button" class="btn" onclick="accountComposioAccounts(accountToolsView().mcpTests.composio)"${item.accountsLoading?' disabled':''}>${toolsCopy('composioRefresh','刷新授权状态')}</button>`}</div>
 ${item.accountsLoading?`<p class="settings-footnote" role="status">${toolsCopy('composioAccountsLoading','正在读取账号')}</p>`:item.accountsError?accountComposioListFailure(item.accountsError,'composioAccountsFailed','无法读取应用账号',`accountComposioAccounts(${composioState})`,false):item.accounts.length?`<label>${toolsCopy('composioAccount','测试账号')}<select onchange="accountToolsView().mcpTests.composio.detail.account=this.value"><option value="">${toolsCopy('composioChooseAccount','请选择账号')}</option>${item.accounts.map(row=>`<option value="${esc(row.id)}"${row.status!=='ACTIVE'||row.disabled?' disabled':''}${row.id===item.account?' selected':''}>${esc(row.name)} · ${esc(row.status)}</option>`).join('')}</select></label>`:`<p class="settings-footnote">${item.no_auth?toolsCopy('composioNoAuth','无需应用账号'):toolsCopy('composioNotConnected','尚未连接账号。无需认证的功能可直接测试。')}</p>`}
 <div data-composio-connect-result role="status">${item.connectError?esc(item.connectError):item.authUrl?`<a class="btn pri" href="${esc(item.authUrl)}" target="_blank" rel="noopener noreferrer">${toolsCopy('composioAuthorize','前往授权')}</a><p class="settings-footnote">${toolsCopy('composioReturn','完成后回到这里，点击刷新授权状态。')}</p>`:''}</div></div>`;
}
function accountComposioToolRows(item){
 return `${item.tools.map((row,index)=>`<div class="settings-mcp-tool" data-composio-tool="${esc(row.name)}"><div class="settings-mcp-tool-heading"><div><strong>${esc(row.title)}</strong><p>${esc(row.description)}</p><span class="settings-footnote">${row.no_auth?toolsCopy('composioNoAuth','无需应用账号'):toolsCopy('composioNeedsAccount','需要已授权账号')}</span></div><button type="button" class="btn" aria-expanded="false" aria-controls="composioArgs_${index}" onclick="accountComposioArguments(this,${index})">${toolsCopy('mcpTest','测试')}</button></div><div class="settings-mcp-arguments" id="composioArgs_${index}" hidden></div></div>`).join('')}
 ${item.busy?`<p class="settings-footnote" role="status">${toolsCopy('mcpReading','正在读取工具')}</p>`:item.toolsError?accountComposioListFailure(item.toolsError,'composioToolsFailed','无法读取应用功能',`accountComposioLoadTools(${composioState},${item.toolsError.more})`,!!item.tools.length):!item.tools.length?`<p class="settings-footnote">${toolsCopy('composioNoTools','没有找到功能，请换个关键词。')}</p>`:''}
 ${item.cursor&&!item.busy&&!item.toolsError?`<button class="btn" onclick="accountComposioLoadTools(accountToolsView().mcpTests.composio,true)">${toolsCopy('composioMore','加载更多')}</button>`:''}`;
}
async function accountComposioAccounts(state){
 const item=state.detail;if(!item)return;item.accountsLoading=true;
 const paint=()=>{if(!accountComposioCurrent(state)||state.detail!==item)return;const host=document.getElementById('settingsComposioAccounts');if(host){host.innerHTML=accountComposioAccountRows(item);globalThis.RunTeamsLocale?.apply(host);}};paint();
 try{const {accounts}=await accountComposioRequest(state,'accounts',{toolkit:item.slug});
  if(!Array.isArray(accounts))throw Error();
  item.accounts=accounts;item.accountsError=null;
  if(!item.accounts.some(row=>row.id===item.account&&row.status==='ACTIVE'&&!row.disabled))item.account='';
  if(item.accounts.filter(row=>row.status==='ACTIVE'&&!row.disabled).length===1)item.account=item.accounts.find(row=>row.status==='ACTIVE'&&!row.disabled).id;
 }catch(error){item.accountsError={code:error.code};item.account='';}
 finally{item.accountsLoading=false;paint();}
}
async function accountComposioConnect(button){
 const state=accountToolsView().mcpTests.composio,item=state.detail;button.disabled=true;item.connectError='';
 try{const result=await accountComposioRequest(state,'connect',{toolkit:item.slug});item.authUrl=result.redirect_url;}
 catch(error){item.connectError=error.message;}
 finally{if(accountComposioCurrent(state)&&state.detail===item){const host=document.getElementById('settingsComposioAccounts');host.innerHTML=accountComposioAccountRows(item);globalThis.RunTeamsLocale?.apply(host);}}
}
async function accountComposioLoadTools(state,more=false){
 const item=state.detail,generation=(item.requestGeneration||0)+1;item.requestGeneration=generation;item.busy=true;item.toolsError='';
 if(!more){item.tools=[];item.cursor='';}
 const paint=()=>{if(!accountComposioCurrent(state)||state.detail!==item)return;const host=document.getElementById('settingsComposioTools');const previous=[...host.querySelectorAll('[data-composio-tool]')];host.innerHTML=accountComposioToolRows(item);host.querySelectorAll('[data-composio-tool]').forEach((node,i)=>{if(previous[i]?.dataset.composioTool===node.dataset.composioTool)node.replaceWith(previous[i]);});globalThis.RunTeamsLocale?.apply(host);};paint();
 try{const value=await accountComposioRequest(state,'tools',{toolkit:item.slug,search:item.search,cursor:more?item.cursor:''});
  if(item.requestGeneration!==generation)return;
  if(!Array.isArray(value.items))throw Error();
  item.tools=more?[...item.tools,...value.items.filter(row=>!item.tools.some(old=>old.name===row.name))]:value.items;item.cursor=value.next_cursor||'';
 }catch(error){if(item.requestGeneration===generation)item.toolsError={code:error.code,more};}
 finally{if(item.requestGeneration===generation){item.busy=false;paint();}}
}
function accountComposioToolSearch(event){event.preventDefault();const state=accountToolsView().mcpTests.composio;state.detail.search=event.currentTarget.elements.search.value.trim();accountComposioLoadTools(state);}
function accountComposioArguments(button,index){
 const state=accountToolsView().mcpTests.composio,item=state.detail,row=item.tools[index],host=document.getElementById('composioArgs_'+index);
 host.hidden=!host.hidden;button.setAttribute('aria-expanded',String(!host.hidden));if(host.hidden||host.childElementCount)return;
 const example=Object.fromEntries(Object.entries(row.inputSchema.properties||{}).filter(([,field])=>Object.hasOwn(field,'default')).map(([name,field])=>[name,field.default]));
 host.innerHTML=`<form onsubmit="accountComposioRun(event,${index})"><label>${toolsCopy('mcpArguments','测试参数（JSON）')}<textarea name="arguments" rows="5" spellcheck="false">${esc(JSON.stringify(example,null,2))}</textarea></label><details><summary>${toolsCopy('mcpSchema','参数说明')}</summary><pre>${esc(JSON.stringify(row.inputSchema,null,2))}</pre></details><div class="settings-mcp-run"><span class="settings-footnote">${toolsCopy('mcpRealCall','执行会实际调用服务，可能修改数据。')}</span><button type="submit" class="btn pri">${toolsCopy('mcpRun','执行测试')}</button></div></form><div class="settings-mcp-result" role="status" aria-live="polite"></div>`;
 globalThis.RunTeamsLocale?.apply(host);host.querySelector('textarea').focus();
}
async function accountComposioRun(event,index){
 event.preventDefault();const form=event.currentTarget,button=form.querySelector('[type=submit]'),host=form.nextElementSibling;
 if(button.disabled)return;
 const state=accountToolsView().mcpTests.composio,item=state.detail,row=item.tools[index];let args;
 try{args=JSON.parse(form.elements.arguments.value);if(!args||Array.isArray(args)||typeof args!=='object')throw Error();}
 catch{host.innerHTML=toolsCopy('mcpInvalidJson','请输入有效的 JSON 对象。');globalThis.RunTeamsLocale?.apply(host);return;}
 if(!row.no_auth&&!item.account){host.innerHTML=toolsCopy('composioChooseAccount','请选择账号');globalThis.RunTeamsLocale?.apply(host);return;}
 const fields={toolkit:item.slug,tool:row.name,version:row.version,account:row.no_auth?'':item.account,arguments:args};
 const fingerprint=JSON.stringify(fields);
 // A lost browser response reuses the same admission instead of resending a write.
 if(form.composioUnknown){host.innerHTML=toolsCopy('composioUnknown','结果待确认。请先在原应用中检查。重新进入应用会发起新的调用。');globalThis.RunTeamsLocale?.apply(host);return;}
 if(form.composioFingerprint!==fingerprint||!form.composioOperation){form.composioOperation=crypto.randomUUID();form.composioFingerprint=fingerprint;}
 button.disabled=true;host.innerHTML=toolsCopy('mcpTesting','正在测试');globalThis.RunTeamsLocale?.apply(host);
 try{const {result}=await accountComposioRequest(state,'test',{...fields,operation_id:form.composioOperation});
  if(!host.isConnected||!accountComposioCurrent(state)||state.detail!==item)return;
  const label=result.result_type==='completed'?toolsCopy('mcpTestPassed','测试成功'):result.result_type==='input_required'?toolsCopy('composioInputRequired','服务要求额外确认，此次尚未执行'):result.result_type==='blocked'?toolsCopy('composioBlocked','调用被服务策略阻止'):toolsCopy('mcpTestFailed','工具返回错误');
  host.innerHTML=`<strong>${label}</strong> · ${result.elapsed_ms} ms<pre>${esc(JSON.stringify(result,null,2))}</pre>`;form.composioOperation=null;
 }catch(error){form.composioUnknown=['outcome_unknown','mutation_outcome_unknown'].includes(error.code)||!error.code;host.textContent=error.message;}
 finally{button.disabled=false;globalThis.RunTeamsLocale?.apply(host);}
}
