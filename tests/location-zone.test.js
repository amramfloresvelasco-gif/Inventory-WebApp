'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const products=[
 {WSItemID:'P1',ItemName:'A matched',ClassOfMaterial:'Finished Good',UnitsPerCase:12,Active:true},
 {WSItemID:'P2',ItemName:'Z mismatch',ClassOfMaterial:'Packaging',DefaultUOM:'Each',Active:true}
];
const locations=['Diff','Open','Empty','Skipped','Review','Match'].map(LocationID=>({LocationID,Warehouse:'W',Bay:'B',Active:true}));
const line=(EntryID,LocationID,Team,WSItemID,UOM,Quantity,extra={})=>({
 EntryID,SessionID:'S',LocationID,Team,WSItemID,UOM,Quantity,EntryMethod:'Manual',
 EnteredBy:Team.toLowerCase()+'@example.test',EnteredAt:'2026-12-03T16:00:00.000Z',
 Status:'ACTIVE',...extra
});
const raw=[
 line('1','Diff','A','P1','Case',2),line('2','Diff','B','P1','Bottle',24),
 line('3','Diff','A','P2','Each',7),line('4','Diff','B','P2','Each',5),
 line('5','Open','A','P2','Each',2),
 line('6','Empty','A','P2','Each',2),line('7','Empty','B','','',0,{EntryMethod:'EMPTY'}),
 line('8','Skipped','A','P2','Each',2),line('9','Skipped','B','','',0,{EntryMethod:'NO_COUNT'}),
 line('10','Review','A','P1','Case',100,{ParentEntryID:'unverified'}),line('11','Review','B','P1','Case',1),
 line('12','Match','A','P2','Each',1),line('13','Match','B','P2','Each',1)
];
const audit=[];
const mock={
 INV_RAW_UOMS:['Each'],invRequireAdmin_:()=>({email:'admin@example.test'}),invSession_:()=>({}),
 invSessionProductRows_:()=>products,invPalletJournalRows_:()=>[],
 invRows_:name=>({Locations:locations,CountEntries:raw,CountEntryAudit:audit})[name],
 LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{}})}
};
const ctx=vm.createContext(mock);
vm.runInContext(fs.readFileSync('src/Code.gs','utf8').match(/function invInventoryItemExcluded_.*$/m)[0],ctx);
for(const file of ['InventoryEntryApi.gs','LocationComparison.gs'])vm.runInContext(fs.readFileSync('src/'+file,'utf8'),ctx);
const get=input=>JSON.parse(JSON.stringify(ctx.apiInventoryAdminLocationEntries({sessionId:'S',...input})));
const diff=get({warehouse:'W',bay:'B',locationId:'Diff',status:'green'});
assert.equal(diff.reconciliation.location.color,'red');
assert.equal(diff.rows.length,4);
assert.deepEqual(diff.reconciliation.items.map(x=>x.id),['P2','P1']);
assert.equal(diff.reconciliation.items[0].difference,2);
assert.deepEqual(diff.reconciliation.items[1].linesB[0],{entryId:'2',revision:0,qty:24,unit:'Bottle',
 user:'b@example.test',stamp:Date.parse('2026-12-03T16:00:00.000Z'),kind:'Count',canEdit:true,canVoid:true});
assert.equal(diff.reconciliation.items[1].totalB,2);
assert.equal(get({locationId:'Diff',bay:'other'}).reconciliation,null);
assert.deepEqual(get({status:'green'}).rows.map(r=>r.location),['Match','Match']);
assert.throws(()=>get({status:'orange'}),/Invalid/);
const item=id=>get({locationId:id}).reconciliation.items[0];
assert.equal(item('Open').status,'waiting');
assert.equal(item('Open').totalB,null);
assert.equal(item('Empty').status,'mismatch');
assert.equal(item('Empty').totalB,0);
assert.equal(item('Skipped').status,'waiting');
assert.equal(item('Skipped').totalB,null);
assert.equal(item('Review').status,'review');
assert.equal(item('Review').totalA,null);
assert.equal(item('Review').linesA.length,0);
assert.equal(get({locationId:'Review'}).rows.find(r=>r.entryId==='10').needsReview,true);
assert.equal(ctx.apiInventoryAdminLocationComparison({sessionId:'S'}).locations.find(r=>r.locationId==='Review').color,'red');
audit.push({AuditID:'AUDIT-3',EntryID:'3',SessionID:'S',Action:'ADMIN_EDIT_QTY',
 OldValue:JSON.stringify({revision:0,quantity:7,status:'ACTIVE'}),
 NewValue:JSON.stringify({revision:1,quantity:5,status:'ACTIVE',op:'OP3',size:1,target:'3',authority:'ADMIN',originalOwner:'a@example.test',locationId:'Diff'}),
 Reason:'Recount',ChangedBy:'admin@example.test',ChangedAt:new Date('2026-12-03T16:01:00.000Z')});
const edited=get({locationId:'Diff',status:'red'});
assert.equal(edited.reconciliation.location.color,'green');
assert.equal(edited.reconciliation.items[1].linesA[0].revision,1);
assert.equal(edited.reconciliation.items[1].linesA[0].qty,5);
assert.equal(get({status:'red'}).rows.some(r=>r.location==='Diff'),false);
audit.push({AuditID:'AUDIT-VOID-3',EntryID:'3',SessionID:'S',Action:'ADMIN_VOID_LINE',
 OldValue:JSON.stringify({revision:1,quantity:5,status:'ACTIVE'}),
 NewValue:JSON.stringify({revision:2,quantity:5,status:'VOIDED',op:'VOID3',size:1,target:'3',authority:'ADMIN',originalOwner:'a@example.test',locationId:'Diff'}),
 Reason:'Duplicate count',ChangedBy:'admin@example.test',ChangedAt:new Date('2026-12-03T16:02:00.000Z')});
const voided=get({locationId:'Diff'});
assert.equal(voided.reconciliation.items[0].status,'mismatch');
assert.equal(voided.reconciliation.items[0].totalA,0);
assert.equal(voided.reconciliation.items[0].linesA.length,0);
assert.equal(voided.rows.find(r=>r.entryId==='3').status,'VOIDED');
assert.equal(raw.find(r=>r.EntryID==='3').Quantity,7);
console.log('PASS: filtered discrepancies reconcile effective quantities, declarations and unverified lines without losing the selected location');
