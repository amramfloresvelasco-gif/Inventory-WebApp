
/** Inventory Counts endpoints use active-account and rollout checks. */
function apiInventoryEntryBootstrap(){
 const started=Date.now(), user=invRequireCounts_(), timing={authMs:Date.now()-started};
 const b=invCountBootstrap_(user,timing), ids=new Set(), codes=new Set();
 const locations=b.locations.map(x=>{const locationId=String(x.LocationID).trim(),warehouse=String(x.Warehouse).trim(),bay=String(x.Bay).trim();if(!locationId||!warehouse||!bay||ids.has(locationId))throw Error('Invalid location reference');ids.add(locationId);return {locationId,warehouse,bay,barcode:locationId};});
 const products=b.products.map(x=>{const barcode=String(x.barcode||'').trim();if(barcode){if(codes.has(barcode))throw Error('Duplicate product barcode: '+barcode);codes.add(barcode);}return {id:x.id,barcode,name:x.name,category:x.className,uom:x.uom,unitsPerCase:x.unitsPerCase};});
 // Script Properties are scoped to the project. Only a separate test project should opt in.
 const voiceEntryEnabled=PropertiesService.getScriptProperties().getProperty('INVENTORY_TEST_VOICE_ENTRY')==='true';
 timing.serverMs=Date.now()-started;
 return {locations,products,sessions:b.sessions,role:user.role,voiceEntryEnabled,timing};
}
function apiInventoryEntrySubmit(request,structuredRejection){
 invRequireCounts_();const started=Date.now();
 // Only explicit validations before any writer may advertise a no-write rejection.
 const reject=message=>{if(structuredRejection===true)return {ok:false,rejectedBeforeWrite:true,message};throw Error(message);};
 if(!request||!['A','B'].includes(request.team)||!['COUNT','EMPTY','NO_COUNT'].includes(request.mode))return reject('Invalid count selection');
 if(!/^[a-zA-Z0-9_-]{12,80}$/.test(request.entryId||''))return reject('Invalid submission ID');
 const entryMethod=request.entryMethod===undefined?'Barcode':request.entryMethod;
 if(!['Barcode','Manual'].includes(entryMethod))return reject('Invalid entry method');
 const base={sessionId:String(request.sessionId||''),locationId:String(request.locationId||''),team:request.team,entryId:request.entryId,entryMethod,notes:String(request.notes||'')};
 if(base.notes.length>500)return reject('Notes exceed 500 characters');
 let result;
 if(request.mode!=='COUNT')result=invRecordLocationCondition_(base,request.mode);
 else {
 const products=invReference_(invSession_(base.sessionId)).products.filter(x=>String(x.WSItemID)===request.productId);
 if(products.length!==1)return reject('Invalid product');
 const p=products[0],q=request.quantity,n=request.pallets,b=request.looseBottles;
 const partial=request.partialQuantity===undefined?0:request.partialQuantity;
 if(![q,n,b,partial].every(Number.isSafeInteger)||q<0||n<1||n>100||partial<0||b<0||(partial>0&&q===0))return reject('Invalid quantity');
 const total=q*n+partial;
 if(!Number.isSafeInteger(total+b)||total+b<=0)return reject('Invalid quantity');
 if(String(p.ClassOfMaterial).trim().toLowerCase()==='finished good')result=invSavePalletFamilyPrivate_({...base,productId:request.productId,parentSubmissionId:base.entryId,pallets:q?n:0,casesPerPallet:q,partialCases:partial,looseBottles:b});
 else {if(b!==0)return reject('Loose bottles require finished goods');result=invSaveCount_({...base,productId:request.productId,uom:String(p.DefaultUOM).trim(),quantity:total});}
 }
 if(!result||result.ok!==true)throw Error('Submission not acknowledged');
 return {ok:true,duplicate:!!result.duplicate,elapsedMs:Date.now()-started};
}

