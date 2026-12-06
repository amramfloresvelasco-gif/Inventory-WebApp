/** Executive report only; never changes catalog, counts, or reconciliation snapshots. */
const INV_EXEC_BARREL_SOURCE='1MySC8PghgC1z94lqmz-yWF9m_wKFbxpMoEvttprk83A';
const INV_EXEC_BARREL_TAB='ExecutiveBarrelSnapshots';
const INV_EXEC_BARREL_FIELDS=['BarrelId','OriginalPG','InternalSpiritType','OwnerName','Timestamp'];
const INV_EXEC_BARREL_CHUNKS=32;
const INV_EXEC_BARREL_HEADERS=['SnapshotID','SessionID','SourceAt','LoadedAt','LoadedBy','SHA256','ChunkCount',
 ...Array.from({length:INV_EXEC_BARREL_CHUNKS},(_,i)=>'Data '+(i+1))];

function invExecutiveBarrelPlan_(grid,zone){
 const header=grid[0]?.map(v=>String(v).trim())||[];
 const indexes=INV_EXEC_BARREL_FIELDS.map(name=>{
  if(header.filter(v=>v===name).length!==1)throw Error('Missing or duplicate barrels source column: '+name);
  return header.indexOf(name);
 });
 const seen=new Set(),dates=new Set(),rows=[];
 const clean=v=>String(v??'').trim();
 for(let i=1;i<grid.length;i++){
  const [id,pg,type,owner,date]=indexes.map(j=>grid[i][j]);
  if(grid[i].every(v=>v===''||v==null))continue;
  const key=clean(id),kind=clean(type),ownership=clean(owner);
  if(!key||seen.has(key.toUpperCase()))throw Error('Missing or duplicate BarrelId at source row '+(i+1)+'.');
  if(!kind||!Number.isFinite(pg)||pg<0)throw Error('Missing spirit type or invalid OriginalPG at source row '+(i+1)+'.');
  // Native dates already carry an instant. A Sheets serial is local to the source.
  let stamp=invWsSourceStamp_(date);
  if(stamp&&typeof date==='number'){
   stamp=Utilities.parseDate(stamp.slice(0,-1),zone,"yyyy-MM-dd'T'HH:mm:ss.SSS").toISOString();
  }
  if(!stamp)throw Error('Missing or invalid snapshot timestamp at source row '+(i+1)+'.');
  dates.add(stamp);
  seen.add(key.toUpperCase());
  rows.push([key,pg,kind,ownership]);
 }
 if(!rows.length||dates.size!==1)throw Error('The barrels feed must contain one complete, dated snapshot.');
 rows.sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
 const sourceAt=[...dates][0],chunks=[];
 for(let i=0;i<rows.length;i+=150){
  const value=JSON.stringify(rows.slice(i,i+150));
  if(value.length>40000)throw Error('A barrel data block exceeds the storage limit.');
  chunks.push(value);
 }
 if(chunks.length>INV_EXEC_BARREL_CHUNKS)throw Error('The barrels snapshot exceeds the supported row limit.');
 return {sourceAt,chunks,summary:invExecutiveBarrelSummary_(rows),
  fingerprint:invProductIndexSha256_(JSON.stringify([sourceAt,chunks]))};
}

function invExecutiveBarrelSummary_(rows){
 const summary={barrels:rows.length,blankOwners:0,originalPG:0,blankOwnerPG:0};
 for(const [,pg,,owner] of rows){
  summary.originalPG+=pg;
  if(!owner){summary.blankOwners++;summary.blankOwnerPG+=pg;}
 }
 return summary;
}

function invReadExecutiveBarrelSource_(){
 const book=SpreadsheetApp.openById(INV_EXEC_BARREL_SOURCE),sheet=book.getSheetByName('PasteLiveData');
 if(!sheet)throw Error('Barrels Inventory LIVE / PasteLiveData is unavailable.');
 const n=sheet.getLastRow(),w=sheet.getLastColumn();
 if(n<2||n>4801||w<5||w>100)throw Error('Unexpected size of the barrels source.');
 return invExecutiveBarrelPlan_(sheet.getRange(1,1,n,w).getValues(),book.getSpreadsheetTimeZone());
}

