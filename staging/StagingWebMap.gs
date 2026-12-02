/** Isolated staging web map. Read-only; never deploy to production. */
function doGet(e) {
  invAssertStagingOnly_();
  invRequireAdmin_();
  const preview=Boolean(e&&e.parameter&&e.parameter.view==='entry');
  return HtmlService.createHtmlOutputFromFile(preview?'StagingEntryPreview':'StagingMap')
    .setTitle(preview?'BMD Inventory — STAGING Entry Preview':'BMD Inventory — STAGING Map');
}
/** Stage 143: pure, fail-closed integrity gate for map locations. */
function invStagingMapIntegrity143_(locations,entries,sessionId) {
  const ids=new Set(),duplicateLocationIds=[],invalidEntries=[];
  for(const l of locations) {
    const id=String(l.LocationID).trim();
    if(!id||ids.has(id))duplicateLocationIds.push(id||'(blank)');
    ids.add(id);
  }
  for(const e of entries) {
    if(String(e.SessionID)!==sessionId||String(e.Status).toUpperCase()!=='ACTIVE')continue;
    const id=String(e.LocationID).trim();
    if(!ids.has(id))invalidEntries.push({entryId:String(e.EntryID),locationId:id,reason:'Unknown or inactive location'});
  }
  return {ok:duplicateLocationIds.length===0&&invalidEntries.length===0,
    duplicateLocationIds,invalidEntries};
}
/** Stage 144: reject duplicate active entry IDs, invalid teams and unknown products.
 * Only the requested session's active entries participate.
 */
function invStagingMapEntryIntegrity144_(entries,products,sessionId) {
  const active=entries.filter(e=>String(e.SessionID)===sessionId&&String(e.Status).toUpperCase()==='ACTIVE');
  const ids=new Set(),productCounts=new Map(),invalidEntries=[];
  for(const p of products) {
    if(String(p.Active).toLowerCase()!=='true')continue;
    const id=String(p.WSItemID).trim();
    productCounts.set(id,(productCounts.get(id)||0)+1);
  }
  for(const e of active) {
    const id=String(e.EntryID).trim(),team=String(e.Team).toUpperCase();
    const empty=String(e.EntryMethod).toUpperCase()==='EMPTY';
    const product=String(e.WSItemID).trim();
    let reason='';
    if(!id||ids.has(id))reason='Blank or duplicate active EntryID';
    else if(!['A','B'].includes(team))reason='Invalid team';
    else if(!empty&&productCounts.get(product)!==1)reason='Missing or duplicate active product';
    else if(empty&&product)reason='EMPTY declaration references product';
    if(reason)invalidEntries.push({entryId:id,locationId:String(e.LocationID),reason});
    ids.add(id);
  }
  return {ok:invalidEntries.length===0,invalidEntries};
}
/** Stage 144: pure fail-closed map entry integrity cases. */
function testStagingMapEntryIntegrity144() {
  invAssertStagingOnly_();invRequireAdmin_();
  const product={WSItemID:'FG',Active:true};
  const row=(id,team='A',item='FG')=>({EntryID:id,Team:team,WSItemID:item,
    EntryMethod:'Manual',SessionID:'S',Status:'ACTIVE',LocationID:'L'});
  const scenarios=[
    ['valid',[row('E')],[product],true],
    ['duplicate entry',[row('E'),row('E')],[product],false],
    ['blank entry',[row('')],[product],false],
    ['invalid team',[row('E','C')],[product],false],
    ['unknown product',[row('E','A','OTHER')],[product],false],
    ['duplicate product',[row('E')],[product,product],false],
    ['deleted duplicate ignored',[row('E'),{...row('E'),Status:'DELETED'}],[product],true],
    ['other session ignored',[row('E'),{...row('E'),SessionID:'OTHER'}],[product],true],
    ['empty declaration', [{...row('E','B',''),EntryMethod:'EMPTY'}],[product],true],
    ['empty with product', [{...row('E'),EntryMethod:'EMPTY'}],[product],false]
  ];
  for(const [name,rows,products,expected] of scenarios) {
    const result=invStagingMapEntryIntegrity144_(rows,products,'S');
    if(result.ok!==expected)throw Error('FAIL '+name+': '+JSON.stringify(result));
  }
  const result={phase:'STAGING_MAP_ENTRY_INTEGRITY_144',stagingOnly:true,
    readOnly:true,databaseWrites:0,pureScenariosPassed:scenarios.length};
  console.log(JSON.stringify(result));return result;
}

