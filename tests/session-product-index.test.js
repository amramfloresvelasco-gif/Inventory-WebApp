'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const columns=['WSItemID','ItemName','ClassOfMaterial','Barcode','UnitsPerCase','DefaultUOM','Source','SourceUpdatedAt','Active'];
const cap={WSItemID:'166656',ItemName:'Gold lined cap',ClassOfMaterial:'Packaging',Barcode:'166656',
 UnitsPerCase:'',DefaultUOM:'Each',Source:'WS Raw Materials',SourceUpdatedAt:'',Active:true};
let sessions=[{SessionID:'DEC',Status:'OPEN'},{SessionID:'JAN',Status:'CLOSED'}];
let held=false,admin=true,source=[cap],catalog=[columns],receipts=null,uuid=0,writes=0;
function sheet(rows,isProduct){
 return {
  getLastRow:()=>rows.length,getMaxRows:()=>1000,
  getRange:(r,c,h=1,w=1)=>{
   const read=()=>Array.from({length:h},(_,i)=>Array.from({length:w},(_,j)=>rows[r-1+i]?.[c-1+j]??''));
   return {
    getValues:read,getDisplayValues:()=>read().map(row=>row.map(String)),
    setNumberFormat:()=>assert(held),
    setValues:values=>{assert(held);if(isProduct)writes++;
     values.forEach((row,i)=>row.forEach((value,j)=>{rows[r-1+i]??=[];rows[r-1+i][c-1+j]=value;}));},
    createTextFinder:needle=>({matchEntireCell(){return this;},matchCase(){return this;},findAll(){
     return read().flatMap((row,i)=>row[0]===needle?[{getRow:()=>r+i}]:[]);
    }})
   };
  }
 };
}
const context=vm.createContext({
 INV_DB_ID:'fixture',INV_HEADERS:{ProductIndex:columns},
 invRows_:name=>{assert.equal(name,'InventorySessions');return sessions;},
 invRequireAdmin_:()=>{if(!admin)throw Error('Administrator permission required');return {email:'admin@example.com'};},
 invSheet_:name=>{assert.equal(name,'ProductIndex');return sheet(catalog,true);},
 invProductIndexSha256_:v=>crypto.createHash('sha256').update(v).digest('hex'),
 SpreadsheetApp:{openById:()=>({
  getSheetByName:name=>{assert.equal(name,'SessionProductIndex');return receipts?sheet(receipts):null;},
  insertSheet:()=>{assert(held);receipts=[];return sheet(receipts);}
 }),flush:()=>assert(held)},
 Utilities:{getUuid:()=>String(++uuid)},
 CacheService:{getScriptCache:()=>({remove:()=>assert(held)})},
 LockService:{getScriptLock:()=>({tryLock:()=>{if(held)return false;held=true;return true;},releaseLock:()=>{assert(held);held=false;}})}
});
for(const file of ['ProductIndexPreview.gs','ProductIndexImportGuard.gs','ProductIndexStageFingerprint.gs','SessionProductIndex.gs','ProductIndexLivePreview.gs'])
 vm.runInContext(fs.readFileSync('src/'+file,'utf8'),context);
Object.assign(context,{getSource:()=>source,getCatalog:()=>catalog.slice(1).map(row=>Object.fromEntries(columns.map((key,i)=>[key,row[i]]))),assertHeld:()=>assert(held)});
vm.runInContext(`invProductIndexFreshPlan_=()=>{assertHeld();const products=getSource(),existing=getCatalog(),preview={products,ready:true,issues:[],counts:{products:products.length}};
 const plan=invPlanProductIndexSync_(preview,existing);return {preview,plan,existing,ready:plan.ready,issues:plan.issues,sourceRows:{verifiedCasePacks:0}};};`,context);
const preview=context.apiInventoryAdminProductIndexPreview,load=context.apiInventoryAdminSessionProductIndexStatus,imp=context.apiInventoryAdminImportInitialProductIndex;
const input={sessionId:'DEC'},confirm='IMPORT_INITIAL_PRODUCT_INDEX';
assert.equal(load(input).record,null);assert.equal(receipts,null);
admin=false;for(const fn of [preview,load,imp])assert.throws(()=>fn({...input,confirm}),/Administrator/);admin=true;
assert.throws(()=>preview({sessionId:'JAN'}),/active/);
assert.throws(()=>preview(),/active/);
assert.equal(receipts,null);
held=true;assert.throws(()=>preview(input),/busy/);held=false;
assert.throws(()=>imp({...input,confirm,checkId:'fake'}),/Run Validate/);
const r=preview(input);
assert.equal(r.record.status,'IMPORT_REQUIRED');assert.equal(writes,0);assert.equal(load(input).record.checkId,r.record.checkId);
assert(!('fingerprint' in r.record));
const importRequest={...input,confirm,checkId:r.record.checkId};
source=[{...cap,ItemName:'Changed after review'}];
assert.throws(()=>imp(importRequest),/changed/);assert.equal(writes,0);
source=[cap];
const imported=imp(importRequest);
assert.equal(imported.record.status,'READY');assert.equal(imported.imported,1);assert.equal(writes,1);assert(!held);
assert.throws(()=>imp(importRequest),/Run Validate/);
sessions[0].Status='CLOSED';sessions[1].Status='OPEN';
assert.throws(()=>preview(input),/active/);
assert.throws(()=>imp(importRequest),/active/);
const jan={sessionId:'JAN'};
assert.equal(load(jan).record,null);
assert.equal(preview(jan).record.status,'READY');assert.equal(writes,1);
source=[{...cap,ItemName:'New cap name'}];
assert.equal(preview(jan).record.status,'REVIEW');assert.equal(writes,1);
source=[];
assert.equal(preview(jan).record.status,'FAILED');assert.equal(writes,1);
sessions[0].Status='OPEN';assert.throws(()=>preview(input),/active/);sessions[1].Status='CLOSED';
assert.equal(load(input).record.checkId,imported.record.checkId);
assert.equal(receipts.length,7);assert(!held);
console.log('PASS: session-specific catalog validation, first import, revalidation and reopen');