function invExecutiveBarrelSheet_(create){
 const db=SpreadsheetApp.openById(INV_DB_ID),h=INV_EXEC_BARREL_HEADERS;
 let s=db.getSheetByName(INV_EXEC_BARREL_TAB);
 if(!s&&create){
  s=db.insertSheet(INV_EXEC_BARREL_TAB);
  if(s.getMaxColumns()<h.length)s.insertColumnsAfter(s.getMaxColumns(),h.length-s.getMaxColumns());
  s.getRange(1,1,1,h.length).setValues([h]);
 }
 if(s&&(s.getMaxColumns()<h.length||JSON.stringify(s.getRange(1,1,1,h.length).getValues()[0])!==JSON.stringify(h)))
  throw Error('Unexpected ExecutiveBarrelSnapshots headers.');
 return s;
}

function invExecutiveBarrelDecode_(record){
 const [snapshotId,sessionId,sourceAt,loadedAt,loadedBy,fingerprint,n]=record;
 if(!snapshotId||!sessionId||!sourceAt||!loadedAt||!loadedBy||!Number.isInteger(n)||n<1||n>INV_EXEC_BARREL_CHUNKS)
  throw Error('The saved barrels snapshot is incomplete.');
 const chunks=record.slice(7,7+n);
 if(invProductIndexSha256_(JSON.stringify([sourceAt,chunks]))!==fingerprint)throw Error('The saved barrels snapshot did not verify.');
 const rows=chunks.flatMap(c=>JSON.parse(c));
 return {snapshotId,sessionId,sourceAt,loadedAt,fingerprint,rows,summary:invExecutiveBarrelSummary_(rows)};
}

function invLatestExecutiveBarrels_(sessionId,sheet){
 const s=sheet||invExecutiveBarrelSheet_(false),n=s?.getLastRow()||0;
 if(n<2)return null;
 const links=s.getRange(2,1,n-1,2).getValues();
 for(let i=links.length-1;i>=0;i--){
  if(links[i][1]!==sessionId)continue;
  return invExecutiveBarrelDecode_(s.getRange(i+2,1,1,INV_EXEC_BARREL_HEADERS.length).getValues()[0]);
 }
 return null;
}

function invExecutiveBarrelReceipt_(saved){
 if(!saved)return null;
 const {snapshotId,sourceAt,loadedAt,summary}=saved;
 return {snapshotId,sourceAt,loadedAt,...summary};
}

function apiInventoryAdminExecutiveBarrels(input){
 invRequireAdmin_();
 const sessionId=invActiveCatalogSession_(input);
 return invExecutiveBarrelReceipt_(invLatestExecutiveBarrels_(sessionId));
}

function apiInventoryAdminPreviewExecutiveBarrels(input){
 invRequireAdmin_();
 const sessionId=invActiveCatalogSession_(input),p=invReadExecutiveBarrelSource_();
 invActiveCatalogSession_(input);
 const base=invLatestExecutiveBarrels_(sessionId)?.snapshotId||'';
 return {sourceAt:p.sourceAt,review:invProductIndexSha256_(JSON.stringify([sessionId,base,p.fingerprint])),...p.summary};
}

function apiInventoryAdminLoadExecutiveBarrels(input){
 const user=invRequireAdmin_(),sessionId=invActiveCatalogSession_(input);
 if(typeof input.review!=='string'||!input.review)throw Error('Preview the barrels snapshot before loading.');
 const p=invReadExecutiveBarrelSource_(),lock=LockService.getScriptLock();
 lock.waitLock(30000);
 try{
  invActiveCatalogSession_(input);
  const latest=invLatestExecutiveBarrels_(sessionId);
  const expected=invProductIndexSha256_(JSON.stringify([sessionId,latest?.snapshotId||'',p.fingerprint]));
  if(input.review!==expected)throw Error('The barrels source or loaded snapshot changed. Preview it again before loading.');
  if(latest?.fingerprint===p.fingerprint)return invExecutiveBarrelReceipt_(latest);
  const s=invExecutiveBarrelSheet_(true),target=s.getLastRow()+1;
  const head=[Utilities.getUuid(),sessionId,p.sourceAt,new Date().toISOString(),user.email,p.fingerprint];
  const record=[...head,p.chunks.length,...p.chunks,...Array(INV_EXEC_BARREL_CHUNKS-p.chunks.length).fill('')];
  invWsNeedRows_(s,target);
  // Data and manifest share a single write. ISO text must not be interpreted as a date.
  s.getRange(target,1,1,6).setNumberFormat('@');
  const dst=s.getRange(target,1,1,record.length);
  dst.setValues([record]);
  SpreadsheetApp.flush();
  return invExecutiveBarrelReceipt_(invExecutiveBarrelDecode_(dst.getValues()[0]));
 }finally{lock.releaseLock();}
}
