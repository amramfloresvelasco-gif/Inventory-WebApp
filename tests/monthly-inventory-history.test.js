'use strict';
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const headers=['SnapshotID','SessionID','SourceAt','LoadedAt','LoadedBy','SHA256','ChunkCount'];
const snapshots=[],cache=new Map();
let admin=true,locked=false,packCalls=0,writeCalls=0;
const read=config=>({
 getLastRow:()=>snapshots.length+1,
 getRange(row,col,n,w){return {getValues:()=>snapshots.slice(row-2,row-2+n).map(r=>r.slice(col-1,col-1+w))};}
});
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const cs={
 invRequireAdmin_:()=>{if(!admin)throw Error('Administrator required');return {email:'test@example.invalid'};},
 invSession_:id=>{if(id!=='OPEN-SESSION')throw Error('No active inventory session');},
 invInventoryItemExcluded_:id=>id==='80439',
 invCountCsvTeam_:v=>({A:'A',B:'B','Count 1':'A','Count 2':'B'})[String(v)],
 invReadRawCountingWarehouses_:()=>[
  {WarehouseID:'344',Active:true,Counts:true,Internal:true},{WarehouseID:'999',Active:true,Counts:true,Internal:false}],
 invReadFinishedGoodsCountingWarehouses_:()=>[
  {WarehouseName:'Tax-Paid WH: Count this',Active:true,ApprovedForPlanning:true},
  {WarehouseName:'Tax-Paid WH: No count',Active:true,ApprovedForPlanning:false}],
 invReportSnapshotHeaders_:limit=>[...headers,...Array(limit).fill('chunk')],
 invReportSnapshotSheet_:read,
 invProductIndexSha256_:hash,
 invPackReportSnapshot_:(sourceAt,rows)=>{
  packCalls++;const chunks=[JSON.stringify(rows)];
  return {sourceAt,chunks,fingerprint:hash(JSON.stringify([sourceAt,chunks]))};
 },
 invLatestReportSnapshot_:(_,key)=>{const r=[...snapshots].reverse().find(s=>s[1]===key);return r?cs.invReportSnapshotDecode_(_,r):null;},
 invStoreReviewedReportSnapshot_:(config,key,prior,p,user)=>{
  assert(locked);if(prior?.fingerprint===p.fingerprint)return prior;
  const r=['H-'+(++writeCalls),key,p.sourceAt,'2026-12-01Z',user.email,p.fingerprint,p.chunks.length,...p.chunks];
  snapshots.push(r);return cs.invReportSnapshotDecode_(config,r);
 },
 invReportSnapshotDecode_:(config,r)=>{
  const rows=JSON.parse(r[7]);assert.equal(r[5],hash(JSON.stringify([r[2],[r[7]]])));
  return {snapshotId:r[0],sessionId:r[1],fingerprint:r[5],summary:config.summarize(rows),rows};
 },
 Utilities:{parseCsv:text=>text.trim().split(/\r?\n/).map(l=>l.split(','))},
 LockService:{getScriptLock:()=>({tryLock(){assert(!locked);locked=true;return true;},releaseLock(){assert(locked);locked=false;}})},
 CacheService:{getScriptCache:()=>({get:k=>cache.get(k),put:(k,v)=>cache.set(k,v)})}
};
const ctx=vm.createContext(cs);
vm.runInContext(fs.readFileSync('src/MonthlyInventoryHistory.gs','utf8'),ctx);
const counts={month:'2026-10',kind:'counts',files:[{name:'October Inventory Log.csv',csv:
 'Count,Location,Warehouse,Bay,Item ID,Qty,UOM,UnitsPerCase,App_Internal_ID,Script Finished\n'+
 'Count 1,pra-a,Pulaski,Bay 1,0001,1,Case,6,a,TRUE\nCount 2,PRA-A,Pulaski,Bay 1,0001,6,Bottle,6,b,TRUE\n'+
 'Count 1,pra-b,Pulaski,Bay 2,0001,5,Bottle,6,c,TRUE\nCount 2,pra-b,Pulaski,Bay 2,0001,4,Bottle,6,,TRUE\n'+
 'Count 1,pra-a,Pulaski,Bay 1,80439,100,Each,,e,TRUE'}]};
const standardized=kind=>({month:'2026-10',kind,files:[{name:kind+'.csv',csv:
 'WSItemID,Warehouse,Location,Bay,UOM,Quantity,UnitsPerCase\n0001,Pulaski,Warehouse Shelf,,Case,2,6\n0001,Lynnville,,,Bottle,0,6'}]});
