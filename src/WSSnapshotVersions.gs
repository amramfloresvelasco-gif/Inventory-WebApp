/** Existing baselines are never replaced on a generic approval alone. */
function invRequireBaselineReplacement_(previous,word){
 if(previous&&(typeof word!=='string'||word.trim()!=='REPLACE'))
  throw Error('Type REPLACE to confirm replacing WS Baseline Inventory.');
}
/** Session-scoped WS replacement. Historical rows are immutable; the session pointer is the commit. */
const INV_WS_UPLOAD_HEADERS=['WSItemID','Warehouse','UOM','Quantity','ItemName','ClassOfMaterial'];
const INV_WS_UPLOAD_LIMIT=1500000;
const INV_WS_UPLOAD_KIND='reviewed-ws-v1';
function invWsSnapshotSession_(id){
 if(typeof id!=='string'||!id.trim()||id.length>120)throw Error('Select an inventory session.');
 const sessions=invRows_('InventorySessions');
 const matches=sessions.map((row,i)=>({row,index:i+2})).filter(x=>String(x.row.SessionID)===id);
 if(matches.length!==1||!['OPEN','CLOSED','FROZEN'].includes(String(matches[0].row.Status).trim().toUpperCase()))
  throw Error('This inventory session is not available.');
 return matches[0];
}
function invWsVersionMeta_(snapshot){
 try{
  const meta=JSON.parse(String(snapshot.Notes||''));
  return meta?.kind===INV_WS_UPLOAD_KIND?meta:null;
 }catch(_){return null;}
}
function invWsCutoff_(value){
 return value instanceof Date?value.toISOString():String(value||'').trim();
}
function invWsVersionHistory_(session,snapshots){
 const id=String(session.SessionID),original=String(session.OriginalWSSnapshotID||'').trim();
 const latest=String(session.UpdatedWSSnapshotID||'').trim()||original;
 if(!latest)return [];
 if(!original)throw Error('Original WS snapshot link is missing.');
 const linked=[],visited=new Set();
 let next=latest;
 while(next){
  if(visited.has(next))throw Error('WS snapshot history contains a cycle.');
  visited.add(next);
  const matches=snapshots.filter(s=>String(s.SnapshotID)===next);
  const allowedStatus=linked.length?['ACTIVE','SUPERSEDED']:['ACTIVE'];
  if(matches.length!==1||String(matches[0].SessionID)!==id||!allowedStatus.includes(String(matches[0].Status).toUpperCase()))
   throw Error('WS snapshot history contains a missing, duplicate, or inactive version.');
  const s=matches[0],meta=invWsVersionMeta_(s),version=Number(s.Version),type=String(s.SnapshotType).toUpperCase();
  if(!Number.isSafeInteger(version)||version<1||
     (linked.length&&(Number(linked.at(-1).Version)!==version+1||
                     (String(linked.at(-1).SnapshotType).toUpperCase()==='CORRECTED'&&
                      invWsCutoff_(linked.at(-1).SourceTimestamp)!==invWsCutoff_(s.SourceTimestamp)))))
   throw Error('WS snapshot history has inconsistent version or cutoff information.');
  linked.push(s);
  if(next===original){
   if(type!=='ORIGINAL'||version!==1)throw Error('Original WS snapshot version is invalid.');
   return linked;
  }
  if(!['CORRECTED','REFRESHED'].includes(type)||(type==='REFRESHED'&&meta?.pipeline!=='connected-ws-sources-v1')||
     typeof meta?.priorId!=='string'||!meta.priorId)
   throw Error('A corrected WS snapshot has no valid predecessor.');
  next=meta.priorId;
 }
 throw Error('WS snapshot history does not lead to the original.');
}
function invWsVersionPublic_(row,isCurrent){
 const meta=invWsVersionMeta_(row),at=new Date(row.UploadedAt);
 return {id:String(row.SnapshotID),version:Number(row.Version),current:isCurrent,
  cutoff:invWsCutoff_(row.SourceTimestamp),uploadedAt:!row.UploadedAt||Number.isNaN(at.getTime())?'':at.toISOString(),
  rawAt:invWsCutoff_(meta?.rawAt),fgAt:invWsCutoff_(meta?.fgAt),
  uploadedBy:String(row.UploadedBy||''),reason:String(meta?.reason||''),rows:meta?.rows??null};
}
function apiInventoryAdminWSSnapshotHistory(input){
 invRequireAdmin_();
 const {row}=invWsSnapshotSession_(input?.sessionId);
 const registered=invRows_('WSSnapshots');
 const isSplit=!!row.GroundedWSSnapshotID;
 const versions=isSplit?invSplitHistory_(row,registered):invWsVersionHistory_(row,registered);
 const pointers=isSplit?invSplitBalanceLinks_(row,registered):null;
 return {sessionId:String(row.SessionID),canUpload:versions.length>0||String(row.Status).trim().toUpperCase()==='OPEN',
  versions:versions.map((v,i)=>({...invWsVersionPublic_(v,isSplit?v.SnapshotID===pointers.latest.SnapshotID:i===0),
   role:isSplit?v.SnapshotID===pointers.grounded.SnapshotID?(v.SnapshotID===pointers.latest.SnapshotID?'Baseline + Latest':'Baseline'):
   v.SnapshotID===pointers.latest.SnapshotID?'Latest':'History':undefined}))};
}
/** Shared legacy report authorization hides uncommitted managed versions, never hides linked prior versions. */
function invWsAvailableSnapshots_(snapshots,sessions){
 const committed=new Set();
 for(const session of sessions){
  try{for(const s of (session.GroundedWSSnapshotID?invSplitHistory_(session,snapshots):invWsVersionHistory_(session,snapshots)))committed.add(String(s.SnapshotID));}
  catch(_){/* broken chains are not exposed by the snapshot picker */}
 }
 return snapshots.filter(s=>s.SnapshotType!=='CATALOG'&&(!invWsVersionMeta_(s)||committed.has(String(s.SnapshotID))));
}
function invWsUploadCsv_(csv){
 if(typeof csv!=='string'||!csv.trim()||csv.length>INV_WS_UPLOAD_LIMIT)throw Error('Choose a nonempty CSV no larger than 1.5 MB.');
 const grid=Utilities.parseCsv(csv.replace(/^\uFEFF/,''));
 const headers=(grid.shift()||[]).map(h=>String(h).trim());
 if(headers.length!==INV_WS_UPLOAD_HEADERS.length||INV_WS_UPLOAD_HEADERS.some(h=>headers.filter(x=>x===h).length!==1))
  throw Error('CSV needs these six headers: '+INV_WS_UPLOAD_HEADERS.join(', ')+'.');
 if(grid.length>20000)throw Error('CSV cannot contain more than 20,000 rows.');
 return grid.map((cells,i)=>({cells,line:i+2})).filter(x=>x.cells.some(v=>String(v).trim())).map(({cells,line})=>{
  if(cells.length!==headers.length)throw Error('Wrong number of columns on CSV record '+line+'.');
  const row=Object.fromEntries(headers.map((h,i)=>[h,String(cells[i]??'').trim()]));
  if(INV_WS_UPLOAD_HEADERS.some(h=>!row[h]||row[h].length>200||/^[=+@-]/.test(row[h])||/[\u0000-\u001F\u007F]/.test(row[h])))
   throw Error('Blank, overlong, or invalid value on CSV record '+line+'.');
  if(!/^\d+(?:\.\d+)?$/.test(row.Quantity)||!Number.isFinite(Number(row.Quantity))||Number(row.Quantity)>Number.MAX_SAFE_INTEGER)
   throw Error('Invalid nonnegative quantity on CSV record '+line+'. Use plain digits and a decimal point.');
  row.line=line;return row;
 });
}
function invWsDiffKey_(r){return JSON.stringify([String(r.WSItemID),String(r.Warehouse),String(r.UOM)]);}
function invWsCorrectionDiff_(prior,next){
 const aggregate=rows=>{
  const map=new Map();
  for(const row of rows){
   const key=invWsDiffKey_(row),p=map.get(key);
   const n=Number(row.Quantity);
   if(!Number.isFinite(n))throw Error('Stored WS quantity is invalid.');
   if(p){p.qty+=n;p.rows++;}
   else map.set(key,{qty:n,rows:1,name:String(row.ItemName||''),category:String(row.ClassOfMaterial||'')});
  }
  return map;
 };
 const before=aggregate(prior),after=aggregate(next),changes=[],summary={added:0,removed:0,changed:0};
 for(const key of new Set([...before.keys(),...after.keys()])){
  const a=before.get(key),b=after.get(key);
  if(a&&b&&a.qty===b.qty&&a.name===b.name&&a.category===b.category&&a.rows===b.rows)continue;
  const type=!a?'added':!b?'removed':'changed';
  summary[type]++;
  const [id,warehouse,uom]=JSON.parse(key);
  const reasons=[];
  if(a&&b){
   if(a.name!==b.name)reasons.push('Name: '+a.name+' → '+b.name);
   if(a.category!==b.category)reasons.push('Class: '+a.category+' → '+b.category);
   if(a.rows!==b.rows)reasons.push('Rows: '+a.rows+' → '+b.rows);
  }
  changes.push({id,warehouse,uom,name:b?.name||a?.name||'',type,before:a?.qty??null,after:b?.qty??null,note:reasons.join('; ')});
 }
 const order={removed:0,changed:1,added:2};
 changes.sort((a,b)=>order[a.type]-order[b.type]||a.id.localeCompare(b.id));
 return {summary,changes};
}
/** Check only the products used by this version, never against live WS/SPIRITS feeds. */
function invWsCheckProductIndex_(balances,products){
 const byId=new Map();
 for(const item of products){
  const id=String(item.WSItemID);
  byId.set(id,byId.has(id)?null:item);
 }
 const group=v=>String(v||'').toLowerCase().replace(/[^a-z]/g,'').replace(/^finishedgoods$/,'finishedgood');
 const issues=[],matched=new Map();
 for(const r of balances){
  const id=String(r.WSItemID||''),item=byId.get(id),cls=group(r.ClassOfMaterial),uom=String(r.UOM||'');
  let reason='';
  if(!item)reason='Item missing or duplicated in ProductIndex. Fix the catalog separately.';
  else if(!cls||group(item.ClassOfMaterial)!==cls)reason='Material class does not match ProductIndex.';
  else if(cls==='finishedgood'){
   if(!['Case','Bottle'].includes(uom))reason='Finished goods must use Case or Bottle.';
   else if(!Number.isSafeInteger(Number(item.UnitsPerCase))||Number(item.UnitsPerCase)<=0)
    reason='Finished goods need a verified case pack.';
  }else if(!uom||(INV_RAW_UOMS.includes(uom)&&uom!==String(item.DefaultUOM)))
   reason='Raw material UOM does not match ProductIndex.';
  if(!reason&&(r.Quantity==null||r.Quantity===''||!Number.isFinite(Number(r.Quantity))||Number(r.Quantity)<0))
   reason='Missing or invalid saved quantity.';
  if(reason)issues.push({row:r.line,id,reason});
  else matched.set(id,[id,cls,String(item.DefaultUOM||''),cls==='finishedgood'?Number(item.UnitsPerCase):null]);
 }
 return {issues,facts:[...matched.values()].sort((a,b)=>a[0].localeCompare(b[0]))};
}
function apiInventoryAdminValidateOfficialSnapshot(input){
 invRequireAdmin_();
 const {row}=invWsSnapshotSession_(input?.sessionId);
 const latest=invWsVersionHistory_(row,invRows_('WSSnapshots'))[0];
 if(!latest||typeof input.snapshotId!=='string'||String(latest.SnapshotID)!==input.snapshotId)
  throw Error('The official import changed or no import exists. Refresh the session and try again.');
 const balances=invRows_('WSRows').filter(r=>String(r.SnapshotID)===input.snapshotId);
 const recorded=invWsVersionMeta_(latest);
 if(!balances.length||(recorded&&recorded.rows!==balances.length))
  throw Error('The official import has missing or unexpected saved balances.');
 const catalog=invCatalogForSession_(row);
 const report=invWsCheckProductIndex_(balances,catalog);
 return {sessionId:String(row.SessionID),snapshotId:input.snapshotId,version:Number(latest.Version),
  rows:balances.length,products:report.facts.length,issueCount:report.issues.length,issues:report.issues.slice(0,150)};
}
function invWsSnapshotUploadPlan_(input){
 const {row,index}=invWsSnapshotSession_(input?.sessionId);
 if(row.CatalogSnapshotID||row.GroundedWSSnapshotID)throw Error('Use the separate WS snapshot sections in Session.');
 const id=String(row.SessionID),snapshots=invRows_('WSSnapshots'),versions=invWsVersionHistory_(row,snapshots),baseline=versions[0];
 const baselineId=baseline?String(baseline.SnapshotID):'';
 if(typeof input.baselineId!=='string'||input.baselineId!==baselineId)
  throw Error('The official snapshot changed. Reload the session and preview the file again.');
 if(!baseline&&String(row.Status).trim().toUpperCase()!=='OPEN')
  throw Error('An initial snapshot can only be imported while the session is open.');
 if(!baseline&&snapshots.some(s=>String(s.SessionID)===id&&!invWsVersionMeta_(s)&&String(s.SnapshotType).toUpperCase()==='ORIGINAL'))
  throw Error('An unlinked original snapshot needs administrator review before the first import.');
 const cutoff=typeof input.cutoff==='string'?input.cutoff.trim():'';
 if(baseline){
  if(!cutoff||cutoff!==invWsCutoff_(baseline.SourceTimestamp))throw Error('Corrected data must use the original inventory cutoff of the current version.');
 }else{
  const stamp=new Date(cutoff);
  if(!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(cutoff)||
     Number.isNaN(stamp.getTime())||!Number.isFinite(Date.parse(cutoff.slice(0,10)))||
     new Date(cutoff.slice(0,10)).toISOString().slice(0,10)!==cutoff.slice(0,10))
   throw Error('Enter the inventory cutoff with a time zone, for example 2026-12-03T06:00:00-06:00.');
 }
 const inputRows=invWsUploadCsv_(input.csv),p=invWsSnapshotPreview_(inputRows);
 const issues=p.rejected.map(x=>({row:inputRows[x.row-1]?.line,id:x.id,reason:x.reason}));
 const candidate=[],seen=new Set(),sourceLines=new Map();
 for(const r of inputRows){
  const key=invWsDiffKey_(r),lines=sourceLines.get(key)||[];
  lines.push(r.line);sourceLines.set(key,lines);
 }
 for(const x of p.accepted){
  const r={WSItemID:x.id,Warehouse:x.warehouse,UOM:x.uom,Quantity:x.originalQuantity,ItemName:x.itemName,ClassOfMaterial:x.classOfMaterial};
  const key=invWsDiffKey_(r);r.line=sourceLines.get(key)?.shift();
  if(seen.has(key))issues.push({row:r.line,id:x.id,reason:'Duplicate item / warehouse / UOM. Combine these balances before importing.'});
  seen.add(key);candidate.push(r);
 }
 const catalogCheck=invWsCheckProductIndex_(candidate,invCatalogForSession_(row,versions));
 issues.push(...catalogCheck.issues);
 if(!candidate.length)issues.push({reason:'No eligible warehouse balances in the file.'});
 const prior=baselineId?invRows_('WSRows').filter(r=>String(r.SnapshotID)===baselineId):[];
 if(baselineId&&!prior.length)throw Error('The official snapshot has no saved balances; administrator review required.');
 const diff=issues.length?{summary:{added:0,removed:0,changed:0},changes:[]}:invWsCorrectionDiff_(prior,candidate);
 if(baselineId&&!diff.changes.length&&!issues.length)issues.push({reason:'This file has no changes from the current official snapshot.'});
 const fingerprint=issues.length?'':invProductIndexSha256_(JSON.stringify([
  id,baselineId,cutoff,p.excluded,p.legacyZeroCount,catalogCheck.facts,
  prior.map(r=>INV_WS_UPLOAD_HEADERS.map(k=>r[k])),
  candidate.map(r=>INV_WS_UPLOAD_HEADERS.map(k=>r[k]))
 ]));
 return {id,index,baselineId,cutoff,version:baseline?Number(baseline.Version)+1:1,priorCount:prior.length,candidate,
  issues,diff,excluded:p.excluded,legacyZeroCount:p.legacyZeroCount,fingerprint};
}
function apiInventoryAdminPreviewSnapshotUpload(input){
 invRequireAdmin_();
 const p=invWsSnapshotUploadPlan_(input);
 return {ready:p.issues.length===0,sessionId:p.id,baselineId:p.baselineId,version:p.version,cutoff:p.cutoff,
  rows:p.candidate.length,priorRows:p.priorCount,excluded:p.excluded,legacyZeroCount:p.legacyZeroCount,
  issueCount:p.issues.length,issues:p.issues.slice(0,150),summary:p.diff.summary,
  changes:p.baselineId?p.diff.changes.slice(0,200):[],fingerprint:p.fingerprint};
}
function invWsNeedRows_(sheet,end){
 const max=sheet.getMaxRows();
 if(end>max)sheet.insertRowsAfter(max,end-max);
}
function apiInventoryAdminConfirmSnapshotUpload(input){
 invRequireAdmin_();
 if(input?.confirm!=='CONFIRM_WS_SNAPSHOT_UPLOAD'||input?.fullCutoffFile!==true||
    typeof input?.fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(input.fingerprint))
  throw Error('Preview the complete same-cutoff file and confirm before saving.');
 const reason=typeof input.reason==='string'?input.reason.trim():'';
 if(input.baselineId&&(!reason||reason.length>300))throw Error('Enter the reason for this snapshot correction (1–300 characters).');
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(15000))throw Error('Inventory is busy. Try again shortly.');
 try{
  const admin=invRequireAdmin_(),p=invWsSnapshotUploadPlan_(input);
  if(p.issues.length||p.fingerprint!==input.fingerprint)throw Error('File, source rules, or official snapshot changed. Preview again.');
  invRequireBaselineReplacement_(p.baselineId,input.replacementWord);
  if(p.diff.summary.removed>0&&input.acceptRemovals!==true)throw Error('Confirm that the missing balances should be removed from the official version.');
  const snapshots=invSheet_('WSSnapshots'),ws=invSheet_('WSRows'),sessions=invSheet_('InventorySessions');
  const sessionHeader=sessions.getRange(1,1,1,INV_HEADERS.InventorySessions.length).getDisplayValues()[0];
  const snapshotHeader=snapshots.getRange(1,1,1,INV_HEADERS.WSSnapshots.length).getDisplayValues()[0];
  const wsHeader=ws.getRange(1,1,1,INV_WS_HEADERS.length).getDisplayValues()[0];
  if(sessionHeader.join('|')!==INV_HEADERS.InventorySessions.join('|')||snapshotHeader.join('|')!==INV_HEADERS.WSSnapshots.join('|')||
     wsHeader.join('|')!==INV_WS_HEADERS.join('|'))throw Error('Unexpected WS snapshot database headers. No snapshot was written.');
  const snapshotId='WS-'+Utilities.getUuid(),first=ws.getLastRow()+1,metaRow=snapshots.getLastRow()+1;
  const values=p.candidate.map(x=>[snapshotId,...INV_WS_UPLOAD_HEADERS.map(k=>x[k])]);
  invWsNeedRows_(ws,first+values.length-1);invWsNeedRows_(snapshots,metaRow);
  // Keep identifiers and source labels as text. Preserve numeric quantities separately.
  ws.getRange(first,1,values.length,4).setNumberFormat('@');
  ws.getRange(first,6,values.length,2).setNumberFormat('@');
  snapshots.getRange(metaRow,6).setNumberFormat('@');
  for(let i=0;i<values.length;i+=500){
   const chunk=values.slice(i,i+500);
   ws.getRange(first+i,1,chunk.length,7).setValues(chunk);
  }
  SpreadsheetApp.flush();
  const result=ws.getRange(first,1,values.length,7).getValues();
  if(result.length!==values.length||result.some((r,i)=>r.some((v,k)=>v!==values[i][k])))
   throw Error('The uploaded balances did not verify. The official snapshot was not changed.');
  const meta=JSON.stringify({kind:INV_WS_UPLOAD_KIND,priorId:p.baselineId,reason:p.baselineId?reason:'',
   rows:values.length,review:p.fingerprint});
  const row=[snapshotId,p.id,p.baselineId?'CORRECTED':'ORIGINAL',new Date(),admin.email,p.cutoff,p.version,'ACTIVE',meta];
  const md=snapshots.getRange(metaRow,1,1,row.length);
  md.setValues([row]);SpreadsheetApp.flush();
  if(md.getValues()[0].some((v,i)=>String(v)!==String(row[i])))throw Error('Snapshot version metadata did not verify. The official snapshot was not changed.');
  const live=sessions.getRange(p.index,1,1,9).getValues()[0];
  if(String(live[0])!==p.id||String(live[8]||live[7]||'').trim()!==p.baselineId)
   throw Error('The session or official snapshot changed before promotion. Reload and preview again.');
  const pointer=sessions.getRange(p.index,p.baselineId?9:8);
  pointer.setValue(snapshotId);SpreadsheetApp.flush();
  if(String(pointer.getValue())!==snapshotId)throw Error('Promotion could not be verified. Reload snapshot history before retrying.');
  return {ok:true,sessionId:p.id,snapshotId,version:p.version,rows:values.length};
 }finally{lock.releaseLock();}
}
