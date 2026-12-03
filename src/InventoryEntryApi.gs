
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
