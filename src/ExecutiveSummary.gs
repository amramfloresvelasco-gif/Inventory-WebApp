/** Read-only, administrator-only Executive Summary. No corporate snapshot dependency. */
const INV_EXEC_SUMMARY_COLUMNS=['Item Name','Class of Material','WS Baseline','Inventory Count','Status'];
const INV_EXEC_XLSX_MIME='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function invExecutiveSummaryPlan_(report,reviews){
 const rows=[],problems=[];
 if(!report.bothTeamsStarted)problems.push('Both count teams must have submitted counts.');
 if(report.invalid.length||report.locationReadiness?.issues)
  problems.push('Resolve invalid inventory, snapshot or location records in Reconciliation.');
 const same=(a,b)=>Math.abs(a-b)<1e-8;
 let unverified=0,mismatched=0,missing=0;
 for(const item of report.items){
  const cls=String(item.materialClass).trim().toLowerCase();
  if(!['finished good','finished goods','packaging'].includes(cls))continue;
  if(!item.teamsMatch||![item.physical,item.originalWS,item.officialWS].every(x=>Number.isFinite(x)&&x>=0)){
   unverified++;continue;
  }
  if(!same(item.physical,item.officialWS))mismatched++;
  if(item.originalWS===0&&item.physical===0)continue;
  // Same default as ERP Comparison: infer Match only for a verified physical count equal to baseline.
  const counted=item.physical!==0||item.locationCounts?.length>0;
  const status=reviews.get(item.id)?.status||(counted&&same(item.physical,item.originalWS)?'Match':'');
  if(!INV_ERP_REVIEW_STATUSES.includes(status))missing++;
  rows.push([item.name,cls==='packaging'?'Packaging':'Finished Goods',item.originalWS,item.physical,status]);
 }
 if(unverified)problems.push(unverified+' item(s) do not have a verified physical count or usable quantity.');
 if(mismatched)problems.push(mismatched+' item(s) still differ between Inventory Count and Latest WS Snapshot.');
 if(missing)problems.push(missing+' Summary row(s) need a Status in ERP Comparison.');
 rows.sort((a,b)=>a[0].localeCompare(b[0],undefined,{numeric:true,sensitivity:'base'})||a[1].localeCompare(b[1])||a[2]-b[2]||a[3]-b[3]||a[4].localeCompare(b[4]));
 return {rows,problems};
}

function invExecutiveSummaryState_(input){
 invRequireAdmin_();
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(10000))throw Error('Inventory is busy. Try checking again shortly.');
 try{
  const id=invActiveCatalogSession_(input),session=invSession_(id);
  // Legacy single-pointer sessions can hide adjustments; a separately identifiable baseline is required.
  if(!session.GroundedWSSnapshotID||!session.LatestWSSnapshotID)
   return {ready:false,problems:['Load WS Baseline Inventory and a Latest WS Snapshot for this session in Session.']};
  const report=invReconciliationPreview_(id);
  const {rows,problems}=invExecutiveSummaryPlan_(report,invErpReviewByItem_(id,report.originalSnapshotId));
  if(problems.length)return {ready:false,problems};
  const review=invProductIndexSha256_(JSON.stringify([id,report.originalSnapshotId,report.snapshotId,rows]));
  return {ready:true,problems:[],rows,review};
 }finally{lock.releaseLock();}
}

function apiInventoryAdminExecutiveSummary(input){return invExecutiveSummaryState_(input);}

function apiInventoryAdminDownloadExecutiveSummary(input){
 const state=invExecutiveSummaryState_(input);
 if(!state.ready)return state;
 if(typeof input.review!=='string'||state.review!==input.review)
  return {ready:false,problems:['The Summary changed since you checked it. Check readiness again before downloading.']};
 const parts=invExecutiveSummaryXlsxParts_(state.rows);
 const zip=Utilities.zip(Object.entries(parts).map(([name,xml])=>Utilities.newBlob(xml,'application/xml',name)),'Executive Inventory Summary.xlsx');
 return {ready:true,filename:'Executive Inventory Summary.xlsx',mimeType:INV_EXEC_XLSX_MIME,base64:Utilities.base64Encode(zip.getBytes())};
}

function invExecutiveExcelText_(v){
 return String(v??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,'')
  .replace(/_x[0-9a-fA-F]{4}_/g,m=>'_x005F_'+m.slice(1))
  .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

function invExecutiveSummaryXlsxParts_(rows){
 const p='http://schemas.openxmlformats.org/package/2006/',o='http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  m='http://schemas.openxmlformats.org/spreadsheetml/2006/main',xml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
 const data=[INV_EXEC_SUMMARY_COLUMNS,...rows].map((line,i)=>{
  const cells=line.map((v,j)=>{
   const ref='ABCDE'[j]+(i+1);
   if(i>0&&(j===2||j===3)){
    if(!Number.isFinite(v))throw Error('Invalid quantity in Executive Summary.');
    return '<c r="'+ref+'" t="n"><v>'+v+'</v></c>';
   }
   return '<c r="'+ref+'" t="inlineStr"'+(!i?' s="1"':'')+'><is><t xml:space="preserve">'+invExecutiveExcelText_(v)+'</t></is></c>';
  }).join('');
  return '<row r="'+(i+1)+'">'+cells+'</row>';
 }).join('');
 const rel=(id,kind,target)=>'<Relationship Id="'+id+'" Type="'+o+'/'+kind+'" Target="'+target+'"/>';
 const override=(path,type)=>'<Override PartName="/'+path+'" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.'+type+'+xml"/>';
 return {
  '[Content_Types].xml':xml+'<Types xmlns="'+p+'content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+override('xl/styles.xml','styles')+override('xl/worksheets/sheet1.xml','worksheet')+'</Types>',
  '_rels/.rels':xml+'<Relationships xmlns="'+p+'relationships">'+rel('rId1','officeDocument','xl/workbook.xml')+'</Relationships>',
  'xl/workbook.xml':xml+'<workbook xmlns="'+m+'" xmlns:r="'+o+'"><sheets><sheet name="Summary" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels':xml+'<Relationships xmlns="'+p+'relationships">'+rel('rId1','worksheet','worksheets/sheet1.xml')+rel('rId2','styles','styles.xml')+'</Relationships>',
  'xl/styles.xml':xml+'<styleSheet xmlns="'+m+'"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
  'xl/worksheets/sheet1.xml':xml+'<worksheet xmlns="'+m+'"><dimension ref="A1:E'+(rows.length+1)+'"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="54" customWidth="1"/><col min="2" max="5" width="22" customWidth="1"/></cols><sheetData>'+data+'</sheetData><autoFilter ref="A1:E'+(rows.length+1)+'"/></worksheet>'
 };
}
