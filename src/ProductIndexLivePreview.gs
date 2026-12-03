/** Live, read-only ProductIndex preview. No writes, no import or cache mutation. */
const INV_PRODUCT_PREVIEW_RAW_ID='1ULhJ2aUGQ9IPO3rkEHzixyNdBvJzU0t2poxLMKSFD8Q';
const INV_PRODUCT_PREVIEW_FG_ID='15tQfyGJtfAU02JNlf2cV0MY_Pai6F9sVLSl1EMReJMw';
function invProductPreviewRows_(id,tab,required,maxRows) {
  const sheet=SpreadsheetApp.openById(id).getSheetByName(tab);
  if(!sheet)throw new Error('Missing preview source tab: '+tab);
  const last=sheet.getLastRow(),columns=sheet.getLastColumn();
  if(last<1||columns<1||last>maxRows+1||columns>100)
    throw new Error('Unexpected preview source size: '+tab);
  const values=sheet.getRange(1,1,last,columns).getDisplayValues();
  const headers=values.shift().map(x=>String(x).trim());
  for(const key of required)if(headers.filter(x=>x===key).length!==1)
    throw new Error('Missing or duplicate preview column '+key+' in '+tab);
  return values.filter(row=>row.some(x=>String(x).trim()))
    .map(row=>Object.fromEntries(headers.map((key,i)=>[key,row[i]])));
}
/** Fresh source-to-staging plan; caller must hold a script lock for import preflight. */
function invProductIndexFreshPlan_(markPhase) {
  const raw=invProductPreviewRows_(INV_PRODUCT_PREVIEW_RAW_ID,'LiveData',
    ['RawMaterialId','MaterialName','ClassOfMaterial','UnitOfMeasure'],20000);
  markPhase('Read WS raw materials');
  const fg=invProductPreviewRows_(INV_PRODUCT_PREVIEW_FG_ID,'LiveData',
    ['Master Id','Master Name'],20000);
  markPhase('Read WS finished goods');
  const products=invProductPreviewRows_(INV_SPIRITS_ID,'Products',
    ['ProductID','WSFinishedGoodsID','BrandID','SubtypeID','UnitsPerCase'],10000);
  markPhase('Read SPIRITS products');
  const releases=invProductPreviewRows_(INV_SPIRITS_ID,'Releases',
    ['ProductID','ReleaseType'],10000);
  markPhase('Read SPIRITS releases');
  const subtypes=invProductPreviewRows_(INV_SPIRITS_ID,'BrandReleaseTypes',
    ['BrandReleaseTypeID','BrandID','ReleaseTypeName','UnitsPerCase'],10000);
  markPhase('Read SPIRITS subtypes');
  const sourceSnapshots={raw,finishedGoods:fg,spiritsProducts:products,releases,subtypes};
  const sourceFingerprints=invProductIndexSourceFingerprints_(sourceSnapshots);
  const packs=invResolveSpiritsCasePacks_(products,releases,subtypes);
  markPhase('Resolve case packs');
  const preview=invPreviewProductIndex_(raw,fg,packs.rows);
  markPhase('Validate ProductIndex sources');
  const sheet=invSheet_('ProductIndex');
  const expected=INV_HEADERS.ProductIndex;
  const actual=sheet.getRange(1,1,1,expected.length).getDisplayValues()[0];
  if(actual.join('|')!==expected.join('|'))
    throw new Error('ProductIndex header mismatch; preview aborted.');
  const existing=invRows_('ProductIndex');
  markPhase('Read existing ProductIndex');
  const plan=invPlanProductIndexSync_(preview,existing);
  markPhase('Calculate ProductIndex diff');
  const issues=[...packs.issues,...preview.issues,...plan.issues];
  const ready=packs.ready&&preview.ready&&plan.ready&&issues.length===0;
  return {packs,preview,plan,issues,ready,existing,sourceFingerprints,sourceSnapshots,sourceRows:{raw:raw.length,finishedGoods:fg.length,spiritsProducts:products.length,releases:releases.length,subtypes:subtypes.length,verifiedCasePacks:packs.rows.length}};
}
/** Catalog validation writes a receipt for the current session, not catalog rows. */
function apiInventoryAdminProductIndexPreview(input) {
  invRequireAdmin_();
  const lock=LockService.getScriptLock();if(!lock.tryLock(15000))throw Error('Inventory busy; retry.');
  try{
    const admin=invRequireAdmin_(),id=invActiveCatalogSession_(input);
    const started=Date.now(),phases=[];
    let phaseStart=Date.now();
    function markPhase(name){const now=Date.now();phases.push({name,elapsedMs:now-phaseStart});phaseStart=now;}
    const fresh=invProductIndexFreshPlan_(markPhase);
    const {preview,plan,sourceRows}=fresh;
    const outcome=invSessionCatalogOutcome_(fresh);
    const issues=[...fresh.issues,...(outcome.issues||[])];
    if(!preview.products.length&&!issues.length)issues.push({reason:'No products available from the validated sources'});
    const record=invRecordSessionCatalog_(id,admin,outcome);
    return {
      sessionId:id,record:invPublicSessionCatalog_(record),ready:outcome.status!=='FAILED',counts:preview.counts,
      sourceRows,
      diff:{adds:plan.adds.length,updates:plan.updates.length,
        unchanged:plan.unchanged.length,missing:plan.missing.length},
      updateDetails:plan.updates.slice(0,50).map(u=>({id:u.id,name:u.row.ItemName,changes:u.changes})),
      issueCount:issues.length,issues:issues.slice(0,50),
      elapsedMs:Date.now()-started,phases,
      note:'Validation saved for this session. No catalog rows were changed.'
    };
  }finally{lock.releaseLock();}
}

