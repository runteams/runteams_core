/* Choices and snapshots kept in this browser: theme, sidebar, models, drafts and open tabs. */
function loadDocOutlineCollapsed(){try{return localStorage.getItem(DOC_OUTLINE_KEY)!=="0";}catch(e){return true;}}
function loadDocVersionsOpen(){try{return localStorage.getItem(DOC_VERSIONS_KEY)==="1";}catch(e){return false;}}
function loadDocImageScalePref(){try{return localStorage.getItem(DOC_IMAGE_SCALE_KEY)==="actual";}catch(e){return false;}}
function loadAccountPrefs(){try{const theme=localStorage.getItem("runteams_device_theme");return {theme:['light','dark','system'].includes(theme)?theme:'system'};}catch(error){return {theme:"system"};}}
function saveAccountPrefs(){let written=false;try{const theme=S.account.theme||"system";localStorage.setItem("runteams_device_theme",theme);written=true;if(localStorage.getItem("runteams_device_theme")!==theme)throw Error("主题未确认");if(S.appearanceSaveFailures)delete S.appearanceSaveFailures.theme;return true;}catch(error){const message=written?"主题已应用。请重新读取，确认是否已保存。":"主题已应用，但未能保存。";S.appearanceSaveFailures={...S.appearanceSaveFailures,theme:{value:S.account.theme,readOnly:written,message}};if(typeof document==='undefined'||!document.getElementById?.('appearanceSaveNotice'))toast(message,"err",written?"appearance.themeSaveUnknown":"appearance.themeSaveFailed");return false;}}
function loadEnvironmentSnapshot(){try{const value=JSON.parse(localStorage.getItem(ENVIRONMENT_SNAPSHOT_KEY)||"null");return value&&Array.isArray(value.channels)?value:null;}catch(e){return null;}}
function saveEnvironmentSnapshot(value){try{localStorage.setItem(ENVIRONMENT_SNAPSHOT_KEY,JSON.stringify(value));}catch(e){}}
function loadChatModelPrefs(){try{const value=JSON.parse(localStorage.getItem(CHAT_MODEL_PREFS_KEY)||"null");return value&&typeof value==="object"?{channel_id:value.channel_id??null,by_channel:value.by_channel&&typeof value.by_channel==="object"?value.by_channel:{}}:{channel_id:null,by_channel:{}};}catch(e){return {channel_id:null,by_channel:{}};}}
// Persisted metadata is restored only into the scoped display projection.
// It cannot seed live connection or send readiness after a reload.
function loadModelCatalogSnapshot(){return [];}
function saveModelCatalogSnapshot(channels){if(S._modelCatalogPendingIds?.size)return;try{const display=RunTeamsModelChannels.displaySnapshot(S,channels);if(display){S.modelDisplaySnapshot=display;localStorage.setItem(MODEL_CATALOG_SNAPSHOT_KEY,JSON.stringify({saved_at:Date.now(),channels:channels||[],display}));}}catch(e){}}
function restoreModelCatalogDisplay(){try{return RunTeamsModelChannels.restoreDisplay(S,JSON.parse(localStorage.getItem(MODEL_CATALOG_SNAPSHOT_KEY)||'null')?.display);}catch(error){return false;}}

function loadRailPinnedChats(){try{const value=JSON.parse(workspaceBusinessStorage.getItem(RAIL_PINNED_CHATS_KEY)||"[]");return Array.isArray(value)?value.map(Number).filter(Number.isFinite):[];}catch(e){return [];}}

function loadRailLayout(){try{const value=JSON.parse(localStorage.getItem(RAIL_LAYOUT_KEY)||"{}");return {collapsed:!!value.collapsed,navTab:value.navTab==="bots"?"bots":"team"};}catch(e){return {collapsed:false,navTab:"team"};}}
function workspaceDeviceStorageScope(){return RunTeamsHost.session.storageScope(S);}
function loadConversationPanelDrafts(saved){try{const value=JSON.parse(saved??workspaceBusinessStorage.getItem(CONVERSATION_DRAFTS_KEY)??"{}"),now=Date.now();if(!value||typeof value!=="object"||Array.isArray(value))return {};return Object.fromEntries(Object.entries(value).filter(([,draft])=>draft&&typeof draft==="object"&&(!draft.saved_at||now-Number(draft.saved_at)<CONVERSATION_DRAFT_TTL)));}catch(e){return {};}}
function normalizeWorkspaceWindows(rows){const seen=new Set(),valid=/^(?:chat:(?:new(?::create-employee)?|[0-9]+)|pipeline:(?:draft|[0-9][a-z][a-z0-9]{6})|document:[A-Za-z0-9_-]+|docs:list|trash|design-system)$/;return (Array.isArray(rows)?rows:[]).filter(item=>item&&typeof item.key==="string"&&(valid.test(item.key)||RunTeamsHost.shell.validWindowKey?.(item.key)===true)&&typeof item.route==="string"&&item.route).filter(item=>{if(seen.has(item.key))return false;seen.add(item.key);return true;});}
function loadWorkspaceWindows(savedWindows){try{if(typeof accountDeviceDisplayPrefs==='function'&&!accountDeviceDisplayPrefs().restore_windows)return [];const value=JSON.parse(savedWindows??workspaceBusinessStorage.getItem(WORKSPACE_WINDOWS_KEY)??"[]");return normalizeWorkspaceWindows(value);}catch(e){return [];}}
function saveWorkspaceWindows(){try{const windows=JSON.stringify((S.workspaceWindows||[]).map(row=>{
 const {key,route,title,titleKey,lastActiveAt}=row,image=workspaceWindowIconImage(key),employee=workspaceEmployeeWindowIdentity(key);
 if(image)row.iconImage=image;else delete row.iconImage;
 return {key,route:RunTeamsRoutes.unmount(publicAppRoute(route)),title:employee?.name||title,lastActiveAt,...((key.startsWith("document:")||(/^chat:\d+$/.test(key)&&titleKey==="shell.newChat"))&&titleKey?{titleKey}:{}),...(image?{iconImage:image}:{}),...(employee?{employeeReference:employee.reference,employeeName:employee.name||row.employeeName||'员工'}:{})};
}));
 void globalThis.RunTeamsLocalDesktop?.saveWorkspace?.(accountDeviceDisplayPrefs().restore_windows?windows:"[]");
 workspaceBusinessStorage.setItem(WORKSPACE_WINDOWS_KEY,windows);
}catch(e){}}
