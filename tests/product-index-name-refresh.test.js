'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const keys=['WSItemID','ItemName','ClassOfMaterial','Barcode','UnitsPerCase','DefaultUOM','Source','SourceUpdatedAt','Active'];
const rawProduct=(id,name)=>[id,name,'Packaging',id,'','Each','WS Raw Materials','keep',true];
const rows=[rawProduct('166656','Old Cap'),['FG1','Old Bottle','Finished Good','Printed QR',12,'Case','WS Finished Goods','keep',true],
 rawProduct('106','Unchanged cap'),rawProduct('107','Ambiguous name'),rawProduct('108','Missing name'),rawProduct('109','Unsafe name')];
const raw=[
  {RawMaterialId:'166656',MaterialName:'New Cap'},{RawMaterialId:'166656',MaterialName:'New Cap'},
  {RawMaterialId:'106',MaterialName:'Unchanged cap'},{RawMaterialId:'107',MaterialName:'First'},{RawMaterialId:'107',MaterialName:'Second'},
  {RawMaterialId:'109',MaterialName:'=formula'}
];
const fg=[{'Master Id':'FG1','Master Name':'New Bottle'}];
let allow=true,locked=false,formula='',cache=0,writes=0,sourceCalls=0;
const notes=rows.map(()=>['existing note']);
const context=vm.createContext({
 invWsSnapshotSession_:()=>({row:{}}),invVersionedCatalogTarget_:()=>null,invReferenceCacheKey_:()=> 'inv_reference_v1',
 INV_HEADERS:{ProductIndex:keys},INV_PRODUCT_PREVIEW_RAW_ID:'RAW',INV_PRODUCT_PREVIEW_FG_ID:'FG',
 invRequireAdmin_:()=>{if(!allow)throw Error('Administrator required');return {email:'admin@example.com'};},
 invActiveCatalogSession_:input=>{if(input?.sessionId!=='DEC')throw Error('Not the active session');return 'DEC';},
 invRows_:name=>{assert.equal(name,'ProductIndex');return rows.map(r=>Object.fromEntries(keys.map((k,i)=>[k,r[i]])));},
 invProductPreviewRows_:src=>{assert(locked);sourceCalls++;return src==='RAW'?raw:fg;},
 SpreadsheetApp:{flush:()=>assert(locked),newRichTextValue:()=>({setText:text=>({build:()=>text})})},
 CacheService:{getScriptCache:()=>({remove:key=>{assert.equal(key,'inv_reference_v1');cache++;}})},
 LockService:{getScriptLock:()=>({tryLock:()=>{if(locked)return false;locked=true;return true;},releaseLock:()=>{assert(locked);locked=false;}})},
 invSheet_:name=>{assert.equal(name,'ProductIndex');return {getRange:(r,c,n,w)=>{
  const read=()=>rows.slice(r-2,r-2+n).map(x=>x.slice(c-1,c-1+w));
  return {getValues:read,getFormulas:()=>read().map(()=>[formula]),
   getNotes:()=>notes.slice(r-2,r-2+n),setNotes:values=>{assert(locked);assert.equal(c,2);assert.equal(w,1);
    values.forEach((x,i)=>{notes[r-2+i]=x;});},
   setRichTextValues:values=>{assert(locked);assert.equal(c,2);assert.equal(w,1);
    values.forEach((x,i)=>{rows[r-2+i][1]=x[0];writes++;});}};
 }};}
});
vm.runInContext(fs.readFileSync('src/ProductIndexNameRefresh.gs','utf8'),context);
const validate=context.apiInventoryAdminRefreshSharedCatalogNames;
allow=false;assert.throws(()=>validate({sessionId:'DEC'}),/Administrator/);allow=true;
assert.throws(()=>validate({sessionId:'OLD'}),/active session/);
locked=true;assert.throws(()=>validate({sessionId:'DEC'}),/busy/);locked=false;
assert.equal(sourceCalls,0);
const original=JSON.stringify(rows.map(x=>x.filter((_,i)=>i!==1)));
formula='=A1';assert.throws(()=>validate({sessionId:'DEC'}),/No names were changed/);formula='';
assert.equal(writes,0);
const result=validate({sessionId:'DEC'});
assert.equal(result.updated,2);assert.equal(result.issueCount,3);
assert.equal(rows[0][1],'New Cap');assert.equal(rows[1][1],'New Bottle');assert.equal(rows[1][3],'Printed QR');
assert.equal(rows[3][1],'Ambiguous name');assert.equal(rows[4][1],'Missing name');assert.equal(rows[5][1],'Unsafe name');
assert.equal(JSON.stringify(rows.map(x=>x.filter((_,i)=>i!==1))),original);
assert.match(notes[0][0],/existing note[\s\S]*admin@example.com[\s\S]*Old Cap[\s\S]*New Cap/);
assert.equal(cache,1);assert.equal(validate({sessionId:'DEC'}).updated,0);
rows.push(rawProduct('106','Duplicate'));assert.throws(()=>validate({sessionId:'DEC'}),/duplicate/);
rows.length=0;assert(validate({sessionId:'DEC'}).empty);
assert.equal(writes,2);assert(!locked);
console.log('PASS: one-click shared catalog validation updates names only and keeps the rename audit');
