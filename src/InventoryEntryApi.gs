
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
 if(!request||!['A','B'].includes(request.team)||!['COUNT','EMPTY'].includes(request.mode))throw Error('Invalid count selection');
 if(!/^[a-zA-Z0-9_-]{12,80}$/.test(request.entryId||''))throw Error('Invalid submission ID');
 const entryMethod=request.entryMethod===undefined?'Barcode':request.entryMethod;
 if(!['Barcode','Manual'].includes(entryMethod))throw Error('Invalid entry method');
 const base={sessionId:String(request.sessionId||''),locationId:String(request.locationId||''),team:request.team,entryId:request.entryId,entryMethod,notes:String(request.notes||'')};
 if(base.notes.length>500)throw Error('Notes exceed 500 characters');
 let result;
 if(request.mode==='EMPTY')result=apiInventoryMarkEmpty(base);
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