/** Initial catalog import into the actual empty Inventory database only. */
function apiInventoryAdminImportInitialProductIndex(input){
 invRequireAdmin_();
 if(!input||input.confirm!=='IMPORT_INITIAL_PRODUCT_INDEX')throw Error('Explicit import confirmation required.');
 const lock=LockService.getScriptLock();if(!lock.tryLock(15000))throw Error('Inventory busy; retry.');
 try{
  const admin=invRequireAdmin_(),id=invActiveCatalogSession_(input);
  const review=invRequireSessionCatalogReview_(id,input,'IMPORT_REQUIRED');
  const fresh=invProductIndexFreshPlan_(()=>{});
  if(!fresh.ready)throw Error('Source validation failed: '+JSON.stringify(fresh.issues.slice(0,10)));
  const stage=invStageInitialProductIndex_(fresh.preview,fresh.existing,input.confirm);
  if(!stage.ready||!stage.count)throw Error('Import blocked: '+JSON.stringify(stage.issues));
  const sheet=invSheet_('ProductIndex');
  if(sheet.getLastRow()!==1)throw Error('ProductIndex must be empty.');
  if(stage.rows.some(row=>row.some(v=>typeof v==='string'&&v.startsWith('='))))throw Error('Formula-like source value; import blocked.');
  if(invProductIndexStageFingerprint_(stage).sha256!==review.fingerprint)throw Error('Validated products changed. Run Validate again.');
  invRecordSessionCatalog_(id,admin,{status:'RECHECK',count:stage.count,fingerprint:''});
  if(sheet.getMaxRows()<stage.count+1)sheet.insertRowsAfter(sheet.getMaxRows(),stage.count+1-sheet.getMaxRows());
  const range=sheet.getRange(2,1,stage.count,stage.headers.length);
  // Preserve identifier and barcode strings, including leading zeros.
  sheet.getRange(2,1,stage.count,4).setNumberFormat('@');
  try{
   range.setValues(stage.rows);SpreadsheetApp.flush();
   const verified=invVerifyStagedProductIndex_(stage,sheet.getRange(1,1,1,stage.headers.length).getDisplayValues()[0],range.getValues());
   if(!verified.ok)throw Error(verified.reason);
  }catch(e){
   range.clearContent();SpreadsheetApp.flush();
   if(sheet.getLastRow()!==1)throw Error('Import recovery requires administrator review: '+e.message);
   throw Error('Initial import rolled back: '+e.message);
  }
  CacheService.getScriptCache().remove('inv_reference_v1');
  const record=invRecordSessionCatalog_(id,admin,{status:'READY',count:stage.count,fingerprint:review.fingerprint});
  return {ok:true,sessionId:id,imported:stage.count,record:invPublicSessionCatalog_(record)};
 }finally{lock.releaseLock();}
}

