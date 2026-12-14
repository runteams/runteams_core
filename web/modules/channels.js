/* Model channels: readiness, setup guide, sign-in, usage and the channel list. */
function modelChannelData(){return RunTeamsModelChannels.client(S,(path,options={})=>options.method?api(path,options.method,options.body):api(path),()=>workspaceAccountCacheToken());}
function syncChannelsFromEnvironment(env){RunTeamsModelChannels.syncEnvironment(S,env);}
function markEnvironmentChannelDisconnected(id){if(!S.environment||!Array.isArray(S.environment.channels))return;const row=S.environment.channels.find(item=>String(item.id)===String(id));if(!row)return;row.ready=false;row.status="disabled";row.runtime={...(row.runtime||{}),authenticated:false};if(S.environment.counts)S.environment.counts.ready_channels=S.environment.channels.filter(item=>item.ready||item.status==="ready").length;syncChannelsFromEnvironment(S.environment);saveEnvironmentSnapshot(S.environment);if(S.settingsTab==='tools'&&typeof accountReadSettingsExtensions==='function')accountReadSettingsExtensions();}
function refreshEnvironmentAfterChannelChange(){const pending=_environmentWarmPromise;return pending?pending.catch(()=>false).then(()=>warmEnvironment(true,false)):warmEnvironment(true,false);}
function applyChannelUsageAvailability(previousAvailability=null){
  let changed=previousAvailability!==null&&previousAvailability!==JSON.stringify(S.channels.map(c=>[String(c.id),modelChannelAvailable(c)]));
  changed=RunTeamsModelChannels.applyUsage(S)||changed;
  if(!changed)return;
  if(S.settingsTab==='tools'&&typeof accountReadSettingsExtensions==='function')accountReadSettingsExtensions();
  const pop=typeof document!=="undefined"?document.getElementById("popmenu"):null;
  if(pop?.classList.contains("runtime-popover"))window.dispatchEvent(new Event("runteams:model-catalog-updated"));
  else if(typeof _runtimeCselCleanup!=="undefined"&&_runtimeCselCleanup||pop)closePop();
  if(!S.chatId||S.chatId==="new")normalizeConversationModelConfig(S.chatCfg);
  const panels=new Set([S.conversationPanel,...Object.values(S.conversationPanelsByWorkspace||{}),...Object.values(S.conversationPanelsByChat||{})].filter(Boolean));
  panels.forEach(panel=>normalizeConversationModelConfig(panel));
  if(!S.booting)render();
  refreshModelCatalog(true,{background:S.modelCatalogReady}).then(()=>{if(!S.booting)render();}).catch(()=>{});
}
function hasReadyAgentChannel(){return (S.channels||[]).some(channel=>channel.enabled&&agentChannelState(channel).ready);}
function needsAgentSetup(){const known=!!(S.environment&&Array.isArray(S.environment.channels))||(S.channels||[]).some(channel=>!!channel.probe);return known&&!hasReadyAgentChannel();}
let _agentSetupContinuation=null;
let _agentSetupRequirement=null,_agentGuideReturnFocus=null;
function agentChannelState(channel){return RunTeamsModelChannels.connection(S,channel);}
function allSupportedAgentChannelsReady(){const providers=providerDefinitions();return !!providers.length&&providers.every(item=>{const channel=(S.channels||[]).find(row=>row.provider===item.id);if(!channel||!channel.enabled)return false;const state=agentChannelState(channel);return state.known&&state.ready;});}
function agentChannelLabel(channel){return channel&&(channel.provider_label||channel.name)||environmentProvider(channel&&channel.provider);}
function agentSelectionIssue(channelId,model,options={}){return RunTeamsModelChannels.selectionIssue(S,channelId,model,options);}

function persistentAgentWarningMarkup(channelId,model,detail){const issue=agentSelectionIssue(channelId,model);if(!issue)return "";const copy=modelChannelGuideCopy(issue),encoded=encodeURIComponent(String(model||""));return `<div class="persistent-agent-warning">${ICON("info")}<span><b data-app-i18n="${copy.titleKey}"${copy.titleVars?` data-app-i18n-vars="${esc(JSON.stringify(copy.titleVars))}"`:''}>${esc(copy.title)}</b><small${detail?'':' data-app-i18n="modelChannel.configUnavailable"'}>${esc(detail||"当前配置会保留，请先处理模型渠道问题再继续。")}</small></span><button type="button" onclick="openModelChannelGuide({channelId:${channelId==null?"null":Number(channelId)},model:decodeURIComponent('${encoded}')})" data-app-i18n="modelChannel.repair">处理</button></div>`;}

