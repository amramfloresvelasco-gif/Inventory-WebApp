/** Corporate barrel input and shared report snapshot storage. No Reconciliation writes. */
const INV_EXEC_BARREL_SOURCE='1MySC8PghgC1z94lqmz-yWF9m_wKFbxpMoEvttprk83A';
const INV_EXEC_BARREL_TAB='CorporateBarrelSnapshots'; // Separate from prior summary-only barrel versions.
const INV_EXEC_BARREL_FIELDS=['BarrelId','OriginalPG','InternalSpiritType','OwnerName','Timestamp'];
const INV_EXEC_BARREL_CHUNKS=32;
const invReportSnapshotHeaders_=n=>['SnapshotID','SessionID','SourceAt','LoadedAt','LoadedBy','SHA256','ChunkCount',
 ...Array.from({length:n},(_,i)=>'Data '+(i+1))];

function invExecutiveBarrelPlan_(grid,zone,full=false){
 const header=grid[0]?.map(v=>String(v).trim())||[];
 const indexes=INV_EXEC_BARREL_FIELDS.map(name=>{
  if(header.filter(v=>v===name).length!==1)throw Error('Missing or duplicate barrels source column: '+name);
  return header.indexOf(name);
 });
 if(full&&(header.some(h=>!h)||new Set(header).size!==header.length||!header.includes('Name')))
  throw Error('The raw barrels snapshot needs unique, nonblank source headers and a Name column.');
 const seen=new Set(),dates=new Set(),rows=[],nameIndex=full?header.indexOf('Name'):-1;
 const clean=v=>String(v??'').trim();let missingNameRow=0;
 for(let i=1;i<grid.length;i++){
  const [id,pg,type,owner,date]=indexes.map(j=>grid[i][j]);
  if(grid[i].every(v=>v===''||v==null))continue;
  const key=clean(id),kind=clean(type),ownership=clean(owner);
  if(!key||seen.has(key.toUpperCase()))throw Error('Missing or duplicate BarrelId at source row '+(i+1)+'.');
  if(!kind||!Number.isFinite(pg)||pg<0)throw Error('Missing spirit type or invalid OriginalPG at source row '+(i+1)+'.');
  const stamp=invReportSnapshotStamp_(date,zone);
  if(!stamp)throw Error('Missing or invalid snapshot timestamp at source row '+(i+1)+'.');
  if(full&&!missingNameRow&&!clean(grid[i][nameIndex]))missingNameRow=i+1;
  dates.add(stamp);
  seen.add(key.toUpperCase());
  const raw=full?grid[i].map(v=>v instanceof Date?v.toISOString():v??''):null;
  rows.push(full?[key,pg,kind,ownership,raw]:[key,pg,kind,ownership]);
 }
 if(!rows.length||dates.size!==1)throw Error('The barrels feed must contain one complete, dated snapshot.');
 if(missingNameRow)throw Error('Missing Name in the raw barrels source row '+missingNameRow+'.');
 if(!full)rows.sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
 const summary=invExecutiveBarrelSummary_(rows);
 if(full)rows.unshift(header);
 return invPackReportSnapshot_([...dates][0],rows,summary,full?160:32);
}

function invPackReportSnapshot_(sourceAt,rows,summary,limit=INV_EXEC_BARREL_CHUNKS){
 const chunks=[];let values=[],length=2;
 for(const row of rows){
  const value=JSON.stringify(row);
  if(value.length>34990)throw Error('A report data row exceeds the storage limit.');
  if(length+value.length+1>35000||values.length>=150){
   chunks.push('['+values.join(',')+']');values=[];length=2;
  }
  values.push(value);length+=value.length+1;
 }
 if(values.length)chunks.push('['+values.join(',')+']');
 if(chunks.length>limit)throw Error('The snapshot exceeds the supported storage limit.');
 return {sourceAt,chunks,summary,fingerprint:invProductIndexSha256_(JSON.stringify([sourceAt,chunks]))};
}

function invExecutiveBarrelSummary_(rows){
 const summary={barrels:rows.length,blankOwners:0,originalPG:0,blankOwnerPG:0};
 for(const [,pg,,owner] of rows){
  summary.originalPG+=pg;
  if(!owner){summary.blankOwners++;summary.blankOwnerPG+=pg;}
 }
 return summary;
}

function invReadExecutiveBarrelSource_(full=false){
 const book=SpreadsheetApp.openById(INV_EXEC_BARREL_SOURCE),sheet=book.getSheetByName('PasteLiveData');
 if(!sheet)throw Error('Barrels Inventory LIVE / PasteLiveData is unavailable.');
 const n=sheet.getLastRow(),w=sheet.getLastColumn();
 if(n<2||n>4801||w<5||w>100)throw Error('Unexpected size of the barrels source.');
 return invExecutiveBarrelPlan_(sheet.getRange(1,1,n,w).getValues(),book.getSpreadsheetTimeZone(),full);
}

function invReportSnapshotSheet_(config,create){
 const db=SpreadsheetApp.openById(INV_DB_ID),h=invReportSnapshotHeaders_(config.limit||INV_EXEC_BARREL_CHUNKS);
 let s=db.getSheetByName(config.tab);
 if(!s&&create){
  s=db.insertSheet(config.tab);
  if(s.getMaxColumns()<h.length)s.insertColumnsAfter(s.getMaxColumns(),h.length-s.getMaxColumns());
  s.getRange(1,1,1,h.length).setValues([h]);
 }
 if(s&&(s.getMaxColumns()<h.length||JSON.stringify(s.getRange(1,1,1,h.length).getValues()[0])!==JSON.stringify(h)))
  throw Error('Unexpected '+config.tab+' headers.');
 return s;
}

