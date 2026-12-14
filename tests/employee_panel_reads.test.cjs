const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('drawer list requests preserve an in-flight result; an edit refreshes it', async () => {
 const knowledge = '/api/device/work/source-pipelines/asset-knowledge';
 const apps = '/api/mcp-connections';
 const results = '/api/device/work/results';
 for (const mutation of [false, true]) {
  let count = 0, finish;
  const response = () => ({status:200,text:async()=>'{}'});
  const window = {fetch:async path=>{
   if(path===results && ++count===1)return new Promise(resolve=>{finish=()=>resolve(response());});
   return response();
  }};
  vm.runInNewContext(fs.readFileSync('web/ui/requests.js','utf8'), {window,URL,AbortController,setTimeout,clearTimeout});
  const transport = window.RunTeamsRequests;
  const request = transport.request(results,{device:true,readCurrent:true});
  for(const [path,body] of [[knowledge,{chat:2}],[apps,{action:'employee-apps-read',employee:{}}]]){
   await transport.request(path,{method:'POST',device:true,body:JSON.stringify(body)});
  }
  if(mutation)await transport.request(knowledge,{method:'POST',device:true,body:JSON.stringify({chat:2,upload:{}})});
  finish();await request;
  assert.equal(count,mutation?2:1);
  assert.equal(transport.isRead(apps,'POST',{action:'employee-apps-set',employee:{}}),false);
 }
});

const pipeline='/api/device/work/source-pipelines/';
const apps='/api/mcp-connections';
const reads=[
 [apps,{action:'employee-apps-read',employee:{}}],
 [pipeline+'position-runtime',{reference:{},position_key:'collector'}],
 [pipeline+'employee-configuration',{action:'read',reference:{},employee_source:'employees/main.json'}],
 [pipeline+'configuration',{action:'read',reference:{}}],
 [pipeline+'work-configuration',{action:'read',reference:{},workflow_id:1}],
];

function drawerTransport(){
 const calls=[];
 const window={fetch:async(path,options)=>{
  const index=calls.length;
  const response={status:200,text:async()=>JSON.stringify({index})};
  const call={path};
  calls.push(call);
  if(path!==apps||JSON.parse(options.body).action!=='employee-apps-read'||calls.length>1)return response;
  return new Promise(resolve=>{call.finish=()=>resolve(response);});
 }};
 vm.runInNewContext(fs.readFileSync('web/ui/requests.js','utf8'),{window,URL,AbortController,setTimeout,clearTimeout});
 const transport=window.RunTeamsRequests;
 const post=(path,body)=>transport.request(path,{method:'POST',device:true,body:JSON.stringify(body)});
 return {calls,transport,post};
}

test('opening a role keeps the pending app list while its settings and model load',async()=>{
 const {post,calls,transport}=drawerTransport();
 const pending=post(...reads[0]);
 await Promise.all(reads.slice(1).map(row=>post(...row)));
 calls[0].finish();
 assert.equal((await pending).status,200);
 assert.equal(calls.length,reads.length);
 for(const [path,body] of reads){
  assert.equal(transport.isRead(path,'POST',body),true);
  assert.equal(transport.isRead(path,'POST',{...body,extra:true}),false);
 }
});

test('a concurrent save refreshes stale drawer reads without replaying the save',async()=>{
 for(const [path,body] of reads){
  const {transport,calls,post}=drawerTransport();
  const write=path===apps?{...body,action:'employee-apps-set'}:
   path.endsWith('position-runtime')?{...body,selection:null,expected_selection:null,source_revision:'rev'}:
   {...body,action:'save'};
  assert.equal(transport.isRead(path,'POST',write),false);
  const pending=post(...reads[0]);
  await post(path,write);
  calls[0].finish();
  assert.equal(JSON.parse((await pending).text).index,2);
  assert.deepEqual(calls.map(row=>row.path),[apps,path,apps]);
  assert.equal(transport.metrics().at(-1).attempts,2);
 }
});

test('discard a late employee list on workspace reset',async()=>{
 const {post,calls,transport}=drawerTransport();
 const pending=post(...reads[0]);
 transport.reset();
 calls[0].finish();
 await assert.rejects(pending,{code:'request_superseded'});
 assert.equal(calls.length,1);
});