function agentErrorIssue(error,options={}){
  const text=String(error&&error.message||error||"").trim();
  if(!text)return null;
  const provider=options.provider||providerFromText(text),providerBlocked=!!provider&&/(未登录|未连接|不可用|认证|授权|not logged in|unavailable|authentication)/i.test(text);
  const blocked=providerBlocked||/(模型渠道|模型供应商|模型目录|模型不可用|模型不存在|不支持当前模型|可用的模型|Agent CLI[^。\n]*(?:未登录|不可用)|model[^\n]*(?:not found|unavailable|unsupported)|provider[^\n]*unavailable|authentication[^\n]*(?:required|expired)|not logged in)/i.test(text);
  if(!blocked)return null;
  const channel=options.channelId!=null?S.channels.find(item=>String(item.id)===String(options.channelId)):provider?S.channels.find(item=>item.provider===provider):null;
  return {reason:/(模型目录|模型不可用|模型不存在|不支持当前模型|model[^\n]*(?:not found|unavailable|unsupported))/i.test(text)?"model":"channel",channel,provider,model:options.model||"",error:text};
}
function agentRequirementSatisfied(channel){const requirement=_agentSetupRequirement;if(!requirement)return true;if(requirement.channelId!=null&&String(requirement.channelId)!==String(channel&&channel.id))return false;if(requirement.provider&&requirement.provider!==channel?.provider)return false;return true;}
function clearAgentSetupContinuation(){_agentSetupContinuation=null;_agentSetupRequirement=null;}
function continueAfterAgentSetup(channel){if(!agentRequirementSatisfied(channel))return;const continuation=_agentSetupContinuation,guide=document.getElementById('modelChannelGuideHost');clearAgentSetupContinuation();if(guide)closeModelChannelGuide();if(!continuation)return;setTimeout(()=>continuation(),0);}
function closeModelChannelGuide(){
 clearAgentSetupContinuation();const host=document.getElementById('modelChannelGuideHost');if(!host)return;
 closeChildDialog();closePop();host.remove();
 if(_agentGuideReturnFocus?.isConnected)_agentGuideReturnFocus.focus({preventScroll:true});_agentGuideReturnFocus=null;
}
function modelChannelAttrs(key,vars,attribute=''){
  return ` data-app-i18n${attribute}="modelChannel.${key}"${vars?` data-app-i18n-vars="${esc(JSON.stringify(vars))}"`:''}`;
}
function modelChannelText(key,text,vars){return `<span${modelChannelAttrs(key,vars)}>${esc(text)}</span>`;}
function modelChannelGuideCopy(issue={}){
  const name=issue.channel?agentChannelLabel(issue.channel):issue.provider?providerShortLabel(issue.provider):'',specific=!!name&&name!=="模型渠道";
  const copy=(title,titleKey,subtitle,subtitleKey,vars)=>({title,titleKey:'modelChannel.'+titleKey,titleVars:vars,subtitle,subtitleKey:'modelChannel.'+subtitleKey,subtitleVars:vars});
  if(issue.reason==='catalog')return copy('暂时无法读取模型列表','catalogTitle','原来的模型选择已保留。请检查渠道连接后重试。','catalogBody');
  if(issue.reason==='model')return specific?copy('所选模型不可用','modelTitle',`${name} 目前未提供所选模型。`,'providerModelBody',{name}):copy('所选模型不可用','modelTitle','目前没有可用的模型。','modelBody');
  if(specific)return copy(`${name} 暂时不可用`,'providerTitle',`请检查 ${name} 是否已连接，或重新登录。`,'providerBody',{name});
  return copy('连接模型渠道','connectTitle','连接后，RunTeams 会使用对应应用的登录状态和订阅。','connectBody');
}
function openModelChannelGuide(options={}){
  const issue=options.issue||agentSelectionIssue(options.channelId,options.model,options)||{reason:options.reason||"channel",provider:options.provider||""},copy=modelChannelGuideCopy(issue);
  _agentSetupContinuation=typeof options.continuation==="function"?options.continuation:null;
  _agentSetupRequirement={channelId:issue.channel&&issue.channel.id||options.channelId||null,provider:issue.provider||options.provider||""};
  const previous=document.getElementById('modelChannelGuideHost');
  if(!previous)_agentGuideReturnFocus=document.activeElement;else previous.remove();closePop();
  const host=document.createElement('div');host.id='modelChannelGuideHost';
  host.innerHTML=dialogMarkup({className:'model-channel-guide',scrimClass:'model-channel-guide-scrim',...copy,closeLabelKey:'modelChannel.close',attrs:`role="dialog" aria-modal="true" aria-label="${esc(copy.title)}" data-app-i18n-aria-label="${copy.titleKey}"${copy.titleVars?` data-app-i18n-vars="${esc(JSON.stringify(copy.titleVars))}"`:''}`,closeAction:'closeModelChannelGuide()',body:channelListMarkup('model_channel_guide_list',{appearance:'plain'}),footer:'<div class="grow"></div><button type="button" class="btn ghost" onclick="closeModelChannelGuide()" data-app-i18n="modelChannel.later">稍后处理</button>'});
  host.addEventListener('keydown',event=>{
   if(event.isComposing||event.defaultPrevented||document.getElementById('popmenu'))return;
   if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeModelChannelGuide();return;}
   if(event.key!=='Tab')return;
   const items=[...host.querySelectorAll('button:not([disabled]),a[href],[tabindex="0"]')].filter(item=>item.getClientRects().length),first=items[0],last=items[items.length-1];
   if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
  });
  document.body.appendChild(host);host.querySelector('.modal-x')?.focus({preventScroll:true});refreshSettingsChannels();return host;
}
function ensureAgentSelection(options={}){
  const issue=options.issue||(options.any?needsAgentSetup()&&{reason:"channel"}:agentSelectionIssue(options.channelId,options.model,options));
  if(!issue)return true;openModelChannelGuide({...options,issue});return false;
}
function handleAgentChannelError(error,options={}){const issue=agentErrorIssue(error,options);if(!issue)return false;openModelChannelGuide({...options,issue});return true;}
let _environmentWarmPromise=null;

