/** Administrator annotations for a specific session, WS baseline and item. */
const INV_ERP_REVIEW_TAB='ERPComparisonReview';
const INV_ERP_REVIEW_HEADERS=['ReviewKey','StatusAndNote','Revision','UpdatedAt','UpdatedBy'];
const INV_ERP_REVIEW_STATUSES=['Match','Explained','Unexplained'];
function invErpReviewSheet_(create=false){
 const db=SpreadsheetApp.openById(INV_DB_ID);
 let sheet=db.getSheetByName(INV_ERP_REVIEW_TAB);
 if(!sheet&&create){
  sheet=db.insertSheet(INV_ERP_REVIEW_TAB);
  sheet.getRange(1,1,1,INV_ERP_REVIEW_HEADERS.length).setValues([INV_ERP_REVIEW_HEADERS]);
 }
 if(sheet&&sheet.getRange(1,1,1,INV_ERP_REVIEW_HEADERS.length).getDisplayValues()[0].join('|')!==INV_ERP_REVIEW_HEADERS.join('|'))
  throw Error('Unexpected ERP review sheet headers.');
 return sheet;
}
function invErpReviewRows_(sheet){
 const count=sheet?sheet.getLastRow()-1:0;
 return count>0?sheet.getRange(2,1,count,INV_ERP_REVIEW_HEADERS.length).getValues():[];
}
function invErpReviewKey_(sessionId,baselineId,itemId){return JSON.stringify([sessionId,baselineId,itemId]);}
function invErpReviewPublic_(row){
 if(!row)return {status:'',note:'',revision:''};
 const value=JSON.parse(String(row[1])),revision=String(row[2]||'');
 if(!value||typeof value.note!=='string'||typeof value.status!=='string'||
    (value.status&&!INV_ERP_REVIEW_STATUSES.includes(value.status))||!revision)throw Error('Invalid saved ERP review record.');
 return {status:value.status,note:value.note,revision};
}
function invErpReviewByItem_(sessionId,baselineId){
 const prefix=JSON.stringify([sessionId,baselineId]).slice(0,-1)+',';
 const result=new Map();
 for(const row of invErpReviewRows_(invErpReviewSheet_())){
  const key=String(row[0]);
  if(!key.startsWith(prefix))continue;
  const itemId=JSON.parse(key)[2];
  if(result.has(itemId))throw Error('Duplicate ERP review record for item '+itemId+'.');
  result.set(itemId,invErpReviewPublic_(row));
 }
 return result;
}
function apiInventoryAdminSaveErpReview(input){
 const admin=invRequireAdmin_();
 const {sessionId,baselineId,itemId,field,value,revision}=input||{};
 if([sessionId,baselineId,itemId].some(x=>typeof x!=='string'||!x||x.length>150)||
    typeof revision!=='string'||revision.length>100||typeof value!=='string'||
    !['status','note'].includes(field))throw Error('Invalid ERP review request.');
 if(field==='status'&&!INV_ERP_REVIEW_STATUSES.includes(value))throw Error('Choose Match, Explained, or Unexplained.');
 if(field==='note'&&value.length>1000)throw Error('Notes can contain up to 1,000 characters.');
 const next=field==='note'?value.trim():value;
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(10000))throw Error('Inventory is busy. Try saving again.');
 try{
  const {row:session}=invWsSnapshotSession_(sessionId);
  if(String(session.Status).trim().toUpperCase()!=='OPEN')throw Error('The inventory session is no longer active.');
  const {grounded,legacy}=invErpComparisonSnapshots_(session,invRows_('WSSnapshots'));
  if(!grounded||String(grounded.SnapshotID)!==baselineId)throw Error('The WS baseline changed. Run ERP Comparison again before saving.');
  const products=invSessionProductRows_(session,legacy).filter(p=>String(p.WSItemID)===itemId);
  if(products.length!==1)throw Error('This item is not unique in the session catalog.');
  if(invSessionOtsExcluded_(sessionId)&&invOtsItemName_(products[0].ItemName))
   throw Error('OTS is excluded from counting for this session.');
  let sheet=invErpReviewSheet_();
  const key=invErpReviewKey_(sessionId,baselineId,itemId),matches=[];
  invErpReviewRows_(sheet).forEach((row,i)=>{if(row[0]===key)matches.push({row,index:i+2});});
  if(matches.length>1)throw Error('Duplicate ERP review record. Ask an administrator to review the sheet.');
  const existing=matches[0],saved=invErpReviewPublic_(existing?.row);
  if(saved.revision!==revision)throw Error('This review changed elsewhere. Run ERP Comparison again before saving.');
  if(saved[field]===next)return saved;
  const result={...saved,[field]:next,revision:Utilities.getUuid()};
  if(!sheet)sheet=invErpReviewSheet_(true);
  const row=existing?.index??sheet.getLastRow()+1;
  if(row>sheet.getMaxRows())sheet.insertRowsAfter(sheet.getMaxRows(),1);
  // JSON storage keeps spreadsheet formula-like note text literal.
  sheet.getRange(row,1,1,INV_ERP_REVIEW_HEADERS.length).setValues([[key,
   JSON.stringify({status:result.status,note:result.note}),result.revision,new Date(),admin.email]]);
  SpreadsheetApp.flush();
  return result;
 }finally{lock.releaseLock();}
}
