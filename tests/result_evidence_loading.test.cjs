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

test('files load into the shape of their own layout without a spinner',()=>{
  for(const [filename,shape] of [['a.csv','table'],['a.zip','archive'],['a.md','lines'],['a.png','block'],['a.mp3','audio']]){
    const content=dialog({id:1,filename});
    assert.match(content.innerHTML,new RegExp('result-evidence-skeleton is-'+shape),filename);
    assert.doesNotMatch(content.innerHTML,/spinner/);
  }
  assert.doesNotMatch(source('resultEvidenceBrowserMarkup'),/spinner/);
});