function providerDefinitions(){if((S.providerCatalog||[]).length)return S.providerCatalog;const seen=new Set(),items=[];(S.channels||[]).forEach(channel=>{if(!channel.provider||seen.has(channel.provider))return;seen.add(channel.provider);const label=channel.provider_label||channel.name||channel.provider;items.push({id:channel.provider,label,short_label:label,brand:channel.provider,icon:channel.provider,initial:String(label).slice(0,1).toUpperCase()});});return items;}
function providerDefinition(value){return providerDefinitions().find(item=>String(item.id)===String(value))||null;}
function providerShortLabel(value){const item=providerDefinition(value);return item&&(item.short_label||item.label)||value||"模型渠道";}
function providerTone(value){const item=providerDefinition(value);return item&&item.brand||String(value||"provider").replace(/[^a-z0-9_-]/gi,"-");}
function providerInitial(value){const item=providerDefinition(value);return item&&item.initial||providerShortLabel(value).slice(0,1).toUpperCase();}
function providerListText(short=false){return providerDefinitions().map(item=>short?(item.short_label||item.label):item.label).filter(Boolean).join("、")||"模型渠道";}
function providerFromText(text){const value=String(text||"").toLowerCase();const match=providerDefinitions().find(item=>[item.id,item.label,item.short_label].some(label=>label&&value.includes(String(label).toLowerCase())));return match&&match.id||"";}
function providerCommand(provider,key,replacements={}){const item=providerDefinition(provider),template=String(item&&item[key]||"");return Object.entries(replacements).reduce((value,[name,replacement])=>value.replaceAll(`{${name}}`,replacement),template);}

