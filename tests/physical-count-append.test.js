const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const header='EntryID SessionID Team LocationID WSItemID UOM Quantity ParentEntryID PalletMultiplier EnteredBy EnteredAt EntryMethod Notes Status'.split(' ');
const columns=['Team','Location','Item ID','Quantity','UOM','Notes'];
let checks=0;
function test(name,run){run();checks++;console.log('PASS: '+name);}
const fromCells=a=>Object.fromEntries(header.map((h,i)=>[h,a[i]]));
const json=x=>JSON.parse(JSON.stringify(x));
function newEnv(){
 const x={admin:true,active:'S1',busy:false,locked:false,writes:0,invalidRead:false,
  locations:[{LocationID:'PRA-C5-L4',Active:true},{LocationID:'TEMPORARY LOCATION 1',Active:true},{LocationID:'Temporary Location',Active:false}],
  products:[{WSItemID:'001',ClassOfMaterial:'Finished Good',UnitsPerCase:6,Active:true},{WSItemID:'002',ClassOfMaterial:'Packaging',DefaultUOM:'Each',Active:true}],
  audits:[],existing:[],journal:[],catalog:'C1',baseline:'B1'};
 const range=(row,col,n,w)=>({
  getDisplayValues:()=>row===1?[header.slice(0,w)]:x.existing.slice(row-2,row-2+n).map(r=>r.slice(col-1,col-1+w).map(String)),
  getValues:()=>x.invalidRead?[]:x.existing.slice(row-2,row-2+n).map(r=>r.slice(col-1,col-1+w)),
  setNumberFormat:()=>assert(x.locked),
  setValues:a=>{assert(x.locked);assert.equal(row,x.existing.length+2);x.writes++;x.existing.push(...a.map(r=>r.slice()));}
 });
 const ctx=vm.createContext({Date,INV_RAW_UOMS:['Each','Pounds','Gallons'],INV_HEADERS:{CountEntries:header},
  invRequireAdmin_:()=>{if(!x.admin)throw Error('Administrator required');return {email:'admin@example.test'};},
  invActiveCatalogSession_:r=>{if(r.sessionId!==x.active)throw Error('Select the active inventory session');return x.active;},
  invSession_:()=>({CatalogSnapshotID:x.catalog,GroundedWSSnapshotID:x.baseline}),
  invRows_:name=>{assert(x.locked);if(name==='Locations')return x.locations;if(name==='CountEntryAudit')return x.audits;assert.equal(name,'CountEntries');return x.existing.map(fromCells);},
  invSessionProductRows_:()=>x.products,invProductIndexSha256_:s=>crypto.createHash('sha256').update(s).digest('hex'),
  invPalletJournalRows_:()=>{assert(x.locked);return x.journal;},invWsNeedRows_:()=>assert(x.locked),
  invSheet_:name=>{assert.equal(name,'CountEntries');return {getLastRow:()=>x.existing.length+1,getRange:range};},
  SpreadsheetApp:{flush:()=>assert(x.locked)},Utilities:{parseCsv:s=>JSON.parse(s)},
  LockService:{getScriptLock:()=>({tryLock(){if(x.busy)return false;assert(!x.locked);x.locked=true;return true;},releaseLock(){assert(x.locked);x.locked=false;}})}
 });
 const s=fs.readFileSync('src/InventoryEntryApi.gs','utf8');
 vm.runInContext(fs.readFileSync('src/Code.gs','utf8').match(/function invInventoryItemExcluded_.*$/m)[0],ctx);
 vm.runInContext(s.slice(s.indexOf('function invCorrectionState_'),s.indexOf('function invEntryLines_')),ctx);
 for(const f of ['PalletChildPlanner.gs','PalletFamilyRecovery.gs','PalletIntentContract.gs','PalletIntentJournalProtocol.gs','PhysicalCountImport.gs','PhysicalCountAppend.gs'])
  vm.runInContext(fs.readFileSync('src/'+f,'utf8'),ctx);
 x.req=(rows,mappings=[],sessionId='S1')=>({sessionId,csv:JSON.stringify(rows),mappings});
 x.preview=(r)=>json(ctx.apiInventoryAdminPreviewAppendPhysicalCounts(r));
 x.apply=(r,review)=>json(ctx.apiInventoryAdminAppendPhysicalCounts({...r,review,confirm:'APPEND_PHYSICAL_COUNTS'}));
 x.add=(id,team,loc,item,uom='Bottle',qty=1,method='Manual',status='ACTIVE',parent='',actor='worker@example.test',note='')=>
  x.existing.push([id,'S1',team,loc,item,uom,qty,parent,1,actor,new Date(),method,note,status]);
 x.ctx=ctx;
 return x;
}
const legacyHead=['Count','Location','Item ID','Qty','UOM','App_Internal_ID','Extra_Bottle_Qty','Multiplier','Script Finished'];
const legacy=[legacyHead,['Count 1','Temporary Location','001','0','Case','row-a','3','1','TRUE'],
 ['Count 1','Temporary Location','001','3','Bottle','row-a-a','0','1','TRUE'],
 ['Count 2','Temporary Location','001','3','Bottle','row-b','0','1','TRUE'],
 ['Count 1','PRA-C5-L4','002','1,224','Each','row-c','0','1','TRUE']];