const prev=ctx.apiInventoryAdminPreviewMonthlyHistory,save=ctx.apiInventoryAdminSaveMonthlyHistory,hist=ctx.apiInventoryAdminMonthlyItemHistory;
const payload={sessionId:'OPEN-SESSION',month:'2026-11',itemId:'0001'};
const p=v=>JSON.parse(JSON.stringify(v));
admin=false;assert.throws(()=>prev(counts),/Administrator/);assert.throws(()=>hist(payload),/Administrator/);admin=true;
assert.equal(prev(counts).rows,4);assert.equal(prev(counts).skipped,1);assert.equal(writeCalls,0);
assert.throws(()=>save(counts),/Preview/);
assert.equal(save({...counts,review:prev(counts).review}).snapshotId,'H-1');
assert.equal(writeCalls,1);
assert.equal(save({...counts,review:prev(counts).review}).snapshotId,'H-1');
const b=standardized('baseline');save({...b,review:prev(b).review});
const change=standardized('baseline');change.files[0].csv=change.files[0].csv.replace(',Case,2,6',',Case,3,6');
const review=prev(change);assert.equal(review.replace,true);
assert.throws(()=>save({...change,review:review.review}),/Confirm replacement/);
assert.throws(()=>save({...change,review:prev(b).review,replace:true}),/changed/);
assert.equal(save({...change,review:review.review,replace:true}).snapshotId,'H-3');
assert.equal(snapshots.length,3);
const latest={month:'2026-10',kind:'latest',acknowledgeScope:true,files:[
 {name:'WSFRM.csv',csv:'Id,RawMaterialId,WarehouseId,WarehouseName,UnitOfMeasure,Units,ClassOfMaterial\nr1,raw1,344,Default,Each,12,Packaging\nr2,raw1,999,External,Each,99,Packaging'},
 {name:'WSFFG.csv',csv:'Commands,Master Id,Warehouse/Location,Lot No. (YYMMDD),CS,BTL\nf1,0001,Tax-Paid WH: Count this,123,2,1\nf2,0001,Tax-Paid WH: No count,123,100,0'}
]};
assert.throws(()=>prev({...latest,acknowledgeScope:false}),/Confirm/);
assert.throws(()=>prev({...latest,files:latest.files.slice(1)}),/both original WS/);
const lv=prev(latest);assert.equal(lv.rows,3);assert.equal(lv.skipped,2);
assert.equal(ctx.invHistoryUnit_('FluidOunces'),'Fluid Ounces');
save({...latest,review:lv.review});
const result=p(hist(payload));
assert.deepEqual(result.months.map(m=>m.month),['2026-10','2026-09','2026-08','2026-07','2026-06','2026-05']);
const m=result.months[0];
assert.equal(m.counts.units,null);
assert.deepEqual(m.counts.teamA,{Case:1,Bottle:5});
assert.deepEqual(m.counts.teamB,{Bottle:4,Case:1});
assert.deepEqual(m.counts.locations[0].units,{Case:1,Bottle:0});
assert.equal(m.counts.locations[1].units,null);
assert.equal(m.baseline.units.Case,3);assert.equal(m.baseline.locations.find(l=>l.label==='Lynnville').units.Bottle,0);
assert.deepEqual(m.latest.units,{Case:2,Bottle:1});
assert.equal(m.latest.locations.length,1);
assert.equal(m.latest.scope,'current-spirits');
assert.equal(result.months[1].counts,null);
assert.equal(hist({...payload,itemId:'missing'}).months[0].baseline.recorded,false);
assert.throws(()=>hist({...payload,sessionId:'wrong'}),/No active/);
assert.deepEqual(p(ctx.invHistoryPriorMonths_('2026-01')),['2025-12','2025-11','2025-10','2025-09','2025-08','2025-07']);
const bad={...counts,files:counts.files.map(f=>({...f,csv:f.csv.replace('TRUE','FALSE')}))};
assert.match(prev(bad).issues[0].message,/Script Finished/);
assert.match(prev({...bad,acknowledgeLegacy:true}).issues[0].message,/Script Finished/,'Explicit false remains blocked');
const reused={...counts,files:counts.files.map(f=>({...f,csv:f.csv.replace(',c,TRUE',',a,TRUE').replace(',b,TRUE',',b,')}))};
assert.equal(prev(reused).ready,false);
assert.equal(prev({...reused,acknowledgeLegacy:true}).legacyReviewed,2);
assert.equal(writeCalls,4);
assert.equal(locked,false);
console.log('Monthly history: manual CSVs, read-only preview, versioned imports, native WS scope, six months, item totals and location detail passed');

// UI displays absent datasets differently from recorded zeroes, team conflicts,
 // and not-recorded items; it does not imply WS balances are tied to pallet locations.
{
 const html=fs.readFileSync('src/Index.html','utf8');
 const begin=html.indexOf('const erpHistoryUpload='),end=html.indexOf('function erpDetailTable(',begin);
 const node=()=>({children:[],append(n){this.children.push(n);},replaceChildren(){this.children=[];}});
 const view=new Function('document','erpDetailTable','erpDetailLine',
  html.slice(begin,end)+'\nreturn {render:erpHistoryRender_,value:erpHistoryValue};')(
  {createElement:node},(title,headers)=>({table:{title,headers},body:[]}), (body,line)=>body.push(line));
 assert.equal(view.value(null,true),'Not uploaded');
 assert.equal(view.value({recorded:false},false),'Item not recorded');
 assert.equal(view.value({units:{Each:0}},false),'0 Each');
 assert.equal(view.value({units:null,teamA:{Case:5},teamB:{Case:4}},true),'Review: A 5 Case / B 4 Case');
 const dest=node();view.render(result,dest);
 assert.equal(dest.children[0].children[0].title,'Previous six months');
 assert.equal(dest.children[1].children[0].textContent,'2026-10 location and warehouse details');
 assert.match(dest.children[1].children[3].children[0].title,/WS Baseline by warehouse/);
}
console.log('Monthly history UI visibly separates missing datasets, zero, and unverified counts');
