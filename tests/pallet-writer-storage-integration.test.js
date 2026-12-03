'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const keys=['EntryID','SessionID','Team','LocationID','WSItemID','UOM','Quantity','ParentEntryID','PalletMultiplier','EnteredBy','EnteredAt','EntryMethod','Notes','Status'];
const headers=['ParentSubmissionID','SessionID','IntentJSON','Status','CreatedAt','CreatedBy'];
const marker='TEST_ONLY_JOURNAL_20261116_STAGE41';
let counts=[],journal=[[marker,'TEST_ONLY_NO_SESSION',JSON.stringify({testOnly:true,marker}),'TEST_ONLY','2026-11-17','SYSTEM_TEST_NO_USER']];
let countWrites=0,journalWrites=0,partial=false,lockReleases=0,held=false,actor='counter@example.com',onBatch=null;
const batchLog=[];
const countSheet={getLastRow:()=>counts.length+1,getRange:(r,c,h,w)=>({setValues:values=>{
 assert.equal(w,14);assert.equal(held,true);countWrites++;batchLog.push([r,values.length]);
 if(onBatch){const next=onBatch;onBatch=null;next();}
 (partial?values.slice(0,1):values).forEach((v,i)=>{counts[r-2+i]=Object.fromEntries(keys.map((k,j)=>[k,v[j]]));});
}})};
const journalSheet={getLastRow:()=>journal.length+1,getRange:(r,c,h,w)=>({
 getDisplayValues:()=>[headers.slice()],
 getValues:()=>journal.slice(r-2,r-2+h).map(v=>v.slice()),
 setValues:values=>{assert.equal(w,6);journalWrites++;values.forEach(v=>journal.push(v.slice()));}
})};
const ctx=vm.createContext({Date,Number,String,Error,Set,Map,Math,JSON,
 invUser_:()=>({email:actor,role:'counter'}),
 invCountSelection_:request=>{const team=String(request&&request.team||'').trim().toUpperCase();if(!['A','B'].includes(team))throw Error('Select Count A or Count B.');return team;},
 invSession_:id=>{assert.equal(id,'SESSION1');},
 invSessionProductRows_:()=>[{WSItemID:'FG1',ClassOfMaterial:'Finished Good',UnitsPerCase:12}],
 invReference_:()=>({locations:[{LocationID:'L1'}],
 products:[{WSItemID:'FG1',ClassOfMaterial:'Finished Good',UnitsPerCase:12}]}),
 invRows_:name=>{if(name==='CountEntryAudit')return [];if(name==='ProductIndex')return [{WSItemID:'FG1',ClassOfMaterial:'Finished Good',UnitsPerCase:12}];assert.equal(name,'CountEntries');return counts;},
 invSheet_:name=>name==='CountEntries'?countSheet:name==='PalletSubmissionJournal'?journalSheet:(()=>{throw Error('Unexpected sheet');})(),
 LockService:{getScriptLock:()=>({tryLock:()=>{if(held)return false;held=true;return true;},releaseLock:()=>{assert.equal(held,true);held=false;lockReleases++;}})}
});
for(const name of ['PalletChildPlanner','PalletIntentContract','PalletFamilyRecovery',
 'PalletIntentJournalProtocol','PalletIntentJournalStorage','PalletFamilyPersistence'])
 vm.runInContext(fs.readFileSync('src/'+name+'.gs','utf8'),ctx);
const save=vm.runInContext('invSavePalletFamilyPrivate_',ctx);
const request={team:'A',parentSubmissionId:'STAGE49-PARENT-01',sessionId:'SESSION1',locationId:'L1',
 productId:'FG1',pallets:2,casesPerPallet:24,partialCases:4,looseBottles:2,
 entryMethod:'QR',notes:'isolated test'};