function providerBrandIcon(provider,label=""){
 const definition=providerDefinition(provider),key=String(definition&&definition.icon||provider||"").toLowerCase(),icon=(window.RunTeamsProviderIcons||{})[key];
 if(!icon)return "";
 if(icon.src)return `<img class="provider-brand-icon" src="${esc(icon.src)}" alt="${esc(label)}">`;
 const accessibility=label?` role="img" aria-label="${esc(label)}"`:' aria-hidden="true"',transform=icon.transform?` transform="${icon.transform}"`:"";
 return `<svg class="provider-brand-icon" viewBox="${icon.viewBox}"${accessibility}><path d="${icon.path}" fill="${icon.fill}"${transform}></path></svg>`;
}
async function openAgentChannels(){await openChannels();}
async function openChannels(options={}){
  clearAgentSetupContinuation();
  openSettingsPage('channels',{returnFocus:options.returnFocus});
}
async function accountRefreshChannels(button){
 if(S.channelSettingsRefreshing)return;
 const focused=!!button&&document.activeElement===button,container=button?.closest('.channel-list');
 S.channelSettingsRefreshing=true;S.channelSettingsError='';accountSettingsPaint();renderChannels(false);
 if(focused&&container?.isConnected&&document.activeElement===document.body)container.focus({preventScroll:true});
 try{const mutation=S.channelMutationVersion||0,result=await modelChannelData().channels();if(!result)return;if(result.error||!Array.isArray(result.channels))throw Error('渠道记录不可用');
  if(mutation===(S.channelMutationVersion||0)&&!(S.channels||[]).length)S.channels=result.channels;
  for(const channel of S.channels||[]){const latest=result.channels.find(row=>String(row.id)===String(channel.id));if(latest&&mutation===(S.channelMutationVersion||0)&&!channel.connecting&&!channel.removing)RunTeamsModelChannels.applyChannel(S,channel,latest);}
  await Promise.allSettled([refreshChannelUsage(true),refreshModelCatalog(true),refreshOpenChannelStatuses()]);
 }catch(error){S.channelSettingsError='渠道信息暂时无法更新';}
 finally{
  S.channelSettingsRefreshing=false;accountSettingsPaint();renderChannels(false);
  if(focused&&container?.isConnected&&(document.activeElement===container||document.activeElement===document.body)){
   (container.querySelector('[data-channel-list-retry]')||container).focus({preventScroll:true});
  }
 }
}
function refreshSettingsChannels(){
  if(!(S.channels||[]).length)return accountRefreshChannels();
  syncChannelsFromEnvironment(S.environment);
  renderChannels(false);
  refreshChannelUsage(false);
  refreshOpenChannelStatuses();
  if(!S.modelCatalog.length)refreshModelCatalog(false).then(accountRefreshModelDefaults).catch(()=>{});
}
function closeChannels(){accountSettingsClose();}
function channelUsageFor(channelId){return RunTeamsModelChannels.usage(S,channelId);}
function channelRemainingLabel(value){if(value===null||value===undefined||String(value).trim()==="")return "";const numeric=Number(value);return Number.isFinite(numeric)&&numeric>=0&&numeric<=100?`${Math.round(numeric)}%`:"";}
function channelUsageDateTime(value,locale,compact=false){
 const raw=String(value??"").trim();if(!raw)return "";
 const numeric=Number(raw),date=Number.isFinite(numeric)&&numeric>0?new Date(numeric>1e12?numeric:numeric*1000):new Date(raw);
 if(Number.isNaN(date.getTime()))return "";
 return date.toLocaleString(locale,{month:compact?'numeric':'long',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:locale==='en'});
}
function channelUsageSummary(channel,state,idPrefix){
 const usageUrl=channel.account_usage_url;
 if(usageUrl){
  const balance=state.usage?.status==='ready'?state.usage.remaining_credits:null;
  const credits=typeof balance==='string'?balance.split('.')[0]:'';
  const text=credits
   ?modelChannelText('creditsRemaining',`剩余 ${credits} 积分`,{credits})
   :channel.provider==='kimi-code'?modelChannelText('viewQuota','查看额度'):modelChannelText('viewCredits','查看积分');
  return `<div class="channel-usage-inline"><a class="channel-balance" href="${esc(usageUrl)}" target="_blank" rel="noopener noreferrer">${text}</a></div>`;
 }
 const pending=S.channelUsageLoading||state.usagePending;
 const usage=state.usage,remaining=usage?.status==='ready'?channelRemainingLabel(usage.remaining_percent):'',reset=usage?.status==='ready'?usage.resets_at:null;
 const retryKey=`${idPrefix}-${channel.id}-usage`,retrying=pending&&RunTeamsLoadFailure.isPending(retryKey);
 if(channel.provider==='codex'&&(retrying||!pending&&!remaining)){
  const listId=idPrefix==='settingsChannel'?'channel_list':'model_channel_guide_list';
  const [labelKey,label]=retrying?['quotaLoading','正在读取额度和重置时间']:['quotaUnavailable','暂时无法读取额度'];
  const retry=RunTeamsLoadFailure.button({variant:'local',key:retryKey,retry:'refreshChannelUsage(true)',
   focusFallback:`#${listId} [data-channel-id="${Number(channel.id)}"] .channel-more`});
  return `<div class="channel-usage-inline" role="group" aria-label="${label}" title="${label}"${modelChannelAttrs(labelKey,null,'-aria-label')}${modelChannelAttrs(labelKey,null,'-title')}>${retry}</div>`;
 }
 if(pending)return '<div class="channel-usage-inline" role="status" aria-label="正在读取额度和重置时间" data-app-i18n-aria-label="modelChannel.quotaLoading" aria-busy="true"><span class="channel-balance" aria-hidden="true"><span class="skeleton-block channel-quota-skeleton"></span></span><span class="channel-reset" aria-hidden="true"><span class="skeleton-block channel-reset-skeleton"></span></span></div>';
 const resetDate={zh:channelUsageDateTime(reset,'zh-CN',true),en:channelUsageDateTime(reset,'en',true)};
 const resetTitle={zh:channelUsageDateTime(reset,'zh-CN'),en:channelUsageDateTime(reset,'en')};
 function detail(locale){
  const english=locale==='en';
  return (usage?.windows||[]).map(window=>{
   const name=window.label||(english?'Usage':'额度'),percent=channelRemainingLabel(window.remaining_percent),when=channelUsageDateTime(window.resets_at,locale);
   return [name,percent?(english?`${percent} remaining`:`剩余 ${percent}`):'',when?(english?`Resets ${when}`:`重置于 ${when}`):''].filter(Boolean).join(' ');
  }).join(english?' · ':'；');
 }
 const details={zh:detail('zh-CN'),en:detail('en')},titleKey=details.zh?'localized':remaining?'quotaRemaining':'quotaUnavailable',titleVars=details.zh?details:remaining?{remaining}:null;
 return `<div class="channel-usage-inline" title="${esc(details.zh||(remaining?'剩余 '+remaining:'暂时无法读取额度'))}"${modelChannelAttrs(titleKey,titleVars,'-title')}><span class="channel-balance">${modelChannelText('remaining','剩余')}<span>${esc(remaining||'—')}</span></span><span class="channel-reset" title="${esc(resetTitle.zh?'重置于 '+resetTitle.zh:'暂时无法读取额度重置时间')}"${modelChannelAttrs(resetTitle.zh?'resetDate':'resetUnavailable',resetTitle.zh?resetTitle:null,'-title')}>${resetDate.zh?modelChannelText('localized',resetDate.zh,resetDate):'<span>—</span>'}${modelChannelText('reset','重置')}</span></div>`;
}
function channelCardsMarkup(loading,idPrefix="settingsChannel"){
 const order=channel=>providerDefinition(channel.provider)?.ui_order??(channel.provider==='codex'?10:999);
 return [...RunTeamsModelChannels.rows(S)].sort((a,b)=>order(a)-order(b)).map(channel=>{
  const state=RunTeamsModelChannels.presentation(S,channel),probe=channel.probe||{},missing=probe.status==='missing',ready=accountChannelConnected(channel),busy=state.connectionPending||!!(loading&&!channel.probe),id=Number(channel.id),name=channel.provider_label||channel.name;
  const raw=String(probe.version||''),version=raw.match(/\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?/),versionLabel=version?'v'+version[0]:raw;
  const actionKey=channel.removeUnknown?'checkStatus':missing?'install':channel.statusReadError?'retry':channel.loginPending?'signIn':ready?'':'connect';
  const actionLabels={install:'安装',checkStatus:'重试',retry:'重试',signIn:'登录',connect:'连接'};
  const action=channel._settingsPlaceholder||!actionKey?'':`<button type="button" class="btn channel-connect" aria-busy="${busy}" onclick="${actionKey==='install'?'accountSettingsChannelInstall':'accountConnectChannel'}(${id})"${busy?' disabled':''}${modelChannelAttrs(actionKey)}>${actionLabels[actionKey]}</button>`;
  const more=channel._settingsPlaceholder||missing?'':`<button type="button" class="btn ghost channel-more" aria-label="“${esc(name)}”的更多操作"${modelChannelAttrs('more',{name},'-aria-label')} aria-haspopup="menu" aria-expanded="false" data-menu-trigger="quiet" onclick="accountChannelMenu(event,${id})" onkeydown="accountChannelMenuKey(event,${id})"${busy?' disabled':''}>${ICON('more')}</button>`;
  const statusCopy=channel.removing?(channel.removeUnknown?['checkingDisconnect','正在读取断开状态']:['disconnecting','正在断开连接']):channel.connecting&&!channel.loginStatusPending?['connecting','正在连接']:['connectionLoading','正在检测渠道连接'];
  const controls=state.connectionPending?`<span class="channel-control-skeleton" role="status" aria-label="${statusCopy[1]}"${modelChannelAttrs(statusCopy[0],null,'-aria-label')} aria-busy="true"><span class="skeleton-block channel-action-skeleton" aria-hidden="true"></span><span class="skeleton-block channel-more-skeleton" aria-hidden="true"></span></span>`:action+more;
  const versionMarkup=state.installationPending?'<span class="skeleton-block channel-version-skeleton" role="status" aria-label="正在读取安装状态和版本" data-app-i18n-aria-label="modelChannel.installationLoading" aria-busy="true"></span>':!missing&&versionLabel?`<small class="channel-version" title="${esc(raw)}">${esc(versionLabel)}</small>`:'';
  const usageMarkup=ready&&!state.connectionPending?channelUsageSummary(channel,state,idPrefix):'';
  return `<div id="${esc(idPrefix)}_${esc(channel.provider||String(channel.id))}" class="channel-card${ready?' linked':''}" data-channel-id="${channel._settingsPlaceholder?'':esc(id)}" data-channel-state="${state.installationPending?'installation-loading':state.connectionPending?'connection-loading':missing?'not-installed':channel.statusReadError?'error':ready?'connected':'disconnected'}"><span class="channel-logo ${providerTone(channel.provider)}">${providerBrandIcon(channel.provider,name)||esc(providerInitial(channel.provider))}</span><div class="channel-main"><div class="channel-name"><span class="channel-name-label">${esc(name)}</span>${versionMarkup}</div></div><div class="channel-actions">${usageMarkup}${controls}</div></div>`;
 }).join('');
}
function renderChannels(loading){
 const lists=['channel_list','model_channel_guide_list'].map(id=>document.getElementById(id)).filter(Boolean);if(!lists.length)return;
 for(const list of lists){const next=list.cloneNode(false);next.innerHTML=settingsChannelContents(loading,list.id==='channel_list'?'settingsChannel':'guideChannel');RunTeamsLocale.apply(next);accountChannelReconcile(list,next);}
 const menu=document.querySelector('.channel-account-menu'),channel=menu&&S.channels.find(c=>String(c.id)===menu.dataset.channelId);
 if(menu&&(!channel||!_popAnchor?.isConnected||_popAnchor.disabled||menu.dataset.identity!==JSON.stringify([accountChannelConnected(channel),accountChannelIdentity(channel)])))closePop();
 if(document.getElementById('settingsWorkspace')&&S.settingsTab==='channels')accountRefreshModelDefaults();
}

