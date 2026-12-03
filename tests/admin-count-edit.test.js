'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const count=S=>({EntryID:S.id,SessionID:S.sid||'S1',Team:S.team||'A',LocationID:S.location||'L1',WSItemID:S.item||'P1',UOM:S.unit||'Each',Quantity:S.quantity??10,
 ParentEntryID:S.parent||'',PalletMultiplier:1,EnteredBy:S.owner||'a@example.com',EnteredAt:new Date(S.at||1000),EntryMethod:S.method||'Manual',Notes:'',Status:'ACTIVE'});
const rows=[count({id:'original'}),count({id:'other-owner',owner:'b@example.com',team:'B'}),count({id:'other-session',sid:'S2'})],audit=[];
const keys=['AuditID','EntryID','SessionID','Action','OldValue','NewValue','Reason','ChangedBy','ChangedAt'];
let actor='admin@example.com',admin=true,open=true,held=false,failProjection=false,journal=[];
const products=[{WSItemID:'P1',ItemName:'Packaging retail',ClassOfMaterial:'Packaging'},{WSItemID:'FG1',ItemName:'Sample FG',ClassOfMaterial:'Finished Good'}];
const mocks={
 invRequireAdmin_:()=>{if(!admin)throw Error('Administrator permission required.');return {email:actor,role:'administrator'};},
 invRequireCounts_:()=>({email:actor,role:'administrator'}),invSession_:()=>{if(!open)throw Error('Session not open');},
 LockService:{getScriptLock:()=>({tryLock:()=>{if(held)return false;held=true;return true;},releaseLock:()=>{assert(held);held=false;}})},
 SpreadsheetApp:{flush(){}},
 invRows_:name=>{if(name==='Locations')return [{LocationID:'L1',Active:true},{LocationID:'L2',Active:true},{LocationID:'OLD',Active:false}];if(name==='ProductIndex')return products;assert(['CountEntries','CountEntryAudit'].includes(name));return name==='CountEntries'?rows:audit;},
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

const {edit,voidLine,normalEdit,history,adminHistory,effective,view,intent}=vm.runInContext(
 '({edit:apiInventoryAdminEditCountQty,voidLine:apiInventoryAdminVoidCountLine,normalEdit:apiInventoryEntryCorrectLine,history:apiInventoryEntryLineHistory,adminHistory:apiInventoryAdminCountLineHistory,effective:invEffectiveCountRows_,view:invEntryLines_,intent:invPalletIntent_})',ctx);
const req=(target,revision,quantity,op)=>({sessionId:'S1',locationId:'L1',target,revision,quantity,operationId:'ADMIN-CORRECT-'+op,reason:'Verified by physical recount'});
admin=false;
assert.throws(()=>edit(req('other-owner',0,5,1)),/Administrator permission/);
assert.throws(()=>voidLine(req('other-owner',0,0,1)),/Administrator permission/);
assert.throws(()=>adminHistory(req('other-owner',0,0,1)),/Administrator permission/);
admin=true;
assert.throws(()=>normalEdit({...req('other-owner',0,5,1),action:'ADMIN_EDIT_QTY'}));
assert.throws(()=>edit(req('other-session',0,5,1)),/not found/);
assert.throws(()=>edit({...req('other-owner',0,5,1),locationId:'L2'}),/not found/);
assert.throws(()=>edit({...req('other-owner',0,5,1),locationId:'OLD'}),/not active/);
assert.throws(()=>edit({...req('other-owner',0,5,1),reason:''}),/reason/i);
assert.throws(()=>edit(req('other-owner',0,0,1)),/positive/);
assert.throws(()=>edit(req('other-owner',0,10,1)),/not changed/);
open=false;assert.throws(()=>edit(req('other-owner',0,5,1)),/not open/);open=true;
held=true;assert.throws(()=>edit(req('other-owner',0,5,1)),/busy/);held=false;
assert.equal(audit.length,0);

const other=rows[1],before=JSON.stringify(other);
assert.equal(edit({...req('other-owner',0,5,1),team:'FORGED',productId:'FORGED',actor:'FORGED'}).affected,1);
assert.equal(JSON.stringify(other),before);
assert.equal(edit(req('other-owner',0,5,1)).duplicate,true);
assert.throws(()=>voidLine(req('other-owner',0,0,1)),/already used/);
assert.throws(()=>edit(req('other-owner',0,7,2)),/newer correction/);
assert.equal(audit[0].ChangedBy,'admin@example.com');
assert.equal(audit[0].Reason,'Reason: Verified by physical recount');
assert(Number(audit[0].ChangedAt)>1000);
assert.equal(audit[0].Action,'ADMIN_EDIT_QTY');
assert.equal(effective(rows,audit,'S1').find(r=>r.EntryID==='other-owner').Quantity,5);
assert.throws(()=>history({sessionId:'S1',entryId:'other-owner'}),/not found/);
assert.throws(()=>adminHistory({...req('other-owner',0,0,1),locationId:'L2'}),/not found/);
assert.equal(adminHistory(req('other-owner',0,0,1)).history[0].newQuantity,5);
const forged={...audit[0],NewValue:audit[0].NewValue.replace('"ADMIN"','"COUNTER"')};
assert.throws(()=>effective(rows,[forged],'S1'),/Invalid correction history/);
actor='b@example.com';
assert.equal(history({sessionId:'S1',entryId:'other-owner'}).history[0].action,'ADMIN_EDIT_QTY');
assert.equal(normalEdit({...req('other-owner',1,6,'owner'),action:'EDIT_QTY'}).ok,true);
actor='admin@example.com';
failProjection=true;
assert.throws(()=>voidLine(req('other-owner',2,null,3)),/lost status write/);
assert.equal(other.Status,'ACTIVE');
assert.equal(effective(rows,audit,'S1').find(r=>r.EntryID==='other-owner').Status,'VOIDED');
rows.push(count({id:'other-owner',sid:'S2'}));
failProjection=false;
assert.equal(voidLine(req('other-owner',2,null,3)).duplicate,true);
assert.equal(other.Status,'VOIDED');
assert.equal(rows.at(-1).Status,'ACTIVE');
assert.equal(other.Quantity,10);
assert.throws(()=>edit(req('other-owner',3,9,4)),/Only active/);
assert.equal(adminHistory(req('other-owner',0,0,1)).history[2].oldQuantity,6);
assert.equal(adminHistory(req('other-owner',0,0,1)).history[2].status,'VOIDED');

rows.push({...count({id:'empty',method:'EMPTY',quantity:0}),WSItemID:'',UOM:''});
assert.throws(()=>voidLine(req('empty',0,0,4)),/verified product count/);
const p='ADMIN-CORRECT-FAMILY-1',owner='b@example.com';
const plan=intent({sessionId:'S1',parentSubmissionId:p,locationId:'L1',productId:'FG1',
 entryMethod:'Manual',notes:'',pallets:10,casesPerPallet:10,partialCases:5,looseBottles:1},{email:owner,team:'B'});
journal=[{ParentSubmissionID:p,SessionID:'S1',IntentJSON:JSON.stringify(plan),Status:'PREPARED',CreatedBy:owner}];
const child=c=>count({id:c.entryId,parent:p,item:'FG1',unit:c.uom,quantity:c.quantity,owner,team:'B',at:9999});
const [first,second]=plan.children;
rows.push(...plan.children.slice(0,-1).map(child));
assert.throws(()=>edit(req(first.entryId,0,11,4)),/verified product count/);
assert.throws(()=>voidLine(req(first.entryId,0,0,4)),/verified product count/);
rows.push(child(plan.children.at(-1)));
const entry=id=>view(rows,audit,journal,products,'S1',null,true).rows.find(r=>r.entryId===id);
assert.equal(entry(first.entryId).canAdminEdit,true);
assert.equal(entry('empty').canAdminEdit,false);
assert.equal(edit(req(first.entryId,0,11,4)).affected,1);
assert.equal(entry(first.entryId).cases,11);
assert.equal(voidLine(req(second.entryId,0,0,5)).affected,1);
assert.equal(entry(second.entryId).status,'VOIDED');
assert.equal(entry(second.entryId).canAdminEdit,false);
assert.equal(entry(first.entryId).canAdminEdit,true,'A voided child must not invalidate remaining family validation');
assert.equal(rows.filter(r=>r.ParentEntryID===p).length,12);
assert.equal(rows.find(r=>r.EntryID===first.entryId).Quantity,10);
assert.equal(held,false);
console.log('PASS: admin corrections require role, retain original ownership/quantity, enforce session/location/revision, and audit recoverable per-line voids.');
