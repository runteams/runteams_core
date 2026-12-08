/* Desktop language foundation: device preference, keyed messages and opt-in DOM.
 * No requests, route changes, document reloads or translation of authored content.
 * The public website has its own independent language preference and catalogs. */
(() => {
 'use strict';
 const storageKey='runteams_language_preference',fallback='zh-CN';
 const valid=value=>['system','zh-CN','en'].includes(value);
 const catalogs=Object.create(null),listeners=new Set();
 const has=(object,key)=>Object.prototype.hasOwnProperty.call(object,key);
 function loadPreference(){
  try{const value=localStorage.getItem(storageKey);if(valid(value))return value;}catch{}
  return valid(window.runteamsNativeLanguage)?window.runteamsNativeLanguage:'system';
 }
 function resolve(value){
  if(value!=='system')return value;
  for(const language of navigator.languages?.length?navigator.languages:[navigator.language||'']){
   if(/^zh(?:-|$)/i.test(language))return 'zh-CN';
   if(/^en(?:-|$)/i.test(language))return 'en';
  }
  return 'en';
 }
 let preference=loadPreference(),language=resolve(preference);
 function register(locale,messages){
  if(!['zh-CN','en'].includes(locale)||!messages||typeof messages!=='object'||Array.isArray(messages))throw new TypeError('Invalid locale catalog');
  const target=catalogs[locale]||(catalogs[locale]=Object.create(null));
  for(const [key,value]of Object.entries(messages)){if(typeof value!=='string')throw new TypeError('Locale messages must be strings');target[key]=value;}
  if(document.readyState!=='loading')apply(document);
 }
 function messageLocale(key){return has(catalogs[language]||{},key)?language:has(catalogs[fallback]||{},key)?fallback:null;}
 function t(key,parameters={},defaultText=key){
  const locale=messageLocale(key),value=locale?catalogs[locale][key]:defaultText;
  return String(value).replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g,(token,name)=>has(parameters,name)&&['string','number'].includes(typeof parameters[name])?String(parameters[name]):token);
 }
 // Known API messages are translated only when displayed. The original
 // response stays available to receipt checks, callers and diagnostics.
 const errorAliases={
  "invalidRequest": ["请求格式无效。", "请求格式不正确。", "Invalid request body", "Malformed JSON", "invalid_request"],
  "incompleteRequest": ["请求不完整。"],
  "requestLength": ["请求长度无效。"],
  "documentGone": ["文档不存在", "文档不存在。", "Document not found", "Document does not exist"],
  "taskGone": ["任务不存在", "任务不存在。", "Task not found"],
  "taskFilesGone": ["任务资料不存在"],
  "fileGone": ["文件不存在", "文件不存在。", "附件不存在", "附件不存在。", "Attachment not found", "File not found"],
  "employeeGone": ["员工不存在", "员工不存在。", "Employee not found"],
  "employeeVersionGone": ["员工冻结版本不存在", "岗位冻结员工版本不存在"],
  "positionEmployeeGone": ["岗位员工不存在"],
  "runGone": ["工作流运行不存在", "运行不存在", "Run not found", "Workflow run not found"],
  "chatGone": ["这段对话已不存在", "会话不存在", "对话不存在", "Chat not found", "Conversation not found"],
  "chatMessageGone": ["要编辑的消息已经不存在，请重新打开当前对话。"],
  "skillGone": ["技能已不存在，请保留当前文件并重新打开"],
  "listingGone": ["市场列表不存在", "Listing not found"],
  "channelGone": ["选用的运行渠道不存在或未启用"],
  "quota": ["Codex 当前额度不足，请稍后再试。"],
  "readTimeout": ["读取超时或已取消，请重试。"],
  "requestChanged": ["请求已更新。", "请求已更新，请重试。"],
  "operationUnknown": ["操作结果尚未确认，请重新读取后再试。"],
  "signIn": ["登录已失效，请重新登录", "登录已失效，请重新登录。", "登录已过期，请重新登录", "登录已过期，请重新登录。"],
  "localWork": ["本机工作暂时无法读取，请重试。"],
  "storageUnavailable": ["local_storage_unavailable"],
  "backupBusy": ["资料正在备份或恢复，请稍后重试。"],
  "localFiles": ["本机资料暂时无法读取或保存，请检查磁盘后重试。"],
  "libraryContinuationBusy": ["正在接续本机资料，请稍后重试。"],
  "continuationRequest": ["接续请求无效。"],
  "languageScope": ["Language preference scope changed"],
  "languageInvalid": ["Invalid communication language"],
  "seatQuote": ["席位报价请求无效。"],
  "seatCount": ["席位数量无效。"],
  "seatChange": ["席位变更请求无效。"],
  "billingDetails": ["付款资料请求无效。"],
  "billingOrder": ["付款请求包含不支持的字段。", "付款操作编号无效。"],
  "billingQuery": ["账单查询参数无效。"],
  "billingUnavailable": ["Supabase 账单服务尚未正确配置。", "Supabase 账单接口尚未部署完整。"],
  "billingCheck": ["支付服务或权益来源尚未就绪，请重新读取后核对。"],
  "billingLocal": ["本机付款恢复记录无法保存或读取。"],
  "billingRoute": ["订阅入口不存在。"],
  "waitingReplyGone": ["找不到等待回复的员工运行"],
  "approvalGone": ["找不到等待处理的审批岗位"],
  "resultSourceGone": ["找不到结果所属的工作，请从员工对话或智能体团队任务打开结果"],
  "insufficientCredit": ["钱包余额不足", "钱包余额不足。", "Insufficient wallet balance"],
  "permissionDenied": ["Permission denied", "权限不足。", "权限不足"],
  "accessDenied": ["Access denied", "访问被拒绝"],
  "backupFile": ["请选择ZIP备份文件。"],
  "backupSize": ["请选择不超过512MB的备份。"],
  "replyUnverified": ["回复状态未能确认，请重新打开对话。"],
  "workPageExpired": ["工作界面已失效，请重新打开。"],
  "workPageChanged": ["原工作使用的运行资源与当前版本不一致。"],
  "workActionUnverified": ["工作界面回执尚未确认，请重新核对。"],
  "reportAttachmentConflict": ["汇报已变化，请重新读取后再添加附件。"],
  "reportEditConflict": ["汇报已变化，请重新读取并合并最新内容后保存。"],
  "otherWindowSaved": ["另一窗口已保存原操作，请重新打开核对。"],
  "continuationOrigin": ["请从当前应用接续资料。"],
  "assetVerifyFailed": ["已下载资源未通过原目录核验，请在资源详情中检查。"],
  "reviewIncomplete": ["结果已有产出，但自动验收未完成"],
  "reviewUnconfirmed": ["结果已有产出，但暂时无法确认是否达到目标"],
  "pipelineChatStart": ["请从智能体团队交办或处理工作，岗位内部对话不能单独启动。"],
  "employeeSetupRequired": ["请先完成员工配置，再发送这项工作。"],
  "oldAttachmentGone": ["原消息中的附件已经不可用，请重新添加"],
  "messageRequired": ["请输入消息或添加附件"],
  "chatAccountChanged": ["登录状态已变化，请重新打开这段对话核对处理状态。"],
  "workFolderOpen": ["工作文件夹未能打开，请重试。"],
  "localFileGone": ["本地文件不存在或暂时无法显示，请确认文件仍在原位置。"],
 };
 const errorKeys=new Map(Object.entries(errorAliases).flatMap(([key,aliases])=>
  aliases.map(alias=>[alias,'serviceError.'+key])));
 function errorKey(message){return errorKeys.get(message)||'';}
 function errorText(message){const key=errorKey(message);return key?t(key,{},message):message;}
 const targets={'data-app-i18n':null,'data-app-i18n-title':'title','data-app-i18n-alt':'alt','data-app-i18n-aria-label':'aria-label','data-app-i18n-aria-description':'aria-description','data-app-i18n-aria-valuetext':'aria-valuetext','data-app-i18n-placeholder':'placeholder','data-app-i18n-data-placeholder':'data-placeholder'};
 const selector=Object.keys(targets).map(key=>'['+key+']').join(',');
 function apply(root){
  if(!root)return;
  const nodes=[...(root.matches?.(selector)?[root]:[]),...(root.querySelectorAll?.(selector)||[])];
  for(const node of nodes){
   if(node.closest('[translate="no"],[data-app-i18n-ignore]'))continue;
   let parameters={};
   try{const value=JSON.parse(node.getAttribute('data-app-i18n-vars')||'{}');if(value&&typeof value==='object'&&!Array.isArray(value))parameters=value;}catch{}
   for(const [marker,attribute]of Object.entries(targets)){
    const key=node.getAttribute(marker);if(!key||!messageLocale(key))continue;
    const value=t(key,parameters);
    if(attribute){if(node.getAttribute(attribute)!==value)node.setAttribute(attribute,value);}
    else if(!node.matches('input,textarea,[contenteditable]')){
     // Text-only opt-in labels: replacing a label never replaces a control or
     // its event handlers. Never put this marker on a mixed-content container.
     if(node.textContent!==value)node.textContent=value;
     node.lang=messageLocale(key);
    }
   }
  }
 }
 function reflectLanguage(){
  document.documentElement.lang=language;
  document.documentElement.dataset.appLanguage=language;
  document.documentElement.dataset.appLanguagePreference=preference;
 }
 function publish(previous,source){
  reflectLanguage();
  apply(document);
  const detail=Object.freeze({preference,language,previousLanguage:previous,source});
  for(const listener of listeners)try{listener(detail);}catch(error){console.error('Language listener failed',error);}
  window.dispatchEvent(new CustomEvent('runteams:languagechange',{detail}));
 }
 function storePreference(value,source){
  if(!valid(value))throw new RangeError('Unsupported language preference');
  let persisted=true;try{localStorage.setItem(storageKey,value);persisted=localStorage.getItem(storageKey)===value;}catch{persisted=false;}
  const previous=language;preference=value;language=resolve(value);publish(previous,source);
  return persisted;
 }
 function setPreference(value){
  const persisted=storePreference(value,'selection');
  const nativeStorage=window.webkit?.messageHandlers?.runteamsLanguage;
  const save=nativeStorage?choice=>nativeStorage.postMessage(choice):window.RunTeamsLocalDesktop?.saveLanguage;
  const nativeSave=save?Promise.resolve().then(()=>save(value)).then(result=>result===true,()=>false):null;
  return Object.freeze({preference,language,persisted,...(nativeSave?{nativeSave}:{})});
 }
 function sync(source){const previous=language;preference=loadPreference();language=resolve(preference);publish(previous,source);}
 const api={storageKey,fallback,t,register,apply,messageLocale,errorKey,errorText,setPreference,restorePreference:value=>storePreference(value,'native'),
  get preference(){return preference;},get language(){return language;},
  onChange(listener){if(typeof listener!=='function')throw new TypeError('Expected a language listener');listeners.add(listener);return()=>listeners.delete(listener);},
  formatNumber(value,options){return new Intl.NumberFormat(language,options).format(value);},
  formatDate(value,options){return new Intl.DateTimeFormat(language,options).format(value);}
 };
 window.RunTeamsLocale=Object.freeze(api);
 for(const [locale,messages]of Object.entries(globalThis.RUNTEAMS_LOCALES||{}))register(locale,messages);
 reflectLanguage();
 // Localize the document title before the desktop host exposes its web area.
 apply(document.head);
 window.addEventListener('storage',event=>{if(event.key===storageKey||event.key===null)sync('storage');});
 window.addEventListener('languagechange',()=>{if(preference==='system'){const previous=language;language=resolve(preference);publish(previous,'system');}});
 function start(){
  apply(document);
  const observer=new MutationObserver(records=>{
   for(const record of records)if(record.type==='attributes')apply(record.target);else for(const node of record.addedNodes)if(node.nodeType===1)apply(node);
  });
  observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:[...Object.keys(targets),'data-app-i18n-vars']});
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
