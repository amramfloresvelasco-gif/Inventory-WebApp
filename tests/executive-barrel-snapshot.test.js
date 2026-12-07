const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const crypto=require('node:crypto');
const date='2026-12-06T10:02:57.000Z';
const fields=['BarrelId','OriginalPG','InternalSpiritType','OwnerName','Timestamp','Name'];
const good=[fields,[2,13.25,'Whiskey','',new Date(date),'BMD 2'],[1,4.5,'Brandy','Private owner',new Date(date),'BMD 1']];
let grid=good,session='Test1',admin=true,held=false,created=0;
const cells=[];
const stores=new Map();
let tankGrid;
function makeRange(cells,r,c,rr,cc){
 const read=()=>Array.from({length:rr},(_,i)=>Array.from({length:cc},(_,j)=>cells[r-1+i]?.[c-1+j]??''));
 return {getValues:read,setNumberFormat(){},setValues(data){
  for(let i=0;i<rr;i++)for(let j=0;j<cc;j++){cells[r+i-1]??=[];cells[r+i-1][c+j-1]=data[i][j];}
 }};
}
function sheetFor(cells){
 return {getMaxRows:()=>1000,getMaxColumns:()=>200,getLastRow:()=>cells.length,
  getRange:(...args)=>makeRange(cells,...args)};
}
const barrelTab='CorporateBarrelSnapshots',tankTab='ExecutiveTankSnapshots';
const cx=vm.createContext({
 Date, INV_DB_ID:'target', Utilities:{getUuid:()=>String(cells.length)+'-uuid'},
 SpreadsheetApp:{openById(id){return id==='target'?{
  getSheetByName:name=>stores.get(name)||null,insertSheet:name=>{
   created++;const s=sheetFor(name===barrelTab?cells:[]);stores.set(name,s);return s;
  }
 }:{
  getSpreadsheetTimeZone:()=> 'America/Chicago',getSheetByName:name=>{
   assert.equal(name,'PasteLiveData');
   const g=id.startsWith('1j0V6')?tankGrid:grid;
   return {getLastRow:()=>g.length,getLastColumn:()=>g[0].length,getRange:()=>({getValues:()=>g})};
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
grid=[fields,[2,13.26,'Whiskey','',new Date(date),'BMD 2'],good[2]];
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
grid=[fields,[2,13.26,'Whiskey','',new Date(date),'BMD 2'],good[2]];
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
 [[[...fields.slice(0,-2),'Other','Name'],good[1]],/column: Timestamp/]
]){grid=invalid;assert.throws(preview,msg);}
cells.at(-1)[7]='[["tampered",999,"Altered",""]]';
assert.throws(()=>cx.apiInventoryAdminExecutiveBarrels(input),/did not verify/);
assert.equal(held,false);
console.log('Executive barrels preview, version storage, integrity, role and session guard passed');


vm.runInContext(fs.readFileSync('src/ExecutiveTankSnapshot.gs','utf8'),cx);
const stamp=new Date(date),tankHeaders=['Owner','PG','PF','WG','Internal Spirit Type','Tank Name','Timestamp'];
const occupied=['',80,80,100,'Whiskey','T-020',stamp];
const empty=['',0,0,0,'','T-030',stamp];
const owned=['BMD',30,60,50,'Brandy','T-010',stamp];
tankGrid=[tankHeaders,occupied,empty,owned];
const tPreview=()=>cx.apiInventoryAdminPreviewExecutiveTanks(input);
const tLoad=review=>cx.apiInventoryAdminLoadExecutiveTanks({...input,review});
assert.equal(cx.apiInventoryAdminExecutiveTanks(input),null);
const tp=tPreview();
assert.equal(tp.tanks,3);
assert.equal(tp.occupiedTanks,2);
assert.equal(tp.blankOwners,1,'Empty tanks must not inflate the owner warning');
assert.equal(tp.totalWG,150);
assert.equal(tp.totalPG,110,'Do not add a second bulk spirit total');
assert.equal(tp.blankOwnerPG,80);
assert.equal(tp.sourceAt,date);
assert.equal(created,1);
assert.throws(()=>tLoad(p.review),/changed/);
assert.equal(created,1);
const tl=tLoad(tp.review);
assert.equal(created,2);
assert.equal(stores.get(tankTab).getLastRow(),2);
assert.equal(stores.get(barrelTab).getLastRow(),3);
assert.equal(cx.apiInventoryAdminExecutiveTanks(input).snapshotId,tl.snapshotId);
assert.equal(tLoad(tPreview().review).snapshotId,tl.snapshotId);
assert.equal(stores.get(tankTab).getLastRow(),2);
for(const [row,err] of [
 [['',80,80,100,'','T-040',stamp],/spirit type/],
 [['',80,80,100,'Whiskey','t-020',stamp],/duplicate Tank Name/],
 [['','bad',80,100,'Whiskey','T-040',stamp],/quantity/],
 [['',0,0,0,'','T-040',new Date('2026-12-05')],/one complete/]
]){tankGrid=[tankHeaders,occupied,row];assert.throws(tPreview,err);}
const html=fs.readFileSync('src/Index.html','utf8');
const exec=html.slice(html.indexOf('id="view-executive-report"'),html.indexOf('id="view-corporate-report"'));
const corp=html.slice(html.indexOf('id="view-corporate-report"'),html.indexOf('id="module-tools"'));
assert(exec.includes('Download .xlsx')&&!exec.includes('Barrels Snapshot')&&!exec.includes('Tanks Snapshot'));
assert(corp.includes('Preview Barrels Snapshot')&&corp.includes('Preview Tanks Snapshot'));
console.log('Tank validation and input separation from Corporate barrels passed');
