'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const inventoryHeaders=['SessionID','InventoryDate','Status','CreatedAt','CreatedBy','FrozenAt','FrozenBy','OriginalWSSnapshotID','UpdatedWSSnapshotID','Notes'];
const snapshotHeaders=['SnapshotID','SessionID','SnapshotType','UploadedAt','UploadedBy','SourceTimestamp','Version','Status','Notes'];
const balanceHeaders=['SnapshotID','WSItemID','Warehouse','UOM','Quantity','ItemName','ClassOfMaterial'];
const sessions=[inventoryHeaders,['S1','2026-12-03','OPEN','','','','','','','December 2026'],
 ['S2','2026-12-03','CLOSED','','','','','','','Older']];
const grid={InventorySessions:sessions,WSSnapshots:[snapshotHeaders],WSRows:[balanceHeaders],
 Locations:[['LocationID','Warehouse','Bay','Active'],['L1','Berlin','1',true],['L2','Berlin','2',true],['L3','Berlin','3',true]]};
const products=[
 {WSItemID:'001',ItemName:'Cap',ClassOfMaterial:'Packaging',DefaultUOM:'Each',Active:true},
 {WSItemID:'002',ItemName:'Box',ClassOfMaterial:'Packaging',DefaultUOM:'Each',Active:true},
 {WSItemID:'003',ItemName:'Bottle',ClassOfMaterial:'Finished Good',DefaultUOM:'Case',UnitsPerCase:12,Active:true}
];
const physical=['A','B'].map(Team=>({SessionID:'S1',Team,WSItemID:'001',UOM:'Each',Quantity:12,EntryMethod:'Manual',Status:'ACTIVE',LocationID:'L1'}));
let authorized=true,locked=false,id=0,failWrite=false,failPromote=false,misread=false;
const draftStore=new Map();
const reviewDb={
 getSheetByName:name=>grid[name]?mocks.invSheet_(name):null,
 insertSheet:name=>{assert(locked);assert(!grid[name]);grid[name]=[];return mocks.invSheet_(name);}
};
const mocks={
 INV_DB_ID:'test-db',
 PropertiesService:{getScriptProperties:()=>({getProperty:k=>draftStore.get(k)??null,setProperty:(k,v)=>{assert(locked);draftStore.set(k,v);},deleteProperty:k=>draftStore.delete(k)})},
 invCatalogForSession_:()=>products,invSessionProductRows_:()=>products,
 INV_HEADERS:{InventorySessions:inventoryHeaders,WSSnapshots:snapshotHeaders,WSRows:balanceHeaders},
 invProductIndexSha256_:v=>crypto.createHash('sha256').update(v).digest('hex'),
 invRequireAdmin_:()=>{if(!authorized)throw Error('Administrator required');return {email:'admin@example.com'};},
 invRows_:name=>{
  if(name==='ProductIndex')return products;
  if(name==='CountEntryAudit')return [];
  if(name==='CountEntries')return physical.map((r,i)=>({EntryID:'count-'+i,LocationID:'L1',...r}));
  return grid[name].slice(1).map(r=>Object.fromEntries(grid[name][0].map((key,i)=>[key,r[i]??''])));
 },
 invCountingWarehouseIds_:()=>new Set(['1610']),
 Utilities:{getUuid:()=>String(++id),parseCsv:csv=>csv.trim().split(/\r?\n/).map(x=>x.split(','))},
 SpreadsheetApp:{openById:id=>{assert.equal(id,'test-db');return reviewDb;},flush:()=>assert(locked)},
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
vm.runInContext(fs.readFileSync('src/Code.gs','utf8').match(/function invInventoryItemExcluded_.*$/m)[0],ctx);
for(const file of ['Catalog.gs','WSSnapshots.gs','WSSnapshotVersions.gs','Reconciliation.gs','ErpReview.gs','LocationComparison.gs','InventoryEntryApi.gs'])
 vm.runInContext(fs.readFileSync('src/'+file,'utf8'),ctx);
vm.runInContext("invCountingWarehouseIds_=()=>new Set(['1610']);",ctx);
const preview=ctx.apiInventoryAdminPreviewSnapshotUpload,commit=ctx.apiInventoryAdminConfirmSnapshotUpload,history=ctx.apiInventoryAdminWSSnapshotHistory,check=ctx.apiInventoryAdminValidateOfficialSnapshot;
const initialCsv='WSItemID,Warehouse,UOM,Quantity,ItemName,ClassOfMaterial\n001,1610,Each,10,Cap,Packaging\n002,1610,Each,3,Box,Packaging';
const input={sessionId:'S1',baselineId:'',cutoff:'2026-12-03T06:00:00-06:00',csv:initialCsv};
const approved=(request,review,extra={})=>({...request,replacementWord:request.baselineId?'REPLACE':undefined,confirm:'CONFIRM_WS_SNAPSHOT_UPLOAD',fullCutoffFile:true,fingerprint:review.fingerprint,...extra});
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
sessions[1][2]='OPEN';
const comparison=ctx.apiInventoryAdminReconciliationPreview({sessionId:'S1'});
const cap=comparison.items.find(x=>x.id==='001'),fg=comparison.items.find(x=>x.id==='003');
assert.equal(comparison.snapshotId,applied.snapshotId);assert.equal(comparison.originalSnapshotId,applied.snapshotId);
assert.equal(cap.originalWS,11);assert.equal(cap.officialWS,11);assert.equal(cap.physical,12);assert.equal(cap.difference,1);
assert.equal(cap.originalDifference,1);assert.equal(fg.officialWS,0.5);
assert.equal(cap.materialClass,products.find(p=>p.WSItemID===cap.id).ClassOfMaterial);
assert.equal(fg.materialClass,'Finished Good');
assert.equal(cap.locationCounts[0].locationId,'L1');
assert.equal(cap.locationCounts[0].physical,12);
assert.equal(comparison.locationReadiness.neutral,2);
assert.equal(comparison.locationReadiness.green,1);
assert.equal(comparison.locationReadiness.allGreen,false);
assert.throws(()=>ctx.apiInventoryAdminReconciliationPreview({sessionId:'S2'}),/active session/);
sessions[1][2]='FROZEN';
const correction3={...correction,baselineId:applied.snapshotId,csv:correction.csv.replace(',11,',',12,')};
assert.equal(commit(approved(correction3,preview(correction3),{reason:'Verified final cap balance'})).version,3);
assert.equal(history(input).versions.length,3);
assert.equal(JSON.stringify(grid.WSSnapshots[1]),savedOriginal);
assert.equal(JSON.stringify(physical),savedPhysical);
assert(!locked);
console.log('PASS: snapshot intake, same-cutoff correction, preserved originals, failure isolation and reconciliation');

const productHeaders=['WSItemID','ItemName','ClassOfMaterial','Barcode','UnitsPerCase','DefaultUOM','Source','SourceUpdatedAt','Active'];
mocks.INV_HEADERS.ProductIndex=productHeaders;
grid.WSCatalogVersions=[['SnapshotID',...productHeaders]];
mocks.CacheService={getScriptCache:()=>({remove:()=>{}})};
const oldSheet=mocks.invSheet_;
mocks.invSheet_=name=>{
 const s=oldSheet(name),getRange=s.getRange;
 s.getRange=(...args)=>{
  const r=getRange(...args);
  if(name==='WSSnapshots')r.setValue=value=>{assert(locked);grid[name][args[0]-1][args[1]-1]=value;};
  return r;
 };
 return s;
};
const latest=[
 [{Id:'lotA',RawMaterialId:'001',MaterialName:'Cap new',ClassOfMaterial:'Packaging',UnitOfMeasure:'Each',WarehouseId:'1610',Units:7,Timestamp:46359.17},
  {Id:'lotB',RawMaterialId:'001',MaterialName:'Cap new',ClassOfMaterial:'Packaging',UnitOfMeasure:'Each',WarehouseId:'1610',Units:4,Timestamp:46359.17}],
 [{Commands:'F1','Master Id':'003','Master Name':'Bottle','Warehouse/Location':'WH: Berlin','Lot No. (YYMMDD)':'123',
  CS:4,BTL:6,Timestamp:46359.1701}],
 [{ProductID:'1',WSFinishedGoodsID:'003',BrandID:'B',SubtypeID:'ST',UnitsPerCase:12}],
 [{ProductID:'1',ReleaseType:'Bottled'}],
 [{BrandReleaseTypeID:'ST',BrandID:'B',ReleaseTypeName:'Bottled',UnitsPerCase:12}],
 [{WarehouseID:'1610',WarehouseName:'Berlin',Counts:true,Internal:true,Active:true}],
 [{WarehouseID:'FG-Berlin',WarehouseName:'WH: Berlin',ApprovedForPlanning:true,Active:true}]
];
ctx.latest=latest;
for(const file of ['ProductIndexPreview.gs','WSConnectedSnapshot.gs'])vm.runInContext(fs.readFileSync('src/'+file,'utf8'),ctx);
vm.runInContext(`
 invActiveCatalogSession_=function(input){const {row}=invWsSnapshotSession_(input?.sessionId);if(row.Status!=='OPEN')throw Error('Not open');return row.SessionID;};
 invFreshConnectedWsPlan_=()=>invConnectedWsPlan_(...latest);
 invSessionProductRows_=(session,versions)=>invCatalogForSession_(session,versions);
`,ctx);
// ERP scope: both ordinary and Tax-Paid FG require an active count warehouse;
// raw materials also require Internal.
{
 const [raw,fg,products,releases,subtypes,[berlin],fgBase]=latest;
 const [rawRef]=raw,[fgRef]=fg;
 const warehouseFlags=[berlin,
  {WarehouseID:'2',WarehouseName:'External',Counts:'TRUE',Internal:'FALSE',Active:'TRUE'},
  {WarehouseID:'3',WarehouseName:'No count',Counts:false,Internal:true,Active:true},
  {WarehouseID:'4',WarehouseName:'Inactive',Counts:true,Internal:true,Active:false}];
 const rawRows=[...raw,...['2','3','4'].map((WarehouseId,i)=>({...rawRef,Id:'new-'+i,WarehouseId,Units:90}))];
 const fgRows=[...fg,
  ...['WH: External','WH: No count','WH: Inactive','Tax-Paid WH: No count','Tax-Paid WH: External',
   'Tax-Paid WH: Unmapped','Tax-Paid WH: Inactive','Bailment: Tax Paid Stock'].map((warehouse,i)=>({
    ...fgRef,Commands:'fg-'+i,'Warehouse/Location':warehouse,CS:i+7,BTL:0}))];
 const fgFlags=[...fgBase,
  ...[['WH: External',true,true],['WH: No count',false,true],['WH: Inactive',true,false],
   ['Tax-Paid WH: No count',true,true],['Tax-Paid WH: External',false,true],
   ['Tax-Paid WH: Inactive',true,false],['Bailment: Tax Paid Stock',false,true]]
    .map(([WarehouseName,ApprovedForPlanning,Active],i)=>({WarehouseID:'FG-'+i,WarehouseName,ApprovedForPlanning,Active}))];
 const plan=ctx.invConnectedWsPlan_(rawRows,fgRows,products,releases,subtypes,warehouseFlags,fgFlags);
 assert.equal(plan.issues.length,0,JSON.stringify(plan.issues));
 assert.equal(plan.warnings.length,1);
 assert.match(plan.warnings[0],/Tax-Paid WH: Unmapped/);
 assert.equal(plan.excluded.rawWarehouse,3);
 assert.equal(plan.excluded.finishedWarehouse,6);
 assert.deepEqual(Array.from(plan.balances.filter(r=>r[2]==='Case'),r=>[r[1],r[3]]),
  [['FG-Berlin',4],['FG-0',7],['FG-3',10]]);
 const invalidTax=ctx.invConnectedWsPlan_(raw,[...fg,{...fgRef,'Warehouse/Location':'Tax-Paid WH:'}],products,releases,subtypes,warehouseFlags,fgFlags);
 assert.match(invalidTax.issues.at(-1).reason,/Missing WS finished-good warehouse/);
 const duplicate=ctx.invConnectedWsPlan_(raw,fg,products,releases,subtypes,warehouseFlags,
  [...fgFlags,{WarehouseID:'UNIQUE',WarehouseName:'  TAX-PAID WH:   no count ',ApprovedForPlanning:false,Active:true}]);
 assert.match(duplicate.issues[0].reason,/Duplicate.*finished-goods warehouse/);
}
const nativeValidate=ctx.apiInventoryAdminValidateConnectedSnapshot,nativeImport=ctx.apiInventoryAdminImportConnectedSnapshot;
sessions[1][2]='OPEN';
assert.throws(()=>nativeImport({sessionId:'S1'}),/Validate/);
const base=JSON.stringify(grid.WSRows);
const ready=nativeValidate({sessionId:'S1'});
assert(ready.ready,JSON.stringify(ready.issues));assert.equal(ready.counts.products,2);assert.equal(ready.balances,3);
assert.equal(JSON.stringify(grid.WSRows),base);
latest[0].push({...latest[0][0]});assert(!nativeValidate({sessionId:'S1'}).ready);latest[0].pop();
const payload={...ready,confirm:'IMPORT_CONNECTED_WS_SNAPSHOT',replacementWord:'REPLACE'};
latest[0][0].Units=9;assert.throws(()=>nativeImport(payload),/changed or has issues/);latest[0][0].Units=7;
failWrite=true;assert.throws(()=>nativeImport(payload),/interrupted/);failWrite=false;
assert.equal(sessions[1][8],ready.baselineId);
const direct=nativeImport(payload);
assert.equal(direct.version,4);assert.equal(sessions[1][8],direct.snapshotId);
assert.equal(grid.WSSnapshots.find(r=>r[0]===ready.baselineId)[7],'SUPERSEDED');
assert.equal(history({sessionId:'S1'}).versions[0].id,direct.snapshotId);
const vrows=ctx.invCatalogForSession_(mocks.invRows_('InventorySessions')[0]);
assert.equal(vrows.find(x=>x.WSItemID==='001').ItemName,'Cap new');
assert.equal(products[0].ItemName,'Cap');
const reconciled=ctx.apiInventoryAdminReconciliationPreview({sessionId:'S1'});
assert.equal(reconciled.items.find(x=>x.id==='001').officialWS,11);
assert.equal(reconciled.items.find(x=>x.id==='001').physical,12);
assert.equal(reconciled.items.find(x=>x.id==='003').officialWS,4.5);
assert.deepEqual({...reconciled.items.find(x=>x.id==='003').baselineUnits},{cases:4,bottles:6});
const fgEntry=(Team,LocationID,UOM,Quantity)=>({SessionID:'S1',Team,LocationID,WSItemID:'003',UOM,Quantity,EntryMethod:'Manual',Status:'ACTIVE'});
physical.push(fgEntry('A','L1','Case',2),fgEntry('B','L1','Case',1),fgEntry('B','L1','Bottle',12),
 fgEntry('A','L2','Bottle',6),fgEntry('B','L2','Bottle',6));
const fgDetail=ctx.apiInventoryAdminReconciliationPreview({sessionId:'S1'}).items.find(x=>x.id==='003');
assert.equal(fgDetail.physical,2.5);
assert.deepEqual(Array.from(fgDetail.locationCounts,r=>[r.locationId,r.physical,r.unitsA.cases,r.unitsA.bottles,r.unitsB.cases,r.unitsB.bottles]),
 [['L1',2,2,0,1,12],['L2',0.5,0,6,0,6]]);
assert(!Object.hasOwn(fgDetail.locationCounts[0],'baselineUnits'),'WS counts belong to the item, never the location');
physical.splice(-5);

assert.equal(JSON.stringify(physical),savedPhysical);
assert.throws(()=>nativeImport(payload),/active snapshot changed/);
console.log('PASS: connected source-only validation, versioned catalog, safe promotion, and ERP baseline');

// Split setup: no open session until both independent prerequisites are saved.
mocks.INV_HEADERS.InventorySessions=[...inventoryHeaders];
ctx.INV_SPLIT_SESSION_HEADERS=['CatalogSnapshotID','GroundedWSSnapshotID','LatestWSSnapshotID'];
ctx.invCatalogPointer_=r=>String(r?.CatalogSnapshotID||r?.UpdatedWSSnapshotID||r?.OriginalWSSnapshotID||'');

ctx.Session={getScriptTimeZone:()=> 'America/Chicago'};
ctx.Utilities.formatDate=()=> '2026-12-03';
const currentSheet=ctx.invSheet_;
ctx.invSheet_=name=>{
 const s=currentSheet(name),get=s.getRange;s.getMaxColumns=()=>26;
 s.getRange=(...args)=>{const a=get(...args);a.getFormulas=()=>a.getValues().map(row=>row.map(()=>''));return a;};return s;
};
for(const file of ['ProductIndexImportGuard.gs','ProductIndexStageFingerprint.gs','InventorySessionSetup.gs'])
 vm.runInContext(fs.readFileSync('src/'+file,'utf8'),ctx);
ctx.INV_PRODUCT_PREVIEW_RAW_ID='TEST-RAW';
ctx.INV_PRODUCT_PREVIEW_FG_ID='TEST-FG';
vm.runInContext(`
 invFreshConnectedWsPlan_=fixed=>invConnectedWsPlan_(...latest,fixed);
 invReadConnectedSpirits_=()=>latest.slice(2,5);
 invConnectedWsSource_=id=>id===INV_PRODUCT_PREVIEW_RAW_ID?latest[0]:latest[1];
`,ctx);
sessions[1][2]='CLOSED';
const splitStatus=ctx.apiInventoryAdminSessionSetupStatus,splitValidate=ctx.apiInventoryAdminValidateSessionUpload,splitImport=ctx.apiInventoryAdminImportSessionUpload;
const load=(mode,s=splitStatus())=>({mode,sessionId:s.sessionId,draftId:s.draftId});
const write=(request,r=splitValidate(request),replacementWord)=>splitImport({...request,review:r.review,confirm:'IMPORT_SESSION_UPLOAD',replacementWord});
assert.equal(splitStatus().sessionId,'');
assert.throws(()=>ctx.invCreatePreparedSession_({name:'December'}),/before creating/);
assert.throws(()=>splitValidate(load('GROUNDED')),/Import Product Index/);
const catRequest=load('CATALOG'),catReview=splitValidate(catRequest);
assert(catReview.rawAt&&catReview.fgAt&&catReview.rawAt!==catReview.fgAt);
const fgBefore=latest[1][0].Timestamp;
latest[1][0].Timestamp+=0.0001;
assert.throws(()=>write(catRequest,catReview),/Sources or session setup changed/);
latest[1][0].Timestamp=fgBefore;
const pc=write(catRequest,catReview);
assert(splitStatus().catalog);assert.equal(splitStatus().catalog.id,pc.snapshotId);
assert.equal(splitStatus().catalog.rawAt,catReview.rawAt);
assert.equal(splitStatus().catalog.fgAt,catReview.fgAt);
assert.equal(splitStatus().catalog.uploadedAt,pc.uploadedAt);
assert.notEqual(splitStatus().catalog.uploadedAt,splitStatus().catalog.fgAt);
assert.equal(splitStatus().sessionId,'');assert.throws(()=>ctx.invCreatePreparedSession_({name:'December',draftId:splitStatus().draftId}),/before creating/);
latest[0][0].Units=2;latest[0][1].Units=3;
const g1=write(load('GROUNDED'));
assert.equal(splitStatus().grounded.id,g1.snapshotId);assert.equal(splitStatus().latest.id,g1.snapshotId);
assert.equal(splitStatus().grounded.rawAt,catReview.rawAt);
assert.equal(splitStatus().latest.fgAt,catReview.fgAt);
assert.equal(splitStatus().grounded.uploadedAt,g1.uploadedAt);
assert.throws(()=>splitValidate(load('LATEST')),/active session/);
const newSession=ctx.invCreatePreparedSession_({name:'December',draftId:splitStatus().draftId});
assert.equal(splitStatus().sessionId,newSession.id);
assert.equal(splitStatus().catalog.id,pc.snapshotId);
assert.equal(splitStatus().grounded.id,g1.snapshotId);
const splitEntry=(Team,LocationID,Quantity)=>({SessionID:newSession.id,Team,LocationID,WSItemID:'001',UOM:'Each',Quantity,EntryMethod:'Manual',Status:'ACTIVE'});
physical.push(splitEntry('A','L1',1),splitEntry('B','L1',1),splitEntry('A','L2',1),splitEntry('B','L2',1));
const previewReport=()=>ctx.apiInventoryAdminReconciliationPreview({sessionId:newSession.id});
const report=()=>previewReport().items.find(r=>r.id==='001');
assert.deepEqual(Array.from(report().locationCounts,r=>[r.locationId,r.physical]),[['L1',1],['L2',1]]);
physical.push(splitEntry('B','L1',2),splitEntry('A','L2',2),splitEntry('A','L3',1));
const conflict=previewReport();
assert.equal(conflict.locationReadiness.red,2);
assert.equal(conflict.locationReadiness.yellow,1);
assert.deepEqual(Array.from(conflict.items.find(r=>r.id==='001').locationCounts,r=>[r.locationId,r.teamA,r.teamB,r.physical]),
 [['L1',1,3,null],['L2',3,1,null],['L3',1,null,null]]);
physical.splice(-3);
assert.deepEqual([report().physical,report().originalWS,report().originalDifference,report().officialWS,report().difference],[2,5,-3,5,-3]);
assert.equal(report().review.status,'');assert.equal(grid.ERPComparisonReview,undefined,'Reading does not create the review sheet');
const reviewIn={sessionId:newSession.id,baselineId:g1.snapshotId,itemId:'001',field:'status',value:'Explained',revision:''};
const saveReview=ctx.apiInventoryAdminSaveErpReview;
authorized=false;assert.throws(()=>saveReview(reviewIn),/Administrator/);authorized=true;
assert.throws(()=>saveReview({...reviewIn,value:'Resolved'}),/Choose Match/);
assert.throws(()=>saveReview({...reviewIn,itemId:'missing'}),/session catalog/);
assert.throws(()=>saveReview({...reviewIn,field:'note',value:'x'.repeat(1001)}),/1,000/);
assert.equal(grid.ERPComparisonReview,undefined);
const savedReview=saveReview(reviewIn);
const storedNote='=literal note, not a formula';
const annotated=saveReview({...reviewIn,field:'note',value:storedNote,revision:savedReview.revision});
assert.equal(annotated.status,'Explained');
assert.equal(report().review.note,storedNote);
assert.equal(report().review.revision,annotated.revision);
assert.equal(grid.ERPComparisonReview.length,2,'Editing updates the same item record');
assert.equal(grid.ERPComparisonReview[1][4],'admin@example.com');
assert.match(grid.ERPComparisonReview[1][1],/^\{/);
assert.throws(()=>saveReview({...reviewIn,revision:savedReview.revision}),/changed elsewhere/);
latest[0][0].Units=2;latest[0][1].Units=0;
const staged=load('LATEST'),followup=splitValidate(staged);
failWrite=true;assert.throws(()=>write(staged,followup),/interrupted/);failWrite=false;
assert.equal(splitStatus().latest.id,g1.snapshotId);
const l1=write(staged,followup);
assert.equal(splitStatus().grounded.id,g1.snapshotId);assert.equal(splitStatus().latest.id,l1.snapshotId);
assert.deepEqual([report().physical,report().originalWS,report().originalDifference,report().officialWS,report().difference],[2,5,-3,2,0]);
assert.equal(report().review.status,'Explained','Latest-only replacement preserves the baseline review');
latest[0][1].Units=1;
const l2=write(load('LATEST'));
assert.equal(report().difference,-1);assert.equal(splitStatus().latest.id,l2.snapshotId);
latest[0][1].Units=4;
const replaceRequest=load('GROUNDED'),replaceReview=splitValidate(replaceRequest);
const rowsBeforeBlocked=JSON.stringify([grid.WSSnapshots,grid.WSRows]);
assert.throws(()=>write(replaceRequest,replaceReview),/Type REPLACE/);
assert.throws(()=>write(replaceRequest,replaceReview,'replace'),/Type REPLACE/);
assert.equal(JSON.stringify([grid.WSSnapshots,grid.WSRows]),rowsBeforeBlocked);
assert.equal(splitStatus().grounded.id,g1.snapshotId);assert.equal(splitStatus().latest.id,l2.snapshotId);
const g2=write(replaceRequest,replaceReview,'REPLACE');
assert.equal(splitStatus().grounded.id,g2.snapshotId);assert.equal(splitStatus().latest.id,g2.snapshotId);
assert.deepEqual([report().physical,report().originalWS,report().originalDifference,report().officialWS,report().difference],[2,6,-4,6,-4]);
assert.equal(report().review.status,'','A replacement baseline begins without the old review');
assert.equal(grid.ERPComparisonReview.length,2,'Old baseline annotations are retained');
assert.throws(()=>saveReview({...reviewIn,revision:annotated.revision}),/baseline changed/);
const unexplained=saveReview({...reviewIn,baselineId:g2.snapshotId,value:'Unexplained'});
assert.equal(report().review.status,unexplained.status);
assert.equal(grid.ERPComparisonReview.length,3);

assert.equal(history({sessionId:newSession.id}).versions.length,4);
assert.equal(draftStore.size,0);
assert(!locked);
console.log('PASS: draft prerequisites, independent WS pointers, retained histories, and two discrepancies');

// Enabling the exception for a single session leaves source balances and count history untouched.
const otsSession=newSession.id;
const oldLookup=ctx.invSessionProductRows_;
ctx.invSessionProductRows_=(...args)=>oldLookup(...args).map(p=>String(p.WSItemID)==='003'?{...p,ItemName:'OTS - Fixture FG'}:p);
physical.push({SessionID:otsSession,Team:'A',WSItemID:'003',UOM:'Case',Quantity:1,EntryMethod:'Manual',Status:'ACTIVE',LocationID:'L1'});
const sourceBefore=JSON.stringify([grid.WSRows,physical]);
const setOts=ctx.apiInventoryAdminSetOtsExclusion;
const otsReq={sessionId:otsSession,enabled:true,expected:false};
const otsItem=()=>ctx.apiInventoryAdminReconciliationPreview({sessionId:otsSession}).items.find(x=>x.id==='003');
assert.equal(splitStatus().otsExcluded,false);
assert.equal(otsItem().excludedFromCount,undefined);
assert.equal(otsItem().teamA,1);
authorized=false;assert.throws(()=>setOts(otsReq),/Administrator/);authorized=true;
assert.throws(()=>setOts({...otsReq,sessionId:'S2'}),/no longer active/);
assert.equal(setOts(otsReq).otsExcluded,true);
assert.equal(setOts(otsReq).otsExcluded,true,'Duplicate save is harmless');
assert.equal(splitStatus().otsExcluded,true);
assert.equal(ctx.invSessionOtsExcluded_('S2'),false);
assert.equal(ctx.invOtsItemName_('Boots packaging'),false);
assert.equal(ctx.invOtsItemName_('SCG packaging'),false);
const skipped=otsItem();
assert.deepEqual([skipped.excludedFromCount,skipped.physical,skipped.teamA,skipped.teamB,skipped.teamsMatch,skipped.originalDifference,
 skipped.difference,skipped.originalWS,skipped.officialWS],[true,null,null,null,false,null,null,4.5,4.5]);
assert.throws(()=>saveReview({...reviewIn,baselineId:g2.snapshotId,itemId:'003'}),/OTS is excluded/);
assert.equal(setOts({...otsReq,enabled:false,expected:true}).otsExcluded,false);
assert.equal(otsItem().teamA,1);
assert.equal(JSON.stringify([grid.WSRows,physical]),sourceBefore);
assert(!locked);
console.log('PASS: session-scoped OTS options, blank physical count, intact WS balances, and preserved count history');