function apiInventoryEntryUrl(){invRequireCounts_();return ScriptApp.getService().getUrl();}
function testInventoryEntryReadiness(){invRequireAdmin_();const b=apiInventoryEntryBootstrap();const journal=invPalletJournalRows_();const result={phase:'INVENTORY_ENTRY_READINESS',databaseWrites:0,sessions:b.sessions.length,locations:b.locations.length,products:b.products.length,journalRows:journal.length};console.log(JSON.stringify(result));return result;}

/** On-demand, read-only filter data; normal count boot and barcode lookup stay independent. */
function apiInventoryEntryFinishedGoodFilters(){
 invRequireCounts_();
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


/** One row per count line, scoped to the authenticated user even for administrators. */
function apiInventoryEntryMyEntries(input){
 const user=invRequireCounts_();
 const sessionId=String(input&&input.sessionId||'').trim();
 const offset=input&&input.offset!==undefined?input.offset:0;
 if(!sessionId||!Number.isSafeInteger(offset)||offset<0)throw Error('Invalid session or page.');
 const session=invSession_(sessionId);
 const email=String(user.email||'').trim().toLowerCase();
 if(!email)throw Error('Authenticated identity required.');
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(1000))throw Error('Inventory is saving. Try refreshing My Entries in a moment.');
 let rows,audits,journal=[];
 try{
  rows=invRows_('CountEntries');
  audits=invRows_('CountEntryAudit');
  if(rows.some(r=>String(r.SessionID)===sessionId&&String(r.EnteredBy).trim().toLowerCase()===email&&
   r.ParentEntryID))journal=invPalletJournalRows_();
 }finally{lock.releaseLock();}
 const catalogue=invSessionProductRows_(session);
 const view=invEntryLines_(rows,audits,journal,catalogue,sessionId,email,input?.includeVoided===true);
 const own=invFilterMyEntries_(view, catalogue, input?.filters);
 const page=own.slice(offset,offset+50);
 const byParent=new Map();
 for(const row of view.rows)if(row.parentId&&row.status==='ACTIVE'){if(!byParent.has(row.parentId))byParent.set(row.parentId,[]);byParent.get(row.parentId).push(view.state.lines.get(row.entryId).row);}
 for(const row of page)if(row.parentId&&row.canVoid)row.revisionKey=invBatchRevisionKey_(byParent.get(row.parentId)||[],view.state);
 return {rows:page,nextOffset:offset+page.length<own.length?offset+page.length:null};
}
/** Apply only after ownership and session scoping, and before pagination. */
function invFilterMyEntries_(view,catalogue,filter){
 if(filter==null)return view.rows;
 const normalize=v=>String(v??'').trim().toLowerCase().replace(/\s+/g,' ');
 const keys=['location','product','productId','category'];
 if(typeof filter!=='object'||keys.some(k=>filter[k]!=null&&(typeof filter[k]!=='string'||filter[k].length>512))||
    (filter.locationExact!=null&&typeof filter.locationExact!=='boolean'))throw Error('Invalid My Entries filters.');
 const {location,product,productId,category}=Object.fromEntries(keys.map(k=>[k,normalize(filter[k])]));
 if(category&&!['packaging','finished good'].includes(category))throw Error('Invalid material filter.');
 const ids=filter.facetProductIds;
 if(ids!=null&&(!Array.isArray(ids)||ids.length>2500||ids.some(id=>typeof id!=='string'||id.length>150)))throw Error('Invalid product filters.');
 const facetIds=ids==null?null:new Set(ids.map(normalize));
 const products=new Map(catalogue.map(p=>[String(p.WSItemID),p]));
 return view.rows.filter(row=>{
  const loc=normalize(row.location);
  if(location&&(filter.locationExact?loc!==location:!loc.includes(location)))return false;
  const id=String(view.state.lines.get(row.entryId)?.row.WSItemID||''),key=normalize(id);
  if(productId&&key!==productId||category&&normalize(row.materialClass)!==category||facetIds&&!facetIds.has(key))return false;
  if(!product||productId)return true;
  const barcode=normalize(products.get(id)?.Barcode);
  const name=normalize(row.item);
  return key===product||barcode===product||product.split(' ').every(word=>name.includes(word));
 });
}
function invBuildMyEntries_(rows,journal,products,sessionId,email){
 const allOwners=email===null;
 const groups=new Map(),byParent=new Map(),byEntry=new Map(),byJournal=new Map();
 const catalog=new Map(products.map(p=>[String(p.WSItemID),p]));
 const add=(map,key,value)=>{if(!map.has(key))map.set(key,[]);map.get(key).push(value);};
 for(const record of journal)add(byJournal,String(record.ParentSubmissionID),record);
 for(const row of rows){
  const entry=String(row.EntryID||''),parent=String(row.ParentEntryID||'');
  if(parent)add(byParent,parent,row);
  if(entry)add(byEntry,entry,row);
  if(String(row.SessionID)!==sessionId||String(row.Status).toUpperCase()!=='ACTIVE'||
     (!allOwners&&String(row.EnteredBy).trim().toLowerCase()!==email))continue;
  add(groups,parent?'P:'+parent:'E:'+entry,row);
 }
 const result=[];
 for(const own of groups.values()){
  const first=own[0],parent=String(first.ParentEntryID||''),productId=String(first.WSItemID||'');
  const product=catalog.get(productId),method=String(first.EntryMethod||'').toUpperCase();
  const declaration=method==='EMPTY'?'Empty':method==='NO_COUNT'?'No Count':'';
  let cases=null,bottles=null,other=null,otherUnit='',needsReview=false;
  if(parent){
   const owner=String(first.EnteredBy).trim().toLowerCase();
   const scope={sessionId,locationId:String(first.LocationID),productId,team:String(first.Team).toUpperCase(),
    email:owner,entryMethod:String(first.EntryMethod),notes:String(first.Notes||'')};
   try{
    const records=byJournal.get(parent)||[],record=records[0],intent=JSON.parse(String(record.IntentJSON));
    if(!intent||intent.version!==1||intent.parentSubmissionId!==parent||String(record.SessionID)!==sessionId||
       String(record.CreatedBy).trim().toLowerCase()!==owner||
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
  result.push({key:parent?'P:'+parent:'E:'+String(first.EntryID),location:String(first.LocationID),item:declaration||String(product?.ItemName||productId),
   materialClass:declaration?'Location status':String(product?.ClassOfMaterial||(parent?'Finished Good':'')),cases,bottles,other,otherUnit,
   notes:String(first.Notes||''),needsReview,stamp:Number.isFinite(stamp)?stamp:0});
 }
 return result.sort((a,b)=>b.stamp-a.stamp||a.location.localeCompare(b.location)||a.item.localeCompare(b.item));
}

/** Count corrections are immutable audit revisions. The original count quantity is never rewritten. */
function invCorrectionState_(rows,audits,sessionId){
 const lines=new Map(),operations=new Map(),events=new Map();
 for(const row of rows){
  if(String(row.SessionID)!==sessionId)continue;
  const id=String(row.EntryID);
  if(lines.has(id))throw Error('Duplicate count line; administrator review required.');
  lines.set(id,{row,quantity:Number(row.Quantity),status:String(row.Status).toUpperCase(),revision:0,history:[]});
 }
 for(const audit of audits){
  const action=String(audit.Action);
  if(String(audit.SessionID)!==sessionId||!['EDIT_QTY','VOID_LINE','VOID_SUBMISSION','ADMIN_EDIT_QTY','ADMIN_VOID_LINE'].includes(action))continue;
  let old,next;
  try{old=JSON.parse(String(audit.OldValue));next=JSON.parse(String(audit.NewValue));}catch(_){throw Error('Invalid correction record; administrator review required.');}
  const event={audit,old,next,action,id:String(audit.EntryID)};
  if(!next||!old||!next.op||!Number.isSafeInteger(next.size)||next.size<1||next.size>102)throw Error('Invalid correction batch.');
  if(!operations.has(next.op))operations.set(next.op,[]);
  operations.get(next.op).push(event);
 }
 const used=new Set();
 for(const group of operations.values()){
  const first=group[0],{next,action,audit}=first;
  if(group.length!==next.size||new Set(group.map(x=>x.id)).size!==group.length||
     group.some(x=>x.action!==action||x.audit.ChangedBy!==audit.ChangedBy||x.audit.Reason!==audit.Reason||x.next.target!==next.target||x.next.size!==next.size))
   throw Error('Incomplete or conflicting correction batch; administrator review required.');
  const parent=action==='VOID_SUBMISSION';
  if((!parent&&(group.length!==1||first.id!==next.target))||
    (parent&&group.some(x=>String(lines.get(x.id)?.row.ParentEntryID)!==next.target)))throw Error('Incorrect correction target.');
  for(const event of group){
   const id=String(event.audit.AuditID);
   if(!id||used.has(id)||!lines.has(event.id))throw Error('Duplicate or orphan correction.');
   used.add(id);
   if(!events.has(event.id))events.set(event.id,[]);
   events.get(event.id).push(event);
  }
 }
 for(const [id,line] of lines){
  const history=(events.get(id)||[]).sort((a,b)=>a.next.revision-b.next.revision);
  let status=history.length?'ACTIVE':line.status,quantity=line.quantity,revision=0;
  for(const {audit,old,next,action} of history){
   const admin=action==='ADMIN_EDIT_QTY'||action==='ADMIN_VOID_LINE';
   const edit=action==='EDIT_QTY'||action==='ADMIN_EDIT_QTY';
   const owner=String(line.row.EnteredBy||'').trim().toLowerCase();
   const actor=String(audit.ChangedBy||'').trim().toLowerCase();
   const reason=String(audit.Reason||'').replace(/^Reason: /,'').trim();
   const authorized=admin ? next.authority==='ADMIN'&&!!actor&&!!owner&&next.originalOwner===owner&&
    next.locationId===String(line.row.LocationID)&&!!reason&&reason.length<=200&&
    !['EMPTY','NO_COUNT'].includes(String(line.row.EntryMethod).toUpperCase()) : actor===owner;
   if(old.revision!==revision||next.revision!==revision+1||old.quantity!==quantity||
      old.status!=='ACTIVE'||status!=='ACTIVE'||next.status!==(edit?'ACTIVE':'VOIDED')||
      !Number.isSafeInteger(next.quantity)||next.quantity<0||
      (edit?next.quantity<1||next.quantity===quantity:next.quantity!==quantity)||
      !authorized)
    throw Error('Invalid correction history; administrator review required.');
   quantity=next.quantity;status=next.status;revision=next.revision;
   line.history.push({revision,action,oldQuantity:old.quantity,newQuantity:edit?quantity:null,
    status,reason:String(audit.Reason).replace(/^Reason: /,''),by:String(audit.ChangedBy),at:invEntryStamp_(audit.ChangedAt)});
  }
  if((line.status==='VOIDED'&&(!history.length||status==='ACTIVE'))||(history.length&&!['ACTIVE','VOIDED'].includes(line.status)))
   throw Error('Count status does not match its correction history.');
  Object.assign(line,{quantity,status,revision});
 }
 return {lines,operations};
}
function invEntryStamp_(v){const n=new Date(v).getTime();return Number.isFinite(n)?n:0;}
function invCorrectionSnapshot_(sessionId){
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(3000))throw Error('Inventory is saving. Try again shortly.');
 try{return invEffectiveCountRows_(invRows_('CountEntries'),invRows_('CountEntryAudit'),sessionId);}
 finally{lock.releaseLock();}
}
function invEffectiveCountRows_(rows,audits,sessionId){
 const {lines}=invCorrectionState_(rows,audits,sessionId);
 return [...lines.values()].map(x=>({...x.row,Quantity:x.quantity,Status:x.status}));
}
function invOriginalPalletRows_(rows,audits,sessionId){
 if(!rows.some(r=>String(r.SessionID)===sessionId&&String(r.Status).toUpperCase()==='VOIDED'))return rows;
 const {lines}=invCorrectionState_(rows,audits,sessionId);
 return rows.map(r=>String(r.SessionID)===sessionId&&String(r.Status).toUpperCase()==='VOIDED'&&
  lines.get(String(r.EntryID))?.revision?{...r,Status:'ACTIVE'}:r);
}
function invEntryLines_(raw,audits,journal,products,sessionId,email,includeVoided){
 const allOwners=email===null;
 const state=invCorrectionState_(raw,audits,sessionId);
 const originals=invOriginalPalletRows_(raw,audits,sessionId);
 const check=invBuildMyEntries_(originals,journal,products,sessionId,email);
 const byBatch=new Map(check.map(x=>[x.key,x]));
 const byChild=new Map();
 for(const j of journal){
  if(String(j.SessionID)!==sessionId||(!allOwners&&String(j.CreatedBy).trim().toLowerCase()!==email))continue;
  try{const i=JSON.parse(String(j.IntentJSON));i.children.forEach((c,index)=>byChild.set(c.entryId,{kind:c.kind,index}));}catch(_){}
 }
 const batches=new Map(),result=[];
 for(const line of state.lines.values()){
  if(!allOwners&&String(line.row.EnteredBy).trim().toLowerCase()!==email)continue;
  const parent=String(line.row.ParentEntryID||'');
  if(parent&&line.status==='ACTIVE'){
   if(!batches.has(parent))batches.set(parent,[]);
   batches.get(parent).push({entryId:String(line.row.EntryID),revision:line.revision});
  }
 }
 for(const [entryId,line] of state.lines){
  const r=line.row,parentId=String(r.ParentEntryID||'');
  if((!allOwners&&String(r.EnteredBy).trim().toLowerCase()!==email)||
     (line.status!=='ACTIVE'&&!(includeVoided&&line.status==='VOIDED'&&line.revision)))continue;
  const batch=byBatch.get(parentId?'P:'+parentId:'E:'+entryId);
  const child=byChild.get(entryId),decl=['EMPTY','NO_COUNT'].includes(String(r.EntryMethod).toUpperCase());
  const needsReview=!batch||batch.needsReview;
  const kind=decl?'Location status':({'full-pallet':'Full pallet','partial-pallet':'Partial pallet','loose-bottles':'Loose bottles'})[child?.kind]||'Count';
  const qty=needsReview?null:line.quantity,unit=String(r.UOM||'');
  result.push({entryId,parentId,revision:line.revision,status:line.status,kind,childIndex:child?.index??0,
   stamp:invEntryStamp_(r.EnteredAt),team:String(r.Team||'').trim().toUpperCase(),...(allOwners?{user:String(r.EnteredBy||'')}:{}),
   location:String(r.LocationID), item:batch?.item||String(r.WSItemID||r.EntryMethod),
   materialClass:batch?.materialClass||'',cases:unit==='Case'?qty:null,bottles:unit==='Bottle'?qty:null,
   other:!decl&&!['Case','Bottle'].includes(unit)?qty:null,otherUnit:unit,quantity:qty,
   notes:String(r.Notes||''),needsReview,canEdit:!allOwners&&!decl&&!needsReview&&line.status==='ACTIVE',
   ...(allOwners?{canAdminEdit:!decl&&!needsReview&&line.status==='ACTIVE'&&!!String(r.EnteredBy||'').trim()}:{}),
   canVoid:!allOwners&&!needsReview&&line.status==='ACTIVE',batchSize:parentId?(batches.get(parentId)||[]).length:0});
 }
 return {state,rows:result.sort((a,b)=>b.stamp-a.stamp||(a.parentId||a.entryId).localeCompare(b.parentId||b.entryId)||a.childIndex-b.childIndex)};
}
function apiInventoryEntryLineHistory(input){
 const user=invRequireCounts_(),sessionId=String(input?.sessionId||'').trim(),id=String(input?.entryId||'').trim();
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(3000))throw Error('Inventory is saving. Try again shortly.');
 try{
  const session=invSession_(sessionId);
  const line=invCorrectionState_(invRows_('CountEntries'),invRows_('CountEntryAudit'),sessionId).lines.get(id);
  if(!line||String(line.row.EnteredBy).trim().toLowerCase()!==user.email)throw Error('Count line not found.');
  return {originalQuantity:Number(line.row.Quantity),createdAt:invEntryStamp_(line.row.EnteredAt),by:String(line.row.EnteredBy),
   unit:String(line.row.UOM),item:invCountAuditItemLabel_(line.row,invSessionProductRows_(session)),history:line.history};
 }finally{lock.releaseLock();}
}
function apiInventoryEntryCorrectLine(input){
 const user=invRequireCounts_(),sessionId=String(input?.sessionId||'').trim(),target=String(input?.target||'').trim(),
  action=String(input?.action||''),op=String(input?.operationId||''),reason=String(input?.reason||'').trim();
 if(!sessionId||!target||!['EDIT_QTY','VOID_LINE','VOID_SUBMISSION'].includes(action)||
    !/^[a-zA-Z0-9_-]{12,80}$/.test(op)||!reason||reason.length>200)throw Error('A correction reason is required (1–200 characters).');
 if(action==='VOID_SUBMISSION'&&user.role!=='administrator')throw Error('Administrator permission required.');
 if(action==='EDIT_QTY'&&(!Number.isSafeInteger(input.quantity)||input.quantity<1))throw Error('Enter a positive whole quantity, or use Delete.');
 if(action!=='VOID_SUBMISSION'&&(!Number.isSafeInteger(input.revision)||input.revision<0))throw Error('Invalid line revision.');
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(15000))throw Error('Inventory busy. Retry the same correction.');
 try{
  const session=invSession_(sessionId);
  const raw=invRows_('CountEntries'),audits=invRows_('CountEntryAudit');
  const state=invCorrectionState_(raw,audits,sessionId);
  if(audits.some(a=>String(a.SessionID)!==sessionId&&String(a.AuditID).startsWith('COR-'+op+':')))
    throw Error('Correction ID already used.');
  const own=r=>String(r.EnteredBy).trim().toLowerCase()===user.email;
  const scope=raw.filter(r=>String(r.SessionID)===sessionId&&
   String(action==='VOID_SUBMISSION'?r.ParentEntryID:r.EntryID)===target);
  if(!scope.length||scope.some(r=>!own(r)))throw Error('Count line or submission not found.');
  const prior=state.operations.get(op);
  if(prior){
   if(prior.some(x=>x.action!==action||x.next.target!==target||x.audit.ChangedBy!==user.email||x.audit.Reason!=='Reason: '+reason||
      (action!=='VOID_SUBMISSION'&&x.old.revision!==input.revision)||(action==='EDIT_QTY'&&x.next.quantity!==input.quantity))||
      (action==='VOID_SUBMISSION'&&(prior.length!==input.expectedCount||prior[0].next.revisionKey!==input.revisionKey)))throw Error('Correction ID already used.');
   invProjectVoidedLines_(raw,prior.map(x=>x.id),state);
   return {ok:true,duplicate:true};
  }
  const live=scope.filter(r=>state.lines.get(String(r.EntryID)).status==='ACTIVE');
  const view=invEntryLines_(raw,audits,scope.some(r=>r.ParentEntryID)?invPalletJournalRows_():[],invSessionProductRows_(session).filter(p=>String(p.Active).toLowerCase()==='true'),sessionId,user.email,false);
  const allowed=new Map(view.rows.map(r=>[r.entryId,r]));
  if(!live.length||live.some(r=>!(action==='EDIT_QTY'?allowed.get(String(r.EntryID))?.canEdit:allowed.get(String(r.EntryID))?.canVoid)))
    throw Error('This count is not editable. Refresh My Entries or contact an administrator.');
  if(action==='VOID_SUBMISSION'){
   if(live.length!==input.expectedCount||invBatchRevisionKey_(live,state)!==input.revisionKey)
    throw Error('The submission changed on another device. Refresh before deleting.');
  }else if(state.lines.get(target).revision!==input.revision)throw Error('A newer correction exists. Refresh before saving.');
  if(action==='EDIT_QTY'&&state.lines.get(target).quantity===input.quantity)throw Error('The quantity has not changed.');
  const at=new Date(),out=live.map(r=>{
   const id=String(r.EntryID),x=state.lines.get(id),edit=action==='EDIT_QTY';
   return ['COR-'+op+':'+id,id,sessionId,action,
    JSON.stringify({revision:x.revision,quantity:x.quantity,status:x.status}),
    JSON.stringify({revision:x.revision+1,quantity:edit?input.quantity:x.quantity,status:edit?'ACTIVE':'VOIDED',op,target,size:live.length,revisionKey:input.revisionKey||''}),
    'Reason: '+reason,user.email,at];
  });
  const sheet=invSheet_('CountEntryAudit');
  sheet.getRange(sheet.getLastRow()+1,1,out.length,9).setValues(out);
  SpreadsheetApp.flush();
  const saved=invCorrectionState_(raw,invRows_('CountEntryAudit'),sessionId);
  if((saved.operations.get(op)||[]).length!==out.length)throw Error('Correction not confirmed. Retry the same correction.');
  invProjectVoidedLines_(raw,live.map(r=>String(r.EntryID)),saved);
  return {ok:true,affected:live.length};
 }finally{lock.releaseLock();}
}
/** Administrator corrections apply to exactly one verified line without changing the recorded owner or item. */
function apiInventoryAdminEditCountQty(input){return invAdminCorrectCountLine_(input,'ADMIN_EDIT_QTY');}
function apiInventoryAdminVoidCountLine(input){return invAdminCorrectCountLine_(input,'ADMIN_VOID_LINE');}
function invAdminCorrectCountLine_(input,action){
 const user=invRequireAdmin_(),sessionId=String(input?.sessionId||'').trim(),locationId=String(input?.locationId||'').trim(),
  target=String(input?.target||'').trim(),op=String(input?.operationId||''),reason=String(input?.reason||'').trim();
 const edit=action==='ADMIN_EDIT_QTY',revision=input?.revision,quantity=input?.quantity;
 if(!sessionId||!locationId||!target||!/^[a-zA-Z0-9_-]{12,80}$/.test(op))throw Error('Invalid count correction request.');
 if(!reason||reason.length>200)throw Error('A correction reason is required (1–200 characters).');
 if(!Number.isSafeInteger(revision)||revision<0)throw Error('Invalid line revision.');
 if(edit&&(!Number.isSafeInteger(quantity)||quantity<1))throw Error('Enter a positive whole quantity, or use Void line.');
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(15000))throw Error('Inventory busy. Retry the same correction.');
 try{
  const session=invSession_(sessionId);
  const locations=invRows_('Locations').filter(l=>String(l.LocationID).trim()===locationId);
  if(locations.length!==1||String(locations[0].Active).toLowerCase()!=='true')throw Error('Location is not active.');
  const raw=invRows_('CountEntries'),audits=invRows_('CountEntryAudit');
  const state=invCorrectionState_(raw,audits,sessionId),line=state.lines.get(target);
  if(!line||String(line.row.LocationID)!==locationId)throw Error('Count line not found in this location.');
  if(audits.some(a=>String(a.SessionID)!==sessionId&&String(a.AuditID).startsWith('COR-'+op+':')))
   throw Error('Correction ID already used.');
  const prior=state.operations.get(op);
  if(prior){
   const x=prior[0];
   if(prior.length!==1||x.action!==action||x.next.target!==target||x.audit.ChangedBy!==user.email||
      x.audit.Reason!=='Reason: '+reason||x.old.revision!==revision||(edit&&x.next.quantity!==quantity))
    throw Error('Correction ID already used.');
   invProjectVoidedLines_(raw,[target],state);
   return {ok:true,duplicate:true};
  }
  if(line.revision!==revision)throw Error('A newer correction exists. Refresh before saving.');
  if(line.status!=='ACTIVE')throw Error('Only active count lines can be corrected.');
  const owner=String(line.row.EnteredBy||'').trim().toLowerCase();
  const view=invEntryLines_(raw,audits,line.row.ParentEntryID?invPalletJournalRows_():[],
   invSessionProductRows_(session),sessionId,owner,false);
  if(!owner||!view.rows.find(r=>r.entryId===target)?.canEdit)
   throw Error('Only verified product count lines can be corrected.');
  if(edit&&line.quantity===quantity)throw Error('The quantity has not changed.');
  const audit=['COR-'+op+':'+target,target,sessionId,action,
   JSON.stringify({revision,quantity:line.quantity,status:line.status}),
   JSON.stringify({revision:revision+1,quantity:edit?quantity:line.quantity,status:edit?'ACTIVE':'VOIDED',
    op,target,size:1,authority:'ADMIN',originalOwner:owner,locationId}),
   'Reason: '+reason,user.email,new Date()];
  const sheet=invSheet_('CountEntryAudit');
  sheet.getRange(sheet.getLastRow()+1,1,1,9).setValues([audit]);
  SpreadsheetApp.flush();
  const saved=invCorrectionState_(raw,invRows_('CountEntryAudit'),sessionId);
  if((saved.operations.get(op)||[]).length!==1)throw Error('Correction not confirmed. Retry the same correction.');
  invProjectVoidedLines_(raw,[target],saved);
  return {ok:true,affected:1};
 }finally{lock.releaseLock();}
}

