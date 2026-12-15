'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const count=S=>({EntryID:S.id,SessionID:S.sid||'S1',Team:'A',LocationID:'L1',WSItemID:S.item||'P1',UOM:S.unit||'Each',Quantity:S.quantity??10,
 ParentEntryID:S.parent||'',PalletMultiplier:1,EnteredBy:S.owner||'a@example.com',EnteredAt:new Date(S.at||1000),EntryMethod:'Manual',Notes:'',Status:'ACTIVE'});
const rows=[count({id:'original'}),count({id:'other-owner',owner:'b@example.com'}),count({id:'other-session',sid:'S2'})],audit=[];
const keys=['AuditID','EntryID','SessionID','Action','OldValue','NewValue','Reason','ChangedBy','ChangedAt'];
let actor='a@example.com',open=true,held=false,failProjection=false,journal=[];
const products=[{WSItemID:'P1',ItemName:'Packaging retail',ClassOfMaterial:'Packaging'},{WSItemID:'FG1',ItemName:'Sample FG',ClassOfMaterial:'Finished Good'}];
const mocks={
 invRequireCounts_:()=>({email:actor,role:'administrator'}),invSession_:()=>{if(!open)throw Error('Session not open');},
 LockService:{getScriptLock:()=>({tryLock:()=>{if(held)return false;held=true;return true;},releaseLock:()=>{assert(held);held=false;}})},
 SpreadsheetApp:{flush(){}},
 invRows_:name=>{if(name==='ProductIndex')return products;assert(['CountEntries','CountEntryAudit'].includes(name));return name==='CountEntries'?rows:audit;},
 invReference_:()=>({products}),invSessionProductRows_:()=>products,
 invPalletJournalRows_:()=>journal,
 invSheet_:name=>name==='CountEntryAudit'?{getLastRow:()=>audit.length+1,getRange:(start,c,n,w)=>({setValues:data=>{
  assert(held);assert.equal(start,audit.length+2);assert.equal(w,9);assert.equal(n,data.length);
  for(const v of data)audit.push(Object.fromEntries(keys.map((k,i)=>[k,v[i]])));
 }})}:{getRangeList:cells=>({setValue:value=>{
  assert(held);if(failProjection)throw Error('Simulated lost status write');
  for(const cell of cells)rows[Number(cell.slice(1))-2].Status=value;
 }})}
};
const ctx=vm.createContext(mocks);
for(const name of ['PalletFamilyRecovery.gs','PalletIntentJournalProtocol.gs','PalletIntentContract.gs','PalletChildPlanner.gs','InventoryEntryApi.gs'])vm.runInContext(fs.readFileSync('src/'+name,'utf8'),ctx);
const {correct,list,history,effective,getState,intent}=vm.runInContext('({correct:apiInventoryEntryCorrectLine,list:apiInventoryEntryMyEntries,history:apiInventoryEntryLineHistory,effective:invEffectiveCountRows_,getState:invCorrectionState_,intent:invPalletIntent_})',ctx);
{
 products[1].Barcode='SCAN-FG';
 const items=Array.from({length:51},(_,i)=>count({id:'unfiltered-'+i,at:2000+i}));
 const filtered={...count({id:'filter-target',item:'FG1',unit:'Case'}),LocationID:'LRA-C1-L1'};
 rows.push(...items,filtered,{...filtered,EntryID:'filter-other',EnteredBy:'b@example.com'});
 const find=filters=>Array.from(list({sessionId:'S1',filters}).rows,r=>r.entryId);
 assert(!find().includes('filter-target'),'The target is past the unfiltered first page');
 assert.deepEqual(find({location:'lra-c1',product:'sample fg'}),['filter-target']);
 assert.deepEqual(find({location:'lra-c1-l1',locationExact:true,product:'SCAN-FG',category:'finished good',facetProductIds:['FG1']}),['filter-target']);
 assert.deepEqual(find({location:'lra-c1',locationExact:true}),[]);
 assert.deepEqual(find({productId:'FG1',category:'packaging'}),[]);
 assert.deepEqual(find({facetProductIds:[]}),[]);
 assert.throws(()=>find({category:'bulk'}),/Invalid material filter/);
 rows.splice(-53);
}
const req=(target,rev,quantity,op)=>({sessionId:'S1',target,revision:rev,quantity,action:'EDIT_QTY',operationId:'OPERATION-TEST'+op,reason:'Recounted'});
assert.equal(list({sessionId:'S1',email:'b@example.com'}).rows.length,1);
assert.equal(list({sessionId:'S1'}).rows[0].team,'A');
rows[0].Team='B';
assert.equal(list({sessionId:'S1'}).rows[0].team,'B');
assert.equal(list({sessionId:'S1'}).rows[0].user,undefined,'My Entries does not expose a user field');
rows[0].Team='A';
assert.throws(()=>correct(req('other-owner',0,5,1)),/not found/);
assert.throws(()=>correct(req('other-session',0,5,1)),/not found/);
assert.throws(()=>correct({...req('original',0,5,1),reason:''}),/reason/i);
assert.throws(()=>correct(req('original',0,0,1)),/positive/);
assert.equal(correct({...req('original',0,8,1),productId:'FORGED',uom:'Bottle'}).ok,true);
assert.equal(rows[0].WSItemID,'P1');assert.equal(rows[0].UOM,'Each');assert.equal(rows[0].Quantity,10);assert.equal(rows[0].Status,'ACTIVE');
assert.equal(correct(req('original',0,8,1)).duplicate,true);assert.equal(audit.length,1);
assert.throws(()=>correct(req('original',0,9,1)),/already used/);
assert.throws(()=>correct(req('original',0,7,2)),/newer correction/);
assert.equal(correct(req('original',1,9,2)).ok,true);
assert.equal(effective(rows,audit,'S1').find(r=>r.EntryID==='original').Quantity,9);
const h=history({sessionId:'S1',entryId:'original'});
assert.equal(h.originalQuantity,10);
const beforeRename=JSON.stringify({rows,audit});
products[0].ItemName='Renamed packaging';
const refreshedHistory=history({sessionId:'S1',entryId:'original'});
assert.equal(refreshedHistory.item,'Renamed packaging');
assert.deepEqual(refreshedHistory.history,h.history);
assert.equal(list({sessionId:'S1'}).rows[0].item,'Renamed packaging');
assert.equal(JSON.stringify({rows,audit}),beforeRename);
assert.deepEqual(Array.from(h.history, x=>[x.revision,x.oldQuantity,x.newQuantity]),[[1,10,8],[2,8,9]]);
const remove={...req('original',2,null,3),action:'VOID_LINE'};
failProjection=true;
assert.throws(()=>correct(remove),/lost status write/);
assert.equal(rows[0].Status,'ACTIVE');assert.equal(audit.length,3);
assert.equal(effective(rows,audit,'S1').find(r=>r.EntryID==='original').Status,'VOIDED','Audit void is effective even if the physical status write was interrupted');
assert.equal(list({sessionId:'S1'}).rows.length,0);
failProjection=false;
assert.equal(correct(remove).duplicate,true);assert.equal(rows[0].Status,'VOIDED');assert.equal(audit.length,3);
assert.equal(list({sessionId:'S1',includeVoided:true}).rows[0].quantity,9);
open=false;assert.throws(()=>correct(remove),/not open/);open=true;assert.equal(held,false);