function invReportSnapshotDecode_(config,record){
 const [snapshotId,sessionId,sourceAt,loadedAt,loadedBy,fingerprint,n]=record;
 if(!snapshotId||!sessionId||!sourceAt||!loadedAt||!loadedBy||!Number.isInteger(n)||n<1||n>(config.limit||INV_EXEC_BARREL_CHUNKS))
  throw Error('The saved '+config.label+' snapshot is incomplete.');
 const chunks=record.slice(7,7+n);
 if(invProductIndexSha256_(JSON.stringify([sourceAt,chunks]))!==fingerprint)throw Error('The saved '+config.label+' snapshot did not verify.');
 const rows=chunks.flatMap(c=>JSON.parse(c));
 return {snapshotId,sessionId,sourceAt,loadedAt,fingerprint,rows,summary:config.summarize(rows)};
}

function invLatestReportSnapshot_(config,sessionId,sheet){
 const s=sheet||invReportSnapshotSheet_(config,false),n=s?.getLastRow()||0;
 if(n<2)return null;
 const links=s.getRange(2,1,n-1,2).getValues();
 for(let i=links.length-1;i>=0;i--){
  if(links[i][1]!==sessionId)continue;
  return invReportSnapshotDecode_(config,s.getRange(i+2,1,1,invReportSnapshotHeaders_(config.limit||INV_EXEC_BARREL_CHUNKS).length).getValues()[0]);
 }
 return null;
}

function invReportSnapshotReceipt_(saved){
 if(!saved)return null;
 const {snapshotId,sourceAt,loadedAt,summary}=saved;
 return {snapshotId,sourceAt,loadedAt,...summary};
}

function invAdminReportSnapshot_(config,input){
 invRequireAdmin_();
 const sessionId=invActiveCatalogSession_(input);
 return invReportSnapshotReceipt_(invLatestReportSnapshot_(config,sessionId));
}

function invReportSnapshotReview_(config,sessionId,previous,p){
 return invProductIndexSha256_(JSON.stringify([config.tab,sessionId,previous?.snapshotId||'',p.fingerprint]));
}

function invAdminPreviewReportSnapshot_(config,input){
 invRequireAdmin_();
 const sessionId=invActiveCatalogSession_(input),p=config.read();
 invActiveCatalogSession_(input);
 const base=invLatestReportSnapshot_(config,sessionId);
 return {sourceAt:p.sourceAt,review:invReportSnapshotReview_(config,sessionId,base,p),...p.summary};
}

// Caller holds the script lock. Reuse an already-loaded identical copy.
function invStoreReviewedReportSnapshot_(config,sessionId,latest,p,user){
 if(latest?.fingerprint===p.fingerprint)return latest;
 const s=invReportSnapshotSheet_(config,true),target=s.getLastRow()+1;
 const head=[Utilities.getUuid(),sessionId,p.sourceAt,new Date().toISOString(),user.email,p.fingerprint];
 const record=[...head,p.chunks.length,...p.chunks,...Array((config.limit||INV_EXEC_BARREL_CHUNKS)-p.chunks.length).fill('')];
 invWsNeedRows_(s,target);
 // Data and manifest share a single write. ISO text must not be interpreted as a date.
 s.getRange(target,1,1,6).setNumberFormat('@');
 const dst=s.getRange(target,1,1,record.length);
 dst.setValues([record]);
 SpreadsheetApp.flush();
 return invReportSnapshotDecode_(config,dst.getValues()[0]);
}

function invAdminLoadReportSnapshot_(config,input){
 const user=invRequireAdmin_(),sessionId=invActiveCatalogSession_(input);
 if(typeof input.review!=='string'||!input.review)throw Error('Preview the '+config.label+' snapshot before loading.');
 const p=config.read(),lock=LockService.getScriptLock();
 lock.waitLock(30000);
 try{
  invActiveCatalogSession_(input);
  const latest=invLatestReportSnapshot_(config,sessionId);
  if(input.review!==invReportSnapshotReview_(config,sessionId,latest,p))
   throw Error('The '+config.label+' source or loaded snapshot changed. Preview it again before loading.');
  return invReportSnapshotReceipt_(invStoreReviewedReportSnapshot_(config,sessionId,latest,p,user));
 }finally{lock.releaseLock();}
}


const INV_BARREL_REPORT={tab:INV_EXEC_BARREL_TAB,label:'barrels',limit:160,read:()=>invReadExecutiveBarrelSource_(true),
 summarize:rows=>invExecutiveBarrelSummary_(rows.slice(1))};
function apiInventoryAdminExecutiveBarrels(input){return invAdminReportSnapshot_(INV_BARREL_REPORT,input);}
function apiInventoryAdminPreviewExecutiveBarrels(input){return invAdminPreviewReportSnapshot_(INV_BARREL_REPORT,input);}
function apiInventoryAdminLoadExecutiveBarrels(input){return invAdminLoadReportSnapshot_(INV_BARREL_REPORT,input);}

function invReportSnapshotStamp_(value,zone){
 const stamp=invWsSourceStamp_(value);
 return stamp&&typeof value==='number'
  ? Utilities.parseDate(stamp.slice(0,-1),zone,"yyyy-MM-dd'T'HH:mm:ss.SSS").toISOString() : stamp;
}
