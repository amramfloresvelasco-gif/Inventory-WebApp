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
  return invBuildLocationComparison_(sessionId,invRows_('Locations'),invSessionProductRows_(session),invCorrectionSnapshot_(sessionId));
}
/** Pure builder for fixture tests; endpoint always validates session and reads live sheets. */
function invBuildLocationComparison_(sessionId,locationRows,productRows,entryRows) {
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
    return {locationId:id,warehouse:String(l.Warehouse),bay:String(l.Bay),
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
