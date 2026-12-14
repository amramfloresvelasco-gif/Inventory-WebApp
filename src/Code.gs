/** BMD Inventory — isolated Google Apps Script backend, phase 1.
 * Deploy as a standalone Apps Script web app with an authenticated Workspace
 * identity; never deploy with anonymous access.
 */
const INV_DB_ID = '12teaGz7z2Ems-Elqz5vHv1Z8S5aV4kJMJrnBxlMYQ5Y';
const INV_SPLIT_SESSION_HEADERS=['CatalogSnapshotID','GroundedWSSnapshotID','LatestWSSnapshotID'];
const INV_HEADERS = {
  AppUsers: ['Email','Role','Status','AssignedTeam','TeamLocked','UpdatedAt','UpdatedBy'],
  InventorySessions: ['SessionID','InventoryDate','Status','CreatedAt','CreatedBy','FrozenAt','FrozenBy','OriginalWSSnapshotID','UpdatedWSSnapshotID','Notes'],
  Locations: ['LocationID','Warehouse','Bay','LocationType','Active','SortOrder'],
  ProductIndex: ['WSItemID','ItemName','ClassOfMaterial','Barcode','UnitsPerCase','DefaultUOM','Source','SourceUpdatedAt','Active'],
  CountEntries: ['EntryID','SessionID','Team','LocationID','WSItemID','UOM','Quantity','ParentEntryID','PalletMultiplier','EnteredBy','EnteredAt','EntryMethod','Notes','Status'],
  WSSnapshots: ['SnapshotID','SessionID','SnapshotType','UploadedAt','UploadedBy','SourceTimestamp','Version','Status','Notes'],
  WSRows: ['SnapshotID','WSItemID','Warehouse','UOM','Quantity','ItemName','ClassOfMaterial'],
  LocationStatus: ['SessionID','LocationID','TeamAStarted','TeamBStarted','Status','MismatchCount','LastUpdatedAt'],
  CountEntryAudit: ['AuditID','EntryID','SessionID','Action','OldValue','NewValue','Reason','ChangedBy','ChangedAt']
};
function invSheet_(name) {
  const s = SpreadsheetApp.openById(INV_DB_ID).getSheetByName(name);
  if (!s) throw new Error('Missing database tab: ' + name);
  return s;
}
function invRows_(name) {
  const sheet = invSheet_(name), last = sheet.getLastRow();
  if (last < 2) return [];
  let headers=INV_HEADERS[name];
  const baseWidth=headers.length;
  const extended=name==='InventorySessions'&&sheet.getMaxColumns?.()>=baseWidth+INV_SPLIT_SESSION_HEADERS.length;
  const actual=sheet.getRange(1,1,1,extended?baseWidth+INV_SPLIT_SESSION_HEADERS.length:baseWidth).getDisplayValues()[0];
  if(actual.slice(0,baseWidth).join('|')!==headers.join('|'))throw Error('Unexpected schema: '+name);
  if(extended){
    const extra=actual.slice(baseWidth);
    if(extra.join('|')===INV_SPLIT_SESSION_HEADERS.join('|'))headers=[...headers,...INV_SPLIT_SESSION_HEADERS];
    else if(extra.some(Boolean))throw Error('Unexpected schema: InventorySessions snapshot links');
  }
  return sheet.getRange(2,1,last-1,headers.length).getValues().map(row =>
    Object.fromEntries(headers.map((key,i) => [key,row[i]])));
}
function invEmail_() {
  const email = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  if (!email) throw new Error('Workspace identity unavailable. Sign in with an authorized account.');
  return email;
}
function invUser_() {
  const email = invEmail_();
  const users = invRows_('AppUsers').filter(r => String(r.Email).trim().toLowerCase() === email);
  if (users.length !== 1 || String(users[0].Status).trim().toLowerCase() !== 'active')
    throw new Error('Your Inventory account is not active or is not configured.');
  const role = String(users[0].Role).trim().toLowerCase();
  if (!['administrator','counter'].includes(role)) throw new Error('Invalid Inventory role.');
  return {email, role};
}
function invRequireAdmin_() {
  const u=invUser_();
  if (u.role !== 'administrator') throw new Error('Administrator permission required.');
  return u;
}
/** Separate employee rollout from account provisioning. Absent or invalid is off. */
function invCounterReleaseEnabled_() {
  return PropertiesService.getScriptProperties().getProperty('INVENTORY_COUNTER_COUNTS_RELEASED')==='true';
}
function invRequireCounts_() {
  const user=invUser_();
  if(user.role!=='administrator'&&!invCounterReleaseEnabled_())
    throw new Error('Employee counting has not been released.');
  return user;
}
function invCountSelection_(request) {
  const team=String(request&&request.team||'').trim().toUpperCase();
  if(!['A','B'].includes(team))throw new Error('Select Count A or Count B.');
  return team;
}
function invSession_(sessionId) {
  const matches=invRows_('InventorySessions').filter(r=>String(r.SessionID)===String(sessionId));
  if (matches.length!==1) throw new Error('Inventory session not found.');
  if (String(matches[0].Status).toUpperCase()!=='OPEN') throw new Error('Inventory session is not open.');
  return matches[0];
}
function invCatalogPointer_(session){
  return String(session?.CatalogSnapshotID||session?.UpdatedWSSnapshotID||session?.OriginalWSSnapshotID||'').trim();
}
function invReferenceCacheKey_(session){
  const pointer=invCatalogPointer_(session);
  return pointer?'inv_reference_v2:'+pointer:'inv_reference_v2';
}
function invSessionProductRows_(session,versions){
  return invCatalogPointer_(session)?invCatalogForSession_(session,versions):invRows_('ProductIndex');
}
// Case Label remains in the product catalog and source history but is not inventory-countable.
function invInventoryItemExcluded_(id){return String(id??'').trim()==='80439';}
function invReference_(session, timing) {
  const cache=CacheService.getScriptCache(), key=invReferenceCacheKey_(session), started=Date.now();
  // Location availability must be fresh, including when saving from a stale counter tab.
  const locations=invRows_('Locations').filter(r=>String(r.Active).toLowerCase()==='true');
  const catalogStarted=Date.now(), headers=INV_HEADERS.ProductIndex;
  let products, cacheState='miss';
  try{
    const hit=cache.get(key);
    if(hit){
      const text=hit.startsWith('gz:')?Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(hit.slice(3)),'application/gzip')).getDataAsString('UTF-8'):hit;
      const rows=JSON.parse(text);
      if(Array.isArray(rows)&&rows.every(row=>Array.isArray(row)&&row.length===headers.length)){
        products=rows.map(row=>Object.fromEntries(headers.map((key,i)=>[key,row[i]])));
        cacheState='hit';
      }
    }
  }catch(_){/* A cache read or bad payload must not block fresh data. */}
  if(!products){
    products=invSessionProductRows_(session).filter(r=>String(r.Active).toLowerCase()==='true'&&!invInventoryItemExcluded_(r.WSItemID));
    // Store values once; repeating all nine field names per product exceeded the cache budget.
    const packed=JSON.stringify(products.map(row=>headers.map(key=>row[key])));
    try{
      const value=packed.length>70000?'gz:'+Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(packed,'application/json')).getBytes()):packed;
      cache.put(key,value,300);
    }catch(_){cacheState='uncached';}
  }
  if(timing)Object.assign(timing,{locationsMs:catalogStarted-started,catalogMs:Date.now()-catalogStarted,catalogCache:cacheState});
  return {locations,products:products.filter(p=>!invInventoryItemExcluded_(p.WSItemID))};
}
function apiInventoryBootstrap() {
  const user=invUser_();
  // Non-administrator landing screens need only navigation state, not the catalog.
  if(user.role!=='administrator')return {user:{role:user.role},countAccess:invCounterReleaseEnabled_(),
    locations:[],products:[],sessions:[]};
  return {...invCountBootstrap_(user),countAccess:true};
}
function invCountBootstrap_(u, timing) {
  const started=Date.now(), open=invRows_('InventorySessions').filter(r=>String(r.Status).toUpperCase()==='OPEN');
  if(timing)timing.sessionMs=Date.now()-started;
  const ref=invReference_(open.length===1?open[0]:null,timing);
  const sessions=open.map(r=>({id:String(r.SessionID),name:String(r.Notes||r.SessionID),date:String(r.InventoryDate)}));
  return {user:{role:u.role},locations:ref.locations,
    products:ref.products.map(p=>({id:String(p.WSItemID),name:String(p.ItemName),
      barcode:String(p.Barcode||''),uom:String(p.DefaultUOM||''),
      unitsPerCase:Number(p.UnitsPerCase)||0,className:String(p.ClassOfMaterial||'')})),
    sessions};
}
function apiInventorySaveCount(request) {
  invRequireAdmin_();
  return invSaveCount_(request);
}
function invSaveCount_(request) {
  const started=Date.now(), user=invUser_(), team=invCountSelection_(request);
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
  if(invInventoryItemExcluded_(productId))throw Error('Case Label (80439) is excluded from inventory counts.');
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(15000)) throw new Error('Inventory busy; retry the same submission.');
  try {
    const session=invSession_(sessionId);
    const ref=invReference_(session);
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
      ['EMPTY','NO_COUNT'].includes(String(x.EntryMethod).toUpperCase())))
      throw new Error('Remove your team’s EMPTY or NO COUNT declaration before counting items.');
    const row=[entryId,sessionId,team,locationId,productId,uom,quantity,'',1,
      user.email,new Date(),entryMethod,
      String(request.notes||'').slice(0,500),'ACTIVE'];
    sheet.getRange(last+1,1,1,row.length).setValues([row]);
    return {ok:true,entryId,duplicate:false,elapsedMs:Date.now()-started};
  } finally { lock.releaseLock(); }
}
/** Empty and No Count are distinct, team-scoped declarations, not product rows. */
function apiInventoryMarkEmpty(request) {invRequireAdmin_();return invRecordLocationCondition_(request,'EMPTY');}
function invRecordLocationCondition_(request,method) {
  if(!['EMPTY','NO_COUNT'].includes(method))throw new Error('Invalid location condition.');
  const started=Date.now(),user=invUser_(),team=invCountSelection_(request);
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
         String(existing.Team)!==team||String(existing.EntryMethod).toUpperCase()!==method||
         String(existing.EnteredBy).toLowerCase()!==user.email)
        throw new Error('Submission ID already used for another entry.');
      if(String(existing.Status).toUpperCase()!=='ACTIVE')
        throw new Error('Location declaration was removed; use a new submission ID.');
      return {ok:true,entryId,duplicate:true};
    }
    const own=entries.filter(x=>String(x.SessionID)===sessionId&&
      String(x.LocationID)===locationId&&String(x.Team).toUpperCase()===team&&
      String(x.Status).toUpperCase()==='ACTIVE'&&!invInventoryItemExcluded_(x.WSItemID));
    if(own.some(x=>String(x.EntryMethod).toUpperCase()!==method))
      throw new Error('This team has an item count or a different location declaration here. Remove it before changing the condition.');
    if(own.length)return {ok:true,entryId:String(own[0].EntryID),duplicate:true,alreadyEmpty:method==='EMPTY'};
    const sheet=invSheet_('CountEntries');
    sheet.getRange(sheet.getLastRow()+1,1,1,14).setValues([[
      entryId,sessionId,team,locationId,'','',0,'',1,user.email,new Date(),
      method,'','ACTIVE'
    ]]);
    return {ok:true,entryId,elapsedMs:Date.now()-started};
  }finally{lock.releaseLock();}
}
/** Read own entries only; administrators may review every entry. */
function apiInventoryMyEntries(request) {
  return invLegacyMyEntries_(request,invRequireAdmin_());
}
function invLegacyMyEntries_(request,user) {
  const sessionId=String(request&&request.sessionId||'').trim();
  const locationId=String(request&&request.locationId||'').trim();
  if(!sessionId||!locationId)throw new Error('Session and location required.');
  invSession_(sessionId);
  const rows=invCorrectionSnapshot_(sessionId).filter(r=>
    String(r.SessionID)===sessionId&&String(r.LocationID)===locationId&&
    String(r.Status).toUpperCase()==='ACTIVE'&&
    (user.role==='administrator'||String(r.EnteredBy).trim().toLowerCase()===user.email));
  return rows.map(r=>({entryId:String(r.EntryID),team:String(r.Team),
    itemId:String(r.WSItemID),uom:String(r.UOM),quantity:Number(r.Quantity),
    method:String(r.EntryMethod),enteredBy:String(r.EnteredBy)}));
}
/** Soft delete an entry with audit, never another counter's entry. */
function apiInventoryDeleteEntry(request) {
  invRequireAdmin_();
  return invLegacyDeleteEntry_(request);
}
function invLegacyDeleteEntry_(request) {
  const user=invUser_(),sessionId=String(request&&request.sessionId||'').trim();
  const entryId=String(request&&request.entryId||'').trim();
  const reason=String(request&&request.reason||'Correction').trim().slice(0,200);
  if(!sessionId||!entryId)throw new Error('Session and entry required.');
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(15000))throw new Error('Inventory busy; retry.');
  try {
    invSession_(sessionId);
    const rows=invRows_('CountEntries');
    const hits=rows.map((r,i)=>({r,i})).filter(x=>String(x.r.EntryID)===entryId);
    if(hits.length!==1||String(hits[0].r.SessionID)!==sessionId)
      throw new Error('Entry not found.');
    const hit=hits[0],r=hit.r;
    if(user.role!=='administrator'&&String(r.EnteredBy).trim().toLowerCase()!==user.email)
      throw new Error('You can only remove your own entries.');
    if(r.ParentEntryID||(invRows_('CountEntryAudit').some(a=>String(a.SessionID)===sessionId&&String(a.EntryID)===entryId&&String(a.AuditID).startsWith('COR-'))))
      throw new Error('Use My Entries to correct this line.');
    if(String(r.Status).toUpperCase()==='DELETED')return {ok:true,alreadyDeleted:true};
    if(String(r.Status).toUpperCase()!=='ACTIVE')throw new Error('Entry is not active.');
    const audit=invSheet_('CountEntryAudit');
    audit.getRange(audit.getLastRow()+1,1,9).setValues([[
      'AUD-'+Utilities.getUuid(),entryId,sessionId,'DELETE',
      JSON.stringify({status:'ACTIVE',itemId:String(r.WSItemID),quantity:r.Quantity,
        locationId:String(r.LocationID),team:String(r.Team),method:String(r.EntryMethod)}),
      JSON.stringify({status:'DELETED'}),reason,user.email,new Date()
    ]]);
    invSheet_('CountEntries').getRange(hit.i+2,14).setValue('DELETED');
    return {ok:true,entryId};
  }finally{lock.releaseLock();}
}
/** Administrator operations: all permissions checked server-side. */
function apiInventoryAdminOverview(input) {
  const admin=invRequireAdmin_();
  if(input?.section==='locations')return invAdminLocationList_();
  return {
    currentUserEmail:admin.email,employeeCountsEnabled:invCounterReleaseEnabled_(),
    users:invRows_('AppUsers').map(r=>({
      email:String(r.Email),role:String(r.Role),status:String(r.Status),
      team:String(r.AssignedTeam||''),teamLocked:String(r.TeamLocked).toLowerCase()==='true',revision:invAppUserRevision_(r)
    })),
    sessions:invRows_('InventorySessions').map(r=>({
      id:String(r.SessionID),name:String(r.Notes||r.SessionID),date:r.InventoryDate instanceof Date ?
        Utilities.formatDate(r.InventoryDate,Session.getScriptTimeZone(),'yyyy-MM-dd') : String(r.InventoryDate),
      status:String(r.Status)
    }))
  };
}
function invAppUserRevision_(r) {
  return JSON.stringify([String(r.Email).trim().toLowerCase(),String(r.Role).trim().toLowerCase(),
    String(r.Status).trim().toLowerCase(),String(r.UpdatedAt||''),String(r.UpdatedBy||''),
    String(r.AssignedTeam||''),String(r.TeamLocked||'')]);
}
function apiInventoryAdminUpsertUser(input) {
  const admin=invRequireAdmin_();
  const mode=String(input?.mode||'');
  const email=String(input?.email||'').trim().toLowerCase();
  const role=String(input?.role||'').trim().toLowerCase();
  const status=String(input?.status||'').trim().toLowerCase();
  if(!['create','update'].includes(mode))throw new Error('Choose Add User or Edit from Manage Users.');
  if(email.length>254||!(/^[a-z0-9][a-z0-9._%+'-]*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/).test(email))throw new Error('Enter a valid Workspace email.');
  if(!['administrator','counter'].includes(role))throw new Error('Invalid role.');
  if(!['active','inactive'].includes(status))throw new Error('Invalid status.');
  if(email===admin.email && (role!=='administrator'||status!=='active'))
    throw new Error('Cannot revoke your own administrator access.');
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(15000)) throw new Error('Inventory is busy. Try again shortly.');
  try {
    const rows=invRows_('AppUsers');
    const matches=rows.map((r,i)=>({r,i})).filter(x=>String(x.r.Email).trim().toLowerCase()===email);
    if(matches.length>1) throw new Error('Duplicate user records need administrator review.');
    const existing=matches[0]?.r;
    if(mode==='create'&&existing)throw new Error('This email is already listed. Use Edit to change it.');
    if(mode==='update'&&(!existing||typeof input.revision!=='string'||input.revision!==invAppUserRevision_(existing)))
      throw new Error('This user was changed elsewhere. Reopen Edit to review the latest values.');
    if(existing&&String(existing.Role).trim().toLowerCase()===role&&String(existing.Status).trim().toLowerCase()===status)
      return {ok:true,email,unchanged:true};
    const s=invSheet_('AppUsers'),target=existing?matches[0].i+2:s.getLastRow()+1;
    const preservedTeam=existing?String(existing.AssignedTeam||''):'';
    const preservedLock=existing&&(existing.TeamLocked===true||String(existing.TeamLocked).toLowerCase()==='true');
    s.getRange(target,1,1,7).setValues([[email,role==='administrator'?'Administrator':'Counter',
      status==='active'?'Active':'Inactive',preservedTeam,!!preservedLock,new Date(),admin.email]]);
    SpreadsheetApp.flush();
    return {ok:true,email};
  } finally {lock.releaseLock();}
}
function apiInventoryAdminCreateSession(input) {
 invRequireAdmin_();
 return invCreatePreparedSession_(input);
}
/** Close and reopen are serialized with count writes and session creation. */
function apiInventoryAdminCloseSession(input) {
  return invSetSessionState_(input,'CLOSED');
}
function apiInventoryAdminReopenSession(input) {
  return invSetSessionState_(input,'OPEN');
}
function invSetSessionState_(input,nextStatus) {
  const admin=invRequireAdmin_();
  const id=String(input?.sessionId||'').trim();
  if(!id||id.length>120) throw new Error('A valid inventory session is required.');
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(15000)) throw new Error('Inventory is busy. Try again shortly.');
  try {
    const rows=invRows_('InventorySessions');
    const status=r=>String(r.Status).trim().toUpperCase();
    const target=rows.map((r,index)=>({r,index})).filter(x=>String(x.r.SessionID).trim()===id);
    if(target.length!==1) throw new Error('Inventory session not found or duplicated. Refresh before trying again.');
    const {r,index}=target[0],open=rows.filter(x=>status(x)==='OPEN');
    if(open.length>1) throw new Error('Multiple open sessions need administrator review.');
    const name=String(r.Notes||id);
    if(status(r)===nextStatus && (nextStatus==='CLOSED'||open.length===1)) return {ok:true,id,name,unchanged:true};
    if(nextStatus==='CLOSED'){
      if(status(r)!=='OPEN'||open.length!==1) throw new Error('That session is no longer active. Refresh and try again.');
      invAssertSessionCanClose_(id);
      // Update existing status and closing metadata together. Count records are untouched.
      invSheet_('InventorySessions').getRange(index+2,3,1,5)
        .setValues([['CLOSED',r.CreatedAt,r.CreatedBy,new Date(),admin.email]]);
    }else{
      if(open.length) throw new Error('Close the active session before reopening another.');
      if(status(r)!=='CLOSED') throw new Error('Only a closed session can be reopened.');
      // Preserve the original session ID, count history, and most recent close metadata.
      invSheet_('InventorySessions').getRange(index+2,3).setValue('OPEN');
    }
    SpreadsheetApp.flush();
    return {ok:true,id,name};
  } finally {lock.releaseLock();}
}
function invAssertSessionCanClose_(id) {
  const raw=invRows_('CountEntries'),journal=invPalletJournalRows_();
  const groups=new Map(),byEntry=new Map(),records=new Map(),parents=new Set();
  const add=(map,key,value)=>{if(!map.has(key))map.set(key,[]);map.get(key).push(value);};
  const original=raw.some(r=>String(r.SessionID)===id&&String(r.ParentEntryID||'')&&String(r.Status).toUpperCase()==='VOIDED')
    ?invOriginalPalletRows_(raw,invRows_('CountEntryAudit'),id):raw;
  for(const r of original){
    const entry=String(r.EntryID||''),parent=String(r.ParentEntryID||'');
    if(entry)add(byEntry,entry,r);
    if(parent){add(groups,parent,r);if(String(r.SessionID)===id)parents.add(parent);}
  }
  for(const j of journal){
    const parent=String(j.ParentSubmissionID||'');
    add(records,parent,j);
    if(String(j.SessionID)===id)parents.add(parent);
  }
  for(const parent of parents){
    try{
      const matches=records.get(parent)||[],record=matches[0],intent=JSON.parse(String(record?.IntentJSON||''));
      if(!parent||matches.length!==1||!intent||intent.version!==1||intent.parentSubmissionId!==parent||
         intent.sessionId!==id||String(record.SessionID)!==id||
         String(record.CreatedBy).trim().toLowerCase()!==intent.email||
         !['PREPARED','COMMITTED'].includes(String(record.Status).toUpperCase())||
         !Array.isArray(intent.children)||!intent.children.length||intent.children.length>102||
         intent.children.length!==intent.childCount||new Set(intent.children.map(c=>c.entryId)).size!==intent.children.length||
         !intent.children.every(c=>c.entryId&&['Case','Bottle'].includes(c.uom)&&Number.isSafeInteger(c.quantity)&&c.quantity>0))
        throw new Error('Unverified pallet intent.');
      const related=new Set(groups.get(parent)||[]);
      for(const child of intent.children)for(const row of byEntry.get(child.entryId)||[])related.add(row);
      if(invPalletJournalReconcile_(intent,[...related],intent).state!=='COMPLETE')
        throw new Error('Unresolved pallet rows.');
    }catch(_){throw new Error('Cannot close: a pallet submission is unresolved. Review or retry it before closing.');}
  }
}
// Leave live camera off until a scanner is hosted and its exact hostname configured.
function invLiveScannerUrl_() {
  const host=String(PropertiesService.getScriptProperties().getProperty('INVENTORY_LIVE_SCANNER_HOST')||'').trim().toLowerCase();
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:bsbco\.com|pages\.dev)$/.test(host)?'https://'+host+'/':'';
}
function doGet(e) {
  const entry=!!(e&&e.parameter&&e.parameter.view==='entry');
  let output;
  if(entry){
    invRequireCounts_();
    const template=HtmlService.createTemplateFromFile('InventoryEntry');
    template.liveScannerUrl=invLiveScannerUrl_();
    output=template.evaluate();
  }else output=HtmlService.createHtmlOutputFromFile('Index');
  return output
    // HtmlService ignores meta tags in templates. Set this on the served page.
    .addMetaTag('viewport','width=device-width, initial-scale=1')
    .setTitle('BMD Inventory');
}
