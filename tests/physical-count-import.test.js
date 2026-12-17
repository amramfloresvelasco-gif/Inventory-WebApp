const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const header=['EntryID','SessionID','Team','LocationID','WSItemID','UOM','Quantity','ParentEntryID','PalletMultiplier','EnteredBy','EnteredAt','EntryMethod','Notes','Status'];
const cells=[header];
const locations=[{LocationID:'A-01',Active:true},{LocationID:'B-01',Active:true},{LocationID:'Off',Active:false}];
const products=[{WSItemID:'001',ClassOfMaterial:'Finished Good',UnitsPerCase:12,Active:true},
 {WSItemID:'002',ClassOfMaterial:'Packaging',DefaultUOM:'Each',Active:true}];
let locked=false,admin=true,active='S1',writes=0;
const range=(row,col,n,w)=>({
 getDisplayValues:()=>cells.slice(row-1,row-1+n).map(x=>x.slice(col-1,col-1+w).map(String)),
 getValues:()=>cells.slice(row-1,row-1+n).map(x=>x.slice(col-1,col-1+w)),
 setNumberFormat:()=>{assert(locked);},
 setValues:rows=>{assert(locked);writes++;cells.push(...rows);}
});
const sx=vm.createContext({
 INV_RAW_UOMS:['Each','Pounds','Gallons'],INV_HEADERS:{CountEntries:header},
 invRequireAdmin_:()=>{if(!admin)throw Error('Administrator required');return {email:'admin@fixture.test'};},
 invActiveCatalogSession_:x=>{if(x.sessionId!==active)throw Error('Not the active inventory session');return active;},
 invSession_:()=>({CatalogSnapshotID:'C1',GroundedWSSnapshotID:'B1'}),
 invRows_:name=>name==='Locations'?locations:cells.slice(1).map(r=>Object.fromEntries(header.map((h,i)=>[h,r[i]]))),
 invSessionProductRows_:()=>products,
 invProductIndexSha256_:s=>crypto.createHash('sha256').update(s).digest('hex'),
 invWsNeedRows_:()=>{assert(locked);},invSheet_:()=>{},
 SpreadsheetApp:{flush(){}},
 Utilities:{parseCsv:s=>JSON.parse(s)},
 LockService:{getScriptLock:()=>({tryLock(){assert(!locked);locked=true;return true;},releaseLock(){assert(locked);locked=false;}})}
});
sx.invSheet_=name=>{assert.equal(name,'CountEntries');return {getLastRow:()=>cells.length,getRange:range};};
vm.runInContext(fs.readFileSync('src/Code.gs','utf8').match(/function invInventoryItemExcluded_.*$/m)[0],sx);
vm.runInContext(fs.readFileSync('src/PhysicalCountImport.gs','utf8'),sx);
const columns=['Team','Location','Item ID','Quantity','UOM','Notes'];
const normal=[columns,['Count 1','a-01','001','6','Case'],['A','A-01','001','6','Bottle'],
 ['Count 2','A-01','001','6','Cases'],['B','A-01','001','6','Bottle'],['A','B-01','','0','EMPTY'],['B','B-01','','0','EMPTY']];
const request=(data=normal)=>({sessionId:'S1',csv:JSON.stringify(data)});
const p=sx.apiInventoryAdminPreviewPhysicalCounts(request());
assert.equal(writes,0);assert.equal(p.ready,true);assert.equal(p.summary.rows,6);
const save=(review,data=normal)=>sx.apiInventoryAdminImportPhysicalCounts({...request(data),confirm:'IMPORT_PHYSICAL_COUNTS',review});
const newer=normal.map(r=>r.slice());newer[1][3]='7';
assert.throws(()=>save(p.review,newer),/changed/);
assert.equal(writes,0);
const added=save(p.review);
assert.equal(added.duplicate,false);
assert.equal(cells[1][3],'A-01');assert.equal(cells[1][4],'001');assert.equal(cells[1][11],'CSV Import');
assert.equal(cells.at(-1)[11],'EMPTY');
assert.equal(save(p.review).duplicate,true);assert.equal(writes,1);
assert.equal(sx.apiInventoryAdminPreviewPhysicalCounts(request()).alreadyImported,true);
assert.throws(()=>sx.apiInventoryAdminPreviewPhysicalCounts(request(newer)),/already has count activity/);
const legacyColumns=['Count','Location','Item ID','Qty','UOM','App_Internal_ID','Extra_Bottle_Qty','Multiplier','Script Finished'];
const legacy=[legacyColumns,
 ['1st Count','A-01','001','44','Case','1','2','5','TRUE'],
 ['1st Count','A-01','001','44','Case','2','0','5','TRUE'],
 ['1st Count','A-01','001','2','Bottle','3','0','1','TRUE'],
 ['2nd Count','A-01','002','2,268','Each','4','','1','TRUE'],
 ['2nd Count','B-01','NO COUNT','0','NO COUNT','5','','1','TRUE']];
const legacyOutcome=sx.invCountCsvPlan_(legacy,locations,products);
assert.equal(legacyOutcome.source,'Legacy Inventory Log');
assert.equal(legacyOutcome.issues.length,0);
assert.equal(legacyOutcome.rows[0].qty,44);
assert.equal(legacyOutcome.rows[2].qty,2);
assert.equal(legacyOutcome.rows[3].qty,2268);
assert.equal(legacyOutcome.rows[4].id,'');
assert.equal(legacyOutcome.rows[4].method,'NO_COUNT');
legacy[1][8]='FALSE';
assert(sx.invCountCsvPlan_(legacy,locations,products).issues.some(i=>/Script Finished/.test(i.message)));
const broken=[columns,['A','A-01','001','-5','Case'],
 ['B','Off','001','2','Case'],['B','A-01','missing','2','Case'],
 ['B','B-01','002','2','Gallons'],['B','B-01','','0','EMPTY','=BAD()']];
const bad=sx.invCountCsvPlan_(broken,locations,products);
assert(bad.issues.length>=5);
assert.equal(writes,1);
active='S2';assert.throws(()=>save(p.review),/active inventory session/);
active='S1';admin=false;assert.throws(()=>save(p.review),/Administrator/);
assert.equal(locked,false);
const content=fs.readFileSync('src/Index.html','utf8');
assert.match(content,/Import Physical Counts/);
assert.match(content,/apiInventoryAdminPreviewPhysicalCounts/);
console.log('Physical counts preview, legacy replay, guards, idempotent batch and validations passed.');
// Also run the distinct active-session append regression on every existing release gate.
require('./physical-count-append.test.js');