const p='CORRECTION-FAMILY-01';
const plan=intent({sessionId:'S1',parentSubmissionId:p,locationId:'L1',productId:'FG1',
 entryMethod:'Manual',notes:'',pallets:10,casesPerPallet:10,partialCases:5,looseBottles:1},{email:actor,team:'A'});
journal=[{ParentSubmissionID:p,SessionID:'S1',IntentJSON:JSON.stringify(plan),Status:'PREPARED',CreatedBy:actor}];
for(const c of plan.children)rows.push(count({id:c.entryId,parent:p,item:'FG1',unit:c.uom,quantity:c.quantity,at:9999}));
let v=list({sessionId:'S1'}).rows;
assert.equal(v.length,12);assert.equal(v[0].kind,'Full pallet');assert.equal(v[10].kind,'Partial pallet');assert.equal(v[11].kind,'Loose bottles');
assert.equal(v[0].batchSize,12);
assert.equal(correct(req(v[3].entryId,0,8,4)).ok,true);
assert.equal(list({sessionId:'S1'}).rows[3].cases,8);
const voidBatch={sessionId:'S1',action:'VOID_SUBMISSION',target:p,revisionKey:v[0].revisionKey,expectedCount:12,operationId:'OPERATION-BATCH-1',reason:'Wrong product'};
assert.throws(()=>correct(voidBatch),/changed/);
v=list({sessionId:'S1'}).rows;
assert.equal(correct({...voidBatch,revisionKey:v[0].revisionKey}).affected,12);
assert.equal(rows.filter(r=>r.ParentEntryID===p&&r.Status==='VOIDED').length,12);
assert.equal(list({sessionId:'S1'}).rows.length,0);
assert.equal(list({sessionId:'S1',includeVoided:true}).rows[3].quantity,8);
assert.equal(correct({...voidBatch,revisionKey:v[0].revisionKey}).duplicate,true);
assert.throws(()=>getState(rows,audit.slice(0,-1),'S1'),/Incomplete or conflicting/);
assert.equal(held,false);
console.log('Count-line history, stale edits, owner/session isolation, void status recovery and 12-line batch verified');
