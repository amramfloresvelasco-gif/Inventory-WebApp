/** Pure location status rule; no Finish Location action. */
function invLocationColor_(startedA,startedB,mismatchCount) {
  if(!startedA&&!startedB)return 'neutral';
  if(!startedA||!startedB)return 'yellow';
  return mismatchCount>0?'red':'green';
}
/** Compare normalized product/unit totals and explicit EMPTY declarations. */
function invLocationDifferences_(a,b,emptyA,emptyB,countA,countB) {
  const keys=new Set([...a.keys(),...b.keys()]);
  const differences=[...keys].filter(k=>Math.abs((a.get(k)||0)-(b.get(k)||0))>1e-8);
  if(emptyA&&countB>0)differences.push('EMPTY_A_VS_ITEMS_B');
  if(emptyB&&countA>0)differences.push('EMPTY_B_VS_ITEMS_A');
  if(emptyA&&countA>0)differences.push('EMPTY_A_AND_ITEMS_A');
  if(emptyB&&countB>0)differences.push('EMPTY_B_AND_ITEMS_B');
  return differences;
}
/** Location comparison is session-scoped and read-only. Never infer EMPTY from missing entries. */
function invLocationComparison_(sessionId) {
  const session=invSession_(sessionId);
  const products=invSessionProductRows_(session),view=invLocationEntryView_(sessionId,products);
  return invBuildLocationComparison_(sessionId,invLocationRowsWithHistory_(invRows_('Locations'),view.rows),products,invLocationEffectiveRows_(view));
}
// A reopened session can still show counts for locations since deactivated.
function invLocationRowsWithHistory_(locations,lines){
 const used=new Set(lines.map(r=>r.location));
 return locations.map(r=>String(r.Active).toLowerCase()!=='true'&&used.has(String(r.LocationID))?
  {...r,Active:true,HistoricalOnly:true}:r);
}
/** Pure builder for fixture tests; endpoint always validates session and reads live sheets. */
function invBuildLocationComparison_(sessionId,locationRows,productRows,entryRows,detail) {
  const locations=locationRows.filter(x=>String(x.Active).toLowerCase()==='true');
  const activeProducts=productRows.filter(x=>String(x.Active).toLowerCase()==='true');
  const products=new Map(activeProducts.map(x=>[String(x.WSItemID),x]));
  const productIdCounts=new Map();
  for(const p of activeProducts){
    const id=String(p.WSItemID);
    productIdCounts.set(id,(productIdCounts.get(id)||0)+1);
  }
  const grouped=new Map(), invalid=[];
  const validLocationIds=new Set(locations.map(x=>String(x.LocationID)));
  const locationIdCounts=new Map();
  for(const l of locations){
    const id=String(l.LocationID);
    locationIdCounts.set(id,(locationIdCounts.get(id)||0)+1);
  }
  const emptyByLocation=new Map(), skippedByLocation=new Map(), invalidCounts=new Map();
  // Invalid active entries must never be hidden behind a green location pin.
  function flagInvalid(r,loc,reason){
    invalid.push({entryId:String(r.EntryID),locationId:loc,reason});
    invalidCounts.set(loc,(invalidCounts.get(loc)||0)+1);
  }
  for(const r of entryRows) {
    if(String(r.SessionID)!==sessionId||String(r.Status).toUpperCase()!=='ACTIVE')continue;
    const team=String(r.Team).toUpperCase(),loc=String(r.LocationID),id=String(r.WSItemID);
    const p=products.get(id),n=Number(r.Quantity),uom=String(r.UOM);
    if(!validLocationIds.has(loc)){
      flagInvalid(r,loc,'Unknown or inactive location');continue;
    }
    if(locationIdCounts.get(loc)!==1){
      flagInvalid(r,loc,'Duplicate active location ID');continue;
    }
    if(r.UnverifiedForComparison){flagInvalid(r,loc,'Unverified count line or pallet submission');continue;}
    const method=String(r.EntryMethod).trim().toUpperCase();
    if(['EMPTY','NO_COUNT'].includes(method)) {
      if(!['A','B'].includes(team)||id.trim()!==''||uom.trim()!==''||
         r.Quantity===''||r.Quantity===null||n!==0){
        flagInvalid(r,loc,'Malformed '+method+' declaration');continue;
      }
      const target=method==='EMPTY'?emptyByLocation:skippedByLocation;
      if(!target.has(loc))target.set(loc,new Set());
      target.get(loc).add(team);
      continue;
    }
    if(productIdCounts.get(id)>1){
      flagInvalid(r,loc,'Duplicate active product ID');continue;
    }
    if(!['A','B'].includes(team)||!p||r.Quantity===''||r.Quantity===null||!Number.isFinite(n)||n<0){
      flagInvalid(r,loc,'Invalid team/product/quantity');continue;
    }
    if(!Number.isSafeInteger(n)||n<0){
      flagInvalid(r,loc,'Invalid count quantity');continue;
    }
    const fg=String(p.ClassOfMaterial).toLowerCase()==='finished good';
    let amount=n,unit=uom;
    if(fg){
      const perCase=Number(p.UnitsPerCase);
      if(p.UnitsPerCase===''||p.UnitsPerCase===null||!Number.isSafeInteger(perCase)||perCase<=0){
        flagInvalid(r,loc,'Missing or invalid units per case');continue;
      }
      if(uom==='Bottle')amount=n/perCase;
      else if(uom!=='Case'){flagInvalid(r,loc,'Invalid finished goods UOM');continue;}
      unit='Case';
    }else if(!INV_RAW_UOMS.includes(uom)||uom!==String(p.DefaultUOM)){
      flagInvalid(r,loc,'Invalid material UOM');continue;
    }
    if(!grouped.has(loc))grouped.set(loc,{A:new Map(),B:new Map(),countA:0,countB:0});
    const g=grouped.get(loc),key=id+'|'+unit;
    g[team].set(key,(g[team].get(key)||0)+amount);
    g['count'+team]++;
    if(detail&&loc===detail.locationId)detail.valid.push({entryId:String(r.EntryID),id,name:String(p.ItemName||id),unit,team,amount});
  }
  const result=locations.map(l=>{
    const id=String(l.LocationID),g=grouped.get(id)||{A:new Map(),B:new Map(),countA:0,countB:0};
    const empty=emptyByLocation.get(id)||new Set();
    const skipped=skippedByLocation.get(id)||new Set();
    const startedA=g.countA>0||empty.has('A')||skipped.has('A');
    const startedB=g.countB>0||empty.has('B')||skipped.has('B');
    const differences=invLocationDifferences_(g.A,g.B,empty.has('A'),empty.has('B'),g.countA,g.countB);
    if(startedA&&startedB&&skipped.has('A')!==skipped.has('B'))differences.push('TEAM_NO_COUNT_DISAGREEMENT');
    for(const team of skipped)if(empty.has(team)||g['count'+team]>0)differences.push('NO_COUNT_AND_OTHER_ACTIVITY_'+team);
    // No Finish Location action: status follows submitted counts automatically.
    // A dedicated EMPTY/NO COUNT entry is required for truly empty locations.
    const invalidCount=invalidCounts.get(id)||0;
    const duplicateLocation=locationIdCounts.get(id)>1;
    const blankLocation=!id.trim();
    const color=duplicateLocation||blankLocation||invalidCount>0||[...skipped].some(team=>empty.has(team)||g['count'+team]>0)?'red':invLocationColor_(startedA,startedB,differences.length);
    return {locationId:id,warehouse:String(l.Warehouse),bay:String(l.Bay),...(l.HistoricalOnly?{retired:true}:{}),
      color,startedA,startedB,emptyA:empty.has('A'),emptyB:empty.has('B'),noCountA:skipped.has('A'),noCountB:skipped.has('B'),entryCountA:g.countA,entryCountB:g.countB,
      mismatchCount:differences.length,differences,invalidCount,duplicateLocation,blankLocation};
  });
  // Duplicate catalog IDs are unsafe even before a count references them.
  const duplicateProductIds=[...productIdCounts].filter(([id,count])=>count>1).map(([id])=>id);
  const duplicateLocationIds=[...locationIdCounts].filter(([id,count])=>count>1).map(([id])=>id);
  const blankProductIds=activeProducts.filter(p=>!String(p.WSItemID||'').trim()).length;
  const blankLocationIds=locations.filter(l=>!String(l.LocationID||'').trim()).length;
  const allGreen=invalid.length===0&&duplicateProductIds.length===0&&
    duplicateLocationIds.length===0&&blankProductIds===0&&blankLocationIds===0&&
    result.length>0&&result.every(x=>x.color==='green');
  return {sessionId,locations:result,invalid,duplicateProductIds,duplicateLocationIds,
    blankProductIds,blankLocationIds,
    allGreen,freezeAllowed:false,
    note:'EMPTY entries participate in mismatch detection; freeze validation pending.'};
}
function apiInventoryAdminLocationComparison(input) {
  invRequireAdmin_();
  const id=String(input&&input.sessionId||'').trim();
  if(!id)throw new Error('Session required.');
  return invLocationComparison_(id);
}