/** Match one reviewed name-only change; never change identity or conversion fields. */
function invReviewedCatalogRename_(fresh,input){
 const id=input?.id,before=input?.before,after=input?.after;
 if(input?.confirm!=='RENAME_PRODUCT_INDEX_ITEM'||typeof id!=='string'||!/^\d{1,30}$/.test(id)||
    typeof before!=='string'||typeof after!=='string'||!after||after.length>500||/^[=]/.test(after))
  throw Error('Review and confirm a valid ProductIndex name change.');
 if(!fresh.ready)throw Error('Source validation failed. Run Validate again.');
 const updated=fresh.plan.updates.find(x=>x.id===id);
 const change=updated?.changes.length===1?updated.changes[0]:null;
 if(change?.field!=='ItemName'||change.before!==before||change.after!==after)
  throw Error('The reviewed name change is no longer current or includes other fields. Run Validate again.');
 const index=fresh.existing.findIndex(row=>String(row.WSItemID)===id);
 if(index<0)throw Error('ProductIndex item no longer matches. Run Validate again.');
 return {id,before,after,row:index+2};
}

function apiInventoryAdminRenameProductIndexItem(input){
 invRequireAdmin_();
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(15000))throw Error('Inventory busy; retry.');
 try{
  const admin=invRequireAdmin_(),sessionId=invActiveCatalogSession_(input);
  const review=invRequireSessionCatalogReview_(sessionId,input,'REVIEW');
  const fresh=invProductIndexFreshPlan_(()=>{});
  const rename=invReviewedCatalogRename_(fresh,input);
  if(invSessionCatalogOutcome_(fresh).fingerprint!==review.fingerprint)throw Error('Catalog review changed. Run Validate again.');
  const sheet=invSheet_('ProductIndex');
  const row=sheet.getRange(rename.row,1,1,2).getValues()[0];
  const cell=sheet.getRange(rename.row,2);
  if(String(row[0])!==rename.id||String(row[1])!==rename.before||cell.getFormula())
   throw Error('ProductIndex row changed or contains a formula. Run Validate again.');
  const prior=cell.getNote();
  const note=[prior,'Catalog rename approved '+new Date().toISOString()+' by '+admin.email+
   ' for WS item '+rename.id+': '+JSON.stringify(rename.before)+' → '+JSON.stringify(rename.after)].filter(Boolean).join('\n');
  if(note.length>40000)throw Error('ProductIndex name note is full; administrator review required.');
  const name=SpreadsheetApp.newRichTextValue().setText(rename.after).build();
  // Record the authorization before writing. The note describes approval, not a successful commit.
  const record=invRecordSessionCatalog_(sessionId,admin,{status:'RECHECK',count:review.count,fingerprint:''});
  cell.setNote(note);
  SpreadsheetApp.flush();
  if(cell.getNote()!==note)throw Error('Rename approval was not verified. No name was written.');
  try{
   cell.setRichTextValue(name);
   SpreadsheetApp.flush();
   if(cell.getValue()!==rename.after)throw Error('Name write not confirmed. Run Validate again and review the catalog.');
  }finally{
   CacheService.getScriptCache().remove('inv_reference_v1');
  }
  return {ok:true,sessionId,id:rename.id,name:rename.after,record:invPublicSessionCatalog_(record)};
 }finally{lock.releaseLock();}
}
