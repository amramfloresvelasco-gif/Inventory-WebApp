/** Catalog setup receipts. Catalog data is shared; each receipt belongs to one inventory session. */
const INV_SESSION_CATALOG_TAB='SessionProductIndex';
const INV_SESSION_CATALOG_HEADERS=['SessionID','CheckID','Status','CheckedAt','CheckedBy','ProductCount','Fingerprint'];
const INV_SESSION_CATALOG_STATES=['READY','IMPORT_REQUIRED','REVIEW','FAILED','RECHECK'];

function invActiveCatalogSession_(input){
 const id=typeof input?.sessionId==='string'?input.sessionId.trim():'';
 const open=invRows_('InventorySessions').filter(r=>String(r.Status).trim().toUpperCase()==='OPEN');
 if(!id||open.length!==1||String(open[0].SessionID)!==id)
  throw Error('This is not the active inventory session. Refresh Session and try again.');
 return id;
}
function invSessionCatalogSheet_(create){
 const db=SpreadsheetApp.openById(INV_DB_ID);
 let sheet=db.getSheetByName(INV_SESSION_CATALOG_TAB);
 if(!sheet&&create){
  sheet=db.insertSheet(INV_SESSION_CATALOG_TAB);
  sheet.getRange(1,1,1,INV_SESSION_CATALOG_HEADERS.length).setValues([INV_SESSION_CATALOG_HEADERS]);
 }
 if(sheet&&sheet.getRange(1,1,1,INV_SESSION_CATALOG_HEADERS.length).getDisplayValues()[0].join('|')!==INV_SESSION_CATALOG_HEADERS.join('|'))
  throw Error('Unexpected SessionProductIndex headers. Ask an administrator to review.');
 return sheet;
}
function invLatestSessionCatalog_(id){
 const sheet=invSessionCatalogSheet_(false),last=sheet?.getLastRow()||0;
 if(last<2)return null;
 const matches=sheet.getRange(2,1,last-1,1).createTextFinder(id).matchEntireCell(true).matchCase(true).findAll();
 if(!matches.length)return null;
 const row=Math.max(...matches.map(range=>range.getRow()));
 const [sessionId,checkId,status,at,by,count,fingerprint]=sheet.getRange(row,1,1,INV_SESSION_CATALOG_HEADERS.length).getValues()[0];
 if(sessionId!==id||!checkId||!INV_SESSION_CATALOG_STATES.includes(status)||!Number.isSafeInteger(count)||count<0)
  throw Error('Invalid ProductIndex check record; administrator review required.');
 return {sessionId,checkId,status,checkedAt:new Date(at).toISOString(),checkedBy:String(by),count,fingerprint:String(fingerprint||'')};
}
function invPublicSessionCatalog_(record){
 if(!record)return null;
 const {fingerprint,...view}=record;
 return view;
}
function apiInventoryAdminSessionProductIndexStatus(input){
 invRequireAdmin_();
 const id=invActiveCatalogSession_(input);
 return {sessionId:id,record:invPublicSessionCatalog_(invLatestSessionCatalog_(id))};
}
function invSessionCatalogOutcome_(fresh){
 const count=fresh.preview.products.length;
 if(!fresh.ready||!count)return {status:'FAILED',count,fingerprint:''};
 const p=fresh.plan;
 if(!fresh.existing.length){
  const stage=invStageInitialProductIndex_(fresh.preview,fresh.existing,'IMPORT_INITIAL_PRODUCT_INDEX');
  if(!stage.ready||!stage.count)return {status:'FAILED',count,fingerprint:'',issues:stage.issues};
  if(stage.rows.some(row=>row.some(v=>typeof v==='string'&&v.startsWith('='))))
   return {status:'FAILED',count,fingerprint:'',issues:[{reason:'Formula-like source value; initial import blocked'}]};
  return {status:'IMPORT_REQUIRED',count,fingerprint:invProductIndexStageFingerprint_(stage).sha256};
 }
 const status=p.adds.length||p.updates.length||p.missing.length?'REVIEW':'READY';
 return {status,count,fingerprint:invProductIndexSha256_(JSON.stringify([
  fresh.existing.map(r=>INV_HEADERS.ProductIndex.map(k=>String(r[k]??''))),
  p.adds,p.updates.map(x=>[x.id,x.changes]),p.missing
 ]))};
}
/** Caller holds the inventory script lock. Receipts append; no previous record is overwritten. */
function invRecordSessionCatalog_(id,admin,outcome){
 const sheet=invSessionCatalogSheet_(true);
 const checkId=Utilities.getUuid(),at=new Date(),{status,count,fingerprint}=outcome;
 sheet.getRange(sheet.getLastRow()+1,1,1,INV_SESSION_CATALOG_HEADERS.length)
  .setValues([[id,checkId,status,at,admin.email,count,fingerprint]]);
 SpreadsheetApp.flush();
 return {sessionId:id,checkId,status,checkedAt:at.toISOString(),checkedBy:admin.email,count,fingerprint};
}
function invRequireSessionCatalogReview_(id,input,status){
 const review=invLatestSessionCatalog_(id);
 if(!review||review.status!==status||typeof input.checkId!=='string'||input.checkId!==review.checkId)
  throw Error('Run Validate ProductIndex sources for this session, then review the latest result.');
 return review;
}
