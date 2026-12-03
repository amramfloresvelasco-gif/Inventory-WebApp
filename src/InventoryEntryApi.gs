
/** Unified inventory app: admin development entry, using actual database. */
function apiInventoryEntryBootstrap(){
 invRequireAdmin_();
 const b=apiInventoryBootstrap(), ids=new Set(), codes=new Set();
 const locations=b.locations.map(x=>{const locationId=String(x.LocationID).trim(),warehouse=String(x.Warehouse).trim(),bay=String(x.Bay).trim();if(!locationId||!warehouse||!bay||ids.has(locationId))throw Error('Invalid location reference');ids.add(locationId);return {locationId,warehouse,bay,barcode:locationId};});
 const products=b.products.map(x=>{const barcode=String(x.barcode||'').trim();if(barcode){if(codes.has(barcode))throw Error('Duplicate product barcode: '+barcode);codes.add(barcode);}return {id:x.id,barcode,name:x.name,category:x.className,uom:x.uom,unitsPerCase:x.unitsPerCase};});
 return {locations,products,sessions:b.sessions};
}
function apiInventoryEntrySubmit(request){
 invRequireAdmin_();const started=Date.now();
 if(!request||!['A','B'].includes(request.team)||!['COUNT','EMPTY','NO_COUNT'].includes(request.mode))throw Error('Invalid count selection');
 if(!/^[a-zA-Z0-9_-]{12,80}$/.test(request.entryId||''))throw Error('Invalid submission ID');
 const entryMethod=request.entryMethod===undefined?'Barcode':request.entryMethod;
 if(!['Barcode','Manual'].includes(entryMethod))throw Error('Invalid entry method');
 const base={sessionId:String(request.sessionId||''),locationId:String(request.locationId||''),team:request.team,entryId:request.entryId,entryMethod,notes:String(request.notes||'')};
 if(base.notes.length>500)throw Error('Notes exceed 500 characters');
 let result;
 if(request.mode!=='COUNT')result=invRecordLocationCondition_(base,request.mode);
 else {
 const products=invReference_().products.filter(x=>String(x.WSItemID)===request.productId);
 if(products.length!==1)throw Error('Invalid product');
 const p=products[0],q=request.quantity,n=request.pallets,b=request.looseBottles;
 const partial=request.partialQuantity===undefined?0:request.partialQuantity;
 if(![q,n,b,partial].every(Number.isSafeInteger)||q<0||n<1||n>100||partial<0||b<0||(partial>0&&q===0))throw Error('Invalid quantity');
 const total=q*n+partial;
 if(!Number.isSafeInteger(total+b)||total+b<=0)throw Error('Invalid quantity');
 if(String(p.ClassOfMaterial).trim().toLowerCase()==='finished good')result=invSavePalletFamilyPrivate_({...base,productId:request.productId,parentSubmissionId:base.entryId,pallets:q?n:0,casesPerPallet:q,partialCases:partial,looseBottles:b});
 else {if(b!==0)throw Error('Loose bottles require finished goods');result=apiInventorySaveCount({...base,productId:request.productId,uom:String(p.DefaultUOM).trim(),quantity:total});}
 }
 if(!result||result.ok!==true)throw Error('Submission not acknowledged');
 return {ok:true,duplicate:!!result.duplicate,elapsedMs:Date.now()-started};
}

function apiInventoryEntryUrl(){invRequireAdmin_();return ScriptApp.getService().getUrl();}
function testInventoryEntryReadiness(){invRequireAdmin_();const b=apiInventoryEntryBootstrap();const journal=invPalletJournalRows_();const result={phase:'INVENTORY_ENTRY_READINESS',databaseWrites:0,sessions:b.sessions.length,locations:b.locations.length,products:b.products.length,journalRows:journal.length};console.log(JSON.stringify(result));return result;}

