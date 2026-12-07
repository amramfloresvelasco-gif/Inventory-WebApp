const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const crypto=require('node:crypto');
let allowed=true,active='S1',locked=false,zipRuns=0;
let session={GroundedWSSnapshotID:'BASE',LatestWSSnapshotID:'LATEST'};
const item=(id,name,materialClass,originalWS,physical,officialWS,teamsMatch=true)=>({
 id,name,materialClass,originalWS,physical,officialWS,teamsMatch,locationCounts:physical?[{}]:[]
});
const rows=[
 item('1','=Damaged & <removed>','Finished Good',5,0,0),
 item('2','New stock','Packaging',0,5,5),
 item('3','Same stock','Finished Good',8,8,8),
 item('4','Both zero','Finished Good',0,0,0),
 item('5','Different class','Blending Ingredient',1,22,33,false),
 item('6','Loose bottles','Finished Good',17/12,13/12,13/12)
];
const report={items:rows,bothTeamsStarted:true,invalid:[],locationReadiness:{issues:0},originalSnapshotId:'BASE',snapshotId:'LATEST'};
const reviews=new Map([
 ['1',{status:'Explained',note:'DO NOT EXPORT'}],
 ['2',{status:'Unexplained',note:'DO NOT EXPORT'}],
 ['6',{status:'Explained'}]
]);
const cx=vm.createContext({
 INV_ERP_REVIEW_STATUSES:['Match','Explained','Unexplained'],
 invRequireAdmin_:()=>{if(!allowed)throw Error('Administrator permission required');},
 invActiveCatalogSession_:x=>{if(x.sessionId!==active)throw Error('No active session');return active;},
 invSession_:()=>session,invReconciliationPreview_:(_id,lockHeld)=>{assert(locked);assert.equal(lockHeld,true);return report;},
 invErpReviewByItem_:(id,base)=>{assert.equal(id,'S1');assert.equal(base,'BASE');return reviews;},
 invProductIndexSha256_:s=>crypto.createHash('sha256').update(s).digest('hex'),
 LockService:{getScriptLock:()=>({tryLock(){assert(!locked);locked=true;return true;},releaseLock(){assert(locked);locked=false;}})},
 Utilities:{newBlob:(s,_,name)=>({s,name}),zip:(parts,name)=>{
  assert(!locked);
  assert.equal(name,'Executive Inventory Summary.xlsx');
  zipRuns++;return {getBytes:()=>JSON.stringify(Object.fromEntries(parts.map(p=>[p.name,p.s])))};
 },base64Encode:bytes=>Buffer.from(bytes).toString('base64')}
});
vm.runInContext(fs.readFileSync('src/ExecutiveSummary.gs','utf8'),cx);
const ready=()=>cx.apiInventoryAdminExecutiveSummary({sessionId:'S1'});
const download=review=>cx.apiInventoryAdminDownloadExecutiveSummary({sessionId:'S1',review});
const p=ready();
assert.equal(p.ready,true);
assert.equal(p.rows.length,4);
const cells=JSON.parse(JSON.stringify(p.rows));
assert.deepEqual(cells.map(row=>row.slice(0,2)),[
 ['=Damaged & <removed>','Finished Goods'],['Loose bottles','Finished Goods'],['Same stock','Finished Goods'],['New stock','Packaging']
],'Executive rows group by material class before sorting by name');
assert(cells.some(x=>x[2]===5&&x[3]===0&&x[4]==='Explained'));
assert(cells.some(x=>x[2]===0&&x[3]===5&&x[4]==='Unexplained'));
assert(cells.some(x=>x[2]===8&&x[3]===8&&x[4]==='Match'));
assert(cells.every(x=>x.length===5));
assert(!JSON.stringify(p).includes('DO NOT EXPORT'));
assert(!JSON.stringify(p).includes('Both zero'));
assert(!JSON.stringify(p).includes('Different class'));
assert.equal(download('bad-review').ready,false);
assert.equal(zipRuns,0);
const out=download(p.review);
assert.equal(zipRuns,1);
assert.equal(out.ready,true);
assert.match(out.mimeType,/spreadsheetml/);
const parts=JSON.parse(Buffer.from(out.base64,'base64').toString());
assert.equal(Object.keys(parts).length,6);
assert.match(parts['xl/workbook.xml'],/<sheet name="Summary"/);
assert.match(parts['xl/worksheets/sheet1.xml'],/=Damaged &amp; &lt;removed&gt;/);
assert(!parts['xl/worksheets/sheet1.xml'].includes('<f>'));
assert(!parts['xl/worksheets/sheet1.xml'].includes('DO NOT EXPORT'));
const exportedSheet=parts['xl/worksheets/sheet1.xml'];
assert(exportedSheet.indexOf('Loose bottles')<exportedSheet.indexOf('Same stock'));
assert(exportedSheet.indexOf('Same stock')<exportedSheet.indexOf('New stock'));
if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(parts));
rows[3].officialWS=2;
const hidden=ready();
assert.match(hidden.problems[0],/still differ/,'Hidden zero-to-zero row can still block export');
assert.match(hidden.problems[1],/Both zero: Inventory Count 0; Latest WS 2/);
assert.equal(hidden.itemProblems[0].code,'LATEST_WS_MISMATCH');
assert.equal(hidden.itemProblems[0].inventoryCount,0);
assert.equal(hidden.itemProblems[0].latestWsQuantity,2);
rows[3].officialWS=0;
rows[0].officialWS=1;rows[1].officialWS=4;
const mismatch=download(p.review);
assert.match(mismatch.problems[0],/^2 item/,'Equal grand totals are not sufficient');
assert.match(mismatch.problems[1],/=Damaged & <removed>: Inventory Count 0; Latest WS 1.*lower/);
assert.match(mismatch.problems[2],/New stock: Inventory Count 5; Latest WS 4.*higher/);
rows[0].officialWS=0;rows[1].officialWS=5;
const changedStatus=reviews.get('1');
reviews.delete('1');
const missing=ready();
assert.match(missing.problems[0],/need a Status/);
assert.equal(missing.itemProblems[0].code,'MISSING_STATUS');
assert.match(missing.problems[1],/=Damaged & <removed>.*Set Match, Explained or Unexplained/);
reviews.set('1',{status:'Unexplained'});
assert.match(download(p.review).problems[0],/changed since/);
reviews.set('1',changedStatus);
Object.assign(rows[0],{physical:null,teamsMatch:false,teamA:1,teamB:2,unit:'Case'});
const unverified=ready();
assert.match(unverified.problems[0],/verified physical/);
assert.match(unverified.problems[1],/=Damaged & <removed>: Inventory Count unavailable; Latest WS 0 Case.*Team A: 1 Case, Team B: 2 Case/);
assert.equal(unverified.itemProblems[0].inventoryCount,null);
assert.equal(unverified.itemProblems[0].code,'UNVERIFIED_COUNT');
Object.assign(rows[0],{physical:0,teamsMatch:true});
report.bothTeamsStarted=false;
assert.match(ready().problems[0],/Both count teams/);
report.bothTeamsStarted=true;
session.LatestWSSnapshotID='';
assert.match(ready().problems[0],/Latest WS Snapshot/);
session.LatestWSSnapshotID='LATEST';
const excluded={...item('ots','OTS - not counted','Finished Good',17,null,18,false),excludedFromCount:true};
rows.push(excluded);
assert.equal(ready().ready,true,'OTS need not be adjusted or reviewed when excluded for the session');
assert(!ready().rows.some(r=>r[0]===excluded.name));
delete excluded.excludedFromCount;
assert.match(ready().problems[0],/verified physical/,'Default behavior still validates OTS');
rows.pop();
allowed=false;
assert.throws(ready,/Administrator/);
assert.throws(()=>download(p.review),/Administrator/);
allowed=true;active='S2';
assert.throws(ready,/No active session/);
assert.equal(locked,false);
console.log('Executive Summary rows, per-item readiness, status, stale export, XLSX, and role guards passed');