/** Admin history is scoped by session and location rather than Count Entry ownership. */
function apiInventoryAdminCountLineHistory(input){
 invRequireAdmin_();
 const sessionId=String(input?.sessionId||'').trim(),locationId=String(input?.locationId||'').trim(),id=String(input?.target||'').trim();
 if(!sessionId||!locationId||!id)throw Error('Invalid count line request.');
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(3000))throw Error('Inventory is saving. Try again shortly.');
 try{
  const session=invSession_(sessionId);
  const line=invCorrectionState_(invRows_('CountEntries'),invRows_('CountEntryAudit'),sessionId).lines.get(id);
  if(!line||String(line.row.LocationID)!==locationId)throw Error('Count line not found in this location.');
  return {originalQuantity:Number(line.row.Quantity),createdAt:invEntryStamp_(line.row.EnteredAt),by:String(line.row.EnteredBy),
   unit:String(line.row.UOM),item:invCountAuditItemLabel_(line.row,invSessionProductRows_(session)),history:line.history};
 }finally{lock.releaseLock();}
}
function invBatchRevisionKey_(rows,state){
 return rows.map(r=>String(r.EntryID)+':'+state.lines.get(String(r.EntryID)).revision).sort().join('|');
}
function invProjectVoidedLines_(raw,ids,state){
 const selected=new Set(ids);
 const cells=raw.flatMap((r,index)=>selected.has(String(r.EntryID))&&state.lines.get(String(r.EntryID))?.row===r&&
  state.lines.get(String(r.EntryID))?.status==='VOIDED'&&
  String(r.Status).toUpperCase()!=='VOIDED'?['N'+(index+2)]:[]);
 if(cells.length){
  invSheet_('CountEntries').getRangeList(cells).setValue('VOIDED');
  SpreadsheetApp.flush();
  const updated=invRows_('CountEntries');
  if(cells.some(cell=>String(updated[Number(cell.slice(1))-2]?.Status).toUpperCase()!=='VOIDED'))
   throw Error('Void recorded; status not confirmed. Retry the same correction.');
 }
}

/** Count audit events remain unchanged; resolve their entry's product ID at read time. */
function invCountAuditItemLabel_(row,products){
 const method=String(row.EntryMethod).toUpperCase(),id=String(row.WSItemID||'');
 if(method==='EMPTY')return 'Empty';
 if(method==='NO_COUNT')return 'No Count';
 const matches=products.filter(p=>String(p.WSItemID)===id);
 return matches.length===1?String(matches[0].ItemName||id):id;
}