const map=[['Temporary Location','TEMPORARY LOCATION 1']];
const simple=[columns,['A','PRA-C5-L4','001','2','Case'],['A','PRA-C5-L4','001','2','Bottle']];
test('legacy inactive-label mapping, zero placeholders, Bottle rows and preview totals',()=>{
 const x=newEnv(),p=x.preview(x.req(legacy));
 assert.equal(p.ready,false);assert.equal(p.unresolved,1);assert.equal(p.skippedZeros,1);
 assert.deepEqual(p.mappingRows,[{source:'Temporary Location',rows:2,destination:''}]);
 assert.deepEqual(p.targets,['PRA-C5-L4','TEMPORARY LOCATION 1']);
 const q=x.preview(x.req(legacy,map));assert.equal(q.ready,true);assert.equal(q.summary.rows,3);
 assert.deepEqual(q.byLocation.find(r=>r.location==='TEMPORARY LOCATION 1').team1.units,{Bottle:3});
 assert.equal(x.writes,0);assert.equal(x.locked,false);
});
test('adds only reviewed rows; order-independent retries do not duplicate a batch',()=>{
 const x=newEnv();x.add('unrelated','A','PRA-C5-L4','002','Each',10);x.add('other-team','B','PRA-C5-L4','001');
 const old=JSON.stringify(x.existing),r=x.req(simple),p=x.preview(r);
 assert.equal(p.ready,true);assert.equal(p.summary.team2,0);
 assert.equal(x.apply(r,p.review).duplicate,false);
 assert.equal(JSON.stringify(x.existing.slice(0,2)),old);assert.equal(x.existing.length,4);
 assert(x.existing.slice(2).every(r=>r[9]==='admin@example.test'&&r[12].startsWith('[Bulk count CSV ')&&r[13]==='ACTIVE'));
 const reordered=x.req([columns,simple[2],simple[1]]);
 assert.equal(x.preview(reordered).alreadyImported,true);assert.equal(x.apply(reordered,p.review).duplicate,true);assert.equal(x.writes,1);
});
test('same-team/item across UOM and status conflicts block; opposite-team count is not copied',()=>{
 const x=newEnv();x.add('overlap','A','PRA-C5-L4','001','Bottle');
 const p=x.preview(x.req(simple));assert(!p.ready&&p.issues.every(i=>i.message.includes('already has item')));
 x.existing.length=0;x.add('status','A','PRA-C5-L4','','',0,'NO_COUNT');
 const q=x.preview(x.req(simple));assert(!q.ready&&q.issues.every(i=>i.message.includes('No Count')));
 x.existing[0][2]='B';assert(x.preview(x.req(simple)).ready);assert.equal(x.writes,0);
});
test('CSV declarations, missing legacy bottle rows, ambiguous maps and unknown products are rejected',()=>{
 const x=newEnv();
 assert(x.preview(x.req([columns,['A','PRA-C5-L4','','0','EMPTY']])).issues.some(i=>i.message.includes('item counts only')));
 assert(x.preview(x.req([legacyHead,legacy[1],legacy[3]],map)).issues.some(i=>i.message.includes('no positive Bottle row')));
 const mapped=[columns,['A','OLD 1','001','1','Case'],['A','OLD 2','001','1','Case']];
 assert(x.preview(x.req(mapped,[['OLD 1','PRA-C5-L4'],['OLD 2','PRA-C5-L4']])).issues.some(i=>i.message.includes('different CSV locations')));
 assert(!x.preview(x.req(simple,[['PRA-C5-L4','TEMPORARY LOCATION 1']])).ready);
 assert(!x.preview(x.req([columns,['A','PRA-C5-L4','MISSING','1','Case']])).ready);
 assert.throws(()=>x.preview(x.req(legacy,[...map,...map])),/single active location/);
 assert.equal(x.writes,0);
});
test('review fails closed when counts, CSV, catalog or session change; non-admin cannot preview or append',()=>{
 const x=newEnv(),r=x.req(simple),p=x.preview(r);
 x.add('other','A','PRA-C5-L4','002','Each');assert.throws(()=>x.apply(r,p.review),/changed/);x.existing.length=0;
 const edited=x.req([columns,['A','PRA-C5-L4','001','3','Case'],simple[2]]);assert.throws(()=>x.apply(edited,p.review),/changed/);
 x.catalog='C2';assert.throws(()=>x.apply(r,p.review),/changed/);x.active='S2';assert.throws(()=>x.apply(r,p.review),/active inventory/);
 x.admin=false;assert.throws(()=>x.preview(r),/Administrator/);assert.throws(()=>x.apply(r,p.review),/Administrator/);
 assert(!x.locked);assert.equal(x.writes,0);
});
test('incomplete overlapping pallet save is detected even before CountEntries has a row',()=>{
 const x=newEnv(),r=x.req(simple),p=x.preview(r);
 const intent=x.ctx.invPalletIntent_({locationId:'PRA-C5-L4',sessionId:'S1',productId:'001',
  parentSubmissionId:'inflight-0001',pallets:1,casesPerPallet:2,partialCases:0,looseBottles:0},{team:'A',email:'worker@example.test'});
 x.journal.push({ParentSubmissionID:intent.parentSubmissionId,Status:'PREPARED',SessionID:'S1',IntentJSON:JSON.stringify(intent)});
 assert.throws(()=>x.apply(r,p.review),/pallet save is pending/);assert.equal(x.writes,0);
 assert(x.preview(x.req([columns,['B','PRA-C5-L4','001','2','Case']])).ready);
});
test('uncertain write verifies on preview; partial batches fail closed',()=>{
 const x=newEnv(),r=x.req(simple),p=x.preview(r);x.invalidRead=true;
 assert.throws(()=>x.apply(r,p.review),/save was not verified/);
 assert.equal(x.writes,1);assert(x.preview(r).alreadyImported);
 x.existing.pop();assert.throws(()=>x.preview(r),/partial/);assert.equal(x.writes,1);
});
assert.equal(checks,7);
const html=fs.readFileSync('src/Index.html','utf8');
assert.match(html,/Add Counts to Current Session/);assert.match(html,/Replay Both Teams into an Empty Session/);
assert.match(html,/body.mappings=\[\.\.\.physicalImport.mapping\]/);
assert.match(html,/apiInventoryAdminAppendPhysicalCounts/);
module.exports={newEnv,test,map,columns};

