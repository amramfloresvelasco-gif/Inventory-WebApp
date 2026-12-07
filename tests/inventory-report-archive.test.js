'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const rootId='17EObaGZpouUJLVza8Viewf9ORSlxJdpG';
const read=f=>fs.readFileSync('src/'+f,'utf8');
const iterator=values=>{let n=0;return {hasNext:()=>n<values.length,next:()=>values[n++]};};
let admin=true,locked=false,failAt=0,creates=0,preflights=0,allowInputs=true,backupParts;
function folder(name,parents=[]){
 const id=[...parents,name].join('-'),children=[],files=[],members=['owner@example.test','editor@example.test'];
 return {name,id,children,files,members,sharing:'private',getSharingAccess(){return this.sharing;},
  getOwner:()=>({getEmail:()=>members[0]}),getEditors:()=>members.slice(1).map(email=>({getEmail:()=>email})),getViewers:()=>[],
  getUrl:()=> 'https://drive.google.com/drive/folders/'+id,
  getFoldersByName:n=>iterator(children.filter(x=>x.name===n)),
  getFilesByName:n=>iterator(files.filter(x=>!x.isTrashed()&&x.getName()===n)),
  createFolder(n){assert(locked);const child=folder(n,[...parents,name]);children.push(child);return child;},
  createFile(blob){
   assert(locked);creates++;if(failAt===creates)throw Error('fixture Drive write error');
   let trash=false;
   const f={getId:()=>id+'-'+creates,getUrl:()=> 'https://drive.google.com/open?id='+id+'-'+creates,
    getName:()=>blob.filename,getSize:()=>blob.getBytes().length,setTrashed:v=>{trash=v;},isTrashed:()=>trash};
   files.push(f);return f;
  }
 };
}
const blob=(filename,bytes='test workbook')=>({filename,setName(n){this.filename=n;return this;},
 setContentType(m){assert.match(m,/spreadsheetml/);return this;},getBytes:()=>Buffer.from(bytes)});
const root=folder('Inventory');
const session={SessionID:'A',Notes:'TestNov26',CatalogSnapshotID:'CAT',GroundedWSSnapshotID:'BASE',LatestWSSnapshotID:'LAST'};
const barrelSnapshot={rows:[['BarrelId','Name','OriginalPG'],['B',10,'Type','',['B','Barrel',10]]],
 snapshotId:'BARREL',sourceAt:'2026-12-01T12:00:00Z',loadedAt:'2026-12-07T03:00:00Z',fingerprint:'barrel-hash'};
const tankSnapshot={rows:[['Tank','Type',10,100,10,'']],snapshotId:'TANK',sourceAt:'2026-12-01T12:00:00Z',
 loadedAt:'2026-12-07T03:00:00Z',fingerprint:'tank-hash'};
const executive={rows:[['Packaging example','Packaging',1,1,'Match']],ready:true};
const quantities={Locations:[{LocationID:'PRA-C1-L3'}],
 CountEntries:[{EntryID:'original',SessionID:'A',Quantity:1,Status:'VOID'},{EntryID:'other',SessionID:'B'}],
 CountEntryAudit:[{AuditID:'correction',EntryID:'original',SessionID:'A',Reason:'Preserve me'},{AuditID:'other',SessionID:'B'}],
 WSSnapshots:[{SessionID:'A',SnapshotID:'BASE'},{SessionID:'A',SnapshotID:'LAST'},{SessionID:'A',SnapshotID:'CAT'},{SessionID:'B',SnapshotID:'OTHER'}],
 WSRows:[{SnapshotID:'BASE',WSItemID:'0001',Quantity:2},{SnapshotID:'LAST',WSItemID:'0001',Quantity:1},{SnapshotID:'OTHER',WSItemID:'0001',Quantity:999}]};
