/** Session setup owns three independent links. The session row publishes them together. */
const INV_SPLIT_PIPE='session-split-v1';
function invSplitDraftKey_(admin){return 'INV_SETUP_DRAFT:'+admin.email;}
function invSplitDraft_(admin){
 const value=PropertiesService.getScriptProperties().getProperty(invSplitDraftKey_(admin));
 if(!value)return {SessionID:'',CatalogSnapshotID:'',GroundedWSSnapshotID:'',LatestWSSnapshotID:''};
 const draft=JSON.parse(value);
 if(!/^INV-[A-Za-z0-9-]+$/.test(String(draft.SessionID||'')))throw Error('The saved session setup could not be read.');
 return draft;
}
function invSaveSplitDraft_(admin,draft){
 const p=PropertiesService.getScriptProperties(),key=invSplitDraftKey_(admin),json=JSON.stringify(draft);
 p.setProperty(key,json);
 if(p.getProperty(key)!==json)throw Error('The prepared setup could not be verified.');
}
function invSplitSessionSheet_(){
 const sheet=invSheet_('InventorySessions'),base=INV_HEADERS.InventorySessions,n=base.length;
 if(sheet.getMaxColumns()<n+3)sheet.insertColumnsAfter(sheet.getMaxColumns(),n+3-sheet.getMaxColumns());
 const header=sheet.getRange(1,1,1,n+3).getDisplayValues()[0];
 if(header.slice(0,n).join('|')!==base.join('|'))throw Error('Unexpected inventory session headers.');
 const extra=header.slice(n);
 if(extra.join('|')!==INV_SPLIT_SESSION_HEADERS.join('|')){
  if(extra.some(Boolean))throw Error('The session snapshot link columns are already in use.');
  const count=sheet.getLastRow()-1;
  if(count>0){
   const cells=sheet.getRange(2,n+1,count,3);
   if(cells.getValues().some(row=>row.some(v=>v!==''))||cells.getFormulas().some(row=>row.some(Boolean)))
    throw Error('The session snapshot link columns are already in use.');
  }
  sheet.getRange(1,n+1,1,3).setValues([INV_SPLIT_SESSION_HEADERS]);SpreadsheetApp.flush();
 }
 return sheet;
}
function invSplitRegistered_(registered,id,sessionId,kind){
 const up=registered.filter(r=>String(r.SnapshotID)===String(id));
 if(!id||up.length!==1||String(up[0].SessionID)!==sessionId)
  throw Error('A saved '+(kind==='CATALOG'?'Product Index':'WS snapshot')+' link is missing or ambiguous.');
 const entry=up[0],meta=invWsVersionMeta_(entry);
 if(kind==='CATALOG'?(entry.SnapshotType!=='CATALOG'||meta?.pipeline!==INV_SPLIT_PIPE):
   entry.SnapshotType==='CATALOG'||!['ACTIVE','SUPERSEDED'].includes(String(entry.Status).toUpperCase()))
  throw Error('The saved snapshot link has the wrong type or status.');
 return entry;
}
function invSplitCatalogTarget_(entry){
 const m=invWsVersionMeta_(entry);
 if(!Number.isSafeInteger(m?.catalogStart)||m.catalogStart<2||!Number.isSafeInteger(m.catalogCount)||m.catalogCount<1)
  throw Error('The saved Product Index row link is invalid.');
 return {sheet:invVersionedCatalogSheet_(false),start:m.catalogStart,count:m.catalogCount,
  snapshotId:String(entry.SnapshotID),nameCol:3,idCol:2};
}
function invSplitContext_(admin,input){
 const all=invRows_('InventorySessions'),open=all.filter(r=>String(r.Status).trim().toUpperCase()==='OPEN');
 if(open.length>1)throw Error('Multiple inventory sessions are open. Resolve that before changing snapshots.');
 if(open.length){
  const row=open[0];
  if(String(row.SessionID)!==input?.sessionId)throw Error('The active session changed. Refresh and try again.');
  return {row,active:true};
 }
 if(input?.sessionId)throw Error('The active session closed. Refresh and try again.');
 let row=invSplitDraft_(admin);
 if(row.SessionID&&all.some(r=>String(r.SessionID)===row.SessionID))
  row={SessionID:'',CatalogSnapshotID:'',GroundedWSSnapshotID:'',LatestWSSnapshotID:''};
 if((input?.draftId||'')!==row.SessionID)throw Error('Session setup changed. Refresh and try again.');
 return {row,active:false};
}
function invSplitBalanceLinks_(row,registered){
 const sessionId=String(row.SessionID||'');
 if(row.GroundedWSSnapshotID||row.LatestWSSnapshotID){
  const grounded=invSplitRegistered_(registered,row.GroundedWSSnapshotID,sessionId,'WS');
  const latest=invSplitRegistered_(registered,row.LatestWSSnapshotID,sessionId,'WS');
  if(grounded.SnapshotType==='LATEST')throw Error('A follow-up snapshot cannot be the WS Baseline Inventory.');
  return {grounded,latest};
 }
 if(!invCatalogPointer_(row)&&!row.OriginalWSSnapshotID)return {grounded:null,latest:null};
 if(!row.OriginalWSSnapshotID)return {grounded:null,latest:null};
 const versions=invWsVersionHistory_(row,registered);
 // In the old single-pointer flow the last official snapshot was the only comparison baseline.
 return {grounded:versions[0]||null,latest:versions[0]||null,legacy:versions};
}
function invSplitCatalogInfo_(row,registered){
 const id=String(row.SessionID||'');
 if(row.CatalogSnapshotID)return invSplitRegistered_(registered,row.CatalogSnapshotID,id,'CATALOG');
 if(!id||!row.OriginalWSSnapshotID)return null;
 return invWsVersionHistory_(row,registered).find(v=>invWsVersionMeta_(v)?.pipeline==='connected-ws-sources-v1')||null;
}
function invSplitPublic_(entry){
 return entry?invWsVersionPublic_(entry,true):null;
}
function invSplitHistory_(row,registered){
 const {grounded,latest,legacy}=invSplitBalanceLinks_(row,registered);
 if(legacy)return legacy;
 const seen=new Set(),out=[],queue=[grounded,latest].filter(Boolean),sid=String(row.SessionID);
 while(queue.length){
  const e=queue.shift(),id=String(e.SnapshotID);if(seen.has(id))continue;
  seen.add(id);out.push(e);
  const m=invWsVersionMeta_(e);
  for(const key of ['previousGrounded','previousLatest','priorId']){
   if(m?.[key]&&!seen.has(String(m[key])))queue.push(invSplitRegistered_(registered,m[key],sid,'WS'));
  }
 }
 return out.sort((a,b)=>Number(b.Version)-Number(a.Version));
}
function apiInventoryAdminSessionSetupStatus(){
 const admin=invRequireAdmin_(),all=invRows_('InventorySessions'),registered=invRows_('WSSnapshots');
 const open=all.filter(r=>String(r.Status).trim().toUpperCase()==='OPEN');
 if(open.length>1)throw Error('Multiple inventory sessions are open. Resolve that before setup.');
 let row=open[0]||invSplitDraft_(admin);
 if(!open.length&&row.SessionID&&all.some(r=>String(r.SessionID)===row.SessionID))
  row={SessionID:''};
 const linked=invSplitBalanceLinks_(row,registered);
 const catalog=invSplitCatalogInfo_(row,registered);
 // Existing open sessions still use the base Product Index if no version was saved in older builds.
 const base=!!open.length&&!catalog&&invRows_('ProductIndex').some(r=>String(r.WSItemID||'').trim());
 const historical=all.filter(r=>String(r.Status).trim().toUpperCase()!=='OPEN').slice(-10).map(r=>{
  try{
   const c=invSplitCatalogInfo_(r,registered),w=invSplitBalanceLinks_(r,registered);
   return {id:String(r.SessionID),catalog:invSplitPublic_(c),grounded:invSplitPublic_(w.grounded),latest:invSplitPublic_(w.latest)};
  }catch(_){return {id:String(r.SessionID),linkError:true};}
 });
 return {sessionId:open.length?String(row.SessionID):'',otsExcluded:!!open.length&&invSessionOtsExcluded_(String(row.SessionID)),draftId:open.length?'':String(row.SessionID||''),
  catalog:invSplitPublic_(catalog),legacyCatalog:base,grounded:invSplitPublic_(linked.grounded),
  latest:invSplitPublic_(linked.latest),historical};
}
function invSplitCatalogPlan_(){
 const raw=invConnectedWsSource_(INV_PRODUCT_PREVIEW_RAW_ID,['RawMaterialId','MaterialName','ClassOfMaterial','UnitOfMeasure','Timestamp']);
 const fg=invConnectedWsSource_(INV_PRODUCT_PREVIEW_FG_ID,['Master Id','Master Name','Timestamp']);
 const packs=invResolveSpiritsCasePacks_(...invReadConnectedSpirits_());
 const preview=invPreviewProductIndex_(raw,fg,packs.rows);
 const stage=invStageInitialProductIndex_(preview,[],'IMPORT_INITIAL_PRODUCT_INDEX'),issues=[...packs.issues,...preview.issues];
 if(!issues.length&&!stage.ready)issues.push(...stage.issues);
 if(!preview.counts.raw||!preview.counts.finishedGoods)issues.push({reason:'Both classes of WS product sources must be present.'});
 if(stage.rows.some(r=>r.some(v=>typeof v==='string'&&v.startsWith('='))))issues.push({reason:'Formula-like Product Index source text.'});
 const rawAt=invWsFeedTimestamp_(raw,'WS raw materials',issues),fgAt=invWsFeedTimestamp_(fg,'WS finished goods',issues);
 const cutoff=rawAt>fgAt?rawAt:fgAt;
 const fingerprint=issues.length?'':invProductIndexSha256_(JSON.stringify([rawAt,fgAt,invProductIndexStageFingerprint_(stage).sha256]));
 return {issues,rows:stage.rows,counts:preview.counts,warnings:[],rawAt,fgAt,cutoff,fingerprint};
}
function invSplitPrepare_(admin,input){
 const mode=input?.mode;
 if(!['CATALOG','GROUNDED','LATEST'].includes(mode))throw Error('Choose a valid session upload.');
 const ctx=invSplitContext_(admin,input),{row,active}=ctx;
 const registered=invRows_('WSSnapshots'),catalog=invSplitCatalogInfo_(row,registered),links=invSplitBalanceLinks_(row,registered);
 let plan;
 if(mode==='CATALOG'){
  if(active||catalog)throw Error('Product Index is already available. Use Validate Names for the active session.');
  plan=invSplitCatalogPlan_();
 }else{
  if(!catalog&&!active)throw Error('Import Product Index before validating a WS snapshot.');
  if(mode==='LATEST'&&(!active||!links.grounded))throw Error('An active session with WS Baseline Inventory is required.');
  const fixed=invSessionProductRows_(row);
  if(!fixed.length)throw Error('No Product Index is available for this session.');
  plan=invFreshConnectedWsPlan_(fixed,true);
 }
 const before=[String(row.SessionID||''),String(catalog?.SnapshotID||''),String(links.grounded?.SnapshotID||''),String(links.latest?.SnapshotID||'')];
 const review=plan.fingerprint?invProductIndexSha256_(JSON.stringify([admin.email,mode,before,plan.fingerprint])):'';
 return {mode,ctx,registered,links,plan,review};
}
function apiInventoryAdminValidateSessionUpload(input){
 const admin=invRequireAdmin_(),{mode,plan,review}=invSplitPrepare_(admin,input);
 return {mode,ready:!!review,review,issueCount:plan.issues.length,issues:plan.issues.slice(0,100),warnings:plan.warnings||[],
  products:plan.counts.products,balances:plan.balances?.length||0,rawAt:plan.rawAt||'',fgAt:plan.fgAt||'',excluded:plan.excluded||null};
}
function invSplitStoreCatalog_(snapshotId,plan){
 const sheet=invVersionedCatalogSheet_(true),start=sheet.getLastRow()+1;
 invWriteConnectedValues_(sheet,start,plan.rows.map(r=>[snapshotId,...r]),[[1,5],[7,3]]);
 return {catalogStart:start,catalogCount:plan.rows.length};
}
function apiInventoryAdminImportSessionUpload(input){
 invRequireAdmin_();
 if(input?.confirm!=='IMPORT_SESSION_UPLOAD'||typeof input.review!=='string'||!/^[a-f0-9]{64}$/.test(input.review))
  throw Error('Validate and confirm this upload first.');
 const lock=LockService.getScriptLock();if(!lock.tryLock(15000))throw Error('Inventory is busy. Try again shortly.');
 try{
  const admin=invRequireAdmin_(),{mode,ctx,registered,links,plan,review}=invSplitPrepare_(admin,input);
  if(!review||review!==input.review)throw Error('Sources or session setup changed. Validate again.');
  if(mode==='GROUNDED')invRequireBaselineReplacement_(links.grounded,input.replacementWord);
  const row={...ctx.row},sid=String(row.SessionID||'INV-'+Utilities.getUuid()),id=(mode==='CATALOG'?'PC-':'WS-')+Utilities.getUuid();
  row.SessionID=sid;
  const history=invSheet_('WSSnapshots');
  if(history.getRange(1,1,1,INV_HEADERS.WSSnapshots.length).getDisplayValues()[0].join('|')!==INV_HEADERS.WSSnapshots.join('|'))
   throw Error('Unexpected WS snapshot headers.');
  if(ctx.active)invSplitSessionSheet_();
  const meta={kind:INV_WS_UPLOAD_KIND,pipeline:INV_SPLIT_PIPE,reason:mode==='CATALOG'?'Validated Product Index':
   mode==='GROUNDED'?'WS Baseline Inventory upload':'Latest WS follow-up upload'};
  const version=Math.max(0,...registered.filter(s=>String(s.SessionID)===sid&&s.SnapshotType!=='CATALOG').map(s=>Number(s.Version)||0))+1;
  if(mode==='CATALOG'){
   Object.assign(meta,invSplitStoreCatalog_(id,plan),{rawAt:plan.rawAt,fgAt:plan.fgAt});row.CatalogSnapshotID=id;
  }else{
   const ws=invSheet_('WSRows');
   if(ws.getRange(1,1,1,INV_WS_HEADERS.length).getDisplayValues()[0].join('|')!==INV_WS_HEADERS.join('|'))
    throw Error('Unexpected WS balance headers.');
   invWriteConnectedValues_(ws,ws.getLastRow()+1,plan.balances.map(r=>[id,...r]),[[1,4],[6,2]]);
   Object.assign(meta,{previousGrounded:String(links.grounded?.SnapshotID||''),previousLatest:String(links.latest?.SnapshotID||''),
    rows:plan.balances.length,rawAt:plan.rawAt,fgAt:plan.fgAt});
   if(plan.corporateRaw)Object.assign(meta,invCorpStoreRaw_(id,sid,plan.rawAt,plan.corporateRaw));
   row.GroundedWSSnapshotID=mode==='GROUNDED'?id:String(links.grounded.SnapshotID);
   row.LatestWSSnapshotID=id;
  }
  const timestamp=new Date();
  invWriteConnectedValues_(history,history.getLastRow()+1,[[id,sid,mode,timestamp,admin.email,plan.cutoff||'',mode==='CATALOG'?1:version,'ACTIVE',JSON.stringify(meta)]],[[6,1]]);
  if(ctx.active){
   const {index}=invWsSnapshotSession_(sid),sheet=invSplitSessionSheet_();
   const live=sheet.getRange(index,1,1,3).getValues()[0];
   if(String(live[0])!==sid||String(live[2]).trim().toUpperCase()!=='OPEN')
    throw Error('Session changed before activation.');
   const values=[String(row.CatalogSnapshotID||''),String(row.GroundedWSSnapshotID||''),String(row.LatestWSSnapshotID||'')];
   const range=sheet.getRange(index,11,1,3);
   range.setValues([values]);SpreadsheetApp.flush();
   if(range.getValues()[0].join('|')!==values.join('|'))throw Error('Could not verify the official snapshot links. Reload the session.');
  }else invSaveSplitDraft_(admin,{SessionID:sid,CatalogSnapshotID:row.CatalogSnapshotID||'',
   GroundedWSSnapshotID:row.GroundedWSSnapshotID||'',LatestWSSnapshotID:row.LatestWSSnapshotID||''});
  return {ok:true,mode,snapshotId:id,uploadedAt:timestamp.toISOString()};
 }finally{lock.releaseLock();}
}
function invCreatePreparedSession_(input){
 invRequireAdmin_();
 const name=String(input?.name||'').trim();
 if(!name||name.length>120||/^[=+@-]/.test(name))throw Error('Enter a valid session name (1–120 characters).');
 const lock=LockService.getScriptLock();if(!lock.tryLock(15000))throw Error('Inventory is busy. Try again shortly.');
 try{
  const admin=invRequireAdmin_(),ctx=invSplitContext_(admin,{draftId:input?.draftId}),draft=ctx.row;
  if(ctx.active||!draft.SessionID||!draft.CatalogSnapshotID||!draft.GroundedWSSnapshotID)
   throw Error('Import Product Index and WS Baseline Inventory before creating the session.');
  const registered=invRows_('WSSnapshots'),{grounded,latest}=invSplitBalanceLinks_(draft,registered);
  const catalog=invSplitCatalogInfo_(draft,registered);
  if(!catalog||!grounded||!latest||grounded.SnapshotID!==latest.SnapshotID)throw Error('The prepared session is incomplete.');
  invVersionedCatalogRows_(invSplitCatalogTarget_(catalog));
  const count=invRows_('WSRows').filter(r=>String(r.SnapshotID)===String(grounded.SnapshotID)).length;
  if(!count||count!==invWsVersionMeta_(grounded)?.rows)throw Error('The baseline balances did not verify.');
  const s=invSplitSessionSheet_(),now=new Date(),date=Utilities.formatDate(now,Session.getScriptTimeZone(),'yyyy-MM-dd');
  const slot=s.getLastRow()+1;invWsNeedRows_(s,slot);
  const values=[draft.SessionID,date,'OPEN',now,admin.email,'','','','',name,
   draft.CatalogSnapshotID,draft.GroundedWSSnapshotID,draft.LatestWSSnapshotID];
  const range=s.getRange(slot,1,1,values.length);
  range.setValues([values]);SpreadsheetApp.flush();
  const saved=range.getValues()[0];
  if(saved[0]!==values[0]||saved[2]!=='OPEN'||saved.slice(10).join('|')!==values.slice(10).join('|'))
   throw Error('Session creation could not be verified. Refresh before retrying.');
  try{PropertiesService.getScriptProperties().deleteProperty(invSplitDraftKey_(admin));}catch(_){}
  return {ok:true,id:draft.SessionID,name};
 }finally{lock.releaseLock();}
}
