'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
let actor='owner@example.invalid',flag=null,allowedPrivilegeReads=0;
const sessions=[{SessionID:'S1',Status:'OPEN',InventoryDate:'2026-12-03',Notes:'Test Session'}];
const people=[['owner','Administrator','Active'],['counter','Counter','Active'],['other','Counter','Active'],['inactive','Counter','Inactive']].map(
 ([name,role,status])=>({Email:name+'@example.invalid',Role:role,Status:status}));
const counts=[],audits=[];
const cols=['EntryID','SessionID','Team','LocationID','WSItemID','UOM','Quantity','ParentEntryID','PalletMultiplier','EnteredBy','EnteredAt','EntryMethod','Notes','Status'];
const ctx=vm.createContext({Date,Map,Set,JSON,Number,String,Error,Math,
 Session:{getActiveUser:()=>({getEmail:()=>actor})},
 PropertiesService:{getScriptProperties:()=>({getProperty:key=>{if(['INVENTORY_LIVE_SCANNER_HOST','INVENTORY_TEST_VOICE_ENTRY'].includes(key))return null;assert.equal(key,'INVENTORY_COUNTER_COUNTS_RELEASED');return flag;}})},
 ScriptApp:{getService:()=>({getUrl:()=> 'https://example.invalid/app'})},
 HtmlService:{createTemplateFromFile:name=>({evaluate:()=>page(name)}),createHtmlOutputFromFile:page},
 LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock(){}})}
});
function page(name){return {name,addMetaTag(){return this;},setTitle(){return this;}};}
for(const file of ['Code.gs','InventoryEntryApi.gs','LocationComparison.gs'])
 vm.runInContext(fs.readFileSync('src/'+file,'utf8'),ctx);
Object.assign(ctx,{
 invRows_:name=>{if(name==='AppUsers')return people;allowedPrivilegeReads++;return ({InventorySessions:sessions,CountEntries:counts,CountEntryAudit:audits})[name]??[];},
 invReference_:()=>{allowedPrivilegeReads++;return {locations:[{LocationID:'L1',Warehouse:'W',Bay:'B'}],
   products:[{WSItemID:'P1',ItemName:'Test Material',ClassOfMaterial:'Raw Material',DefaultUOM:'Each'}]};},
 invSheet_:name=>{assert.equal(name,'CountEntries');return {getLastRow:()=>counts.length+1,getRange:()=>({setValues:v=>counts.push(Object.fromEntries(cols.map((k,i)=>[k,v[0][i]])))})};}
});
const route=()=>ctx.doGet({parameter:{view:'entry'}});
const submit=(entryId)=>ctx.apiInventoryEntrySubmit({mode:'COUNT',team:'A',sessionId:'S1',locationId:'L1',productId:'P1',
 entryId,entryMethod:'Manual',quantity:7,pallets:1,looseBottles:0});
const history=()=>ctx.apiInventoryEntryMyEntries({sessionId:'S1'});
assert.equal(route().name,'InventoryEntry','Administrator works without release');
assert.equal(ctx.apiInventoryEntryBootstrap().role,'administrator');
assert.equal(ctx.apiInventoryAdminOverview().employeeCountsEnabled,false);
actor='counter@example.invalid';
for(const value of [null,'false','TRUE','1']){
 flag=value;const before=allowedPrivilegeReads,landing=ctx.apiInventoryBootstrap();
 assert.equal(landing.countAccess,false);assert.equal(landing.products.length,0);
 for(const call of [route,ctx.apiInventoryEntryUrl,ctx.apiInventoryEntryBootstrap,ctx.apiInventoryEntryFinishedGoodFilters,
  ()=>submit('COUNT-TEST-0001'),history,()=>ctx.apiInventoryEntryLineHistory({}),()=>ctx.apiInventoryEntryCorrectLine({})])
  assert.throws(call,/not been released/);
 assert.equal(allowedPrivilegeReads,before,'Unreleased counter must not read business records');
}
assert.equal(counts.length,0);
flag='true';
assert.equal(ctx.apiInventoryBootstrap().countAccess,true);
assert.equal(route().name,'InventoryEntry');
assert.equal(ctx.apiInventoryEntryBootstrap().role,'counter');
assert.equal(submit('COUNT-TEST-0001').ok,true);assert.equal(history().rows.length,1);
assert.equal(counts[0].EnteredBy,'counter@example.invalid');
for(const call of [ctx.apiInventoryAdminOverview,()=>ctx.apiInventoryAdminUpsertUser({}),()=>ctx.apiInventoryAdminCreateSession({}),
  ()=>ctx.apiInventoryAdminCloseSession({}),()=>ctx.apiInventoryAdminReopenSession({}),()=>ctx.apiInventoryAdminLocationComparison({}),
  ()=>ctx.apiInventorySaveCount({}),()=>ctx.apiInventoryMarkEmpty({}),()=>ctx.apiInventoryDeleteEntry({}),()=>ctx.apiInventoryMyEntries({})])
 assert.throws(call,/Administrator permission/);
assert.throws(()=>ctx.apiInventoryEntryCorrectLine({sessionId:'S1',target:'parent',action:'VOID_SUBMISSION',
 operationId:'CHANGE-TEST-01',reason:'Correction'}),/Administrator permission/);
actor='other@example.invalid';
assert.equal(history().rows.length,0);
assert.throws(()=>ctx.apiInventoryEntryLineHistory({sessionId:'S1',entryId:'COUNT-TEST-0001'}),/not found/);
assert.throws(()=>ctx.apiInventoryEntryCorrectLine({sessionId:'S1',target:'COUNT-TEST-0001',revision:0,quantity:9,action:'EDIT_QTY',
 operationId:'CHANGE-TEST-02',reason:'Correction'}),/not found/);
assert.equal(audits.length,0);
for(const email of ['inactive@example.invalid','not-listed@example.invalid']){
 actor=email;
 for(const call of [route,ctx.apiInventoryBootstrap,ctx.apiInventoryEntryBootstrap,history,()=>submit('COUNT-TEST-0002')])
  assert.throws(call,/not active or is not configured/);
}
assert.equal(counts.length,1);
console.log('Counter release policy: off by default; active counters are Counts-only after release; other accounts and records are isolated');