const review=(s,b,id)=>[JSON.stringify([s,b,id]),JSON.stringify({status:'Explained',note:'=literal'}),'rev','date','editor@example.test'];
const ctx=vm.createContext({
 INV_SPLIT_SESSION_HEADERS:['CatalogSnapshotID','GroundedWSSnapshotID','LatestWSSnapshotID'],
 INV_HEADERS:{InventorySessions:['SessionID','Notes'],ProductIndex:['WSItemID','ItemName'],Locations:['LocationID'],
  CountEntries:['EntryID','SessionID','Quantity','Status'],CountEntryAudit:['AuditID','EntryID','SessionID','Reason'],
  WSSnapshots:['SnapshotID','SessionID'],WSRows:['SnapshotID','WSItemID','Quantity']},
 INV_PALLET_JOURNAL_HEADERS:['ParentSubmissionID','SessionID','IntentJSON'],
 INV_ERP_REVIEW_HEADERS:['ReviewKey','StatusAndNote','Revision','UpdatedAt','UpdatedBy'],
 INV_EXEC_TANK_FIELDS:['Tank Name','Internal Spirit Type','WG','PF','PG','Owner','Timestamp'],
 DriveApp:{Access:{PRIVATE:'private'},getFolderById:id=>{assert.equal(id,rootId);return root;}},
 LockService:{getScriptLock:()=>({tryLock(){assert(!locked);locked=true;return true;},releaseLock(){assert(locked);locked=false;}})},
 invRequireAdmin_:()=>{if(!admin)throw Error('Administrator required');return {email:'owner@example.test'};},
 invRows_:key=>quantities[key],invSessionProductRows_:()=>[{WSItemID:'0001',ItemName:'Packaging example'}],
 invSessionOtsExcluded_:()=>true,invErpReviewSheet_:()=>null,
 invErpReviewRows_:()=>[review('A','BASE','0001'),review('A','old','0001'),review('B','BASE','0001')],
 invPalletJournalRows_:()=>[{ParentSubmissionID:'p',SessionID:'A',IntentJSON:'intent'}],
 invCorporateInputs_:(input,options)=>{
  assert.equal(input.barrelReview,'barrel-review');assert.equal(input.tankReview,'tank-review');
  assert.equal(options.includeExecutive,true);preflights++;
  if(!allowInputs)return {ready:false,problems:['Inventory totals need review.']};
  const state={session,report:{originalSnapshotId:'BASE',snapshotId:'LAST'},executive,tankSnapshot,barrelSnapshot,extras:[['P','Raw','Barrels','Each',2]]};
  return {...state,ready:true,reviews:{barrelReview:'refreshed-b',tankReview:'refreshed-t'},archive:options.captureArchive(state)};
 },
 invReportSnapshotReceipt_:state=>({snapshotId:state.snapshotId}),
 invCorporateWorkbook_:()=>({blob:blob('corporate.xlsx'),tabs:[
  {name:'Bulk Spirits',costColumn:3,rows:[['Type','PG',10,1.25]]},
  {name:'Finished Goods',costColumn:4,rows:[['FG','Finished Goods','Case',2,4.5]]}
 ]}),
 Utilities:{newBlob:(v,mime,name)=>({v,name}),zip:(parts,name)=>{if(/Recovery/.test(name))backupParts=Object.fromEntries(parts.map(p=>[p.name,p.v]));return blob(name);}}
});
vm.runInContext(read('ExecutiveSummary.gs')+'\n'+read('InventoryReportArchive.gs'),ctx);
const input={period:'2026-11',sessionId:'A',barrelReview:'barrel-review',tankReview:'tank-review'};
const request=(extra={})=>ctx.apiInventoryAdminArchiveReports({...input,...extra});
const plain=v=>JSON.parse(JSON.stringify(v));
admin=false;assert.throws(request,/Administrator/);admin=true;
assert.throws(()=>request({period:'2026-13'}),/inventory month and year/);
assert.equal(creates,0);assert.equal(preflights,0);
root.sharing='public';assert.throws(request,/link or domain/);root.sharing='private';
allowInputs=false;assert.equal(request().ready,false);assert.equal(creates,0);assert.equal(root.children.length,0);allowInputs=true;
const a=request();assert.equal(a.ready,true);assert.equal(a.period,'2026-11');assert.equal(a.reviews.tankReview,'refreshed-t');
assert.deepEqual(plain(a.files.map(f=>f.name)),['Inventory Log November-2026 JP.xlsx','Inventory Log November-2026 WS.xlsx','Inventory Log November-2026.xlsx']);
assert.equal(root.children[0].name,'2026');const month=root.children[0].children[0];assert.equal(month.name,'11');
assert.equal(month.files.length,3);
assert.match(backupParts['xl/workbook.xml'],/name="CountEntryAudit"/);
assert.match(backupParts['xl/workbook.xml'],/name="PalletSubmissionJournal"/);
assert.match(backupParts['xl/workbook.xml'],/name="Corporate Costs Used"/);
const allXml=Object.values(backupParts).join('');
assert.match(allXml,/BARREL|barrel-hash/);assert.match(allXml,/Preserve me/);assert.match(allXml,/VOID/);
assert.match(allXml,/<v>1.25<\/v>/);assert.match(allXml,/>0001</);assert.match(allXml,/=literal/);
if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(backupParts));
assert(!allXml.includes('<f>'));assert(!allXml.includes('>other<'));assert(!allXml.includes('<v>999</v>'));
assert.deepEqual(plain(request().files.map(f=>f.name)),['Inventory Log November-2026 JP (v2).xlsx','Inventory Log November-2026 WS (v2).xlsx','Inventory Log November-2026 (v2).xlsx']);
assert.equal(month.files.length,6);assert(month.files.every(f=>!f.isTrashed()));
failAt=creates+2;const failed=request();assert.equal(failed.ready,false);assert.match(failed.problems[0],/removed/);
assert.equal(month.files.filter(f=>!f.isTrashed()).length,6);
assert.equal(locked,false);
failAt=0;month.members.push('outside@example.test');const outside=request();assert.equal(outside.ready,false);
assert.match(outside.problems[0],/outside the Inventory archive audience/);month.members.pop();
assert.equal(month.files.filter(f=>!f.isTrashed()).length,6);
root.children.push(folder('2026'));assert.match(request().problems[0],/More than one archive folder/);root.children.pop();
const long='😀'.repeat(16000);
const parts=ctx.invInventoryBackupParts_([{name:'CountEntries',headers:['Notes'],rows:[[long]]}],[]);
assert.match(parts['xl/workbook.xml'],/Long Cell Values/);assert.match(parts['xl/worksheets/sheet1.xml'],/See Long Cell Values/);
assert.match(parts['xl/worksheets/sheet3.xml'],/😀/);
console.log('Archive permission, date folders, three Excel files, preserved recovery data, versioning and partial-failure rollback passed');

