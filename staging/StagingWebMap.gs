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
  if(typeof invStagingMarkEmpty155_!=='function')throw Error('Staging EMPTY writer unavailable');
  result=invStagingMarkEmpty155_(base);
 }else{
  const products=apiStagingEntryProducts152().products.filter(x=>x.id===request.productId);
  if(products.length!==1)throw Error('Invalid product');
  const p=products[0],q=request.quantity,n=request.pallets,b=request.looseBottles;
  if(![q,n,b].every(Number.isSafeInteger)||q<0||n<1||n>100||b<0||!Number.isSafeInteger(q*n+b)||q*n+b<=0)throw Error('Invalid quantity');
  if(p.category.trim().toLowerCase()==='finished good'){
   if(!apiStagingSubmissionReadiness154().pallet)throw Error('Staging pallet writer unavailable');
   result=invStagingSavePallet155_({...base,productId:p.id,parentSubmissionId:base.entryId,pallets:q?n:0,casesPerPallet:q,partialCases:0,looseBottles:b});
  }else{
   if(b!==0)throw Error('Loose bottles require finished goods');
   if(typeof invStagingSaveCount155_!=='function')throw Error('Staging material writer unavailable');
   result=invStagingSaveCount155_({...base,productId:p.id,uom:p.uom,quantity:q*n});
  }
 }
 if(!result||result.ok!==true)throw Error('Submission not acknowledged; retry same ID');
 return {ok:true,duplicate:!!result.duplicate,elapsedMs:Date.now()-started};
}
function apiStagingSubmissionReadiness154(){
 invAssertStagingOnly_();invRequireAdmin_();
 return {stagingOnly:true,pallet:typeof invPlanPalletChildren_==='function'&&typeof invPalletIntent_==='function'&&typeof invPalletJournalDecision_==='function'&&typeof invPalletJournalRows_==='function'&&typeof invPalletJournalPrepare_==='function'&&typeof invPalletJournalStatus_==='function'&&typeof invClassifyPalletFamily_==='function',material:typeof invStagingSaveCount155_==='function',empty:typeof invStagingMarkEmpty155_==='function'};
}

