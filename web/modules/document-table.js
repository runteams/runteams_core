/* CSV and TSV tables in the document reader: parsing, the cell editor and autosave. */

/* CSV/TSV 表格编辑：停手 1.2 秒后写回。正文编辑与保存由原生内核负责。 */
let _documentTableAutosaveTimer=null;
function scheduleDocumentTableAutosave(){
  clearTimeout(_documentTableAutosaveTimer);
  _documentTableAutosaveTimer=setTimeout(()=>{_documentTableAutosaveTimer=null;saveDocumentTableEdit();},1200);
}
/* 离开表格前提交仍在防抖中的单元格修改。 */
function flushDocumentTableAutosave(){
  if(!_documentTableAutosaveTimer)return;
  clearTimeout(_documentTableAutosaveTimer);
  _documentTableAutosaveTimer=null;
  saveDocumentTableEdit();
}
async function saveDocumentTableEdit(){
  const state=S.docReader;
  if(!state?.tableDirty||!state.editing||docKind(state.doc)!=="table")return;
  if(_documentTableSaveInFlight){state.saveQueued=true;return;}
  const draft=documentTableDraft(state);
  const baseline=String(state.text||"");
  if(draft===baseline&&state.saveStatus!=="error"){
    state.tableDirty=false;
    state.saveStatus="saved";
    documentReaderSyncSaveUI();
    return;
  }
  state.saveStatus="saving";state.saveError="";documentReaderSyncSaveUI();
  const docId=Number(state.doc.id);
  const request=(async()=>{
    try{
      const result=await api(`/api/core/artifacts/${docId}/content`,"POST",{content:draft},{errorStatus:true});
      if(result?.error||!Number.isSafeInteger(result?.id)||result.id<=0)throw Object.assign(new Error(result?.error),{status:result?.status});
      if(S.docReader!==state)return;
      const currentDraft=documentTableDraft(S.docReader);
      S.docReader.text=draft;
      S.docReader.saveStatus=currentDraft===draft?"saved":"saving";
      S.docReader.saveError="";
      S.docReader.tableDirty=currentDraft!==draft;
      S.docReader.tableSource=draft;
      S.docReader.doc={...S.docReader.doc,id:Number(result.id)||S.docReader.doc.id,path:result.path||S.docReader.doc.path};
      S.docReader.revisions=result.revisions||S.docReader.revisions;
      documentReaderSyncSaveUI();
      documentReaderSyncRevisionUI();
      documentReaderOutline();
      await refreshDocumentReaderSource(state);
    }catch(error){
      if(S.docReader===state){
        state.saveStatus="error";state.tableSaveRejected=error.status>=400&&error.status<500;
        state.saveError=error.message||"保存失败";documentReaderSyncSaveUI();
      }
    }finally{
      _documentTableSaveInFlight=null;
      if(S.docReader?.saveQueued){
        S.docReader.saveQueued=false;
        const latest=documentTableDraft(S.docReader);
        if(latest!==String(S.docReader.text||""))saveDocumentTableEdit();
      }
    }
  })();
  _documentTableSaveInFlight=request;
  await request;
}

