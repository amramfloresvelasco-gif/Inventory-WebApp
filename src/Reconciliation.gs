/** Read-only reconciliation preview. No WS writes, no inventory freeze. */
function invReconciliationPreview_(sessionId) {
  const {row:session}=invWsSnapshotSession_(sessionId);
  const versions=invWsVersionHistory_(session,invRows_('WSSnapshots'));
  if(!versions.length)throw new Error('Original WS snapshot required.');
  const snapshotId=String(versions[0].SnapshotID),originalSnapshotId=String(versions.at(-1).SnapshotID);
  const products=new Map(invSessionProductRows_(session,versions).map(p=>[String(p.WSItemID),p]));
  const ws=new Map(),originalWs=snapshotId===originalSnapshotId?ws:new Map(),invalid=[],physical={A:new Map(),B:new Map()};
  function add(map,id,amount) {map.set(id,(map.get(id)||0)+amount);}
  let officialRows=0,originalRows=0;
  for(const r of invRows_('WSRows')) {
    const versionId=String(r.SnapshotID);
    if(versionId!==snapshotId&&versionId!==originalSnapshotId)continue;
    if(versionId===snapshotId)officialRows++;
    if(versionId===originalSnapshotId)originalRows++;
    const isOfficial=versionId===snapshotId, target=isOfficial?ws:originalWs;
    const problem=(id,reason)=>{if(isOfficial)invalid.push({id,reason});};
    const id=String(r.WSItemID),p=products.get(id);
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
  }
  const officialMeta=invWsVersionMeta_(versions[0]),originalMeta=invWsVersionMeta_(versions.at(-1));
  if(!officialRows||!originalRows||(officialMeta&&officialMeta.rows!==officialRows)||(originalMeta&&originalMeta.rows!==originalRows))
    throw Error('A linked WS snapshot has missing or unexpected saved balances.');
  for(const r of invCorrectionSnapshot_(sessionId)) {
    if(String(r.SessionID)!==sessionId||String(r.Status).toUpperCase()!=='ACTIVE')continue;
    const team=String(r.Team).toUpperCase();
    if(!physical[team]){invalid.push({id:String(r.WSItemID),reason:'Unknown team'});continue;}
    const method=String(r.EntryMethod).trim().toUpperCase();
    if(['EMPTY','NO_COUNT'].includes(method)){
      if(String(r.WSItemID||'').trim()||String(r.UOM||'').trim()||r.Quantity===''||r.Quantity==null||Number(r.Quantity)!==0)
        invalid.push({id:String(r.EntryID),reason:'Malformed '+method+' declaration'});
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
    add(physical[team],id,amount);
  }
  const ids=new Set([...ws.keys(),...physical.A.keys(),...physical.B.keys()]);
  const items=[...ids].map(id=>{
    const a=physical.A.get(id)||0,b=physical.B.get(id)||0,original=originalWs.get(id)||0,official=ws.get(id)||0;
    const matched=Math.abs(a-b)<1e-8;
    return {id,name:String(products.get(id)&&products.get(id).ItemName||''),
      unit:String(products.get(id)&&String(products.get(id).ClassOfMaterial).toLowerCase()==='finished good'?'Case':products.get(id)&&products.get(id).DefaultUOM||''),
      teamA:a,teamB:b,teamsMatch:matched,originalWS:original,officialWS:official,
      physical:matched?a:null,originalDifference:matched?a-original:null,difference:matched?a-official:null};
  });
  return {sessionId,snapshotId,originalSnapshotId,snapshotVersion:Number(versions[0].Version),items,invalid,readyForReview:invalid.length===0&&items.every(x=>x.teamsMatch),
    note:'Preview only; zero counts are not proof of a completed location. Location map completion gate is pending.'};
}
function apiInventoryAdminReconciliationPreview(input) {
  invRequireAdmin_();
  const sessionId=String(input&&input.sessionId||'').trim();
  if(!sessionId)throw new Error('Session required.');
  return invReconciliationPreview_(sessionId);
}