/** Isolated copies of current repository writers; preserve remote legacy modules. */
function invStagingSelectedTeam155_(request){invAssertStagingOnly_();invRequireAdmin_();if(!request||!['A','B'].includes(request.team))throw Error('Select Count A or B');return request.team;}
function invStagingSaveCount155_(request) {
  const started=Date.now(), user=invUser_(), team=invStagingSelectedTeam155_(request);
  if(!request || typeof request!=='object') throw new Error('Missing count.');
  const sessionId=String(request.sessionId||'').trim();
  const locationId=String(request.locationId||'').trim();
  const productId=String(request.productId||'').trim();
  const uom=String(request.uom||'').trim();
  const entryId=String(request.entryId||'').trim();
  const rawQuantity=request.quantity;
  // Reject coercions such as whitespace, booleans, arrays and exponential strings.
  if(typeof rawQuantity!=='number' &&
     (typeof rawQuantity!=='string'||!/^[0-9]+$/.test(rawQuantity.trim())))
    throw new Error('Quantity must be a nonnegative integer.');
  if(typeof rawQuantity==='string' && !rawQuantity.trim())
    throw new Error('Quantity is required.');
  const quantity=Number(rawQuantity);
  const entryMethod=String(request.entryMethod||'Manual').trim();
  if(!['Manual','Barcode','QR'].includes(entryMethod))
    throw new Error('Invalid count entry method. Use the EMPTY action to declare an empty location.');
  if(request.quantity===''||request.quantity===null||request.quantity===undefined)
    throw new Error('Quantity is required.');
  if(!/^[a-zA-Z0-9_-]{12,100}$/.test(entryId)) throw new Error('Invalid submission ID.');
  if(!Number.isSafeInteger(quantity) || quantity<0) throw new Error('Quantity must be a nonnegative integer.');
  if(!uom || uom.length>40) throw new Error('Invalid unit.');
  if(!sessionId || !locationId || !productId) throw new Error('Missing required field.');
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(15000)) throw new Error('Inventory busy; retry the same submission.');
  try {
    invSession_(sessionId);
    const ref=invReference_();
    const locations=ref.locations.filter(x=>String(x.LocationID)===locationId);
    const products=ref.products.filter(x=>String(x.WSItemID)===productId);
    if(locations.length!==1 || products.length!==1)
      throw new Error('Location or product missing or duplicated in active reference data.');
    const product=products[0];
    const cls=String(product.ClassOfMaterial).toLowerCase();
    if(cls==='finished good') {
      if(!['Case','Bottle'].includes(uom)) throw new Error('Finished goods use Case or Bottle.');
      const perCase=Number(product.UnitsPerCase);
      if(product.UnitsPerCase===''||product.UnitsPerCase===null||
         !Number.isSafeInteger(perCase)||perCase<=0)
        throw new Error('Missing or invalid units-per-case conversion.');
    } else {
      const configured=String(product.DefaultUOM||'').trim();
      if(!configured) throw new Error('Material UOM has not been verified.');
      if(!['Each','Pounds','Gallons'].includes(configured)) throw new Error('Unsupported raw-material UOM.');
      if(uom!==configured) throw new Error('Material must be counted in its configured UOM: '+configured);
    }
    const sheet=invSheet_('CountEntries'), last=sheet.getLastRow();
    const existingEntries=invRows_('CountEntries');
    const existingId=existingEntries.find(x=>String(x.EntryID)===entryId);
    if(existingId){
      if(String(existingId.SessionID)!==sessionId||String(existingId.LocationID)!==locationId||
         String(existingId.Team).toUpperCase()!==team||
         String(existingId.WSItemID)!==productId||String(existingId.UOM)!==uom||
         Number(existingId.Quantity)!==quantity||
         String(existingId.EnteredBy).trim().toLowerCase()!==user.email||
         String(existingId.EntryMethod)!==entryMethod)
        throw new Error('Submission ID already used for another count.');
      if(String(existingId.Status).toUpperCase()!=='ACTIVE')
        throw new Error('Submission was removed; use a new submission ID for a new count.');
      return {ok:true,entryId,duplicate:true};
    }
    if(existingEntries.some(x=>String(x.SessionID)===sessionId&&
      String(x.LocationID)===locationId&&String(x.Team).toUpperCase()===team&&
      String(x.Status).toUpperCase()==='ACTIVE'&&
      String(x.EntryMethod).toUpperCase()==='EMPTY'))
      throw new Error('Location marked EMPTY by your team; remove EMPTY before counting items.');
    const row=[entryId,sessionId,team,locationId,productId,uom,quantity,'',1,
      user.email,new Date(),entryMethod,
      String(request.notes||'').slice(0,500),'ACTIVE'];
    sheet.getRange(last+1,1,1,row.length).setValues([row]);
    return {ok:true,entryId,duplicate:false,elapsedMs:Date.now()-started};
  } finally { lock.releaseLock(); }
}
/** A team may mark a location EMPTY only when it has no active item entries there. */
function invStagingMarkEmpty155_(request) {
  const started=Date.now(),user=invUser_(),team=invStagingSelectedTeam155_(request);
  const sessionId=String(request&&request.sessionId||'').trim();
  const locationId=String(request&&request.locationId||'').trim();
  const entryId=String(request&&request.entryId||'').trim();
  if(!/^[a-zA-Z0-9_-]{12,100}$/.test(entryId))throw new Error('Invalid submission ID.');
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(15000))throw new Error('Inventory busy; retry.');
  try {
    invSession_(sessionId);
    if(invReference_().locations.filter(x=>String(x.LocationID)===locationId).length!==1)
      throw new Error('Location missing or duplicated in active reference data.');
    const entries=invRows_('CountEntries');
    const existing=entries.find(x=>String(x.EntryID)===entryId);
    if(existing) {
      if(String(existing.SessionID)!==sessionId||String(existing.LocationID)!==locationId||
         String(existing.Team)!==team||String(existing.EntryMethod).toUpperCase()!=='EMPTY'||
         String(existing.EnteredBy).toLowerCase()!==user.email)
        throw new Error('Submission ID already used for another entry.');
      if(String(existing.Status).toUpperCase()!=='ACTIVE')
        throw new Error('EMPTY submission was removed; use a new submission ID.');
      return {ok:true,entryId,duplicate:true};
    }
    const own=entries.filter(x=>String(x.SessionID)===sessionId&&
      String(x.LocationID)===locationId&&String(x.Team).toUpperCase()===team&&
      String(x.Status).toUpperCase()==='ACTIVE');
    if(entries.some(x=>String(x.SessionID)===sessionId&&
      String(x.LocationID)===locationId&&String(x.Team).toUpperCase()===team&&
      String(x.Status).toUpperCase()==='ACTIVE'&&
      String(x.EntryMethod).toUpperCase()!=='EMPTY'))
      throw new Error('This team has item counts here; remove those before marking EMPTY.');
    if(own.some(x=>String(x.EntryMethod).toUpperCase()==='EMPTY'))
      return {ok:true,entryId:String(own[0].EntryID),alreadyEmpty:true};
    const sheet=invSheet_('CountEntries');
    sheet.getRange(sheet.getLastRow()+1,1,1,14).setValues([[
      entryId,sessionId,team,locationId,'','',0,'',1,user.email,new Date(),
      'EMPTY','','ACTIVE'
    ]]);
    return {ok:true,entryId,elapsedMs:Date.now()-started};
  }finally{lock.releaseLock();}
}

