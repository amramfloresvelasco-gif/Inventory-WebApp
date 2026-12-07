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
const INV_MAP_GROUPS_TAB='MapGroups';
const INV_MAP_GROUPS_HEADERS=['Warehouse','Bay','CreatedAt','CreatedBy'];
function invMapGroupKey_(name) {
 return String(name??'').normalize('NFKC').replace(/\s+/g,'').toUpperCase();
}
function invMapGroupRows_(sheet) {
 if(!sheet)return [];
 const width=INV_MAP_GROUPS_HEADERS.length;
 if(sheet.getRange(1,1,1,width).getDisplayValues()[0].join('|')!==INV_MAP_GROUPS_HEADERS.join('|'))
  throw Error('Unexpected schema: '+INV_MAP_GROUPS_TAB);
 const count=sheet.getLastRow()-1;
 return count>0?sheet.getRange(2,1,count,width).getValues().map(r=>({Warehouse:r[0],Bay:r[1]})):[];
}
function invMapGroups_(locations,stored) {
 const groups=new Map();
 // Existing location labels take precedence, with active locations first.
 const active=r=>String(r.Active).toLowerCase()==='true';
 for(const r of [...locations.filter(active),...locations.filter(r=>!active(r)),...stored]){
  const warehouse=String(r.Warehouse??''),bay=String(r.Bay??'');
  const key=invMapGroupKey_(warehouse),bayKey=invMapGroupKey_(bay);
  if(!key)continue;
  if(!groups.has(key))groups.set(key,{name:warehouse,bays:new Map()});
  const bays=groups.get(key).bays;
  if(bayKey&&!bays.has(bayKey))bays.set(bayKey,bay);
 }
 return groups;
}
function invMapGroupsWire_(groups) {
 return [...groups.values()].map(g=>({name:g.name,bays:[...g.bays.values()].sort()}))
  .sort((a,b)=>a.name.localeCompare(b.name));
}
function invAdminLocationList_() {
 const rows=invRows_('Locations').filter(r=>INV_HEADERS.Locations.some(key=>r[key]!==''&&r[key]!=null));
 const sheet=SpreadsheetApp.openById(INV_DB_ID).getSheetByName(INV_MAP_GROUPS_TAB);
 return {rows:rows.map(invManagedLocation_),groups:invMapGroupsWire_(invMapGroups_(rows,invMapGroupRows_(sheet)))};
}
/** New group names are created explicitly in Map, never by saving a location. */
function apiInventoryAdminAddMapGroup(input) {
 const admin=invRequireAdmin_();
 const kind=input?.kind;
 if(!['warehouse','bay'].includes(kind))throw Error('Choose to add a warehouse or bay.');
 let warehouse=invManagedLocationText_(input.warehouse,'warehouse',true).replace(/\s+/g,' ');
 const enteredBay=kind==='bay'?invManagedLocationText_(input.bay,'bay',true).replace(/\s+/g,' '):'';
 const bay=enteredBay.replace(/^bay\s*(\d+)$/i,'Bay $1');
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(15000))throw Error('Inventory is busy. Try again shortly.');
 try{
  const db=SpreadsheetApp.openById(INV_DB_ID);
  let sheet=db.getSheetByName(INV_MAP_GROUPS_TAB);
  const locations=invRows_('Locations'),stored=invMapGroupRows_(sheet);
  const warehouseKey=invMapGroupKey_(warehouse),bayKey=invMapGroupKey_(bay);
  const group=invMapGroups_(locations,stored).get(warehouseKey);
  if(kind==='warehouse'&&group)throw Error('Warehouse already exists: '+group.name+'.');
  if(kind==='bay'){
   if(!group)throw Error('Select an existing warehouse before adding a bay.');
   if(group.bays.has(bayKey))throw Error('Bay already exists in '+group.name+': '+group.bays.get(bayKey)+'.');
   invManagedLocationText_(group.name,'warehouse',true);
   warehouse=group.name;
  }
  if(!sheet){
   sheet=db.insertSheet(INV_MAP_GROUPS_TAB);
   sheet.getRange(1,1,1,INV_MAP_GROUPS_HEADERS.length).setValues([INV_MAP_GROUPS_HEADERS]);
  }
  const target=sheet.getLastRow()+1;
  if(target>sheet.getMaxRows())sheet.insertRowsAfter(sheet.getMaxRows(),1);
  sheet.getRange(target,1,1,2).setNumberFormat('@');
  sheet.getRange(target,1,1,INV_MAP_GROUPS_HEADERS.length).setValues([[warehouse,bay,new Date(),admin.email]]);
  SpreadsheetApp.flush();
  return {groups:invMapGroupsWire_(invMapGroups_(locations,invMapGroupRows_(sheet))),warehouse,bay};
 }finally{lock.releaseLock();}
}
function invManagedLocationText_(value,label,required) {
 if(typeof value!=='string')throw Error('Enter '+label+'.');
 const text=value.trim();
 if((required&&!invMapGroupKey_(text))||text.length>100||/^[=+@'-]|[\x00-\x1F\x7F]/.test(text))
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
  if(mode==='create'||mode==='edit'){
   const groupsSheet=SpreadsheetApp.openById(INV_DB_ID).getSheetByName(INV_MAP_GROUPS_TAB);
   const group=invMapGroups_(rows,invMapGroupRows_(groupsSheet)).get(invMapGroupKey_(warehouse));
   if(!group)throw Error('Warehouse not found. Use Add Warehouse in Map first.');
   const existingBay=group.bays.get(invMapGroupKey_(bay));
   if(!existingBay)throw Error('Bay not found in '+group.name+'. Use Add Bay in Map first.');
   invManagedLocationText_(group.name,'warehouse',true);
   invManagedLocationText_(existingBay,'bay',true);
   warehouse=group.name;bay=existingBay;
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
