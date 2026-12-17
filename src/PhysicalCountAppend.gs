/** Admin-only, append-only CSV counts. The empty-session replay remains separate. */
const INV_COUNT_APPEND_MAX_MAPS=100;
function invCountAppendKey_(team,loc,id){return JSON.stringify([String(team).toUpperCase(),String(loc).trim().toUpperCase(),String(id).trim()]);}
function invCountAppendMappings_(input){
 const values=input?.mappings??[];
 if(!Array.isArray(values)||values.length>INV_COUNT_APPEND_MAX_MAPS)throw Error('Select valid location mappings.');
 const m=new Map(),clean=v=>typeof v==='string'?v.trim().toUpperCase():'';
 for(const p of values){
  const a=Array.isArray(p)&&p.length===2?clean(p[0]):'',b=Array.isArray(p)&&p.length===2?clean(p[1]):'';
  if(!a||!b||Math.max(a.length,b.length)>150||/^[=+\-@]/.test(a)||/^[=+\-@]/.test(b)||m.has(a))
   throw Error('Select a single active location for each old location.');
  m.set(a,b);
 }
 return m;
}
function invCountAppendNote_(row,digest){return '[Bulk count CSV '+digest.slice(0,12)+']'+(row.notes?' '+row.notes:'');}
function invCountAppendPlan_(input){
 if(typeof input?.csv!=='string'||!input.csv.trim()||input.csv.length>INV_COUNT_IMPORT_MAX_BYTES)
  throw Error('Select a UTF-8 physical count CSV no larger than 1 MB.');
 const id=invActiveCatalogSession_(input),session=invSession_(id);
 if(!session.GroundedWSSnapshotID||!session.CatalogSnapshotID)
  throw Error('Set the active session’s Product Index and WS Baseline first.');
 const grid=Utilities.parseCsv(input.csv.replace(/^\uFEFF/,''));
 if(grid.length>INV_COUNT_IMPORT_MAX_ROWS+1||grid.some(r=>r.length>60))
  throw Error('The import supports up to 6,000 rows and 60 columns.');
 const mappings=invCountAppendMappings_(input),locations=invRows_('Locations');
 const result=invCountCsvPlan_(grid,locations,invSessionProductRows_(session),{mappings});
 // Suppress the import button until the user chooses every unmapped legacy location.
 const targets=result.mappingRows.length?[...new Set(locations.filter(r=>String(r.Active).toLowerCase()==='true')
  .map(r=>String(r.LocationID).trim()).filter(Boolean))].sort():[];
 if(result.mappingRows.length>INV_COUNT_APPEND_MAX_MAPS)throw Error('Too many old locations to map in one file; split the CSV.');
 const entries=result.rows.map(r=>({...r,signature:JSON.stringify([r.team,r.loc,r.id,r.unit,r.qty])}))
  .sort((a,b)=>a.signature<b.signature?-1:a.signature>b.signature?1:a.notes<b.notes?-1:a.notes>b.notes?1:0);
 const summaryByLoc=new Map();
 for(const r of entries){
  if(!summaryByLoc.has(r.loc))summaryByLoc.set(r.loc,{location:r.loc,team1:{lines:0,units:{}},team2:{lines:0,units:{}}});
  const group=summaryByLoc.get(r.loc)[r.team==='A'?'team1':'team2'];
  group.lines++;
  const qty=(group.units[r.unit]||0)+r.qty;
  if(!Number.isSafeInteger(qty))throw Error('Combined quantities are too large.');
  group.units[r.unit]=qty;
 }
 const byLocation=[...summaryByLoc.values()].sort((a,b)=>a.location.localeCompare(b.location));
 const base={...result,id,targets,byLocation,entries,review:'',alreadyImported:false};
 if(result.issues.length||result.unresolved||!entries.length)return base;
 const digest=invProductIndexSha256_(JSON.stringify([id,entries.map(r=>r.signature)]));
 const prefix='BULK-'+digest.slice(0,40)+'-';
 entries.forEach((r,i)=>{r.entryId=prefix+(i+1);r.note=invCountAppendNote_(r,digest);});
 const raw=invRows_('CountEntries'),state=invCorrectionState_(raw,invRows_('CountEntryAudit'),id);
 const prior=raw.filter(r=>String(r.EntryID).startsWith(prefix));
 if(prior.length){
  const keyed=new Map(prior.map(r=>[String(r.EntryID),r]));
  if(prior.length!==entries.length||keyed.size!==prior.length||entries.some(r=>{
   const x=keyed.get(r.entryId),effective=state.lines.get(r.entryId);
   return !x||!effective||effective.revision!==0||effective.status!=='ACTIVE'||String(x.Status)!=='ACTIVE'||
    String(x.SessionID)!==id||String(x.Team)!==r.team||String(x.LocationID)!==r.loc||String(x.WSItemID)!==r.id||
    String(x.UOM)!==r.unit||effective.quantity!==r.qty||x.ParentEntryID||Number(x.PalletMultiplier)!==1||
    String(x.EntryMethod)!=='CSV Import'||String(x.Notes)!==r.note;
  }))throw Error('This bulk batch is partial, voided, or different from what was previously imported. Review it before adding counts.');
  return {...base,alreadyImported:true};
 }
 const groupKeys=new Set(entries.map(r=>invCountAppendKey_(r.team,r.loc,'')));
 const itemKeys=new Set(entries.map(r=>invCountAppendKey_(r.team,r.loc,r.id)));
 const exactExisting=new Set(),declarations=new Set(),targetRows=[];
 for(const [entryId,rec] of state.lines){
  const r=rec.row,k=invCountAppendKey_(r.Team,r.LocationID,'');
  if(!groupKeys.has(k))continue;
  if(!['ACTIVE','VOIDED'].includes(rec.status))throw Error('A target team/location has an unverified count. Resolve it before importing.');
  targetRows.push([entryId,k,String(r.WSItemID),String(r.EntryMethod),String(r.UOM),rec.quantity,rec.status,rec.revision]);
  if(rec.status!=='ACTIVE')continue;
  const method=String(r.EntryMethod).trim().toUpperCase();
  if(method==='EMPTY'||method==='NO_COUNT')declarations.add(k);
  else exactExisting.add(invCountAppendKey_(r.Team,r.LocationID,r.WSItemID));
 }
 for(const r of entries){
  const team=r.team==='A'?'Count 1':'Count 2';
  if(declarations.has(invCountAppendKey_(r.team,r.loc,'')))result.issues.push({row:r.csvRow,message:team+' has Empty or No Count at '+r.loc+'. Correct that status first.'});
  else if(exactExisting.has(invCountAppendKey_(r.team,r.loc,r.id)))result.issues.push({row:r.csvRow,message:team+' already has item '+r.id+' at '+r.loc+'. Remove this overlapping CSV line.'});
 }
 if(result.issues.length)return base;
 // A previously interrupted pallet save may have no active child rows yet.
 const journal=invPalletJournalRows_().filter(j=>String(j.SessionID)===id);
 const seenParents=new Set(),journalByParent=new Map(),childrenByParent=new Map();
 for(const j of journal){
  const p=String(j.ParentSubmissionID);if(!journalByParent.has(p))journalByParent.set(p,[]);
  journalByParent.get(p).push(j);
 }
 if(journal.length)for(const r of raw){
  const p=String(r.ParentEntryID||'');if(!journalByParent.has(p))continue;
  if(!childrenByParent.has(p))childrenByParent.set(p,[]);
  childrenByParent.get(p).push(r);
 }
 for(const j of journal){
  let intent;try{intent=JSON.parse(String(j.IntentJSON));}catch(_){throw Error('An inventory save journal record failed validation. Review it before bulk adding.');}
  if(!intent||String(intent.sessionId)!==id||!intent.locationId||!intent.productId||!['A','B'].includes(intent.team))
   throw Error('An inventory save journal record failed validation. Review it before bulk adding.');
  if(!itemKeys.has(invCountAppendKey_(intent.team,intent.locationId,intent.productId)))continue;
  const p=String(j.ParentSubmissionID);
  if(seenParents.has(p))continue;
  seenParents.add(p);
  const decision=invPalletJournalDecision_(intent,journalByParent.get(p));
  const children=(childrenByParent.get(p)||[]).map(r=>({...r,Status:state.lines.get(String(r.EntryID))?.status==='VOIDED'?'ACTIVE':r.Status}));
  if(decision.action!=='INSPECT_CHILDREN'||invPalletJournalReconcile_(intent,children,intent).state!=='COMPLETE')
   throw Error('An older pallet save is pending or needs review for '+intent.productId+' at '+intent.locationId+'. Resolve it first.');
 }
 const review=invProductIndexSha256_(JSON.stringify([id,session.CatalogSnapshotID,session.GroundedWSSnapshotID,
  entries.map(r=>[r.signature,r.note,r.pack]),[...mappings].sort(),targetRows.map(r=>JSON.stringify(r)).sort()]));
 return {...base,review};
}
function invCountAppendLock_(operation){
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(15000))throw Error('Inventory is busy. Try preview again.');
 try{return operation();}finally{lock.releaseLock();}
}
function apiInventoryAdminPreviewAppendPhysicalCounts(input){
 invRequireAdmin_();
 return invCountAppendLock_(()=>{
  const plan=invCountAppendPlan_(input);
  return {ready:!!plan.review,alreadyImported:plan.alreadyImported,review:plan.review,
   source:plan.source,summary:plan.summary,skippedZeros:plan.skippedZeros,mappingRows:plan.mappingRows,
   unresolved:plan.unresolved,targets:plan.targets,byLocation:plan.byLocation,
   issueCount:plan.issues.length,issues:plan.issues.slice(0,60)};
 });
}
function apiInventoryAdminAppendPhysicalCounts(input){
 const admin=invRequireAdmin_();
 if(input?.confirm!=='APPEND_PHYSICAL_COUNTS'||!/^[a-f0-9]{64}$/.test(input?.review||''))
  throw Error('Preview and confirm the bulk addition first.');
 return invCountAppendLock_(()=>{
  const plan=invCountAppendPlan_(input);
  if(plan.alreadyImported)return {duplicate:true,summary:plan.summary,skippedZeros:plan.skippedZeros};
  if(!plan.review||plan.review!==input.review)throw Error('No counts added. The CSV, mappings, session, or counts changed. Preview again.');
  const sheet=invSheet_('CountEntries'),headers=INV_HEADERS.CountEntries,start=sheet.getLastRow()+1;
  if(sheet.getRange(1,1,1,headers.length).getDisplayValues()[0].join('|')!==headers.join('|'))
   throw Error('Unexpected physical count database headers.');
  const at=new Date(),rows=plan.entries.map(r=>[r.entryId,plan.id,r.team,r.loc,r.id,r.unit,
   r.qty,'',1,admin.email,at,'CSV Import',r.note,'ACTIVE']);
  invWsNeedRows_(sheet,start+rows.length-1);
  sheet.getRange(start,1,rows.length,6).setNumberFormat('@');
  const range=sheet.getRange(start,1,rows.length,headers.length);
  range.setValues(rows);SpreadsheetApp.flush();
  const actual=range.getValues();
  if(actual.length!==rows.length||!actual.every((r,i)=>JSON.stringify(r)===JSON.stringify(rows[i])))
   throw Error('The save was not verified. Preview the same CSV before doing anything else.');
  return {duplicate:false,summary:plan.summary,skippedZeros:plan.skippedZeros};
 });
}