/** Private pallet family persistence. Not exposed as an RPC until production approval.
 * Holds a script lock for validation, idempotency classification and a single
 * rectangular Sheets write. Partial families fail closed for manual recovery.
 */
function invStagingSavePallet155_(request) {
  if(!request||typeof request!=='object')throw new Error('Missing pallet submission.');
  const user=invUser_(),team=invStagingSelectedTeam155_(request);
  const sessionId=String(request.sessionId||'').trim();
  const locationId=String(request.locationId||'').trim();
  const productId=String(request.productId||'').trim();
  const entryMethod=String(request.entryMethod||'Manual');
  const notes=String(request.notes||'');
  if(!sessionId||!locationId||!productId)throw new Error('Session, location and product required.');
  if(!['Manual','Barcode','QR'].includes(entryMethod))throw new Error('Invalid entry method.');
  if(notes.length>500)throw new Error('Notes exceed 500 characters.');
  const family=invPlanPalletChildren_({
    parentSubmissionId:request.parentSubmissionId,
    pallets:request.pallets,casesPerPallet:request.casesPerPallet,
    partialCases:request.partialCases,looseBottles:request.looseBottles
  });
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(15000))throw new Error('Inventory busy; retry with same parent ID.');
  try {
    invSession_(sessionId);
    const ref=invReference_();
    if(ref.locations.filter(x=>String(x.LocationID)===locationId).length!==1)
      throw new Error('Invalid or duplicated active location.');
    const products=ref.products.filter(x=>String(x.WSItemID)===productId);
    if(products.length!==1)throw new Error('Invalid or duplicated active product.');
    const product=products[0];
    if(String(product.ClassOfMaterial).trim().toLowerCase()!=='finished good')
      throw new Error('Pallet family is only available for finished goods.');
    const pack=Number(product.UnitsPerCase);
    if(product.UnitsPerCase===''||product.UnitsPerCase===null||
       !Number.isSafeInteger(pack)||pack<=0)
      throw new Error('Missing or invalid units per case.');
    const existing=invRows_('CountEntries');
    const scope={sessionId,locationId,productId,team,email:user.email,entryMethod,notes};
    // Journal intent must be durable before any physical child record is written.
    // An unjournaled existing family is an orphan and must never be acknowledged.
    const intent=invPalletIntent_(request,{email:user.email,team});
    const journalDecision=invPalletJournalDecision_(intent,invPalletJournalRows_());
    if(journalDecision.action==='BLOCK')
      throw new Error('Pallet journal '+journalDecision.reason+'; administrator review required.');
    const state=invClassifyPalletFamily_(family,existing,scope);
    if(journalDecision.action==='WRITE_INTENT'&&state.state!=='EMPTY')
      throw new Error('Orphan pallet children without original intent; administrator review required.');
    if(state.state==='COMPLETE') {
      // A complete set of child rows is not enough: its original durable
      // intent must still exist and match before acknowledging a retry.
      if(journalDecision.action!=='INSPECT_CHILDREN')
        throw new Error('Pallet journal missing original intent; administrator review required.');
      const verifiedJournal=invPalletJournalStatus_(intent,existing,scope);
      if(verifiedJournal.status!=='COMPLETE')
        throw new Error('Pallet journal retry verification failed: '+verifiedJournal.status);
      return {ok:true,duplicate:true,parentSubmissionId:family.parentSubmissionId,
        childCount:family.childCount,totalCases:family.totalCases,
        totalLooseBottles:family.totalLooseBottles};
    }
    if(state.state!=='EMPTY')throw new Error('Pallet family '+state.state+
      '; do not resubmit with a different ID. Contact administrator.');
    if(existing.some(x=>String(x.EntryID)===family.parentSubmissionId))
      throw new Error('Parent ID already used as a physical count.');
    if(existing.some(x=>String(x.SessionID)===sessionId&&
      String(x.LocationID)===locationId&&String(x.Team).toUpperCase()===team&&
      String(x.Status).toUpperCase()==='ACTIVE'&&
      String(x.EntryMethod).toUpperCase()==='EMPTY'))
      throw new Error('Remove your team EMPTY entry before counting items.');
    invPalletJournalPrepare_(intent);
    const prepared=invPalletJournalStatus_(intent,existing,scope);
    if(prepared.status!=='PREPARED')
      throw new Error('Pallet journal is not ready for child writes: '+prepared.status);
    const sheet=invSheet_('CountEntries'),start=sheet.getLastRow()+1;
    const timestamp=new Date();
    const rows=family.children.map(child=>[
      child.entryId,sessionId,team,locationId,productId,child.uom,
      child.quantity,family.parentSubmissionId,1,user.email,timestamp,
      entryMethod,notes,'ACTIVE'
    ]);
    sheet.getRange(start,1,rows.length,14).setValues(rows);
    // A Sheets write acknowledgement is not proof that every child persisted.
    // Verify the complete family while still holding the same script lock.
    const verified=invClassifyPalletFamily_(family,invRows_('CountEntries'),scope);
    if(verified.state!=='COMPLETE')
      throw new Error('Pallet family write could not be verified ('+verified.state+
        '). Do not retry with a different parent ID; contact administrator.');
    const finalJournal=invPalletJournalStatus_(intent,invRows_('CountEntries'),scope);
    if(finalJournal.status!=='COMPLETE')
      throw new Error('Pallet journal final verification failed: '+finalJournal.status);
    return {ok:true,duplicate:false,parentSubmissionId:family.parentSubmissionId,
      childCount:family.childCount,totalCases:family.totalCases,
      totalLooseBottles:family.totalLooseBottles};
  }finally{lock.releaseLock();}
}

function testStagingSubmissionReadiness155(){
 invAssertStagingOnly_();invRequireAdmin_();
 const r=apiStagingSubmissionReadiness154();
 const locations=apiStagingEntryLocations153().locations;
 const products=apiStagingEntryProducts152().products;
 invSession_('STAGING-SESSION-001');
 if(invStagingSelectedTeam155_({team:'A'})!=='A'||invStagingSelectedTeam155_({team:'B'})!=='B')throw Error('Team selection failed');
 let rejected=false;try{invStagingSelectedTeam155_({team:'C'});}catch(e){rejected=true;}
 if(!rejected)throw Error('Invalid team accepted');
 const result={phase:'STAGING_SUBMISSION_READINESS',...r,locations:locations.length,products:products.length,databaseWrites:0};
 console.log(JSON.stringify(result));return result;
}