function parseDelimitedText(text,separator){
  const source=String(text??""),rows=[],row=[],sep=String(separator||",");let cell="",quoted=false;
  for(let index=0;index<source.length;index++){
    const char=source[index];
    if(quoted){
      if(char==='"'&&source[index+1]==='"'){cell+='"';index++;}
      else if(char==='"')quoted=false;
      else cell+=char;
      continue;
    }
    if(char==='"'&&cell===""){quoted=true;continue;}
    if(source.startsWith(sep,index)){row.push(cell);cell="";index+=sep.length-1;continue;}
    if(char==='\n'||char==='\r'){
      if(char==='\r'&&source[index+1]==='\n')index++;
      row.push(cell);rows.push(row.splice(0));cell="";continue;
    }
    cell+=char;
  }
  if(cell!==""||row.length) {row.push(cell);rows.push(row.splice(0));}
  return rows;
}
function tableRowsForState(state){
  const separator=docSuffix(state?.doc)===".tsv"?"\t":",";
  const source=String(state?.text||"");
  if(!state.tableDirty&&(state.tableSource!==source||!Array.isArray(state.tableRows))){
    state.tableRows=parseDelimitedText(source,separator).map(row=>row.slice());
    state.tableSource=source;
  }
  return state.tableRows;
}
function serializeDelimitedRows(rows,separator){
  const sep=String(separator||",");
  const quote=value=>{const text=String(value??"");return /[\"\r\n]/.test(text)||text.includes(sep)||/^\s|\s$/.test(text)?`"${text.replace(/"/g,'""')}"`:text;};
  return (rows||[]).map(row=>(row||[]).map(quote).join(sep)).join("\n")+(rows?.length?"\n":"");
}
function documentTableDraft(state){
  const separator=docSuffix(state?.doc)===".tsv"?"\t":",";
  return serializeDelimitedRows(tableRowsForState(state),separator);
}
function documentTableCellInput(event){
  const state=S.docReader,cell=event.currentTarget;if(!state||!cell)return;
  const row=Number(cell.dataset.row),column=Number(cell.dataset.col),rows=tableRowsForState(state);
  while(rows.length<=row)rows.push([]);
  while(rows[row].length<=column)rows[row].push("");
  rows[row][column]=cell.value;state.tableDirty=true;
  scheduleDocumentTableAutosave();
}
function documentTableAddRow(){
  const state=S.docReader;if(!state)return;const rows=tableRowsForState(state),width=Math.max(1,...rows.map(row=>row.length));
  rows.push(Array.from({length:width},()=>""));state.tableDirty=true;documentReaderRenderContent();scheduleDocumentTableAutosave();
  requestAnimationFrame(()=>document.querySelector(".doc-table-cell[data-row='"+(rows.length-1)+"']")?.focus());
}
function documentTableAddColumn(){
  const state=S.docReader;if(!state)return;const rows=tableRowsForState(state);if(!rows.length)rows.push([""]);rows.forEach(row=>row.push(""));state.tableDirty=true;documentReaderRenderContent();scheduleDocumentTableAutosave();
}
function documentTableSaveCopy(state){
  if(state?.saveStatus==="error"&&state.tableSaveRejected)return ["documentReader.tableSaveRejected","无法保存表格。更改仍在表格中，可在文档设置中重试。"];
  if(state?.saveStatus==="error")return ["documentReader.tableSaveUnconfirmed","未能确认保存。更改仍在表格中，可在文档设置中重试。"];
  if(state?.saveStatus==="saving")return ["documentReader.tableSaving","正在保存"];
  return ["documentReader.tableAutosave",`更改会自动保存为 ${docSuffix(state?.doc)===".tsv"?"TSV":"CSV"}。`];
}
function documentTableEditorMarkup(state){
  const rows=tableRowsForState(state),width=Math.max(1,...rows.map(row=>row.length)),filled=rows.length?rows:Array.from({length:1},()=>Array.from({length:width},()=>""));
  const format=docSuffix(state.doc)===".tsv"?"TSV":"CSV";
  const [statusKey,statusCopy]=documentTableSaveCopy(state);
  const cell=(value,row,column,header)=>{
    const position={row:row+1,column:column+1};
    return `<${header?"th":"td"}><textarea class="doc-table-cell" rows="1" data-row="${row}" data-col="${column}" aria-label="第 ${position.row} 行第 ${position.column} 列" data-app-i18n-aria-label="documentReader.tableCell" data-app-i18n-vars="${esc(JSON.stringify(position))}" oninput="documentTableCellInput(event)">${esc(value||"")}</textarea></${header?"th":"td"}>`;
  };
  const body=filled.map((row,rowIndex)=>{const values=Array.from({length:width},(_,column)=>row[column]??"");return `<tr>${values.map((value,column)=>cell(value,rowIndex,column,rowIndex===0)).join("")}<td class="doc-table-row-number" aria-hidden="true">${rowIndex+1}</td></tr>`;}).join("");
  return `<section class="doc-table-editor"><header class="doc-table-editor-head"><div><b data-app-i18n="documentReader.editTable">编辑表格</b><span role="status" data-table-save-status data-app-i18n="${statusKey}" data-app-i18n-vars="${esc(JSON.stringify({format}))}">${statusCopy}</span></div><div class="doc-table-editor-actions"><button type="button" onclick="documentTableAddColumn()" data-app-i18n="documentReader.addColumn">添加列</button><button type="button" onclick="documentTableAddRow()" data-app-i18n="documentReader.addRow">添加行</button></div></header><div class="doc-table-editor-wrap"><table class="doc-table-editor-grid"><tbody>${body}</tbody></table></div></section>`;
}
function documentTableMarkup(text,separator){
  const rows=parseDelimitedText(text,separator);
  if(!rows.length)return `<p class="doc-reader-empty" data-app-i18n="documentReader.emptyTable">这份表格是空的。</p>`;
  const visible=rows.slice(0,5000),columns=Math.max(1,...visible.map(row=>row.length));
  const width=Math.min(250,columns),rowLimit=Math.min(5000,Math.floor(100000/width));
  const head=visible[0],body=visible.slice(1,rowLimit);
  const note=rows.length>rowLimit||columns>width?`<p class="doc-reader-table-note" data-app-i18n="documentReader.tablePreviewLimit">仅显示部分行列，下载文件可查看完整表格。</p>`:'';
  const values=row=>Array.from({length:width},(_,index)=>esc(row[index]??"")).map(cell=>`<td>${cell}</td>`).join("");
  return `${note}<div class="doc-reader-table-wrap" tabindex="0"><table class="doc-reader-table"><thead><tr>${Array.from({length:width},(_,index)=>`<th scope="col">${esc(head[index]??"")}</th>`).join("")}</tr></thead><tbody>${body.map(row=>`<tr>${values(row)}</tr>`).join("")}</tbody></table></div>`;
}
function documentJsonMarkup(text,key){
  try{return coreJsonViewerMarkup(JSON.parse(text),key,{rawText:String(text||""),className:"doc-json-viewer"});}
  catch(error){return `<pre class="doc-reader-code">${esc(text)}</pre>`;}
}
