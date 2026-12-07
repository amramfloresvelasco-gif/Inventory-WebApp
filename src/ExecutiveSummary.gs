/** Read-only, administrator-only Executive Summary. No corporate snapshot dependency. */
const INV_EXEC_SUMMARY_COLUMNS=['Item Name','Class of Material','WS Baseline','Inventory Count','Status'];
const INV_EXEC_XLSX_MIME='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function invExecutiveSummaryPlan_(report,reviews){
 const rows=[],problems=[],itemProblems=[];
 const usable=n=>Number.isFinite(n)&&n>=0;
 const amount=(quantity,unit)=>usable(quantity)?quantity.toLocaleString('en-US',{maximumFractionDigits:8})+(unit?' '+unit:''):'unavailable';
 if(!report.bothTeamsStarted)problems.push('Both count teams must have submitted counts.');
 if(report.invalid.length||report.locationReadiness?.issues)
  problems.push('Resolve invalid inventory, snapshot or location records in Reconciliation.');
 const same=(a,b)=>Math.abs(a-b)<1e-8;
 let unverified=0,mismatched=0,missing=0;
 const addItemProblem=(item,code,reason)=>{
  const itemName=String(item.name||item.id||'Unnamed item'),unit=String(item.unit||'');
  const count=usable(item.physical)?item.physical:null,latest=usable(item.officialWS)?item.officialWS:null;
  itemProblems.push({itemId:String(item.id||''),itemName,code,reason,inventoryCount:count,latestWsQuantity:latest,unit,
   message:itemName+': Inventory Count '+amount(count,unit)+'; Latest WS '+amount(latest,unit)+'. '+reason});
 };
 for(const item of report.items){
  if(item.excludedFromCount===true)continue;
  const cls=String(item.materialClass).trim().toLowerCase();
  if(!['finished good','finished goods','packaging'].includes(cls))continue;
  if(!item.teamsMatch||![item.physical,item.originalWS,item.officialWS].every(usable)){
   unverified++;
   const unit=String(item.unit||'');
   const validTeams=usable(item.teamA)&&usable(item.teamB);
   const reason=!item.teamsMatch
    ?(report.bothTeamsStarted
      ?'The two teams have not verified the count'+(validTeams?' (Team A: '+amount(item.teamA,unit)+', Team B: '+amount(item.teamB,unit)+')':'')+'. Review the physical counts.'
      :'Both count teams must submit before the physical count can be verified.')
    :'Verify the physical count and saved WS quantities in ERP Comparison.';
   addItemProblem(item,'UNVERIFIED_COUNT',reason);continue;
  }
  if(!same(item.physical,item.officialWS)){
   mismatched++;
   addItemProblem(item,'LATEST_WS_MISMATCH','The physical count is '+(item.physical>item.officialWS?'higher':'lower')+' than Latest WS. Verify the WS adjustment and reload the Latest WS Snapshot.');
  }
  if(item.originalWS===0&&item.physical===0)continue;
  // Same default as ERP Comparison: infer Match only for a verified physical count equal to baseline.
  const counted=item.physical!==0||item.locationCounts?.length>0;
  const status=reviews.get(item.id)?.status||(counted&&same(item.physical,item.originalWS)?'Match':'');
  if(!INV_ERP_REVIEW_STATUSES.includes(status)){
   missing++;addItemProblem(item,'MISSING_STATUS','Set Match, Explained or Unexplained in ERP Comparison.');
  }
  rows.push([item.name,cls==='packaging'?'Packaging':'Finished Goods',item.originalWS,item.physical,status]);
 }
 if(unverified)problems.push(unverified+' item(s) do not have a verified physical count or usable quantity.');
 if(mismatched)problems.push(mismatched+' item(s) still differ between Inventory Count and Latest WS Snapshot.');
 if(missing)problems.push(missing+' Summary row(s) need a Status in ERP Comparison.');
 rows.sort((a,b)=>a[1].localeCompare(b[1])||a[0].localeCompare(b[0],undefined,{numeric:true,sensitivity:'base'})||a[2]-b[2]||a[3]-b[3]||a[4].localeCompare(b[4]));
 itemProblems.sort((a,b)=>a.itemName.localeCompare(b.itemName,undefined,{numeric:true,sensitivity:'base'})||a.itemId.localeCompare(b.itemId));
 return {rows,problems:problems.concat(itemProblems.map(x=>x.message)),itemProblems};
}

function invExecutiveSummaryState_(input){
 invRequireAdmin_();
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(10000))throw Error('Inventory is busy. Try checking again shortly.');
 try{
  const id=invActiveCatalogSession_(input),session=invSession_(id);
  return invExecutiveSummaryStateFrom_(id,session,session.GroundedWSSnapshotID&&session.LatestWSSnapshotID?invReconciliationPreview_(id,true):null);
 }finally{lock.releaseLock();}
}

function invExecutiveSummaryStateFrom_(id,session,providedReport){
 // Legacy single-pointer sessions can hide adjustments.
 if(!session.GroundedWSSnapshotID||!session.LatestWSSnapshotID)
  return {ready:false,problems:['Load WS Baseline Inventory and a Latest WS Snapshot for this session in Session.']};
 const report=providedReport||invReconciliationPreview_(id);
 const {rows,problems,itemProblems}=invExecutiveSummaryPlan_(report,invErpReviewByItem_(id,report.originalSnapshotId));
 if(problems.length)return {ready:false,problems,itemProblems};
 return {ready:true,problems:[],rows,review:invProductIndexSha256_(JSON.stringify([id,report.originalSnapshotId,report.snapshotId,rows]))};
}

