// The deliverable dialog goes straight to a skeleton shaped like its content.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const host=fs.readFileSync(path.join(__dirname,'../web/modules/results.js'),'utf8').replace(/\r\n/g,'\n');
function source(name){
  const found=new RegExp(`\\n(?:async )?function ${name}\\([\\s\\S]*?\\n}\\n`).exec(host);
  assert(found,name);
  return found[0];
}
function dialog(file){
  const content={innerHTML:'',className:'',replaceChildren(){this.innerHTML='';},querySelector:()=>null,append(){}};
  const modal={isConnected:true,querySelectorAll:()=>[],closest:()=>({_resultEvidence:{files:[file],scope:'s',isCurrent:()=>true}})};
  modal.querySelector=selector=>selector==='#result_evidence_content'?content:selector==='#result_evidence_download'?null:{};
  const element=()=>({dataset:{},setAttribute(){},addEventListener(){}});
  const context={window:{},esc:String,document:{querySelector:()=>modal,createElement:element},_resultEvidenceLoadSequence:0,
    resultEvidenceScope:()=>'s',unmountResultEvidenceCode(){},documentReaderSkeletonMarkup:()=>'<div class="doc-reader-skeleton"></div>',
    showResultEvidenceDocument:()=>new Promise(()=>{}),fetch:()=>new Promise(()=>{}),deviceWorkPath:value=>value};
  vm.createContext(context);
  vm.runInContext(['resultEvidencePreviewKind','resultEvidenceSkeletonMarkup','selectResultEvidenceFile'].map(source).join('\n'),context);
  void context.selectResultEvidenceFile(file.id);
  return content;
}

test('a report keeps one skeleton, in the reader shell that replaces it',()=>{
  const content=dialog({id:1,purpose:'document'});
  assert.match(content.className,/is-document/);
  assert.match(content.innerHTML,/rich-frame-shell.*rich-frame-loading.*doc-reader-skeleton/);
});

test('a decision preview never substitutes the latest report for the submitted revision',async()=>{
  const context=vm.createContext({api:async()=>({id:12,revision:4,content:'changed'}),
    resultEvidenceCopyNode:(tag,key)=>key});
  vm.runInContext(source('showResultEvidenceDocument'),context);
  const content={replaceChildren(key){this.notice=key;}};
  await context.showResultEvidenceDocument(content,{id:11,review_revision:3,storage_scope:'device'},()=>true);
  assert.equal(content.notice,'reviewChanged');
  assert.match(content.className,/is-empty/);
});

test('review attachments use their document and MIME type even without filename extensions',async()=>{
  const requests=[];
  const context=vm.createContext({api:async path=>{requests.push(path);return {data:'data:audio/mpeg;base64,AQID'};}});
  vm.runInContext(source('resultEvidencePreviewKind')+source('readResultEvidenceAttachment'),context);
  const file={name:'旁白试听稿',document_id:17,asset_id:'a'.repeat(64),mime:'audio/mpeg'};
  assert.equal(context.resultEvidencePreviewKind(file),'audio');
  await context.readResultEvidenceAttachment(file);
  await assert.rejects(context.readResultEvidenceAttachment({...file,asset_id:'../other'}));
  assert.deepEqual(requests,['/api/device/work/documents/17/assets/'+file.asset_id]);
});

test('files load into the shape of their own layout without a spinner',()=>{
  for(const [filename,shape] of [['a.csv','table'],['a.zip','archive'],['a.md','lines'],['a.png','block'],['a.mp3','audio']]){
    const content=dialog({id:1,filename});
    assert.match(content.innerHTML,new RegExp('result-evidence-skeleton is-'+shape),filename);
    assert.doesNotMatch(content.innerHTML,/spinner/);
  }
  assert.doesNotMatch(source('resultEvidenceBrowserMarkup'),/spinner/);
});
