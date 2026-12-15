const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');

const project={name:'project',type:'folder',required:true,label:'项目',labels:{en:'Project'}};
const original={name:'original',type:'file',required:true,label:'原合同'};
const revision={name:'revision',type:'file',required:true,label:'修订版'};
const ref=(grant_id,local_kind='file')=>({kind:'local_asset',grant_id,local_kind,name:'File '+grant_id});
function fixture(requirements){
 const panel={id:7,context:{source_pipeline_workspace:{}},attachments:[],example_materials:{requirements,bindings:{}}};
 const errors=[];
 const ctx=vm.createContext({S:{conversationPanel:panel,appInfo:{native_attachment_picker:true}},
  document:{getElementById:()=>null},esc:s=>String(s).replaceAll('<','&lt;'),ICON:s=>s,
  RunTeamsLocale:{onChange(){},language:'en',t:(_key,args)=>args.names||args.name||args.label},
  toast:msg=>errors.push(msg)});
 for(const name of ['conversation','conversation-drafts','conversation-input','conversation-queue','conversation-panel','conversation-composer'])
  vm.runInContext(fs.readFileSync('web/modules/'+name+'.js','utf8'),ctx);
 Object.assign(ctx,{scheduleConversationPanelDraftSave(){},refreshConversationDraftItems(){},render(){},
  setConversationInputValue(){},conversationDraftAttachment:(_s,a)=>a.name});
 return {ctx,panel,errors};
}
test('employees inherit work inputs, override them by question or explicitly ask for text only',()=>{
 const {ctx,panel}=fixture([]);
 const examples=ctx.workExampleItems([{key:'translator',assets:[project],examples:[
  {title:'Project',prompt:'Review'}, {title:'File',prompt:'Read',materials:[original]},
  {title:'Text',prompt:'Explain',materials:[]}
 ]}]);
 for(const [i,expected] of [[0,'project'],[1,'original'],[2,undefined]]){
  ctx.conversationPanelWorkExample({dataset:{workExample:JSON.stringify(examples[i])}});
  assert.equal(panel.example_materials.requirements[0]?.name,expected);
  assert.equal(panel.example_materials.skill_key,'translator');
 }
 assert.equal(ctx.conversationMaterialChips(),'');
});
test('pipeline uses its saved question and cannot send with a missing required input',()=>{
 const {ctx,panel}=fixture([]);
 const q={title:'Compare',prompt:'Compare contracts',materials:[original,revision]};
 ctx.current=()=>({workPanel:panel,data:{pipeline:{quick_questions:[q]}}});
 ctx.recoveryBlocked=()=>false;
 const js=fs.readFileSync('web/ui/source-pipelines.js','utf8');
 vm.runInContext(js.slice(js.indexOf(' function dockPanel('),js.indexOf(' function dockSessionKey(')),ctx);
 ctx.insertQuickQuestion({dataset:{workExample:JSON.stringify({...q,materials:[]})}});
 assert.equal(ctx.conversationSupportsLocalReferences('panel'),true);
 assert.equal(ctx.validateConversationExampleMaterials(),false);
 panel.attachments=[ref(1),ref(2)];
 assert.equal(ctx.validateConversationExampleMaterials(),false);
 ctx.assignConversationExampleMaterial(1,1);
 assert.equal(ctx.validateConversationExampleMaterials(),true);
 assert.deepEqual({...ctx.conversationExampleBindings()},{original:2,revision:1});
 assert.equal(ctx.conversationDraftItemsHtml('panel'),'');
 ctx.clearConversationExampleMaterials();
 assert.equal(panel.input,q.prompt);
 assert.equal(ctx.conversationSupportsLocalReferences('panel'),false);
 assert.equal(ctx.conversationDraftItemsHtml('panel'),'File 1File 2');
});
test('native selection handles confirmation, cancellation, replacement and removal without stale bindings',async()=>{
 const {ctx,panel}=fixture([project,{...original,required:false}]);
 assert.match(ctx.conversationMaterialChips(),/Project/);
 ctx.api=async(url,method,data)=>{
  if(url.endsWith('pick')){assert.equal(data.kind,'folder');return {references:[],pending:[{token:'pending'}]};}
  assert.equal(data.tokens[0],'pending');return {references:[ref(1,'folder')]};
 };
 await ctx.pickConversationExampleMaterial(0);
 assert.equal(ctx.validateConversationExampleMaterials(),true);
 assert.equal(ctx.conversationExampleBindings().project,1);
 ctx.api=async()=>({references:[],pending:[]});
 await ctx.pickConversationExampleMaterial(0);
 assert.equal(ctx.conversationExampleBindings().project,1);
 ctx.api=async()=>({references:[ref(3,'folder')]});
 await ctx.pickConversationExampleMaterial(0);
 assert.deepEqual(Array.from(panel.attachments,x=>x.grant_id),[3]);
 ctx.removeConversationExampleMaterial(0);
 assert.equal(panel.attachments.length,0);
 assert.deepEqual({...ctx.conversationExampleBindings()},{});
 assert.equal(ctx.validateConversationExampleMaterials(),false);
});
test('the same grant cannot fill both roles and switching questions cancels pending selection',async()=>{
 const {ctx,panel,errors}=fixture([original,revision]);
 ctx.api=async()=>({references:[ref(1)]});
 await ctx.pickConversationExampleMaterial(1);
 await ctx.pickConversationExampleMaterial(0);
 assert.equal(errors.length,1);
 assert.deepEqual({...ctx.conversationExampleBindings()},{revision:1});
 ctx.api=async url=>{
  if(url.endsWith('pick'))return {references:[],pending:[{token:'new'}]};
  ctx.clearConversationExampleMaterials();
  return {references:[ref(2)]};
 };
 await ctx.pickConversationExampleMaterial(0);
 assert.deepEqual(Array.from(panel.attachments,x=>x.grant_id),[1]);
});

test('drawer-created labels retain the input role when the UI language changes',()=>{
 const {ctx,panel}=fixture([{label:'原合同',type:'file',required:true,labels:{en:'Original'}}]);
 panel.attachments=[ref(5)];
 assert.deepEqual({...ctx.conversationExampleBindings()},{原合同:5});
 ctx.RunTeamsLocale.language='zh-CN';
 assert.deepEqual({...ctx.conversationExampleBindings()},{原合同:5});
 assert.equal(ctx.conversationExampleMaterialRows()[0].label,'原合同');
});