function apiStagingMapReadOnly142() {
  invAssertStagingOnly_();
  invRequireAdmin_();
  const sessionId='STAGING-SESSION-001';
  invSession_(sessionId);
  const locations=invRows_('Locations').filter(x=>String(x.Active).toLowerCase()==='true');
  const entries=invRows_('CountEntries');
  const integrity=invStagingMapIntegrity143_(locations,entries,sessionId);
  const entryIntegrity=invStagingMapEntryIntegrity144_(entries,invRows_('ProductIndex'),sessionId);
  integrity.invalidEntries.push(...entryIntegrity.invalidEntries);
  integrity.ok=integrity.ok&&entryIntegrity.ok;
  // Never publish a reassuring green card when the location index is corrupt.
  if(!integrity.ok)return {stagingOnly:true,readOnly:true,databaseWrites:0,
    sessionId,cards:[],integrity};
  const cards=locations.map(l=>{
    const locationId=String(l.LocationID);
    const status=invStagingLocationMapStatus140_(sessionId,locationId);
    const active=entries.filter(x=>String(x.SessionID)===sessionId&&String(x.LocationID)===locationId&&String(x.Status).toUpperCase()==='ACTIVE');
    const a=active.filter(x=>String(x.Team).toUpperCase()==='A').length;
    const b=active.filter(x=>String(x.Team).toUpperCase()==='B').length;
    const color=status.status==='MATCHED'?'green':status.status==='MISMATCH'?'red':status.status==='IN_PROGRESS'?'yellow':'neutral';
    return {locationId,warehouse:String(l.Warehouse),bay:String(l.Bay),color,status:status.status,entryCountA:a,entryCountB:b,mismatchCount:status.mismatchCount};
  });
  return {stagingOnly:true,readOnly:true,databaseWrites:0,sessionId,cards,integrity};
}
/** Stage 143 pure tests; no spreadsheet mutation. */
function testStagingMapIntegrity143() {
  invAssertStagingOnly_();
  invRequireAdmin_();
  const loc=id=>({LocationID:id});
  const row=(id,location)=>({EntryID:id,SessionID:'S',Status:'ACTIVE',LocationID:location});
  const scenarios=[
    {name:'valid',l:[loc('L')],e:[row('E','L')],ok:true},
    {name:'unknown active location',l:[loc('L')],e:[row('E','OTHER')],ok:false},
    {name:'duplicate location',l:[loc('L'),loc('L')],e:[],ok:false},
    {name:'blank location',l:[loc('')],e:[],ok:false},
    {name:'deleted orphan ignored',l:[loc('L')],e:[{...row('E','OTHER'),Status:'DELETED'}],ok:true},
    {name:'other session ignored',l:[loc('L')],e:[{...row('E','OTHER'),SessionID:'OTHER'}],ok:true}
  ];
  for(const s of scenarios) {
    const r=invStagingMapIntegrity143_(s.l,s.e,'S');
    if(r.ok!==s.ok)throw Error('FAIL '+s.name+': '+JSON.stringify(r));
  }
  const result={phase:'STAGING_MAP_INTEGRITY_143',stagingOnly:true,
    readOnly:true,databaseWrites:0,pureScenariosPassed:scenarios.length};
  console.log(JSON.stringify(result));return result;
}

/** Stage 150: admin-only staging location reference; no counts or writes. */
function apiStagingEntryLocations150(){
 invAssertStagingOnly_();invRequireAdmin_();
 const rows=invRows_('Locations').filter(x=>String(x.Active).toLowerCase()==='true');
 const ids=new Set();
 const locations=rows.map(x=>{
  const locationId=String(x.LocationID||'').trim(),warehouse=String(x.Warehouse||'').trim(),bay=String(x.Bay||'').trim();
  if(!locationId||!warehouse||!bay||ids.has(locationId))throw Error('Invalid active staging location index');
  ids.add(locationId);return {locationId,warehouse,bay};
 });
 return {stagingOnly:true,readOnly:true,databaseWrites:0,locations};
}

/** Stage 152: isolated admin preview catalog; no count data or writes. */
function apiStagingEntryProducts152(){
 invAssertStagingOnly_();invRequireAdmin_();
 const seen=new Set(),ids=new Set();
 const products=invRows_('ProductIndex').filter(x=>String(x.Active).toLowerCase()==='true').map(x=>{
  const id=String(x.WSItemID||'').trim(),barcode=String(x.Barcode||'').trim(),name=String(x.ItemName||'').trim(),category=String(x.ClassOfMaterial||'').trim(),uom=String(x.DefaultUOM||'').trim();
  if(!id||!barcode||!name||!category||!uom||seen.has(barcode)||ids.has(id))throw Error('Invalid or duplicate active staging product reference');
  seen.add(barcode);ids.add(id);
  return {id,barcode,name,category,uom,unitsPerCase:String(x.UnitsPerCase||'')};
 });
 return {stagingOnly:true,readOnly:true,databaseWrites:0,products};
}