// Exercise the UI archive gate and its confirmation without invoking the remote RPC.
const html=read('Index.html'),begin=html.indexOf('let inventoryArchiveBusy='),end=html.indexOf('const executiveSummary=',begin);
const nodes=new Map();const node=id=>{
 if(!nodes.has(id))nodes.set(id,{value:'',children:[],replaceChildren(){this.children=[];},append(child){this.children.push(child);}});
 return nodes.get(id);
};
let current='A',preview=null,confirming=false,archiveCalls=0;
const run={withSuccessHandler(fn){this.success=fn;return this;},withFailureHandler(){return this;},
 apiInventoryAdminArchiveReports(payload){archiveCalls++;assert.equal(payload.period,'2026-11');this.success(a);}};
let controls;
const ui=new Function('el','document','activeSession','corporateReportReviews','corporateReportButtons','corporateApplyReviews',
 'corporateResetReviews','corporateShowSaved','reportInputs','confirm','invRun',
 'let corporateExportBusy=false;'+html.slice(begin,end)+'\nreturn {inventoryArchiveControls,inventoryArchiveRequest};')(
 node,{createElement:()=>node('element-'+nodes.size)},()=>({id:current}),()=>preview,
 ()=>controls.inventoryArchiveControls(),()=>true,()=>{},()=>{},[],()=>confirming,()=>run);
controls=ui;ui.inventoryArchiveControls();
node('inventoryArchivePeriod').value='2026-11';ui.inventoryArchiveControls();assert(node('inventoryArchiveSave').disabled);
preview={sessionId:'A',barrelReview:'b',tankReview:'t'};ui.inventoryArchiveControls();assert(!node('inventoryArchiveSave').disabled);
ui.inventoryArchiveRequest();assert.equal(archiveCalls,0);
confirming=true;ui.inventoryArchiveRequest();assert.equal(archiveCalls,1);
assert.match(node('inventoryArchiveStatus').textContent,/Saved three Excel files/);assert.equal(node('inventoryArchiveFiles').children.length,3);
current='B';preview=null;ui.inventoryArchiveControls();assert(node('inventoryArchiveSave').disabled);assert.equal(node('inventoryArchivePeriod').value,'');
console.log('Archive UI requires both previews, a selected month, and explicit save confirmation');
