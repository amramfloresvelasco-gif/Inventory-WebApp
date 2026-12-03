'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const before='BMD Gen 28 P/P TE Gold Lined Cap',after='BMD SAC Generic Cap 1L Gold Lined 28 P/P';
const item={WSItemID:'166656',ItemName:before,Barcode:'0001',UnitsPerCase:'',DefaultUOM:'Each',Source:'RAW',Active:true};
const another={...item,WSItemID:'166657',Barcode:'0002'};
const existing=[another,item],incoming=[{...another},{...item,ItemName:after}];
let held=false,allow=true,formula='',note='Legacy note',noteFailure=false,writeFailure=false,cacheClears=0,writes=0,overrideRow;
const cell={
 getFormula:()=>formula,getNote:()=>note,getValue:()=>item.ItemName,
 setNote:value=>{assert(held);if(!noteFailure)note=value;},
 setRichTextValue:value=>{assert(held);assert(note.includes(after));if(writeFailure)throw Error('Simulated write failure');item.ItemName=value;writes++;}
};
const context=vm.createContext({
 invRequireAdmin_:()=>{if(!allow)throw Error('Administrator permission required.');return {email:'admin@example.com'};},
 LockService:{getScriptLock:()=>({tryLock:()=>{if(held)return false;held=true;return true;},releaseLock:()=>{held=false;}})},
 invSheet_:name=>{assert.equal(name,'ProductIndex');return {getRange:(r,c,h,w)=>{
  assert.equal(r,3);
  if(c===1){assert.equal(h,1);assert.equal(w,2);return {getValues:()=>[overrideRow||[item.WSItemID,item.ItemName]]};}
  assert.equal(c,2);return cell;
 }};},
 SpreadsheetApp:{flush(){assert(held);},newRichTextValue:()=>({setText:text=>({build:()=>text})})},
 CacheService:{getScriptCache:()=>({remove:key=>{assert.equal(key,'inv_reference_v1');cacheClears++;}})},
 existing,incoming,
 invActiveCatalogSession_:input=>{assert.equal(input.sessionId,'SESSION1');return input.sessionId;},
 invRequireSessionCatalogReview_:(id,input,status)=>{assert.equal(id,'SESSION1');assert.equal(input.checkId,'CHECK1');assert.equal(status,'REVIEW');return {count:2,fingerprint:'fingerprint'};},
 invSessionCatalogOutcome_:()=>({fingerprint:'fingerprint'}),
 invRecordSessionCatalog_:(id,admin,outcome)=>{assert(held);assert.equal(outcome.status,'RECHECK');return outcome;},
 invPublicSessionCatalog_:r=>r
});
for(const file of ['ProductIndexPreview.gs','ProductIndexLivePreview.gs'])vm.runInContext(fs.readFileSync('src/'+file,'utf8'),context);
vm.runInContext(`invProductIndexFreshPlan_=()=>{assertLock();const plan=invPlanProductIndexSync_({ready:true,products:incoming},existing);
 return {ready:plan.ready,plan,existing};};`,Object.assign(context,{assertLock:()=>assert(held)}));
const rename=vm.runInContext('apiInventoryAdminRenameProductIndexItem',context);
const req={sessionId:'SESSION1',checkId:'CHECK1',id:'166656',before,after,confirm:'RENAME_PRODUCT_INDEX_ITEM'};
allow=false;assert.throws(()=>rename(req),/Administrator/);allow=true;
held=true;assert.throws(()=>rename(req),/busy/);held=false;
assert.throws(()=>rename({...req,confirm:''}),/confirm/);
assert.throws(()=>rename({...req,after:'Stale source'}),/no longer current/);
incoming[1].DefaultUOM='Pounds';assert.throws(()=>rename(req),/other fields/);incoming[1].DefaultUOM='Each';
incoming.push({...incoming[1]});assert.throws(()=>rename(req),/Source validation failed/);incoming.pop();
formula='=A1';assert.throws(()=>rename(req),/formula/);formula='';
overrideRow=[another.WSItemID,before];assert.throws(()=>rename(req),/row changed/);overrideRow=undefined;
assert.equal(writes,0);assert.equal(note,'Legacy note');assert(!held);
noteFailure=true;assert.throws(()=>rename(req),/approval was not verified/);noteFailure=false;
assert.equal(writes,0);
writeFailure=true;assert.throws(()=>rename(req),/Simulated write failure/);writeFailure=false;
assert.equal(item.ItemName,before);assert.equal(cacheClears,1);assert(!held);
const unchanged=JSON.stringify(another),target={...item,ItemName:after};
assert.equal(rename(req).name,after);assert.deepEqual(item,target);assert.equal(JSON.stringify(another),unchanged);
assert.match(note,/Legacy note[\s\S]+admin@example\.com[\s\S]+166656/);
assert.equal(cacheClears,2);assert.equal(writes,1);assert(!held);
assert.throws(()=>rename(req),/no longer current/);
assert.equal(writes,1);
console.log('PASS: reviewed rename changes only the ID-matched catalog name');
