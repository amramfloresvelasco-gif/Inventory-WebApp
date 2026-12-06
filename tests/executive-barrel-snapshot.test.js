const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const crypto=require('node:crypto');
const date='2026-12-06T10:02:57.000Z';
const fields=['BarrelId','OriginalPG','InternalSpiritType','OwnerName','Timestamp'];
const good=[fields,[2,13.25,'Whiskey','',new Date(date)],[1,4.5,'Brandy','Private owner',new Date(date)]];
let grid=good,session='Test1',admin=true,held=false,created=0;
const cells=[];
function range(r,c,rr,cc){
 const read=()=>Array.from({length:rr},(_,i)=>Array.from({length:cc},(_,j)=>cells[r-1+i]?.[c-1+j]??''));
 return {getValues:read,setNumberFormat(){},setValues(data){
  for(let i=0;i<rr;i++)for(let j=0;j<cc;j++){cells[r+i-1]??=[];cells[r+i-1][c+j-1]=data[i][j];}
 }};
}
const sheet={getMaxRows:()=>1000,getMaxColumns:()=>100,getLastRow:()=>cells.length,getRange:range};
const cx=vm.createContext({
 Date, INV_DB_ID:'target', Utilities:{getUuid:()=>String(cells.length)+'-uuid'},
 SpreadsheetApp:{openById(id){return id==='target'?{
  getSheetByName:()=>created?sheet:null,insertSheet:()=>{created++;return sheet;}
 }:{
  getSpreadsheetTimeZone:()=> 'America/Chicago',getSheetByName:name=>{
   assert.equal(name,'PasteLiveData');
   return {getLastRow:()=>grid.length,getLastColumn:()=>grid[0].length,getRange:()=>({getValues:()=>grid})};
  }
 };},flush(){}},
 LockService:{getScriptLock:()=>({waitLock(){assert(!held);held=true;},releaseLock(){assert(held);held=false;}})},
 invRequireAdmin_:()=>{if(!admin)throw Error('Administrator permission required');return {email:'owner@example.test'};},
 invActiveCatalogSession_:i=>{if(i?.sessionId!==session)throw Error('Not active');return session;},
 invWsSourceStamp_:x=>x instanceof Date?x.toISOString():'',
 invProductIndexSha256_:x=>crypto.createHash('sha256').update(x).digest('hex'),invWsNeedRows_:()=>{}
});
vm.runInContext(fs.readFileSync('src/ExecutiveBarrelSnapshot.gs','utf8'),cx);
const input={sessionId:'Test1'};
const preview=()=>cx.apiInventoryAdminPreviewExecutiveBarrels(input);
const load=review=>cx.apiInventoryAdminLoadExecutiveBarrels({...input,review});
assert.equal(cx.apiInventoryAdminExecutiveBarrels(input),null);
const p=preview();
assert.equal(created,0);
assert.equal(p.sourceAt,date);
assert.equal(p.barrels,2);
assert.equal(p.blankOwners,1);
assert.equal(p.blankOwnerPG,13.25);
assert.equal(p.originalPG,17.75);
assert.deepEqual(Object.keys(p).sort(),['barrels','blankOwnerPG','blankOwners','originalPG','review','sourceAt']);
assert.throws(()=>load(''),/Preview/);
grid=[fields,[2,13.26,'Whiskey','',new Date(date)],good[2]];
assert.throws(()=>load(p.review),/changed/);
assert.equal(created,0);
grid=good;
const save=load(preview().review);
assert.equal(created,1);
assert.equal(cells.length,2);
assert.equal(save.barrels,2);
assert.equal(cx.apiInventoryAdminExecutiveBarrels(input).snapshotId,save.snapshotId);
assert.throws(()=>load(p.review),/changed/);
assert.equal(load(preview().review).snapshotId,save.snapshotId);
assert.equal(cells.length,2);
grid=[fields,[2,13.26,'Whiskey','',new Date(date)],good[2]];
const newer=load(preview().review);
assert.notEqual(newer.snapshotId,save.snapshotId);
assert.equal(cells.length,3);
assert.equal(cx.apiInventoryAdminExecutiveBarrels(input).snapshotId,newer.snapshotId);
session='another';
assert.equal(cx.apiInventoryAdminExecutiveBarrels({sessionId:session}),null);
assert.throws(()=>load(p.review),/Not active/);
session='Test1';
admin=false;
for(const action of [()=>cx.apiInventoryAdminExecutiveBarrels(input),preview,()=>load(p.review)])assert.throws(action,/Administrator/);
admin=true;
for(const [invalid,msg] of [
 [[fields,good[1],good[1]],/duplicate BarrelId/],
 [[fields,[3,13,'Whiskey','',null]],/timestamp/],
 [[fields,[3,-1,'Whiskey','',new Date(date)]],/OriginalPG/],
 [[fields,[3,13,'Whiskey','',new Date(date)], [4,11,'Brandy','',new Date('2026-12-05')]],/one complete/],
 [[[...fields.slice(0,-1),'Other'],good[1]],/column: Timestamp/]
]){grid=invalid;assert.throws(preview,msg);}
cells.at(-1)[7]='[["tampered",999,"Altered",""]]';
assert.throws(()=>cx.apiInventoryAdminExecutiveBarrels(input),/did not verify/);
assert.equal(held,false);
console.log('Executive barrels preview, version storage, integrity, role and session guard passed');