/** Read counts and their correction/pallet journals from one consistent state. */
function invLocationEntryView_(sessionId,products){
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(4000))throw Error('Inventory is saving. Refresh the location entries in a moment.');
 let raw,audits,journal=[];
 try{
  raw=invRows_('CountEntries');
  audits=invRows_('CountEntryAudit');
  if(raw.some(r=>String(r.SessionID)===sessionId&&r.ParentEntryID))journal=invPalletJournalRows_();
 }finally{lock.releaseLock();}
 return invEntryLines_(raw,audits,journal,products,sessionId,null,true);
}
function invLocationEffectiveRows_(view){
 const reviews=new Set(view.rows.filter(r=>r.needsReview).map(r=>r.entryId));
 return [...view.state.lines].map(([id,x])=>({...x.row,Quantity:x.quantity,Status:x.status,UnverifiedForComparison:reviews.has(id)}));
}
/** Reuse the map's normalized quantities. A declaration is not an editable quantity. */
function invLocationReconciliation_(location,valid,invalid,rows){
 const lines=new Map(rows.map(r=>[r.entryId,r])),items=new Map();
 for(const count of valid){
  const {id,name,unit,entryId,team,amount}=count,key=JSON.stringify([id,unit]),r=lines.get(entryId);
  if(!r)continue;
  if(!items.has(key))items.set(key,{id,name,unit,totalA:0,totalB:0,linesA:[],linesB:[]});
  const item=items.get(key);
  item['total'+team]+=amount;
  const eligible=r.canAdminEdit===true&&!location.retired;
  item['lines'+team].push({entryId,revision:r.revision,qty:r.quantity,unit:r.otherUnit,user:r.user,
    stamp:r.stamp,kind:r.kind,canEdit:eligible,canVoid:eligible});
 }
 const notices=location.differences.filter(d=>!d.includes('|')).map(d=>({
  EMPTY_A_VS_ITEMS_B:'Team A marked Empty, but Team B counted items.',
  EMPTY_B_VS_ITEMS_A:'Team B marked Empty, but Team A counted items.',
  EMPTY_A_AND_ITEMS_A:'Team A marked Empty and also counted items.',
  EMPTY_B_AND_ITEMS_B:'Team B marked Empty and also counted items.',
  TEAM_NO_COUNT_DISAGREEMENT:'Only one team marked No Count.',
  NO_COUNT_AND_OTHER_ACTIVITY_A:'Team A marked No Count and also has other count activity.',
  NO_COUNT_AND_OTHER_ACTIVITY_B:'Team B marked No Count and also has other count activity.'
 }[d]||d));
 const invalidHere=invalid.filter(x=>x.locationId===location.locationId);
 for(const issue of invalidHere)notices.push(issue.entryId+': '+issue.reason);
 for(const team of ['A','B']){
  if(location['noCount'+team])notices.push('Team '+team+' marked No Count.');
  else if(location['empty'+team])notices.push('Team '+team+' marked Empty.');
  else if(!location['started'+team])notices.push('Waiting for Team '+team+' to count.');
 }
 const teamsWithInvalid=new Set(invalidHere.map(x=>String(lines.get(x.entryId)?.team||'').toUpperCase()));
 const review=invalidHere.length>0||location.differences.some(d=>d.startsWith('NO_COUNT_AND_OTHER_ACTIVITY_')||
  d==='EMPTY_A_AND_ITEMS_A'||d==='EMPTY_B_AND_ITEMS_B')||location.duplicateLocation||location.blankLocation;
 const order={mismatch:0,review:1,waiting:2,match:3};
 const itemRows=[...items.values()].map(item=>{
  for(const team of ['A','B']){
   if(location['noCount'+team]||!location['started'+team]||teamsWithInvalid.has(team)||teamsWithInvalid.has(''))item['total'+team]=null;
  }
  item.difference=review||item.totalA===null||item.totalB===null?null:item.totalA-item.totalB;
  item.status=review?'review':item.difference===null?'waiting':Math.abs(item.difference)>1e-8?'mismatch':'match';
  if(item.status==='match')item.difference=0;
  return item;
 }).sort((a,b)=>order[a.status]-order[b.status]||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
 return {location,items:itemRows,notices:[...new Set(notices)]};
}
/** Read-only, administrator-only lines from both teams; optional location drill-down. */
function apiInventoryAdminLocationEntries(input){
 invRequireAdmin_();
 if(typeof input?.sessionId!=='string'||!input.sessionId.trim()||
    ['warehouse','bay','after','status','locationId','through'].some(k=>input[k]!=null&&(typeof input[k]!=='string'||input[k].length>150))||
    !['','neutral','yellow','red','green'].includes(input.status||'')||
    (input.includeMap!=null&&typeof input.includeMap!=='boolean')||
    (input.through&&(!input.includeMap||input.after)))
  throw Error('Invalid count entry filters.');
 const sessionId=input.sessionId.trim(),warehouse=input.warehouse||'',bay=input.bay||'',after=input.after||'',
  status=input.status||'',locationId=input.locationId||'',includeMap=input.includeMap===true;
 let session;
 if(includeMap){
  // A stale browser may not know another admin closed its session.
  const hour=Number(Utilities.formatDate(new Date(),'America/Chicago','HH'));
  if(hour<7||hour>=19)return {sessionId,polling:'outside-hours'};
  const open=invRows_('InventorySessions').filter(r=>String(r.Status).toUpperCase()==='OPEN');
  if(open.length!==1||String(open[0].SessionID)!==sessionId)return {sessionId,polling:'inactive'};
  session=open[0];
 }else session=invSession_(sessionId);
 const products=invSessionProductRows_(session);
 const view=invLocationEntryView_(sessionId,products);
 const locations=includeMap||warehouse||bay||status||locationId?invLocationRowsWithHistory_(invRows_('Locations'),view.rows):null;
 const detail=locationId?{locationId,valid:[]}:null;
 const comparison=includeMap||status||locationId?invBuildLocationComparison_(sessionId,locations,products,invLocationEffectiveRows_(view),detail):null;
 const allowed=locations?new Set((comparison?comparison.locations:locations.filter(r=>String(r.Active).toLowerCase()==='true').map(r=>
  ({locationId:String(r.LocationID),warehouse:String(r.Warehouse),bay:String(r.Bay)}))).filter(r=>
  (!warehouse||r.warehouse===warehouse)&&(!bay||r.bay===bay)&&(locationId?r.locationId===locationId:(!status||r.color===status)))
  .map(r=>r.locationId)):null;
 const selected=allowed?view.rows.filter(r=>allowed.has(r.location)):view.rows;
 const position=after?selected.findIndex(r=>r.entryId===after):-1;
 if(after&&position<0)throw Error('Count entries changed. Refresh the map to start again.');
 // Refresh through the last visible line so background updates preserve loaded pages.
 const end=input.through?selected.findIndex(r=>r.entryId===input.through)+1:0;
 const start=position+1,page=selected.slice(start,Math.max(start+75,end));
 const rows=page.map(({entryId,stamp,user,team,location,item,materialClass,kind,cases,bottles,other,otherUnit,notes,status,needsReview})=>
  ({entryId,stamp,user,team,location,item,materialClass,kind,cases,bottles,other,otherUnit,notes,status,needsReview}));
 const location=locationId&&allowed.has(locationId)?comparison.locations.find(r=>r.locationId===locationId):null;
 const reconciliation=location?invLocationReconciliation_(location,detail.valid,comparison.invalid,selected):null;
 return {sessionId,rows,reconciliation,...(includeMap?{map:comparison}:{}),total:selected.length,next:rows.length&&start+rows.length<selected.length?rows.at(-1).entryId:null};
}
