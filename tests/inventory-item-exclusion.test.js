'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const excluded={WSItemID:80439,ItemName:'Case Label',Barcode:'80439',ClassOfMaterial:'Packaging',DefaultUOM:'Each',Active:true};
const sameName={...excluded,WSItemID:'CASE-LABEL-2',Barcode:'OTHER-CODE'};
const products=[excluded,sameName];
const location={LocationID:'L1',Warehouse:'Main',Bay:'Bay 1',Active:true};
const session={SessionID:'S1',Status:'OPEN',GroundedWSSnapshotID:'BASE',LatestWSSnapshotID:'LATEST'};
const rows=[
 ...['A','B'].map(Team=>({EntryID:'active-'+Team,SessionID:'S1',Team,LocationID:'L1',WSItemID:sameName.WSItemID,UOM:'Each',Quantity:7,EntryMethod:'Manual',Status:'ACTIVE'})),
 {EntryID:'old-excluded',SessionID:'S1',Team:'A',LocationID:'L1',WSItemID:80439,UOM:'Each',Quantity:999,EntryMethod:'Manual',Status:'ACTIVE'}
];
const balances=[
 ...['BASE','LATEST'].map(SnapshotID=>({SnapshotID,WSItemID:sameName.WSItemID,UOM:'Each',Quantity:7})),
 {SnapshotID:'BASE',WSItemID:80439,UOM:'Each',Quantity:1000},
 {SnapshotID:'LATEST',WSItemID:80439,UOM:'Each',Quantity:1200}
];
let hit=JSON.stringify({products}); // Simulate an older cache entry from before the exclusion deployed.
const cx=vm.createContext({
 INV_RAW_UOMS:['Each','Pounds','Gallons'],
 CacheService:{getScriptCache:()=>({get:()=>hit,put:(_key,v)=>{hit=v;}})},
 PropertiesService:{getScriptProperties:()=>({getProperty:()=>null})}
});
for(const path of ['Code.gs','InventoryEntryApi.gs','PhysicalCountImport.gs','LocationComparison.gs','Reconciliation.gs'])
 vm.runInContext(fs.readFileSync('src/'+path,'utf8'),cx,{filename:path});
Object.assign(cx,{
 invRequireCounts_:()=>({role:'counter',email:'counter@example.test'}),
 invCountSelection_:r=>r.team,
 invUser_:()=>({email:'counter@example.test'}),
 invSession_:()=>session,
 invSessionProductRows_:()=>products,
 invRows_:name=>({Locations:[location],InventorySessions:[session],WSSnapshots:[],WSRows:balances})[name],
 invWsSnapshotSession_:()=>({row:session}),
 invSplitBalanceLinks_:()=>({grounded:{SnapshotID:'BASE'},latest:{SnapshotID:'LATEST',Version:2}}),
 invWsVersionMeta_:()=>({rows:2}),invWsVersionPublic_:()=>({}),invNormalizeRawQuantity_:(_,n)=>n,
 invLocationEntryView_:()=>({rows:[],state:{lines:new Map(rows.map(row=>[row.EntryID,{row,quantity:row.Quantity,status:row.Status}]))}})
});
const before=JSON.stringify([products,rows,balances]);
const picker=()=>Array.from(cx.apiInventoryEntryBootstrap().products,x=>x.id);
assert.deepEqual(picker(),[sameName.WSItemID],'A stale cache must not reintroduce Case Label');
hit=null;
assert.deepEqual(picker(),[sameName.WSItemID],'A different item with the same name must still be counted');
const request={sessionId:'S1',team:'A',mode:'COUNT',locationId:'L1',entryId:'request-1234567',productId:'80439',quantity:1,pallets:1,looseBottles:0,uom:'Each'};
assert.throws(()=>cx.apiInventoryEntrySubmit(request),/Invalid product/);
assert.throws(()=>cx.invSaveCount_(request),/80439.*excluded/);
const csv=[
 ['Team','Location','WSItemID','Qty','UOM'],
 ['A','L1',sameName.WSItemID,'7','Each'],
 ['B','L1',sameName.WSItemID,'7','Each'],
 ['B','L1','80439','3','Each']
];
const staged=cx.invCountCsvPlan_(csv,[location],products);
assert.equal(staged.issues.length,1,'Do not silently drop user-supplied CSV data');
assert.match(staged.issues[0].message,/80439.*excluded/);
const report=cx.invReconciliationPreview_('S1',true);
assert.equal(report.invalid.length,0);
assert.equal(report.locationReadiness.green,1,'Historical excluded counts do not create differences');
assert.deepEqual(Array.from(report.items,x=>[x.id,x.physical,x.originalWS,x.officialWS]),[[sameName.WSItemID,7,7,7]]);
assert.equal(JSON.stringify([products,rows,balances]),before,'Catalog, snapshots and historical entries remain unchanged');
console.log('PASS: exact Case Label ID excluded from new counts and comparisons, with source history preserved');
