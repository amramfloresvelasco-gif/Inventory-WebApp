/** Read-only reconciliation preview. No WS writes, no inventory freeze. */
function invErpComparisonSnapshots_(session,registered){
  if(session.GroundedWSSnapshotID)return invSplitBalanceLinks_(session,registered);
  const legacy=invWsVersionHistory_(session,registered),latest=legacy[0];
  return {grounded:latest,latest,legacy};
}
function invErpLocationReadiness_(map){
  const counts={neutral:0,yellow:0,red:0,green:0};
  for(const loc of map.locations)counts[loc.color]++;
  return {...counts,allGreen:map.allGreen,total:map.locations.length,issues:map.invalid.length};
}
// This exception belongs to one count session, not to the shared catalog or WS.
function invOtsItemName_(name){
 return /(^|[^a-z0-9])OTS(?=$|[^a-z0-9])/i.test(String(name??''));
}
function invOtsExceptionKey_(sessionId){return 'INV_OTSEXCLUDE:'+sessionId;}
function invSessionOtsExcluded_(sessionId){
 const stored=PropertiesService.getScriptProperties().getProperty(invOtsExceptionKey_(sessionId));
 if(stored==null)return false;
 const parsed=JSON.parse(stored);
 if(typeof parsed?.enabled!=='boolean')throw Error('The session OTS exclusion could not be verified.');
 return parsed.enabled;
}
function apiInventoryAdminSetOtsExclusion(input){
 const admin=invRequireAdmin_();
 const {sessionId,enabled,expected}=input||{};
 if(typeof sessionId!=='string'||!/^[A-Za-z0-9-]{1,150}$/.test(sessionId)||
    typeof enabled!=='boolean'||typeof expected!=='boolean')throw Error('Choose whether to exclude OTS for the active session.');
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(10000))throw Error('Inventory is busy. Try again shortly.');
 try{
  const {row}=invWsSnapshotSession_(sessionId);
  if(String(row.Status).trim().toUpperCase()!=='OPEN')throw Error('The inventory session is no longer active.');
  const current=invSessionOtsExcluded_(sessionId);
  if(current!==enabled){
   if(current!==expected)throw Error('The OTS setting changed. Reload the active session and try again.');
   const properties=PropertiesService.getScriptProperties(),key=invOtsExceptionKey_(sessionId);
   const next=JSON.stringify({enabled,updatedAt:new Date().toISOString(),updatedBy:admin.email});
   properties.setProperty(key,next);
   if(properties.getProperty(key)!==next)throw Error('The OTS setting could not be verified. Reload the active session.');
  }
  return {sessionId,otsExcluded:enabled};
 }finally{lock.releaseLock();}
}
function invReconciliationPreview_(sessionId,lockHeld=false) {
  const {row:session}=invWsSnapshotSession_(sessionId);
  if(String(session.Status).trim().toUpperCase()!=='OPEN')throw Error('There is no active session for this comparison.');
  const split=!!session.GroundedWSSnapshotID;
  const {grounded,latest,legacy}=invErpComparisonSnapshots_(session,invRows_('WSSnapshots'));
  if(!grounded||!latest)throw new Error('WS Baseline Inventory has not been imported for this session.');
  const snapshotId=String(latest.SnapshotID),originalSnapshotId=String(grounded.SnapshotID);
  const productRows=invSessionProductRows_(session,legacy);
  const products=new Map(productRows.map(p=>[String(p.WSItemID),p]));
  const otsExcluded=invSessionOtsExcluded_(sessionId);
  const excludedItems=new Set(otsExcluded?productRows.filter(p=>invOtsItemName_(p.ItemName)).map(p=>String(p.WSItemID)):[]);
  const baselineUnits=new Map();
  const ws=new Map(),originalWs=snapshotId===originalSnapshotId?ws:new Map(),invalid=[],physical={A:new Map(),B:new Map()};
  function add(map,id,amount) {map.set(id,(map.get(id)||0)+amount);}
  let officialRows=0,originalRows=0;
  for(const r of invRows_('WSRows')) {
    const versionId=String(r.SnapshotID);
    if(versionId!==snapshotId&&versionId!==originalSnapshotId)continue;
    if(versionId===snapshotId)officialRows++;
    if(versionId===originalSnapshotId)originalRows++;
    const isOfficial=versionId===snapshotId, target=isOfficial?ws:originalWs;
    const problem=(id,reason)=>{if(isOfficial||split)invalid.push({id,reason,source:isOfficial?'Latest':'Baseline'});};
    const id=String(r.WSItemID),p=products.get(id);
    if(invInventoryItemExcluded_(id))continue;
    if(!p){problem(id,'WS product missing from catalog');continue;}
    const fg=String(p.ClassOfMaterial).toLowerCase()==='finished good';
    const uom=String(r.UOM),n=Number(r.Quantity);
    if(r.Quantity===''||r.Quantity==null||!Number.isFinite(n)||n<0){problem(id,'Invalid WS source quantity');continue;}
    let effective=fg?n:invNormalizeRawQuantity_(uom,n);
    if(fg) {
      const units=Number(p.UnitsPerCase);
      if(uom==='Bottle'&&Number.isSafeInteger(units)&&units>0)effective=n/units;
      else if(uom!=='Case'){problem(id,'Invalid FG WS UOM or case pack');continue;}
    }
    add(target,id,effective);
    if(fg&&versionId===originalSnapshotId){
      if(!baselineUnits.has(id))baselineUnits.set(id,{cases:0,bottles:0});
      baselineUnits.get(id)[uom==='Case'?'cases':'bottles']+=n;
    }
  }
  const officialMeta=invWsVersionMeta_(latest),originalMeta=invWsVersionMeta_(grounded);
  if(!officialRows||!originalRows||(officialMeta&&officialMeta.rows!==officialRows)||(originalMeta&&originalMeta.rows!==originalRows))
    throw Error('A linked WS snapshot has missing or unexpected saved balances.');
  const view=invLocationEntryView_(sessionId,productRows,lockHeld);
  const entries=invLocationEffectiveRows_(view).filter(r=>!excludedItems.has(String(r.WSItemID)));
  const locationMap=invBuildLocationComparison_(sessionId,invLocationRowsWithHistory_(invRows_('Locations'),view.rows),productRows,entries);
  const locations=new Map(locationMap.locations.map(x=>[x.locationId,x]));
  const startedTeams=new Set(),byItemLocation=new Map();
  for(const r of entries) {
    if(String(r.SessionID)!==sessionId||String(r.Status).toUpperCase()!=='ACTIVE')continue;
    const team=String(r.Team).toUpperCase();
    if(!physical[team]){invalid.push({id:String(r.WSItemID),reason:'Unknown team'});continue;}
    const method=String(r.EntryMethod).trim().toUpperCase();
    if(['EMPTY','NO_COUNT'].includes(method)){
      if(String(r.WSItemID||'').trim()||String(r.UOM||'').trim()||r.Quantity===''||r.Quantity==null||Number(r.Quantity)!==0)
        invalid.push({id:String(r.EntryID),reason:'Malformed '+method+' declaration'});
      else if(method==='EMPTY')startedTeams.add(team);
      continue;
    }
    const id=String(r.WSItemID),p=products.get(id);
    if(!p){invalid.push({id,reason:'Count product missing from catalog'});continue;}
    const fg=String(p.ClassOfMaterial).toLowerCase()==='finished good';
    const n=Number(r.Quantity),uom=String(r.UOM);
    if(!Number.isFinite(n)||n<0){invalid.push({id,reason:'Invalid count quantity'});continue;}
    let amount=n;
    if(fg){
      if(uom==='Bottle'&&Number(p.UnitsPerCase)>0)amount=n/Number(p.UnitsPerCase);
      else if(uom!=='Case'){invalid.push({id,reason:'Invalid FG count UOM'});continue;}
    }else if(!INV_RAW_UOMS.includes(uom)||uom!==String(p.DefaultUOM)){
      invalid.push({id,reason:'Invalid raw material count UOM'});continue;
    }
    add(physical[team],id,amount);startedTeams.add(team);
    const locationId=String(r.LocationID||'');
    if(!byItemLocation.has(id))byItemLocation.set(id,new Map());
    const atItem=byItemLocation.get(id);
    if(!atItem.has(locationId))atItem.set(locationId,{locationId,teamA:null,teamB:null});
    const quantities=atItem.get(locationId),key='team'+team;
    quantities[key]=(quantities[key]??0)+amount;
    if(fg){
      const unitsKey='units'+team;
      if(!quantities[unitsKey])quantities[unitsKey]={cases:0,bottles:0};
      quantities[unitsKey][uom==='Case'?'cases':'bottles']+=n;
    }
  }
  const ids=new Set([...originalWs.keys(),...ws.keys(),...physical.A.keys(),...physical.B.keys()]);
  const items=[...ids].map(id=>{
    const a=physical.A.get(id)||0,b=physical.B.get(id)||0,original=originalWs.get(id)||0,official=ws.get(id)||0;
    const matched=startedTeams.size===2&&Math.abs(a-b)<1e-8;
    const product=products.get(id),materialClass=String(product?.ClassOfMaterial||'');
    const fg=materialClass.toLowerCase()==='finished good',excluded=excludedItems.has(id);
    const locationCounts=[...(byItemLocation.get(id)?.values()||[])].map(row=>{
      const location=locations.get(row.locationId);
      const matchedAtLocation=row.teamA!==null&&row.teamB!==null&&Math.abs(row.teamA-row.teamB)<1e-8;
      return {...row,physical:matchedAtLocation?row.teamA:null,
        needsReview:!location||location.invalidCount>0||location.duplicateLocation||location.blankLocation};
    }).sort((a,b)=>a.locationId.localeCompare(b.locationId,undefined,{numeric:true}));
    return {id,name:String(product?.ItemName||''),materialClass,locationCounts,
      ...(fg?{baselineUnits:baselineUnits.get(id)||{cases:0,bottles:0}}:{}),
      unit:fg?'Case':String(product?.DefaultUOM||''),
      ...(excluded?{excludedFromCount:true}:{}),
      teamA:excluded?null:a,teamB:excluded?null:b,teamsMatch:!excluded&&matched,originalWS:original,officialWS:official,
      physical:!excluded&&matched?a:null,originalDifference:!excluded&&matched?a-original:null,difference:!excluded&&matched?a-official:null};
  });
  return {sessionId,snapshotId,originalSnapshotId,locationReadiness:invErpLocationReadiness_(locationMap),snapshotVersion:Number(latest.Version),
    grounded:invWsVersionPublic_(grounded,true),latest:invWsVersionPublic_(latest,true),items,invalid,bothTeamsStarted:startedTeams.size===2,readyForReview:locationMap.allGreen&&invalid.length===0&&items.every(x=>x.excludedFromCount||x.teamsMatch),
    note:'Preview only; zero counts are not proof of a completed location. Location map completion gate is pending.'};
}
function apiInventoryAdminReconciliationPreview(input) {
  invRequireAdmin_();
  const sessionId=String(input&&input.sessionId||'').trim();
  if(!sessionId)throw new Error('Session required.');
  const report=invReconciliationPreview_(sessionId);
  const reviews=invErpReviewByItem_(sessionId,report.originalSnapshotId);
  for(const item of report.items)item.review=reviews.get(item.id)||invErpReviewPublic_();
  return report;
}