function apiInventoryAdminExecutiveSummary(input){return invExecutiveSummaryState_(input);}

function apiInventoryAdminDownloadExecutiveSummary(input){
 const state=invExecutiveSummaryState_(input);
 if(!state.ready)return state;
 if(typeof input.review!=='string'||state.review!==input.review)
  return {ready:false,problems:['The Summary changed since you checked it. Check readiness again before downloading.']};
 const filename='Executive Inventory Summary.xlsx';
 return invReportDownload_(invInventoryExcelBlob_(invExecutiveSummaryXlsxParts_(state.rows),filename),filename,INV_EXEC_XLSX_MIME);
}

function invExecutiveExcelText_(v){
 return String(v??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,'')
  .replace(/_x[0-9a-fA-F]{4}_/g,m=>'_x005F_'+m.slice(1))
  .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

function invExcelColumn_(n){
 let result='';
 for(n++;n>0;n=Math.floor((n-1)/26))result=String.fromCharCode(65+(n-1)%26)+result;
 return result;
}

function invExecutiveSummaryXlsxParts_(rows){
 return invInventoryXlsxParts_([{name:'Summary',headers:INV_EXEC_SUMMARY_COLUMNS,rows,widths:[54,22,22,22,22]}]);
}
function invInventoryExcelBlob_(parts,name){
 return Utilities.zip(Object.entries(parts).map(([path,xml])=>Utilities.newBlob(xml,'application/xml',path)),name);
}
function invReportDownload_(blob,filename,mimeType){
 return {ready:true,filename,mimeType,base64:Utilities.base64Encode(blob.getBytes())};
}

function invInventoryXlsxParts_(sheets){
 const p='http://schemas.openxmlformats.org/package/2006/',o='http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  m='http://schemas.openxmlformats.org/spreadsheetml/2006/main',xml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
 const rel=(id,kind,target)=>'<Relationship Id="'+id+'" Type="'+o+'/'+kind+'" Target="'+target+'"/>';
 const override=(path,type)=>'<Override PartName="/'+path+'" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.'+type+'+xml"/>';
 const links=sheets.map((s,i)=>rel('rId'+(i+1),'worksheet','worksheets/sheet'+(i+1)+'.xml')).join('');
 const parts={
  '[Content_Types].xml':xml+'<Types xmlns="'+p+'content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+override('xl/styles.xml','styles')+sheets.map((s,i)=>override('xl/worksheets/sheet'+(i+1)+'.xml','worksheet')).join('')+'</Types>',
  '_rels/.rels':xml+'<Relationships xmlns="'+p+'relationships">'+rel('rId1','officeDocument','xl/workbook.xml')+'</Relationships>',
  'xl/workbook.xml':xml+'<workbook xmlns="'+m+'" xmlns:r="'+o+'"><sheets>'+sheets.map((s,i)=>'<sheet name="'+invExecutiveExcelText_(s.name).replace(/"/g,'&quot;')+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+'</sheets></workbook>',
  'xl/_rels/workbook.xml.rels':xml+'<Relationships xmlns="'+p+'relationships">'+links+rel('rId'+(sheets.length+1),'styles','styles.xml')+'</Relationships>',
  'xl/styles.xml':xml+'<styleSheet xmlns="'+m+'"><numFmts count="1"><numFmt numFmtId="164" formatCode="$#,##0.00###"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
 };
 sheets.forEach(({headers,rows,widths,costColumn},index)=>{
  const data=[headers,...rows].map((line,i)=>{
   const cells=line.map((v,j)=>{
    if(v===null||v===undefined||v==='')return '';
    const ref=invExcelColumn_(j)+(i+1);
    if(typeof v==='number'){
     if(!Number.isFinite(v))throw Error('Invalid numeric report cell.');
     return '<c r="'+ref+'" t="n"'+(j===costColumn?' s="2"':'')+'><v>'+v+'</v></c>';
    }
    if(typeof v==='boolean')return '<c r="'+ref+'" t="b"><v>'+(v?1:0)+'</v></c>';
    return '<c r="'+ref+'" t="inlineStr"'+(!i?' s="1"':'')+'><is><t xml:space="preserve">'+invExecutiveExcelText_(v)+'</t></is></c>';
   }).join('');
   return '<row r="'+(i+1)+'">'+cells+'</row>';
  }).join('');
  const ref='A1:'+invExcelColumn_(headers.length-1)+(rows.length+1);
  const cols=headers.map((h,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+(widths?.[i]||Math.max(16,Math.min(String(h).length+3,34)))+'" customWidth="1"/>').join('');
  parts['xl/worksheets/sheet'+(index+1)+'.xml']=xml+'<worksheet xmlns="'+m+'"><dimension ref="'+ref+'"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>'+cols+'</cols><sheetData>'+data+'</sheetData><autoFilter ref="'+ref+'"/></worksheet>';
 });
 return parts;
}