/** On-demand, read-only filter data; normal count boot and barcode lookup stay independent. */
function apiInventoryEntryFinishedGoodFilters(){
 invRequireAdmin_();
 const products=invProductPreviewRows_(INV_SPIRITS_ID,'Products',['ProductID','WSFinishedGoodsID','BrandID','SubtypeID','SizeML','UnitsPerCase'],10000);
 const releases=invProductPreviewRows_(INV_SPIRITS_ID,'Releases',['ProductID','ReleaseType'],10000);
 const subtypes=invProductPreviewRows_(INV_SPIRITS_ID,'BrandReleaseTypes',
  ['BrandReleaseTypeID','BrandID','ReleaseTypeName','UnitsPerCase','Flavor','SizeML'],10000);
 const brands=invProductPreviewRows_(INV_SPIRITS_ID,'Brands',['BrandID','BrandName'],10000);
 return invInventoryFinishedGoodFilters_(products,releases,subtypes,brands);
}
function invInventoryFinishedGoodFilters_(products,releases,subtypes,brands){
 const val=v=>String(v??'').trim();
 const unique=(rows,key)=>{
  const index=new Map();
  for(const row of rows){const id=val(row[key]);if(id)index.set(id,index.has(id)?null:row);}
  return index;
 };
 const byWS=unique(products,'WSFinishedGoodsID'),bySubtype=unique(subtypes,'BrandReleaseTypeID'),byBrand=unique(brands,'BrandID');
 const packs=invResolveSpiritsCasePacks_(products,releases,subtypes);
 const rows=[];
 for(const pack of packs.rows){
  const id=val(pack.WSItemID),product=byWS.get(id),subtype=bySubtype.get(val(pack.SubtypeID));
  if(!product||!subtype||val(subtype.BrandID)!==val(product.BrandID))continue;
  const ml=Number((val(subtype.SizeML)||val(product.SizeML)).replace(/,/g,''));
  rows.push({id,brand:val(byBrand.get(val(product.BrandID))?.BrandName),subtype:val(subtype.ReleaseTypeName),flavor:val(subtype.Flavor),size:Number.isFinite(ml)&&ml>0?ml+' mL':''});
 }
 return rows;
}


