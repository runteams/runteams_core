const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

test('editable pipeline menus offer rename, pin and trash from every sidebar entry point', async () => {
  const reference = {schema:'runteams.local-pipeline-reference/1', source_id:'project', pipeline_source:'team'};
  const row = {reference, page_id:'1abcdefg', name:'Team', allowed_modes:['creator']};
  let actions;
  const env = {
    window:{addEventListener(){}, dispatchEvent(){}}, document:{addEventListener(){}}, setInterval(){}, Event,
    S:{}, _workspaceBusinessGeneration:1, workspaceAccountCacheToken:()=>'account', workspaceDeviceStorageScope:()=>'device',
    RunTeamsHost:{pipeline:{referenceFields:()=>['source_id','pipeline_source']}},
    api:async()=>({items:[row], errors:[]}), localStorage:{getItem:()=>null},
    openMenu:(_anchor, items)=>{actions=Array.from(items.filter(item=>!item.divider), item=>item.labelKey);}
  };
  vm.runInNewContext(fs.readFileSync('web/ui/source-pipelines.js','utf8'), env);
  const pipelines = env.window.RunTeamsSourcePipelines;
  await pipelines.readCatalog();
  const button = {closest:()=>({dataset:{pipelineRow:pipelines.referenceKey(reference)}, querySelector:()=>button})};
  for (const type of ['click','contextmenu','keydown']) {
    actions = null;
    pipelines.sidebarMenu({type, key:'ContextMenu', currentTarget:button, preventDefault(){}, stopPropagation(){}});
    assert.deepEqual(actions, ['listSelection.rename','conversationDetail.pin','pipelineBoard.trash']);
  }
});
