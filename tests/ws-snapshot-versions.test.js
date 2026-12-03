'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const inventoryHeaders=['SessionID','InventoryDate','Status','CreatedAt','CreatedBy','FrozenAt','FrozenBy','OriginalWSSnapshotID','UpdatedWSSnapshotID','Notes'];
const snapshotHeaders=['SnapshotID','SessionID','SnapshotType','UploadedAt','UploadedBy','SourceTimestamp','Version','Status','Notes'];
const balanceHeaders=['SnapshotID','WSItemID','Warehouse','UOM','Quantity','ItemName','ClassOfMaterial'];
const sessions=[inventoryHeaders,['S1','2026-12-03','OPEN','','','','','','','December 2026'],
 ['S2','2026-12-03','CLOSED','','','','','','','Older']];
const grid={InventorySessions:sessions,WSSnapshots:[snapshotHeaders],WSRows:[balanceHeaders]};
const products=[
 {WSItemID:'001',ItemName:'Cap',ClassOfMaterial:'Packaging',DefaultUOM:'Each'},
 {WSItemID:'002',ItemName:'Box',ClassOfMaterial:'Packaging',DefaultUOM:'Each'},
 {WSItemID:'003',ItemName:'Bottle',ClassOfMaterial:'Finished Good',DefaultUOM:'Case',UnitsPerCase:12}
];
const physical=['A','B'].map(Team=>({SessionID:'S1',Team,WSItemID:'001',UOM:'Each',Quantity:12,EntryMethod:'Manual',Status:'ACTIVE'}));
let authorized=true,locked=false,id=0,failWrite=false,failPromote=false,misread=false;
const mocks={
 INV_HEADERS:{InventorySessions:inventoryHeaders,WSSnapshots:snapshotHeaders,WSRows:balanceHeaders},
 invProductIndexSha256_:v=>crypto.createHash('sha256').update(v).digest('hex'),
 invRequireAdmin_:()=>{if(!authorized)throw Error('Administrator required');return {email:'admin@example.com'};},
 invRows_:name=>name==='ProductIndex'?products:grid[name].slice(1).map(r=>Object.fromEntries(grid[name][0].map((key,i)=>[key,r[i]??'']))),
 invCountingWarehouseIds_:()=>new Set(['1610']),
 invCorrectionSnapshot_:sessionId=>physical.filter(r=>r.SessionID===sessionId),
 Utilities:{getUuid:()=>String(++id),parseCsv:csv=>csv.trim().split(/\r?\n/).map(x=>x.split(','))},
 SpreadsheetApp:{flush:()=>assert(locked)},
 LockService:{getScriptLock:()=>({tryLock:()=>{if(locked)return false;locked=true;return true;},releaseLock:()=>{assert(locked);locked=false;}})},
 invSheet_:name=>{
  const tab=grid[name];
  return {getLastRow:()=>tab.length,getMaxRows:()=>tab.length+1,insertRowsAfter:()=>assert(locked),getRange:(start,col,rows=1,width=1)=>{
   const read=()=>Array.from({length:rows},(_,i)=>Array.from({length:width},(_,j)=>tab[start-1+i]?.[col-1+j]??''));
   return {setNumberFormat:()=>assert(locked),getDisplayValues:()=>read().map(r=>r.map(String)),
    getValue:()=>read()[0][0],getValues:()=>{const r=read();if(misread&&name==='WSRows'&&start>1)r[0][4]=-1;return r;},
    setValues:v=>{assert(locked);if(failWrite&&name==='WSRows')throw Error('Simulated interrupted row write');
     v.forEach((r,i)=>r.forEach((x,j)=>{tab[start-1+i]??=[];tab[start-1+i][col-1+j]=x;}));},
    setValue:v=>{assert(locked);assert.equal(name,'InventorySessions');
     if(failPromote)throw Error('Simulated pointer failure');tab[start-1][col-1]=v;}
   };
  }};
 }
};
const ctx=vm.createContext(mocks);
for(const file of ['Catalog.gs','WSSnapshots.gs','WSSnapshotVersions.gs','Reconciliation.gs'])
 vm.runInContext(fs.readFileSync('src/'+file,'utf8'),ctx);