/** Stage 153: validate active location references before exposing barcode lookup. */
function invStagingLocationIndex153_(rows){
 const ids=new Set(),codes=new Set();
 const locations=rows.filter(x=>String(x.Active).toLowerCase()==='true').map(x=>{
  const locationId=String(x.LocationID||'').trim(),warehouse=String(x.Warehouse||'').trim(),bay=String(x.Bay||'').trim(),barcode=locationId;
  if(!locationId||!warehouse||!bay||!barcode||ids.has(locationId)||codes.has(barcode))throw Error('Invalid or duplicate active staging location reference');
  ids.add(locationId);codes.add(barcode);return {locationId,warehouse,bay,barcode};
 });
 return locations;
}
function apiStagingEntryLocations153(){
 invAssertStagingOnly_();invRequireAdmin_();
 return {stagingOnly:true,readOnly:true,databaseWrites:0,locations:invStagingLocationIndex153_(invRows_('Locations'))};
}
function testStagingLocationIndex153(){
 invAssertStagingOnly_();invRequireAdmin_();
 const row={LocationID:'L1',Warehouse:'W',Bay:'B',Active:true};
 const cases=[[[row],true],[[row,{...row,LocationID:'L2'}],true],[[row,{...row}],false],[[{...row,LocationID:''}],false],[[row,{...row,Active:false}],true],[[{...row,Bay:''}],false]];
 for(const [rows,expected] of cases){let ok=true;try{invStagingLocationIndex153_(rows);}catch(e){ok=false;}if(ok!==expected)throw Error('Location index scenario failed');}
 const result={phase:'STAGING_LOCATION_INDEX_153',stagingOnly:true,readOnly:true,databaseWrites:0,pureScenariosPassed:cases.length};console.log(JSON.stringify(result));return result;
}

/** Stage 153 diagnostic: inspect actual staging location reference without writes. */
function diagnoseStagingLocationIndex153(){
 invAssertStagingOnly_();invRequireAdmin_();
 const rows=invRows_('Locations'),active=rows.filter(x=>String(x.Active).toLowerCase()==='true');
 const ids=new Set(),codes=new Set(),issues=[];
 active.forEach((x,i)=>{
  const id=String(x.LocationID||'').trim(),barcode=id,reasons=[];
  if(!id)reasons.push('Missing LocationID');else if(ids.has(id))reasons.push('Duplicate LocationID');
  if(!barcode)reasons.push('Missing Barcode');else if(codes.has(barcode))reasons.push('Duplicate Barcode');
  if(!String(x.Warehouse||'').trim())reasons.push('Missing Warehouse');
  if(!String(x.Bay||'').trim())reasons.push('Missing Bay');
  ids.add(id);codes.add(barcode);
  if(reasons.length)issues.push({activeIndex:i,locationId:id,barcode,reasons});
 });
 const result={phase:'STAGING_LOCATION_DIAGNOSTIC_153',stagingOnly:true,readOnly:true,databaseWrites:0,activeCount:active.length,fields:rows.length?Object.keys(rows[0]):[],issues};
 console.log(JSON.stringify(result));return result;
}

/** Stage 154: staging-only submission adapter. Admin tester only. */
function apiStagingSubmit154(request){
 invAssertStagingOnly_();invRequireAdmin_();
 const started=Date.now();
 if(!request||!['A','B'].includes(request.team)||!['COUNT','EMPTY'].includes(request.mode))throw Error('Invalid count selection');
 if(!/^[a-zA-Z0-9_-]{12,80}$/.test(request.entryId||''))throw Error('Invalid submission ID');
 const sessionId='STAGING-SESSION-001',locationId=String(request.locationId||'');
 invSession_(sessionId);
 if(invStagingLocationIndex153_(invRows_('Locations')).filter(x=>x.locationId===locationId).length!==1)throw Error('Invalid location');
 const base={sessionId,locationId,team:request.team,entryId:request.entryId,entryMethod:'Barcode',notes:String(request.notes||'')};
 if(base.notes.length>500)throw Error('Notes exceed 500 characters');
 let result;
 if(request.mode==='EMPTY'){
  if(typeof apiInventoryMarkEmpty!=='function')throw Error('Staging EMPTY writer unavailable');
  result=apiInventoryMarkEmpty(base);
 }else{
  const products=apiStagingEntryProducts152().products.filter(x=>x.id===request.productId);
  if(products.length!==1)throw Error('Invalid product');
  const p=products[0],q=request.quantity,n=request.pallets,b=request.looseBottles;
  if(![q,n,b].every(Number.isSafeInteger)||q<0||n<1||n>100||b<0||!Number.isSafeInteger(q*n)||q*n+b<=0)throw Error('Invalid quantity');
  if(p.category.trim().toLowerCase()==='finished good'){
   if(typeof invSavePalletFamilyPrivate_!=='function')throw Error('Staging pallet writer unavailable');
   result=invSavePalletFamilyPrivate_({...base,productId:p.id,parentSubmissionId:base.entryId,pallets:q?n:0,casesPerPallet:q,partialCases:0,looseBottles:b});
  }else{
   if(b!==0)throw Error('Loose bottles require finished goods');
   if(typeof apiInventorySaveCount!=='function')throw Error('Staging material writer unavailable');
   result=apiInventorySaveCount({...base,productId:p.id,uom:p.uom,quantity:q*n});
  }
 }
 if(!result||result.ok!==true)throw Error('Submission not acknowledged; retry same ID');
 return {ok:true,duplicate:!!result.duplicate,elapsedMs:Date.now()-started};
}
function apiStagingSubmissionReadiness154(){
 invAssertStagingOnly_();invRequireAdmin_();
 return {stagingOnly:true,pallet:typeof invSavePalletFamilyPrivate_==='function',material:typeof apiInventorySaveCount==='function',empty:typeof apiInventoryMarkEmpty==='function'};
}
