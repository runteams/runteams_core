/* Original work UI recovery state lives with its actual device/library owner. */
(()=>{
 'use strict';
 const kinds=['pipeline-card','pipeline-admission','pipeline-control','pipeline-create','pipeline-settings','pipeline-flow','employee-schedule-operation'];
 const token=()=>`${_workspaceBusinessGeneration}:${workspaceAccountCacheToken()}`;
 const path='/api/device/work/source-pipelines/ui-state-';
 let active=null;
 const state=()=>{const scope=token();if(!active||active.scope!==scope)active={scope,ready:false,values:new Map(),versions:new Map(),lanes:new Map(),mutation:0,reading:null};return active;};
 const current=s=>s===active&&s.scope===token();
 function key(value){
  const kind=typeof value==='string'&&kinds.find(kind=>{const prefix='runteams.'+kind+':'+workspaceDeviceStorageScope();return value===prefix||value.startsWith(prefix+':');});
  if(!kind)throw Error('工作界面保存位置无效。');
  return kind+value.slice(('runteams.'+kind+':'+workspaceDeviceStorageScope()).length);
 }
 async function readItems(s){
  const result=await api(path+'read','POST',{},{readCurrent:true});if(!current(s))throw Error('资料库已改变，请重新打开。');
  if(result.error)throw Error(result.error);
  if(result.schema!=='runteams.work-ui-state-list/1'||!result.items||typeof result.items!=='object'||Array.isArray(result.items))throw Error('原操作界面资料未能核对。');
  return result.items;
 }
 async function connect(reload=false){
  const s=state();if(s.ready&&!reload)return;if(s.reading)return s.reading;
  if(s.lanes.size)throw Error('请等待操作记录保存后重试。');
  const mutation=s.mutation;
  s.reading=(async()=>{
   const items=await readItems(s);if(!current(s))throw Error('资料库已改变，请重新打开。');
   const versions=new Map(),values=new Map();
   for(const [k,row] of Object.entries(items)){
    if(!kinds.includes(k.split(':',1)[0])||!Number.isSafeInteger(row.revision)||row.revision<1||row.value!==null&&typeof row.value!=='string')throw Error('原操作界面资料无效。');
    versions.set(k,row.revision);if(row.value!==null)values.set(k,row.value);
   }
   if(s.mutation!==mutation)throw Error('操作记录已更新，请重试。');
   s.versions=versions;s.values=values;s.ready=true;
  })().finally(()=>{s.reading=null;});return s.reading;
 }
 function getItem(value){const s=state();return s.ready?s.values.get(key(value))??null:null;}
 function change(value,raw){
  const s=state();if(!s.ready)throw Error('原操作尚未载入，请重新打开。');
  const k=key(value);
  const claimEmpty=raw!==null&&((k==='pipeline-create'||k.startsWith('pipeline-card:'))&&!s.values.has(k)||
   k.startsWith('pipeline-flow:')&&!JSON.parse(s.values.get(k)??'null')?.pending);
  if(raw!==null){JSON.parse(raw);s.values.set(k,raw);}else s.values.delete(k);
  s.mutation++;
  let lane=s.lanes.get(k);
  if(!lane){lane={queue:[],draining:null,error:null};s.lanes.set(k,lane);}
  lane.queue.push({key:k,value:raw,operation_id:crypto.randomUUID(),claimEmpty});
  queueMicrotask(()=>{if(current(s))void flush(value).catch(()=>{});});
 }
 async function write(s,row){
  const {key,value,operation_id,expected_revision}=row;
  const result=await api(path+'save','POST',{key,value,operation_id,expected_revision});
  if(!current(s))throw Error('工作区已改变，旧回执不会应用到当前页面。');
  if(result.error)throw Object.assign(Error(result.error),{code:result.code,status:result.status});
  if(result.operation_id!==operation_id||result.revision!==expected_revision+1)throw Error('界面保存回执待核对。');
  return result;
 }
 async function saveRow(s,row){
  try{return await write(s,row);}
  catch(error){
   if(!current(s)||!row.claimEmpty||error.code!=='work_ui_state_conflict')throw error;
   const latest=(await readItems(s))[row.key];
   // Another window may have finished a task action while this editor was open.
   // Claim only a cleared slot. A live command or a peer's draft retains its revision.
   if(!current(s)||latest?.value!==null||!Number.isSafeInteger(latest.revision)||latest.revision<=row.expected_revision)throw error;
   row.expected_revision=latest.revision;row.operation_id=crypto.randomUUID();
   return write(s,row);
  }
 }
 function drain(s,k,lane){
  if(lane.draining)return lane.draining;
  lane.draining=(async()=>{
   while(lane.queue.length){
    if(!current(s))throw Error('工作区已改变，原界面保存已停止。');
    const row=lane.queue[0];row.expected_revision??=s.versions.get(k)||0;
    const result=await saveRow(s,row);
    if(!current(s))throw Error('工作区已改变，旧回执不会应用到当前页面。');
    s.versions.set(k,result.revision);lane.queue.shift();lane.error=null;
   }
  })().catch(error=>{lane.error=error;throw error;}).finally(()=>{
   lane.draining=null;
   if(!lane.queue.length)s.lanes.delete(k);
  });
  return lane.draining;
 }
 async function flush(value){
  const s=state();await connect();if(!current(s))throw Error('资料库已改变，请重新打开。');
  if(value!==undefined){
   const k=key(value),lane=s.lanes.get(k);
   if(lane)await drain(s,k,lane);
   return;
  }
  const results=await Promise.allSettled([...s.lanes].map(([k,lane])=>drain(s,k,lane)));
  const rejected=results.find(result=>result.status==='rejected');
  if(rejected)throw rejected.reason;
 }
 window.RunTeamsWorkState=Object.freeze({connect,getItem,setItem:(k,v)=>change(k,v),removeItem:k=>change(k,null),flush,
  get ready(){return state().ready;},get pending(){const s=state();return !!(s.lanes.size||s.reading);},
  get pendingSave(){return !!state().lanes.size;},
  // A rejected write fences its own operation. Native quit can discard an unsaved draft.
  get saveRejected(){const lanes=[...state().lanes.values()];return !!lanes.length&&lanes.every(lane=>!lane.draining&&
   (lane.error?.code==='work_ui_state_conflict'||[400,409,413,415].includes(lane.error?.status)));},
  get error(){return [...state().lanes.values()].find(lane=>lane.error)?.error||null;}});
})();
