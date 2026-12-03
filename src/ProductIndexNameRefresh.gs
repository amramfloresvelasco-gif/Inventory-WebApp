/** Existing catalog labels follow WS names by stable ID. Never update other catalog fields. */
function invSharedCatalogNamePlan_(catalog,raw,finished){
 const seen=new Set(),updates=[],issues=[];
 function names(rows,idKey,nameKey){
  const out=new Map();
  for(const row of rows){
   const id=String(row[idKey]||'').trim(),name=String(row[nameKey]||'').trim();
   if(!id)continue;
   if(!out.has(id))out.set(id,new Set());
   out.get(id).add(name);
  }
  return out;
 }
 const byRaw=names(raw,'RawMaterialId','MaterialName'),byFG=names(finished,'Master Id','Master Name');
 for(let i=0;i<catalog.length;i++){
  const row=catalog[i],id=String(row.WSItemID||'').trim();
  if(!id&&INV_HEADERS.ProductIndex.every(key=>row[key]==null||row[key]===''))continue;
  if(!id||seen.has(id))throw Error('ProductIndex has a missing or duplicate WS item ID. No names were changed.');
  seen.add(id);
  const source=String(row.Source||'');
  const own=source==='WS Raw Materials'?byRaw:source==='WS Finished Goods'?byFG:null;
  const available=own?.get(id);
  if(!available){issues.push({id,reason:'No matching name in the configured Whiskey Systems source.'});continue;}
  if(available.size!==1||(byRaw.has(id)&&byFG.has(id))){
   issues.push({id,reason:'Conflicting Whiskey Systems names or sources; left unchanged.'});continue;
  }
  const after=available.values().next().value,before=String(row.ItemName??'');
  if(!after||after.length>500||after.startsWith('=')||/[\u0000-\u001F\u007F]/.test(after)){
   issues.push({id,reason:'Invalid source name; left unchanged.'});continue;
  }
  if(before!==after)updates.push({row:i+2,id,before,after});
 }
 return {checked:seen.size,updates,issues};
}
function apiInventoryAdminRefreshSharedCatalogNames(input){
 invRequireAdmin_();
 const lock=LockService.getScriptLock();if(!lock.tryLock(15000))throw Error('Inventory is busy. Try again shortly.');
 try{
  const admin=invRequireAdmin_();
  const session=input?.sessionId?invWsSnapshotSession_(invActiveCatalogSession_(input)).row:invSplitContext_(admin,input).row;
  const sessionId=String(session.SessionID||'');
  if(!input?.sessionId&&!session.CatalogSnapshotID)
   throw Error('Import the Product Index for this session setup first.');
  const target=invVersionedCatalogTarget_(session),catalog=target?invVersionedCatalogRows_(target):invRows_('ProductIndex');
  if(!catalog.some(row=>INV_HEADERS.ProductIndex.some(k=>row[k]!=null&&row[k]!=='')))
   return {sessionId,empty:true,checked:0,updated:0,changes:[],issues:[],issueCount:0};
  const raw=invProductPreviewRows_(INV_PRODUCT_PREVIEW_RAW_ID,'LiveData',['RawMaterialId','MaterialName'],20000);
  const fg=invProductPreviewRows_(INV_PRODUCT_PREVIEW_FG_ID,'LiveData',['Master Id','Master Name'],20000);
  const plan=invSharedCatalogNamePlan_(catalog,raw,fg);
  const sheet=target?target.sheet:invSheet_('ProductIndex'),at=new Date().toISOString(),groups=[];
  const offset=target?target.start-2:0,idCol=target?.idCol||1,nameCol=target?.nameCol||2;
  for(const change of plan.updates){
   const group=groups.at(-1);
   if(group&&group.start+group.changes.length===change.row)group.changes.push(change);
   else groups.push({start:change.row,changes:[change]});
  }
  // Verify every planned target before writing any names; only column B is a write target.
  for(const group of groups){
   const n=group.changes.length;
   const live=sheet.getRange(group.start+offset,idCol,n,2).getValues();
   const names=sheet.getRange(group.start+offset,nameCol,n,1),formulas=names.getFormulas(),prior=names.getNotes();
   if(group.changes.some((x,i)=>String(live[i][0])!==x.id||String(live[i][1])!==x.before||formulas[i][0]))
    throw Error('A catalog row changed or contains a formula. No names were changed.');
   group.names=names;
   group.notes=group.changes.map((x,i)=>[[prior[i][0],
    'Catalog rename authorized '+at+' by '+admin.email+' (session '+sessionId+', WS '+x.id+'): '+
    JSON.stringify(x.before)+' → '+JSON.stringify(x.after)].filter(Boolean).join('\n')]);
   if(group.notes.some(r=>r[0].length>40000))throw Error('A product name audit note is full. No names were changed.');
   group.values=group.changes.map(x=>[SpreadsheetApp.newRichTextValue().setText(x.after).build()]);
  }
  let updated=0;
  try{
   for(const group of groups){
    group.names.setNotes(group.notes);SpreadsheetApp.flush();
    const notes=group.names.getNotes();
    if(group.notes.some((r,i)=>notes[i][0]!==r[0]))throw Error('Name audit note did not verify.');
    group.names.setRichTextValues(group.values);SpreadsheetApp.flush();
    const actual=group.names.getValues();
    if(group.changes.some((x,i)=>actual[i][0]!==x.after))throw Error('Updated names did not verify.');
    updated+=group.changes.length;
   }
  }catch(e){
   throw Error(updated+' name updates verified before the check was interrupted. Rerun Validate shared catalog to verify the remaining names. '+e.message);
  }finally{
   if(groups.length)CacheService.getScriptCache().remove(invReferenceCacheKey_(session));
  }
  return {sessionId,empty:false,checked:plan.checked,updated,issueCount:plan.issues.length,
   changes:plan.updates.slice(0,100).map(({id,before,after})=>({id,before,after})),issues:plan.issues.slice(0,50)};
 }finally{lock.releaseLock();}
}
