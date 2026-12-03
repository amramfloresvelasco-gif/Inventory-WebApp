/** Admin-only management of permanent location/barcode identifiers. */
function invManagedLocationKey_(value) {
 return String(value??'').trim().toUpperCase();
}
function invManagedLocation_(r) {
 const fields=[r.LocationID,r.Warehouse,r.Bay,r.LocationType,r.Active,r.SortOrder];
 return {id:String(r.LocationID??''),warehouse:String(r.Warehouse??''),bay:String(r.Bay??''),
  type:String(r.LocationType??''),active:String(r.Active).toLowerCase()==='true',sortOrder:String(r.SortOrder??''),
  revision:JSON.stringify(fields)};
}
function apiInventoryAdminListLocations() {
 invRequireAdmin_();
 const rows=invRows_('Locations').filter(r=>INV_HEADERS.Locations.some(key=>r[key]!==''&&r[key]!=null));
 return {rows:rows.map(invManagedLocation_)};
}
function invManagedLocationText_(value,label,required) {
 if(typeof value!=='string')throw Error('Enter '+label+'.');
 const text=value.trim();
 if((required&&!text)||text.length>100||/^[=+@'-]|[\x00-\x1F\x7F]/.test(text))
  throw Error('Enter a valid '+label+' (up to 100 characters).');
 return text;
}
function apiInventoryAdminSaveLocation(input) {
 invRequireAdmin_();
 const mode=input?.mode;
 if(!['create','edit','deactivate','reactivate'].includes(mode))throw Error('Choose a location action.');
 if(typeof input?.id!=='string'||!input.id.trim()||input.id.length>150)throw Error('Enter a location ID.');
 const id=mode==='create'?invManagedLocationKey_(input.id):input.id;
 if(mode==='create'&&!/^[A-Z0-9][A-Z0-9 ._/-]{0,99}$/.test(id))
  throw Error('Use letters, numbers, spaces, hyphens, periods, underscores or slashes for the location ID.');
 let warehouse,bay,type,sort;
 if(mode==='create'||mode==='edit'){
  warehouse=invManagedLocationText_(input.warehouse,'warehouse',true);
  bay=invManagedLocationText_(input.bay,'bay',true);
  type=invManagedLocationText_(input.type,'location type',false);
  sort=input.sortOrder;
  if(typeof sort!=='string'||(sort!==''&&(!/^\d{1,9}$/.test(sort))))throw Error('Sort order must be blank or a whole number from 0 to 999999999.');
 }
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(15000))throw Error('Inventory is busy. Try again shortly.');
 try{
  const rows=invRows_('Locations'),key=invManagedLocationKey_(id);
  const matches=rows.map((r,i)=>({r,i})).filter(x=>invManagedLocationKey_(x.r.LocationID)===key);
  if(mode==='create'&&matches.length)throw Error('This location ID already exists, including inactive locations.');
  if(matches.length>1)throw Error('Duplicate location IDs need administrator review.');
  const existing=matches[0],old=existing&&invManagedLocation_(existing.r);
  if(mode!=='create'&&(!old||old.id!==id||old.revision!==input.revision))
   throw Error('This location changed elsewhere. Reload it before making changes.');
  if(mode==='deactivate'&&old.active){
   const open=new Set(invRows_('InventorySessions').filter(r=>String(r.Status).toUpperCase()==='OPEN').map(r=>String(r.SessionID)));
   if(open.size){
    if(invRows_('CountEntries').some(r=>open.has(String(r.SessionID))&&invManagedLocationKey_(r.LocationID)===key))
     throw Error('This location has count activity in an open session. Close the session before deactivating it.');
    const pending=invPalletJournalRows_().some(r=>{
     if(!open.has(String(r.SessionID)))return false;
     try{const intent=JSON.parse(r.IntentJSON);return !intent.locationId||invManagedLocationKey_(intent.locationId)===key;}
     catch(e){return true;}
    });
    if(pending)throw Error('A pallet submission may be pending. Resolve it or close the session before deactivating this location.');
   }
  }
  const sheet=invSheet_('Locations');
  const cols=INV_HEADERS.Locations;
  if(sheet.getRange(1,1,1,cols.length).getDisplayValues()[0].join('|')!==cols.join('|'))throw Error('Unexpected schema: Locations');
  const target=existing?existing.i+2:sheet.getLastRow()+1;
  if(mode==='create'){
   if(target>sheet.getMaxRows())sheet.insertRowsAfter(sheet.getMaxRows(),1);
   sheet.getRange(target,1,1,4).setNumberFormat('@');
   sheet.getRange(target,1,1,6).setValues([[id,warehouse,bay,type,true,sort===''?'':Number(sort)]]);
  }else if(mode==='edit'){
   sheet.getRange(target,2,1,3).setNumberFormat('@');
   sheet.getRange(target,2,1,5).setValues([[warehouse,bay,type,existing.r.Active,sort===''?'':Number(sort)]]);
  }else{
   sheet.getRange(target,5).setValue(mode==='reactivate');
  }
  SpreadsheetApp.flush();
  const saved=sheet.getRange(target,1,1,cols.length).getValues()[0];
  return {row:invManagedLocation_(Object.fromEntries(cols.map((name,i)=>[name,saved[i]])))};
 }finally{lock.releaseLock();}
}
