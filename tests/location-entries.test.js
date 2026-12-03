'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const products=[{WSItemID:'P1',ItemName:'Cap',ClassOfMaterial:'Packaging'}];
const locations=[
 {LocationID:'L1',Warehouse:'Pulaski',Bay:'Bay 1',Active:true},
 {LocationID:'L2',Warehouse:'Lynnville',Bay:'Bay 1',Active:true},
 {LocationID:'L3',Warehouse:'Lynnville',Bay:'Bay 2',Active:true}
];
const row=(i,options={})=>({EntryID:'ENTRY-'+i,SessionID:'S1',Team:'A',LocationID:'L1',WSItemID:'P1',
 UOM:'Each',Quantity:2,ParentEntryID:'',EnteredBy:'a@example.com',EnteredAt:new Date(1764795600000+i*1000),
 EntryMethod:'Manual',Status:'ACTIVE',Notes:'',...options});
const counts=Array.from({length:77},(_,i)=>row(i));
counts.push(row(150,{Team:'B',LocationID:'L2',EnteredBy:'b@example.com'}),row(151,{Team:'B',LocationID:'L3',EnteredBy:'b@example.com',Status:'VOIDED'}),
 row(152,{SessionID:'OTHER'}),row(153,{Team:'B',LocationID:'L2',EnteredBy:'b@example.com',EntryMethod:'EMPTY',WSItemID:'',Quantity:0,UOM:''}),
 row(154,{Team:'B',LocationID:'L2',EnteredBy:'b@example.com',ParentEntryID:'unverified'}));
const audit=[{AuditID:'AUDIT-151',EntryID:'ENTRY-151',SessionID:'S1',Action:'VOID_LINE',
 OldValue:JSON.stringify({revision:0,quantity:2,status:'ACTIVE'}),
 NewValue:JSON.stringify({revision:1,quantity:2,status:'VOIDED',op:'OP151',size:1,target:'ENTRY-151'}),
 Reason:'Reason: duplicate line',ChangedBy:'b@example.com',ChangedAt:new Date(1764795800000)}];
let admin=true,locked=false,recordReads=0,hour='07',sessions=[{SessionID:'S1',Status:'OPEN'}];
const mocks={
 Utilities:{formatDate:(_,tz,pattern)=>{assert.equal(tz,'America/Chicago');assert.equal(pattern,'HH');return hour;}},
 invRequireAdmin_:()=>{if(!admin)throw Error('Administrator required');return {email:'a@example.com'};},
 invSession_:s=>{if(s!=='S1')throw Error('Session not open');return {SessionID:s};},
 invSessionProductRows_:()=>products,
 invPalletJournalRows_:()=>{assert(locked);return [];},
 invRows_:name=>{if(name==='CountEntries'||name==='CountEntryAudit')assert(locked);
  recordReads++;return {CountEntries:counts,CountEntryAudit:audit,Locations:locations,InventorySessions:sessions}[name];},
 LockService:{getScriptLock:()=>({tryLock:()=>{if(locked)return false;locked=true;return true;},releaseLock:()=>{assert(locked);locked=false;}})}
};
const ctx=vm.createContext(mocks);
for(const file of ['InventoryEntryApi.gs','LocationComparison.gs'])vm.runInContext(fs.readFileSync('src/'+file,'utf8'),ctx);
const list=ctx.apiInventoryAdminLocationEntries,query={sessionId:'S1',warehouse:'',bay:'',after:''};
admin=false;assert.throws(()=>list(query),/Administrator/);assert.equal(recordReads,0);admin=true;
assert.throws(()=>list({...query,sessionId:'OTHER'}),/Session not open/);
assert.throws(()=>list({...query,bay:4}),/Invalid/);
locked=true;assert.throws(()=>list(query),/saving/);locked=false;
const first=list(query);assert.equal(first.rows.length,75);assert.equal(first.total,81);
assert.equal(first.rows[0].entryId,'ENTRY-154');assert.equal(first.rows[0].needsReview,true);assert.equal(first.rows[0].other,null);
const second=list({...query,after:first.next});
assert.equal(second.rows.length,6);assert.equal(second.next,null);
assert.equal(new Set([...first.rows,...second.rows].map(x=>x.entryId)).size,81);
const lynn=list({...query,warehouse:'Lynnville',bay:'Bay 1'});
assert.equal(lynn.rows.length,3);assert(lynn.rows.every(r=>r.location==='L2'&&r.team==='B'&&r.user==='b@example.com'));
const match=lynn.rows.find(r=>r.entryId==='ENTRY-150');
assert.equal(match.stamp,counts.find(r=>r.EntryID==='ENTRY-150').EnteredAt.getTime());
assert(!Object.hasOwn(match,'canEdit'));
const archived=list({...query,warehouse:'Lynnville',bay:'Bay 2'});
assert.equal(archived.rows[0].status,'VOIDED');
assert.throws(()=>list({...query,after:'does-not-exist'}),/Refresh/);
assert.equal(locked,false);
const through=second.rows.at(-1).entryId;
counts.push(row(155,{Team:'B',LocationID:'L1'}));
const readsBefore=recordReads;
const live=list({...query,includeMap:true,through});
assert.equal(recordReads-readsBefore,4,'Map and entries use one set of sheet reads');
assert.equal(live.map.locations.find(x=>x.locationId==='L1').color,'red');
assert.equal(live.rows[0].entryId,'ENTRY-155');
assert.equal(live.rows.at(-1).entryId,through,'Preserves all previously loaded pages');
assert.equal(live.rows.length,82);
assert.throws(()=>list({...query,includeMap:true,through,after:first.next}),/Invalid/);
assert.equal(list({...query,includeMap:true,through:'missing'}).rows.length,75);
hour='19';
const beforeClosed=recordReads;
assert.equal(list({...query,includeMap:true}).polling,'outside-hours');
assert.equal(recordReads,beforeClosed,'After-hours polls read no inventory sheets');
assert.equal(list(query).rows.length,75,'Manual reads are not blocked by the schedule');
hour='18';sessions=[{SessionID:'S1',Status:'CLOSED'}];
const beforeInactive=recordReads;
assert.equal(list({...query,includeMap:true}).polling,'inactive');
assert.equal(recordReads-beforeInactive,1,'Inactive polling only checks session state, not counts');
sessions=[{SessionID:'S2',Status:'OPEN'}];
assert.equal(list({...query,includeMap:true}).polling,'inactive','Do not poll a replaced session');
console.log('PASS: supervisor-only entries include both teams, timestamps, filters and safe pagination');