async function connectChannel(id){
 const c=S.channels.find(x=>x.id===id);if(!c||c.connecting||c.removing)return;
 const sequence=(c.changeSequence||0)+1;c.changeSequence=sequence;S.channelMutationVersion=(S.channelMutationVersion||0)+1;
 const context=workspaceAccountCacheToken(),current=()=>context===workspaceAccountCacheToken()&&S.channels.includes(c)&&c.changeSequence===sequence;
 c.connecting=true;c.operationError='';c.statusReadError=false;renderChannels(false);
 try{
  const r=await modelChannelData().connect(id);if(!r||!current())return;
  if(r.error)throw Object.assign(Error(r.error),{code:r.code});
  if(!r.channel||String(r.channel.id)!==String(id)||![true,1].includes(r.channel.enabled)||!r.channel.probe?.status)throw Error('连接结果尚未确认，请重新检测。');
  RunTeamsModelChannels.applyChannel(S,c,r.channel);
  if(RunTeamsModelChannels.nativeReady(c)){
   c.loginPending=false;if(S.channelUsage?.channels)S.channelUsage={...S.channelUsage,channels:S.channelUsage.channels.filter(row=>String(row.channel_id)!==String(id))};
   await Promise.allSettled([refreshChannelUsage(true),refreshEnvironmentAfterChannelChange(),refreshModelCatalog(true)]);
   if(!current())return;
   if(!accountChannelConnected(c))throw Error(channelUsageFor(c.id)?.detail||c.probe?.detail||'连接验证未通过，请稍后重试。');
   c.connecting=false;render();if(document.getElementById('channel_list')||document.getElementById('model_channel_guide_list'))renderChannels(false);toast('渠道已连接','ok','modelChannel.connected',{name:agentChannelLabel(c)});continueAfterAgentSetup(c);return;
  }
  if(r.requires_login&&c.probe?.status==='login_required'){c.loginPending=true;c.connecting=false;if(document.getElementById('channel_list')||document.getElementById('model_channel_guide_list'))renderChannels(false);toast('请在终端登录，返回后会自动检测。','info','modelChannel.signInNeeded',{name:agentChannelLabel(c)});pollChannelLogin(id);if(typeof accountChannelLoginHelp==='function')accountChannelLoginHelp(id);return;}
  throw Error(c.probe?.detail||'暂时无法连接渠道。');
 }catch(error){if(current()){c.connecting=false;const unknown=error.code==='mutation_outcome_unknown'||/尚未确认/.test(error.message||'');if(unknown)c.statusReadError=true;c.operationError=unknown?'连接结果待确认，请先重新检测当前渠道状态。':error.message||'暂时无法连接 Agent，请检查 Agent 是否已安装并登录，再重新检测。';renderChannels(false);
   const key=unknown?'connectionUnknown':c.probe?.status==='missing'?'runtimeMissing':c.probe?.status==='incompatible'?'runtimeIncompatible':'connectionFailed';
   toast(c.operationError,'err','modelChannel.'+key,{name:agentChannelLabel(c)});}}
 finally{if(current()){c.connecting=false;if(document.getElementById('channel_list')||document.getElementById('model_channel_guide_list'))renderChannels(false);}}
}
async function copyChannelLoginCommand(id){const c=S.channels.find(x=>x.id===id),command=c&&c.login_command||"";if(!command)return;try{await navigator.clipboard.writeText(command);toast("已复制登录命令","ok","modelChannel.copied");}catch(e){toast("无法复制登录命令。请选中命令后手动复制。","err","modelChannel.copyFailed");}}
async function checkChannelLogin(id){
 const channel=S.channels.find(row=>row.id===id);
 if(!channel||channel.connecting||channel.removing||channel.loginProbeBusy)return;
 const context=workspaceAccountCacheToken(),current=()=>context===workspaceAccountCacheToken()&&S.channels.includes(channel),wasPending=channel.loginPending;
 channel.connecting=true;
 try{
  const ready=await probeChannelLoginState(id);
  if(!current())return;
  const name=agentChannelLabel(channel),status=channel.probe?.status;
  if(ready&&accountChannelConnected(channel)){
   if(document.getElementById('modelChannelGuideHost'))continueAfterAgentSetup(channel);
   if(!wasPending)toast('渠道已连接','ok','modelChannel.connected',{name});
  }else if(channel.statusReadError||status==='error'){
   toast('暂时无法读取渠道状态。请重新检测。','err','modelChannel.checkFailed',{name});
  }else if(status==='missing'){
   toast('未找到 CLI。安装后再重新检测。','err','modelChannel.runtimeMissing',{name});
  }else if(status==='incompatible'){
   toast('CLI 版本不兼容。更新后再重新检测。','err','modelChannel.runtimeIncompatible',{name});
  }else if(!channel.enabled&&status==='disabled'&&channel.probe.installed){
   toast('已检测到 CLI。选择“连接”继续。','info','modelChannel.runtimeFound',{name});
  }else if(status==='login_required'){
   toast('还未检测到登录。','info','modelChannel.signInPending',{name});
  }else if(channel.enabled&&!wasPending){
   toast('连接验证未通过。请重新检测。','err','modelChannel.connectionFailed',{name});
  }
 }finally{
  channel.connecting=false;
  if(current()&&(document.getElementById('channel_list')||document.getElementById('model_channel_guide_list')))renderChannels(false);
 }
}
async function probeChannelLoginState(id,connectionOnly=false){
 const c=S.channels.find(x=>x.id===id);if(!c||c.loginProbeBusy||c.removing)return false;
 const sequence=c.changeSequence||0,context=workspaceAccountCacheToken(),current=()=>context===workspaceAccountCacheToken()&&S.channels.includes(c)&&(c.changeSequence||0)===sequence;
 const wasReady=RunTeamsModelChannels.nativeReady(c),wasPending=!!c.loginPending,wasConnecting=!!c.connecting;c.loginProbeBusy=true;c.loginStatusPending=true;if(document.getElementById('channel_list')||document.getElementById('model_channel_guide_list'))renderChannels(false);
 try{
  const r=await modelChannelData().probe(id,connectionOnly);if(!r||!current())return false;
  if(r.error||!r.channel||String(r.channel.id)!==String(id)||![true,false,0,1].includes(r.channel.enabled)||!r.channel.probe?.status||r.channel.probe.status==='error')throw Error('状态未能更新，请重新检测。');
  RunTeamsModelChannels.applyChannel(S,c,r.channel);c.loginStatusPending=false;c.statusReadError=false;c.operationError='';const ready=RunTeamsModelChannels.nativeReady(c);
  if(ready){c.connecting=false;c.loginPending=false;}else if(!c.enabled)c.loginPending=false;else if(!c.loginPending)c.connecting=false;
  if(document.getElementById('channel_list')||document.getElementById('model_channel_guide_list'))renderChannels(false);
  if(ready&&(wasPending||channelUsageFor(c.id)?.code==='authentication_failed'))await refreshChannelUsage(true);
  if(ready&&(channelCatalog(c).status!=='ready'||!wasReady&&(wasPending||wasConnecting))){
   const reads=[refreshModelCatalog(true,{background:S.modelCatalogReady})];
   if(wasPending||wasConnecting)reads.push(refreshEnvironmentAfterChannelChange());
   await Promise.allSettled(reads);if(!current())return false;render();if(document.getElementById('channel_list')||document.getElementById('model_channel_guide_list'))renderChannels(false);
  }
  if(ready&&wasPending){if(typeof document.querySelector==='function'&&document.querySelector('.channel-login-dialog[data-channel-login="'+Number(id)+'"]'))closeChildDialog();if(accountChannelConnected(c)){toast('渠道已连接','ok','modelChannel.connected',{name:agentChannelLabel(c)});continueAfterAgentSetup(c);}else toast('连接验证未通过，请稍后重试。','err','modelChannel.connectionFailed',{name:agentChannelLabel(c)});}
  return ready;
 }catch(error){if(current()){c.statusReadError=true;c.probe={...c.probe,status:'error',detail:'状态未能更新，请重新检测。'};if(document.getElementById('channel_list')||document.getElementById('model_channel_guide_list'))renderChannels(false);}return false;}
 finally{c.loginStatusPending=false;c.loginProbeBusy=false;if(current()&&(document.getElementById('channel_list')||document.getElementById('model_channel_guide_list')))renderChannels(false);}
}
function refreshPendingChannelLogins(){(S.channels||[]).filter(c=>c.loginPending).forEach(c=>probeChannelLoginState(c.id));}
function refreshOpenChannelStatuses(){
 return Promise.allSettled((S.channels||[]).filter(c=>c.enabled).map(c=>
  probeChannelLoginState(c.id,['codex','minimax-code'].includes(c.provider)&&!c.loginPending&&!c.connecting)));
}
async function pollChannelLogin(id){
  const c=S.channels.find(x=>x.id===id);if(!c)return;
  const sequence=c.changeSequence||0;
  if(c.loginPolling===sequence+1)return;c.loginPolling=sequence+1;
  for(let i=0;i<150&&c.loginPending;i++){
    await new Promise(resolve=>setTimeout(resolve,2000));
    if(!c.loginPending||!S.channels.includes(c)||(c.changeSequence||0)!==sequence)break;
    if(await probeChannelLoginState(id))break;
  }
  if(c.loginPolling===sequence+1)c.loginPolling=false;if((c.changeSequence||0)===sequence&&c.loginPending){c.loginPending=false;c.connecting=false;}if(document.getElementById("channel_list")||document.getElementById("model_channel_guide_list"))renderChannels(false);
}
async function removeChannel(id){
 const c=S.channels.find(x=>x.id===id);if(!c||c.removing||c.connecting)return;
 const previousProbe=c.probe;c.removing=true;c.loginPending=false;c.changeSequence=(c.changeSequence||0)+1;S.channelMutationVersion=(S.channelMutationVersion||0)+1;
 const sequence=c.changeSequence,context=workspaceAccountCacheToken(),current=()=>context===workspaceAccountCacheToken()&&S.channels.includes(c)&&c.changeSequence===sequence;
 c.operationError='';renderChannels(false);
 const checking=!!c.removeUnknown;
 try{
  const r=checking?await modelChannelData().channels():await modelChannelData().disconnect(id);if(!r||!current())return;
  if(r.error)throw Object.assign(Error(r.error),{code:r.code});
  const channel=c.removeUnknown?r.channels?.find(row=>String(row.id)===String(id)):r.channel;
  if(!channel||String(channel.id)!==String(id)||![false,0].includes(channel.enabled)){
   if(c.removeUnknown&&[true,1].includes(channel?.enabled)){c.removeUnknown=false;throw Object.assign(Error('渠道仍处于连接状态，可以再次断开。'),{code:'connection_still_active'});}
   throw Object.assign(Error('移除结果尚未确认，请重新读取。'),{code:'mutation_outcome_unknown'});
  }
  Object.assign(c,channel);c.removeUnknown=false;c.statusReadError=false;c.probe=previousProbe?{...previousProbe,status:'disabled',authenticated:false}:null;c.connecting=false;c.loginPending=false;markEnvironmentChannelDisconnected(id);normalizeConversationModelConfig(S.chatCfg);const panels=new Set([S.conversationPanel,...Object.values(S.conversationPanelsByWorkspace||{}),...Object.values(S.conversationPanelsByChat||{})].filter(Boolean));panels.forEach(normalizeConversationModelConfig);render();if(document.getElementById('channel_list')||document.getElementById('model_channel_guide_list'))renderChannels(false);refreshEnvironmentAfterChannelChange();
  toast('渠道已断开，原模型选择已保留。','info','modelChannel.disconnected',{name:agentChannelLabel(c)});
 }catch(error){if(current()){if(error.code==='mutation_outcome_unknown')c.removeUnknown=true;c.operationError=c.removeUnknown?'暂时无法确认是否已断开，请重试。':error.message||'无法断开连接。请重试。';if(checking||!c.removeUnknown)toast(c.operationError,'err','modelChannel.'+(c.removeUnknown?'disconnectUnknown':error.code==='connection_still_active'?'connectionStillActive':'disconnectFailed'));}}
 finally{if(current()){c.removing=false;if(document.getElementById('channel_list')||document.getElementById('model_channel_guide_list'))renderChannels(false);}}
 if(!checking&&current()&&c.removeUnknown)return removeChannel(id);
}