(async function testAdminUi(){
 class El{
  constructor(){this.children=[];this.listeners={};this.value='';this.textContent='';this.hidden=false;}
  addEventListener(name,fn){this.listeners[name]=fn;}
  append(...els){this.children.push(...els);}
  replaceChildren(){this.children=[];}
  querySelectorAll(){return this.children.flatMap(y=>[...y.children]);}
 }
 const els=new Map(),el=k=>{if(!els.has(k))els.set(k,new El());return els.get(k);};
 const doc={createElement:()=>new El()},x=newEnv();let confirmation='',replayPreview=false;
 const run=()=>{let ok,fail;const p={
  withSuccessHandler(fn){ok=fn;return p;},withFailureHandler(fn){fail=fn;return p;},
  apiInventoryAdminPreviewAppendPhysicalCounts(r){try{ok(x.preview(r));}catch(e){fail(e);}},
  apiInventoryAdminAppendPhysicalCounts(r){assert.equal(r.confirm,'APPEND_PHYSICAL_COUNTS');try{ok(x.apply(r,r.review));}catch(e){fail(e);}},
  apiInventoryAdminPreviewPhysicalCounts(){replayPreview=true;ok({ready:false,issues:[],issueCount:1});}
 };return p;};
 const start=html.indexOf('const physicalImport={'),end=html.indexOf("el('physicalImportTemplate').addEventListener",start);
 const ui=new Function('el','document','activeSession','data','invRun','window',
  html.slice(start,end)+'\nreturn {syncPhysicalCountImport,physicalImportRun};')
  (el,doc,()=>({id:'S1',name:'January count'}),{user:{role:'administrator'}},run,{confirm(s){confirmation=s;return true;}});
 ui.syncPhysicalCountImport({id:'S1'},true);
 el('physicalImportFile').files=[{size:100,text:async()=>JSON.stringify(legacy)}];
 await ui.physicalImportRun(false);
 assert(el('physicalImportSave').hidden);assert(!el('physicalImportMapping').hidden);
 const select=el('physicalImportMappingRows').children[0].children[0];
 select.value='TEMPORARY LOCATION 1';select.listeners.change();
 assert(el('physicalImportSave').hidden);await ui.physicalImportRun(false);
 assert(!el('physicalImportSave').hidden);assert(!el('physicalImportBreakdown').hidden);assert.equal(x.writes,0);
 await ui.physicalImportRun(true);assert.match(confirmation,/3 reviewed count lines to January count/);
 assert.match(el('physicalImportStatus').textContent,/Added 3 rows/);assert.equal(x.writes,1);
 el('physicalReplayMode').checked=true;el('physicalReplayMode').listeners.change();await ui.physicalImportRun(false);
 assert(replayPreview);assert(el('physicalImportSave').hidden);assert.equal(x.writes,1);
 console.log('PASS: Admin controls preview mappings, invalidate approval, confirm add, and retain separate replay.');
})().catch(err=>{console.error(err);process.exitCode=1;});