/** One row per submission, scoped to the authenticated user even for administrators. */
function apiInventoryEntryMyEntries(input){
 const user=invRequireAdmin_();
 const sessionId=String(input&&input.sessionId||'').trim();
 const offset=input&&input.offset!==undefined?input.offset:0;
 if(!sessionId||!Number.isSafeInteger(offset)||offset<0)throw Error('Invalid session or page.');
 invSession_(sessionId);
 const email=String(user.email||'').trim().toLowerCase();
 if(!email)throw Error('Authenticated identity required.');
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(1000))throw Error('Inventory is saving. Try refreshing My Entries in a moment.');
 let rows,journal=[];
 try{
  rows=invRows_('CountEntries');
  if(rows.some(r=>String(r.SessionID)===sessionId&&String(r.EnteredBy).trim().toLowerCase()===email&&
   String(r.Status).toUpperCase()==='ACTIVE'&&r.ParentEntryID))journal=invPalletJournalRows_();
 }finally{lock.releaseLock();}
 const catalogue=invReference_().products;
 const own=invBuildMyEntries_(rows,journal,catalogue,sessionId,email);
 const page=own.slice(offset,offset+50);
 return {rows:page,nextOffset:offset+page.length<own.length?offset+page.length:null};
}
function invBuildMyEntries_(rows,journal,products,sessionId,email){
 const groups=new Map(),byParent=new Map(),byEntry=new Map(),byJournal=new Map();
 const catalog=new Map(products.map(p=>[String(p.WSItemID),p]));
 const add=(map,key,value)=>{if(!map.has(key))map.set(key,[]);map.get(key).push(value);};
 for(const record of journal)add(byJournal,String(record.ParentSubmissionID),record);
 for(const row of rows){
  const entry=String(row.EntryID||''),parent=String(row.ParentEntryID||'');
  if(parent)add(byParent,parent,row);
  if(entry)add(byEntry,entry,row);
  if(String(row.SessionID)!==sessionId||String(row.Status).toUpperCase()!=='ACTIVE'||
     String(row.EnteredBy).trim().toLowerCase()!==email)continue;
  add(groups,parent?'P:'+parent:'E:'+entry,row);
 }
 const result=[];
 for(const own of groups.values()){
  const first=own[0],parent=String(first.ParentEntryID||''),productId=String(first.WSItemID||'');
  const product=catalog.get(productId),method=String(first.EntryMethod||'').toUpperCase();
  const declaration=method==='EMPTY'?'Empty':method==='NO_COUNT'?'No Count':'';
  let cases=null,bottles=null,other=null,otherUnit='',needsReview=false;
  if(parent){
   const scope={sessionId,locationId:String(first.LocationID),productId,team:String(first.Team).toUpperCase(),
    email,entryMethod:String(first.EntryMethod),notes:String(first.Notes||'')};
   try{
    const records=byJournal.get(parent)||[],record=records[0],intent=JSON.parse(String(record.IntentJSON));
    if(!intent||intent.version!==1||intent.parentSubmissionId!==parent||String(record.SessionID)!==sessionId||
       String(record.CreatedBy).trim().toLowerCase()!==email||
       !Object.keys(scope).every(k=>intent[k]===scope[k])||!Array.isArray(intent.children)||
       !intent.children.length||intent.children.length>102||intent.childCount!==intent.children.length||
       new Set(intent.children.map(c=>c.entryId)).size!==intent.children.length||
       !intent.children.every(c=>c.entryId&&['Case','Bottle'].includes(c.uom)&&Number.isSafeInteger(c.quantity)&&c.quantity>0)||
       invPalletJournalDecision_(intent,records).action!=='INSPECT_CHILDREN')throw Error('Unverified family intent');
    const related=new Set(byParent.get(parent)||[]);
    for(const child of intent.children)for(const row of byEntry.get(child.entryId)||[])related.add(row);
    if(invPalletJournalReconcile_(intent,[...related],scope).state!=='COMPLETE')throw Error('Unverified family rows');
    cases=intent.children.filter(c=>c.uom==='Case').reduce((total,c)=>total+c.quantity,0);
    bottles=intent.children.filter(c=>c.uom==='Bottle').reduce((total,c)=>total+c.quantity,0);
    if(!Number.isSafeInteger(cases)||!Number.isSafeInteger(bottles)||
       cases!==intent.totalCases||bottles!==intent.totalLooseBottles)throw Error('Unverified totals');
   }catch(_){needsReview=true;cases=null;bottles=null;}
  }else {
   const qty=Number(first.Quantity),unit=String(first.UOM||'');
   if(!first.EntryID||(byEntry.get(String(first.EntryID))||[]).length!==1||first.Quantity===''||
      first.Quantity==null||!Number.isSafeInteger(qty)||qty<0||
      (declaration?(productId||unit||qty!==0):(!productId||!unit)))needsReview=true;
   else if(!declaration){
    if(unit==='Case')cases=qty;
    else if(unit==='Bottle')bottles=qty;
    else {other=qty;otherUnit=unit;}
   }
  }
  const stamp=new Date(first.EnteredAt).getTime();
  result.push({location:String(first.LocationID),item:declaration||String(product?.ItemName||productId),
   materialClass:declaration?'Location status':String(product?.ClassOfMaterial||(parent?'Finished Good':'')),cases,bottles,other,otherUnit,
   notes:String(first.Notes||''),needsReview,stamp:Number.isFinite(stamp)?stamp:0});
 }
 return result.sort((a,b)=>b.stamp-a.stamp||a.location.localeCompare(b.location)||a.item.localeCompare(b.item));
}
