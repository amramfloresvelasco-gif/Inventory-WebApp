'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
let admin=true,acquire=true,locked=false,sessionWrites=0,releases=0;
const sessions=[],counts=[],journal=[],audit=[];
const created=new Date('2026-12-01T00:00:00Z');
const ctx=vm.createContext({Date,Map,Set,JSON,Number,String,Error,Math,
 LockService:{getScriptLock:()=>({tryLock:()=>acquire&&!locked&&(locked=true),releaseLock(){assert(locked);locked=false;releases++;}})},
 SpreadsheetApp:{flush(){assert(locked);}},
 Session:{getScriptTimeZone:()=> 'America/Chicago'},
 Utilities:{getUuid:()=> 'TEST-NEW-SESSION',formatDate:()=> '2026-12-03'}
});
for(const f of ['Code.gs','PalletChildPlanner.gs','PalletIntentContract.gs','PalletFamilyRecovery.gs','PalletIntentJournalProtocol.gs','InventoryEntryApi.gs','InventorySessionSetup.gs'])
 vm.runInContext(fs.readFileSync('src/'+f,'utf8'),ctx);
const keys=['SessionID','InventoryDate','Status','CreatedAt','CreatedBy','FrozenAt','FrozenBy','OriginalWSSnapshotID','UpdatedWSSnapshotID','Notes'];
Object.assign(ctx,{
 invRequireAdmin_:()=>{if(!admin)throw Error('Administrator permission required.');return {email:'admin@example.invalid'};},
 invRows_:n=>({InventorySessions:sessions,CountEntries:counts,CountEntryAudit:audit})[n],
 invPalletJournalRows_:()=>journal,
 invSheet_:name=>{
  assert.equal(name,'InventorySessions');
  return {getLastRow:()=>sessions.length+1,getRange:(row,column)=>({
   setValues(v){assert(locked);sessionWrites++;const r=sessions[row-2]??(sessions[row-2]={});v[0].forEach((val,i)=>r[keys[column-1+i]]=val);},
   setValue(v){this.setValues([[v]]);}
  })};
 }
});
function setup(){
 sessions.splice(0,sessions.length,
  {SessionID:'S1',Notes:'Active session',Status:'OPEN',CreatedAt:created,CreatedBy:'original',FrozenAt:'',FrozenBy:'',OriginalWSSnapshotID:'KEEP'},
  {SessionID:'S2',Notes:'Old session',Status:'CLOSED',CreatedAt:created,CreatedBy:'original'},
  {SessionID:'S3',Notes:'Frozen legacy',Status:'FROZEN'});
 counts.length=journal.length=audit.length=0;sessionWrites=0;
}
const close=id=>ctx.apiInventoryAdminCloseSession({sessionId:id});
const reopen=id=>ctx.apiInventoryAdminReopenSession({sessionId:id});
setup();
admin=false;assert.throws(()=>close('S1'),/Administrator/);assert.throws(()=>reopen('S2'),/Administrator/);admin=true;
acquire=false;assert.throws(()=>close('S1'),/busy/);acquire=true;
assert.throws(()=>close('missing'),/not found/);
assert.throws(()=>reopen('S2'),/active session/);
assert.throws(()=>ctx.apiInventoryAdminCreateSession({name:'Other'}),/active session/i);
assert.equal(sessionWrites,0);
const intent=ctx.invPalletIntent_({parentSubmissionId:'PALLET-CLOSING-TEST',sessionId:'S1',locationId:'A1',productId:'FG1',pallets:2,casesPerPallet:5,partialCases:0,looseBottles:0},{email:'admin@example.invalid',team:'A'});
const record={ParentSubmissionID:intent.parentSubmissionId,SessionID:'S1',CreatedBy:intent.email,Status:'PREPARED',IntentJSON:JSON.stringify(intent)};
const childRows=intent.children.map(c=>({EntryID:c.entryId,ParentEntryID:intent.parentSubmissionId,SessionID:'S1',LocationID:intent.locationId,WSItemID:intent.productId,Team:'A',EnteredBy:intent.email,EntryMethod:'Manual',Notes:'',PalletMultiplier:1,UOM:c.uom,Quantity:c.quantity,Status:'ACTIVE'}));
journal.push(record);assert.throws(()=>close('S1'),/unresolved/);
counts.push(childRows[0]);assert.throws(()=>close('S1'),/unresolved/);
counts.push(childRows[1]);journal.push({...record});assert.throws(()=>close('S1'),/unresolved/);journal.pop();
journal.pop();assert.throws(()=>close('S1'),/unresolved/);journal.push(record);
assert.equal(sessionWrites,0);assert.equal(sessions[0].Status,'OPEN');
const countBefore=JSON.stringify(counts);
assert.equal(close('S1').ok,true);
assert.equal(sessions[0].Status,'CLOSED');assert.equal(sessions[0].CreatedAt,created);
assert.equal(sessions[0].FrozenBy,'admin@example.invalid');assert(sessions[0].FrozenAt instanceof Date);
assert.equal(sessions[0].OriginalWSSnapshotID,'KEEP');assert.equal(JSON.stringify(counts),countBefore);
assert.throws(()=>ctx.invSession_('S1'),/not open/);
assert.equal(close('S1').unchanged,true);assert.equal(sessionWrites,1);
assert.throws(()=>reopen('S3'),/Only a closed session/);
assert.equal(reopen('S1').ok,true);assert.equal(ctx.invSession_('S1').Status,'OPEN');
assert.equal(reopen('S1').unchanged,true);assert.equal(sessionWrites,2);
assert.equal(JSON.stringify(counts),countBefore);assert.equal(sessions[0].FrozenBy,'admin@example.invalid');
sessions[1].Status='OPEN';assert.throws(()=>close('S1'),/Multiple open sessions/);assert.equal(sessionWrites,2);
assert(releases>0);assert.equal(locked,false);
console.log('Admin close and reopen: access, lock, one active session, journal checks, and count preservation passed');