vm.runInContext("invCountingWarehouseIds_=()=>new Set(['1610']);",ctx);
const preview=ctx.apiInventoryAdminPreviewSnapshotUpload,commit=ctx.apiInventoryAdminConfirmSnapshotUpload,history=ctx.apiInventoryAdminWSSnapshotHistory,check=ctx.apiInventoryAdminValidateOfficialSnapshot;
const initialCsv='WSItemID,Warehouse,UOM,Quantity,ItemName,ClassOfMaterial\n001,1610,Each,10,Cap,Packaging\n002,1610,Each,3,Box,Packaging';
const input={sessionId:'S1',baselineId:'',cutoff:'2026-12-03T06:00:00-06:00',csv:initialCsv};
const approved=(request,review,extra={})=>({...request,confirm:'CONFIRM_WS_SNAPSHOT_UPLOAD',fullCutoffFile:true,fingerprint:review.fingerprint,...extra});
authorized=false;for(const fn of [preview,commit,history,check])assert.throws(()=>fn(input),/Administrator/);authorized=true;
assert.throws(()=>preview({...input,sessionId:'S2'}),/open/);
assert.throws(()=>preview({...input,cutoff:'2026-12-03'}),/time zone/);
assert.throws(()=>preview({...input,cutoff:'2026-02-30T06:00:00Z'}),/time zone/);
assert.throws(()=>preview({...input,csv:'bad,headers'}),/six headers/);
assert.throws(()=>preview({...input,csv:initialCsv.replace(',10,',',1e1,')}),/quantity/);
assert.throws(()=>preview({...input,csv:initialCsv.replace(',Cap,',',=BAD,')}),/invalid value/);
const unknown=preview({...input,csv:initialCsv.replace('001','999')});assert(!unknown.ready);assert.match(unknown.issues[0].reason,/ProductIndex/);
const duplicate=preview({...input,csv:initialCsv+'\n001,1610,Each,8,Cap,Packaging'});
assert(!duplicate.ready);assert.match(duplicate.issues[0].reason,/Duplicate/);
const initial=preview(input);
assert(initial.ready);assert.equal(grid.WSRows.length,1);assert.equal(history(input).versions.length,0);
assert.throws(()=>commit({...approved(input,initial),fullCutoffFile:false}),/confirm/);
const original=commit(approved(input,initial));
assert.equal(original.version,1);assert.equal(sessions[1][7],original.snapshotId);assert.equal(sessions[1][8],'');
const savedOriginal=JSON.stringify(grid.WSSnapshots[1]),savedPhysical=JSON.stringify(physical),savedBalances=JSON.stringify(grid.WSRows);
const currentCheck={sessionId:'S1',snapshotId:original.snapshotId};
assert.equal(check(currentCheck).issueCount,0);assert.equal(check(currentCheck).rows,2);
assert.equal(check(currentCheck).products,2);assert.equal(check(currentCheck).version,1);
assert.throws(()=>check({...currentCheck,sessionId:'S2'}),/no import/);
products[0].DefaultUOM='Pounds';
assert.match(check(currentCheck).issues[0].reason,/UOM does not match/);
products[0].DefaultUOM='Each';
assert.equal(JSON.stringify(grid.WSSnapshots[1]),savedOriginal);assert.equal(JSON.stringify(grid.WSRows),savedBalances);
const correction={...input,baselineId:original.snapshotId,csv:initialCsv.replace('001,1610,Each,10','001,1610,Each,11').replace('002,1610,Each,3,Box,Packaging','003,1610,Bottle,6,Bottle,Finished Good')};
sessions[1][2]='FROZEN';
assert.throws(()=>preview({...correction,cutoff:'2026-12-03T08:00:00-06:00'}),/original inventory cutoff/);
assert(!preview({...correction,csv:initialCsv}).ready);
const v2=preview(correction);
const badReplacement=preview({...correction,csv:correction.csv.replace('003','999')});
assert.equal(badReplacement.ready,false);assert.equal(badReplacement.changes.length,0);assert.equal(badReplacement.fingerprint,'');
assert.deepEqual({...v2.summary},{added:1,removed:1,changed:1});
assert.equal(v2.changes[0].id,'002');
assert.throws(()=>commit(approved(correction,v2)),/reason/);
assert.throws(()=>commit(approved(correction,v2,{reason:'Inventory report was incomplete'})),/missing balances/);
const confirm=approved(correction,v2,{reason:'Inventory report was incomplete',acceptRemovals:true});
assert.throws(()=>commit({...confirm,csv:confirm.csv.replace(',11,',',12,')}),/Preview again/);
products[2].UnitsPerCase=24;
assert.throws(()=>commit(confirm),/Preview again/);
products[2].UnitsPerCase=12;
failWrite=true;assert.throws(()=>commit(confirm),/interrupted/);failWrite=false;
misread=true;assert.throws(()=>commit(confirm),/did not verify/);misread=false;
failPromote=true;assert.throws(()=>commit(confirm),/pointer failure/);failPromote=false;
assert.equal(history(input).versions.length,1);assert.equal(sessions[1][8],'');
assert.equal(ctx.apiInventoryAdminExtendedSnapshotList().length,1);
assert.throws(()=>ctx.apiInventoryAdminExtendedLegacyUomWatchlist({snapshotId:grid.WSSnapshots.at(-1)[0]}),/not found/);
const applied=commit(confirm);
assert.equal(history(input).versions.length,2);assert.equal(history(input).versions[0].reason,'Inventory report was incomplete');
assert.equal(history(input).versions[1].id,original.snapshotId);
assert.throws(()=>commit(confirm),/official snapshot changed/);
assert.throws(()=>check(currentCheck),/official import changed/);
assert.equal(check({...currentCheck,snapshotId:applied.snapshotId}).version,2);
const comparison=ctx.apiInventoryAdminReconciliationPreview({sessionId:'S1'});
const cap=comparison.items.find(x=>x.id==='001'),fg=comparison.items.find(x=>x.id==='003');
assert.equal(comparison.snapshotId,applied.snapshotId);assert.equal(comparison.originalSnapshotId,original.snapshotId);
assert.equal(cap.originalWS,10);assert.equal(cap.officialWS,11);assert.equal(cap.physical,12);assert.equal(cap.difference,1);
assert.equal(cap.originalDifference,2);assert.equal(fg.officialWS,0.5);
const correction3={...correction,baselineId:applied.snapshotId,csv:correction.csv.replace(',11,',',12,')};
assert.equal(commit(approved(correction3,preview(correction3),{reason:'Verified final cap balance'})).version,3);
assert.equal(history(input).versions.length,3);
assert.equal(JSON.stringify(grid.WSSnapshots[1]),savedOriginal);
assert.equal(JSON.stringify(physical),savedPhysical);
assert(!locked);
console.log('PASS: snapshot intake, same-cutoff correction, preserved originals, failure isolation and reconciliation');