const result=save(request);
assert.equal(result.ok,true);assert.equal(result.duplicate,false);
assert.equal(countWrites,1);assert.equal(journalWrites,1);
assert.equal(journal.length,2);assert.equal(journal[0][0],marker);
assert.equal(journal[1][0],request.parentSubmissionId);assert.equal(journal[1][3],'PREPARED');
assert.equal(counts.length,result.childCount);
assert.equal(save(request).duplicate,true);
assert.equal(countWrites,1);assert.equal(journalWrites,1);
assert.throws(()=>save({...request,notes:'changed'}),/INTENT_CHANGED/);
assert.equal(journalWrites,1);
counts=[];journal=[journal[0]];partial=true;
const interrupted={...request,parentSubmissionId:'STAGE49-PARTIAL-01'};
assert.throws(()=>save(interrupted),/could not be verified \(PARTIAL\)/);
assert.equal(counts.length,1);assert.equal(journalWrites,2);
partial=false;
assert.throws(()=>save(interrupted),/PARTIAL/);
assert.equal(countWrites,2);assert.equal(journalWrites,2);
assert.equal(lockReleases,5);
console.log('Stage 49: actual private writer and actual journal storage adapter pass complete, retry, mutation and partial-write scenarios');

vm.runInContext(fs.readFileSync('src/InventoryEntryApi.gs','utf8'),ctx);
const history=vm.runInContext('invBuildMyEntries_',ctx);
const journalObjects=()=>journal.map(v=>Object.fromEntries(headers.map((k,j)=>[k,v[j]])));
const catalogue=[{WSItemID:'FG1',ItemName:'Example FG',ClassOfMaterial:'Finished Good'}];
let resultHistory=history(counts,journalObjects(),catalogue,'SESSION1',actor);
assert.equal(resultHistory.length,1);
assert.equal(resultHistory[0].needsReview,true);
assert.equal(resultHistory[0].cases,null,'An interrupted family is not shown as a complete total');
counts=[];journal=[journal[0]];batchLog.length=0;
const users=Array.from({length:5},(_,i)=>'user'+i+'@example.com');
const queued=users.map((user,i)=>({user,request:{...request,parentSubmissionId:'CONCURRENCY-PARENT-'+i,pallets:10,casesPerPallet:24,partialCases:0,looseBottles:1,notes:'Own notes '+i}}));
onBatch=()=>{
 const before=actor;actor=queued[1].user;
 try{
  assert.throws(()=>save(queued[1].request),/Inventory busy; retry with same parent ID/);
  assert.equal(counts.length,0,'Competing write must not run before this batch');
 } finally {actor=before;}
};
for(const {user,request:submission} of queued){actor=user;assert.equal(save(submission).childCount,11);}
assert.equal(counts.length,55);
assert.equal(new Set(counts.map(row=>row.EntryID)).size,55);
assert.deepEqual(batchLog,[[2,11],[13,11],[24,11],[35,11],[46,11]]);
for(const {user,request:submission} of queued){actor=user;assert.equal(save(submission).duplicate,true);}
assert.equal(counts.length,55,'Retries do not append more rows');
resultHistory=history(counts,journalObjects(),catalogue,'SESSION1',users[0]);
assert.equal(resultHistory.length,1,'The other four users’ submissions are not returned');
assert.equal(resultHistory[0].cases,240);assert.equal(resultHistory[0].bottles,1);
assert.equal(resultHistory[0].notes,'Own notes 0');
assert.equal(resultHistory[0].needsReview,false);
assert.equal(history(counts,journalObjects(),catalogue,'OTHER',users[0]).length,0);
ctx.invRequireCounts_=()=>({email:users[0],role:'administrator'});
const getMyEntries=vm.runInContext('apiInventoryEntryMyEntries',ctx);
const ownLines=getMyEntries({sessionId:'SESSION1',email:users[2],offset:0}).rows;
assert.equal(ownLines.length,11);assert.equal(ownLines[0].cases,24);assert.equal(ownLines[10].bottles,1);
assert(ownLines.every(x=>x.notes==='Own notes 0'),'Admin history ignores supplied identity');
assert.equal(held,false);
console.log('Five-user contention simulation: 55 unique children, exact retries, and own-session history passed');
