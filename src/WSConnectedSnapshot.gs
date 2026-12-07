/** Direct WS LiveData + SPIRITS import. The session pointer publishes both datasets together. */
const INV_WS_CATALOG_TAB='WSCatalogVersions';
const INV_WS_CONNECTED_PIPE='connected-ws-sources-v1';
function invConnectedWsSource_(id,required){
 const sheet=SpreadsheetApp.openById(id).getSheetByName('LiveData');
 if(!sheet)throw Error('The WS LiveData source is unavailable.');
 const n=sheet.getLastRow(),w=sheet.getLastColumn();
 if(n<2||n>20001||w<required.length||w>100)throw Error('Unexpected WS LiveData source size.');
 const grid=sheet.getRange(1,1,n,w).getValues(),headers=grid.shift().map(x=>String(x).trim());
 for(const k of required)if(headers.filter(v=>v===k).length!==1)throw Error('Missing or duplicate WS source column: '+k);
 const positions=required.map(k=>[k,headers.indexOf(k)]);
 return grid.filter(r=>r.some(x=>x!==''&&x!=null)).map(r=>Object.fromEntries(positions.map(([k,i])=>[k,r[i]])));
}
function invWsSourceStamp_(v){
 const time=v instanceof Date?v.getTime():typeof v==='number'&&v>40000&&v<80000?
  (v-25569)*86400000:typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(v)?Date.parse(v):NaN;
 return Number.isFinite(time)?new Date(Math.round(time)).toISOString():'';
}
function invWsFeedTimestamp_(rows,source,issues){
 const dates=new Set(rows.map(r=>invWsSourceStamp_(r.Timestamp)));
 if(dates.size!==1||dates.has('')){
  issues.push({source,reason:'Expected one verified snapshot timestamp for the entire feed.'});
  return '';
 }
 return dates.values().next().value;
}
function invConnectedWsPlan_(raw,fg,products,releases,subtypes,rawWarehouseRows,fgWarehouseRows,fixedCatalog){
 const issues=[],warnings=[];
 const packs=fixedCatalog?null:invResolveSpiritsCasePacks_(products,releases,subtypes);
 const catalog=fixedCatalog?{products:fixedCatalog,counts:{products:fixedCatalog.length,
  raw:fixedCatalog.filter(p=>p.Source==='WS Raw Materials').length,
  finishedGoods:fixedCatalog.filter(p=>p.Source==='WS Finished Goods').length}}:invPreviewProductIndex_(raw,fg,packs.rows);
 if(!fixedCatalog)issues.push(...packs.issues,...catalog.issues);
 if(fixedCatalog&&new Set(fixedCatalog.map(p=>String(p.WSItemID))).size!==fixedCatalog.length)
  issues.push({reason:'The saved Product Index contains duplicate item IDs.'});
 if(!catalog.products.length||!catalog.counts.raw||!catalog.counts.finishedGoods)
  issues.push({reason:'Both raw materials and finished goods must be present.'});
 for(const row of catalog.products)if(Object.values(row).some(v=>typeof v==='string'&&v.startsWith('=')))
  issues.push({id:row.WSItemID,reason:'Product contains a formula-like value.'});
 const rawAt=invWsFeedTimestamp_(raw,'WS raw materials',issues),fgAt=invWsFeedTimestamp_(fg,'WS finished goods',issues);
 if(rawAt&&fgAt&&Math.abs(Date.parse(rawAt)-Date.parse(fgAt))>30*60000)
  issues.push({reason:'WS raw and finished goods snapshots were taken more than 30 minutes apart. Refresh both source feeds.'});
 const cutoff=rawAt>fgAt?rawAt:fgAt;
 const byId=new Map(catalog.products.map(p=>[String(p.WSItemID),p]));
 const clean=v=>String(v??'').trim(),nameKey=v=>clean(v).toLowerCase().replace(/\s+/g,' ');
 const flag=v=>clean(v).toUpperCase()==='TRUE';
 const rawWarehouseIds=new Set(),rawWarehouses=new Set();
 for(const row of rawWarehouseRows){
  const id=clean(row.WarehouseID);
  if(!id||!clean(row.WarehouseName)||rawWarehouseIds.has(id)){
   issues.push({id,reason:'Duplicate or incomplete SPIRITS raw-material warehouse mapping.'});continue;
  }
  rawWarehouseIds.add(id);
  if(flag(row.Active)&&flag(row.Counts)&&flag(row.Internal))rawWarehouses.add(id);
 }
 // SPIRITS finished-goods "Include in Counts" is stored as ApprovedForPlanning.
 // Match the full WS label so WH, Tax-Paid WH and Bailment never share a rule.
 const fgLocations=new Map(),fgIds=new Set();let countableFg=0;
 for(const row of fgWarehouseRows){
  const id=clean(row.WarehouseID),name=nameKey(row.WarehouseName);
  if(!id||!name||fgIds.has(id)||fgLocations.has(name)){
   issues.push({id,reason:'Duplicate or incomplete SPIRITS finished-goods warehouse mapping.'});continue;
  }
  const countable=flag(row.Active)&&flag(row.ApprovedForPlanning);
  fgLocations.set(name,{id,countable});fgIds.add(id);
  if(countable)countableFg++;
 }
 if(!countableFg)issues.push({reason:'No active finished-goods warehouses are marked Include in Counts in SPIRITS.'});
 const balances=new Map(),excluded={rawWarehouse:0,rawClass:0,finishedWarehouse:0},unconfigured=new Set();
 const seenRaw=new Set(),seenFg=new Set(),classKey=v=>clean(v).toUpperCase().replace(/[^A-Z]/g,'');
 const add=(item,id,warehouse,uom,value)=>{
  const quantity=(typeof value==='number'||typeof value==='string'&&/^\d+(?:\.\d+)?$/.test(value.trim()))?Number(value):NaN;
  if(!Number.isFinite(quantity)||quantity<0||quantity>Number.MAX_SAFE_INTEGER||!uom||
     (item.ClassOfMaterial==='Finished Good'&&!Number.isSafeInteger(quantity))){
   issues.push({id,reason:'Invalid WS quantity or unit in warehouse '+warehouse+' ('+String(value)+').'});return;
  }
  const key=JSON.stringify([id,warehouse,uom]),prior=balances.get(key);
  const total=(prior?.Quantity||0)+quantity;
  if(total>Number.MAX_SAFE_INTEGER){issues.push({id,reason:'Summed WS balance is outside the allowed range.'});return;}
  balances.set(key,{WSItemID:id,Warehouse:warehouse,UOM:uom,Quantity:total,ItemName:item.ItemName,ClassOfMaterial:item.ClassOfMaterial});
 };
 for(const r of raw){
  const id=clean(r.RawMaterialId),warehouse=clean(r.WarehouseId),cls=classKey(r.ClassOfMaterial),src=clean(r.Id);
  if(!['PACKAGING','BLENDINGINGREDIENT'].includes(cls)){excluded.rawClass++;continue;}
  if(!warehouse||!rawWarehouseIds.has(warehouse)){issues.push({id,reason:'Unknown raw material warehouse in WS: '+warehouse});continue;}
  if(!rawWarehouses.has(warehouse)){excluded.rawWarehouse++;continue;}
  if(!src||seenRaw.has(src)){issues.push({id,reason:'Missing or duplicate WS raw material balance record: '+src});continue;}
  seenRaw.add(src);
  const item=byId.get(id);
  if(!item||item.Source!=='WS Raw Materials'){issues.push({id,reason:'Raw material balance does not match the validated catalog.'});continue;}
  const uom=clean(r.UnitOfMeasure);
  if(uom!==String(item.DefaultUOM||'')){
   issues.push({id,reason:'WS raw material balance unit '+uom+' conflicts with the product unit '+String(item.DefaultUOM||'')+'.'});
   continue;
  }
  add(item,id,warehouse,uom,r.Units);
 }
 for(const r of fg){
  const id=clean(r['Master Id']),label=clean(r['Warehouse/Location']);
  const location=fgLocations.get(nameKey(label));
  if(!label||/^(?:WH|Tax-Paid WH):$/i.test(label)){issues.push({id,reason:'Missing WS finished-good warehouse/location.'});continue;}
  if(!location?.countable){
   excluded.finishedWarehouse++;
   if(!location&&(Number(r.CS)!==0||Number(r.BTL)!==0))unconfigured.add(label);
   continue;
  }
  const warehouse=location.id;
  const key=JSON.stringify([clean(r.Commands),id,warehouse,clean(r['Lot No. (YYMMDD)'])]);
  if(!clean(r.Commands)||seenFg.has(key)){issues.push({id,reason:'Missing or duplicate WS finished-good balance record for '+label+'.'});continue;}
  seenFg.add(key);
  const item=byId.get(id);
  if(!item||item.Source!=='WS Finished Goods'){issues.push({id,reason:'Finished-good balance does not match the validated catalog.'});continue;}
  if(!Number.isSafeInteger(Number(item.UnitsPerCase))||Number(item.UnitsPerCase)<=0){
   issues.push({id,reason:'The saved Product Index needs a verified finished-good case pack.'});continue;
  }
  add(item,id,warehouse,'Case',r.CS);add(item,id,warehouse,'Bottle',r.BTL);
 }
 if(unconfigured.size)warnings.push('Nonzero finished goods excluded because these warehouses are not configured for counting: '+[...unconfigured].sort().join(', ')+'.');
 if(!balances.size)issues.push({reason:'No in-scope warehouse balances were found.'});
 const rows=[...balances.values()];
 const cols=INV_HEADERS.ProductIndex;
 const productsForWrite=catalog.products.map(p=>cols.map(k=>p[k]??''));
 const canonical=rows.map(r=>INV_WS_UPLOAD_HEADERS.map(k=>r[k]));
 const fingerprint=issues.length?'':invProductIndexSha256_(JSON.stringify([rawAt,fgAt,productsForWrite,canonical,excluded,warnings]));
 return {issues,warnings,cutoff,rawAt,fgAt,excluded,counts:catalog.counts,productsForWrite,balances:canonical,fingerprint};
}
function invReadConnectedWsBalances_(){
 const raw=invConnectedWsSource_(INV_PRODUCT_PREVIEW_RAW_ID,['Id','RawMaterialId','MaterialName','ClassOfMaterial','UnitOfMeasure','WarehouseId','Units','Timestamp']);
 const fg=invConnectedWsSource_(INV_PRODUCT_PREVIEW_FG_ID,['Commands','Warehouse/Location','Master Id','Master Name','Lot No. (YYMMDD)','CS','BTL','Timestamp']);
 return [raw,fg];
}
function invReadConnectedSpirits_(){
 const products=invProductPreviewRows_(INV_SPIRITS_ID,'Products',['ProductID','WSFinishedGoodsID','BrandID','SubtypeID','UnitsPerCase'],10000);
 const releases=invProductPreviewRows_(INV_SPIRITS_ID,'Releases',['ProductID','ReleaseType'],10000);
 const subtypes=invProductPreviewRows_(INV_SPIRITS_ID,'BrandReleaseTypes',['BrandReleaseTypeID','BrandID','ReleaseTypeName','UnitsPerCase'],10000);
 return [products,releases,subtypes];
}
function invReadRawCountingWarehouses_(){
 return invProductPreviewRows_(INV_SPIRITS_ID,'RawMaterialWarehouses',['WarehouseID','WarehouseName','Counts','Internal','Active'],10000);
}
function invReadFinishedGoodsCountingWarehouses_(){
 return invProductPreviewRows_(INV_SPIRITS_ID,'Warehouses',['WarehouseID','WarehouseName','ApprovedForPlanning','Active'],10000);
}
function invFreshConnectedWsPlan_(fixedCatalog,includeCorporate=false){
 const balances=invReadConnectedWsBalances_();
 const plan=invConnectedWsPlan_(...balances,...(fixedCatalog?[[],[],[]]:invReadConnectedSpirits_()),
  invReadRawCountingWarehouses_(),invReadFinishedGoodsCountingWarehouses_(),fixedCatalog);
 if(includeCorporate&&plan.fingerprint){
  plan.corporateRaw=invCorpRawSource_(balances[0]);
  plan.fingerprint=invProductIndexSha256_(JSON.stringify([plan.fingerprint,plan.corporateRaw]));
 }
 return plan;
}
function invOfficialWsId_(session){return String(session?.UpdatedWSSnapshotID||session?.OriginalWSSnapshotID||'').trim();}
function apiInventoryAdminValidateConnectedSnapshot(input){
 invRequireAdmin_();
 const sessionId=invActiveCatalogSession_(input),p=invFreshConnectedWsPlan_();
 const {row}=invWsSnapshotSession_(sessionId);
 invActiveCatalogSession_(input);
 // Baseline IDs are only a stale-review guard. No previously uploaded product or balance rows are read here.
 if(row.CatalogSnapshotID||row.GroundedWSSnapshotID)throw Error('Use the separate WS snapshot sections in Session.');
 const baselineId=invOfficialWsId_(row);
 const review=p.fingerprint?invProductIndexSha256_(JSON.stringify([sessionId,baselineId,p.fingerprint])):'';
 return {sessionId,baselineId,ready:!!review,review,issueCount:p.issues.length,issues:p.issues.slice(0,100),warnings:p.warnings,
  counts:p.counts,balances:p.balances.length,excluded:p.excluded,rawAt:p.rawAt,fgAt:p.fgAt};
}
function invVersionedCatalogSheet_(create){
 const db=SpreadsheetApp.openById(INV_DB_ID),headers=['SnapshotID',...INV_HEADERS.ProductIndex];
 let s=db.getSheetByName(INV_WS_CATALOG_TAB);
 if(!s&&create){s=db.insertSheet(INV_WS_CATALOG_TAB);s.getRange(1,1,1,headers.length).setValues([headers]);}
 if(!s||s.getRange(1,1,1,headers.length).getDisplayValues()[0].join('|')!==headers.join('|'))
  throw Error('Versioned ProductIndex is unavailable or has unexpected headers.');
 return s;
}
function invVersionedCatalogTarget_(session,knownVersions){
 if(session?.CatalogSnapshotID){
  const registered=invRows_('WSSnapshots'),entry=invSplitRegistered_(registered,session.CatalogSnapshotID,String(session.SessionID),'CATALOG');
  return invSplitCatalogTarget_(entry);
 }
 if(!invOfficialWsId_(session))return null;
 const versions=knownVersions||invWsVersionHistory_(session,invRows_('WSSnapshots'));
 const origin=versions.find(v=>invWsVersionMeta_(v)?.pipeline===INV_WS_CONNECTED_PIPE);
 if(!origin)return null; // An older CSV correction inherits the nearest connected catalog, if any.
 const m=invWsVersionMeta_(origin);
 if(!Number.isSafeInteger(m.catalogStart)||m.catalogStart<2||!Number.isSafeInteger(m.catalogCount)||m.catalogCount<1)
  throw Error('The official ProductIndex version has an invalid row link.');
 return {sheet:invVersionedCatalogSheet_(false),start:m.catalogStart,count:m.catalogCount,snapshotId:String(origin.SnapshotID),nameCol:3,idCol:2};
}
function invVersionedCatalogRows_(target){
 const headers=INV_HEADERS.ProductIndex;
 const data=target.sheet.getRange(target.start,1,target.count,headers.length+1).getValues();
 if(data.length!==target.count||data.some(r=>String(r[0])!==target.snapshotId||!String(r[1]).trim()))
  throw Error('The official ProductIndex rows did not verify.');
 return data.map(r=>Object.fromEntries(headers.map((h,i)=>[h,r[i+1]])));
}
function invCatalogForSession_(session,versions){
 const target=invVersionedCatalogTarget_(session,versions);
 return target?invVersionedCatalogRows_(target):invRows_('ProductIndex');
}
function invWriteConnectedValues_(sheet,start,values,textRanges){
 invWsNeedRows_(sheet,start+values.length-1);
 for(const [col,count] of textRanges)sheet.getRange(start,col,values.length,count).setNumberFormat('@');
 for(let i=0;i<values.length;i+=500){
  const chunk=values.slice(i,i+500);
  sheet.getRange(start+i,1,chunk.length,chunk[0].length).setValues(chunk);
 }
 SpreadsheetApp.flush();
 const saved=sheet.getRange(start,1,values.length,values[0].length).getValues();
 if(saved.length!==values.length||saved.some((r,i)=>r.some((v,j)=>String(v)!==String(values[i][j]))))
  throw Error('Staged snapshot data did not verify. The current snapshot was not changed.');
}
function apiInventoryAdminImportConnectedSnapshot(input){
 invRequireAdmin_();
 if(input?.confirm!=='IMPORT_CONNECTED_WS_SNAPSHOT'||typeof input.review!=='string'||!/^[a-f0-9]{64}$/.test(input.review))
  throw Error('Validate shared catalog sources before importing.');
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(15000))throw Error('Inventory is busy. Try again shortly.');
 try{
  const admin=invRequireAdmin_(),sessionId=invActiveCatalogSession_(input),{row,index}=invWsSnapshotSession_(sessionId);
  if(row.CatalogSnapshotID||row.GroundedWSSnapshotID)throw Error('Use the separate WS snapshot sections in Session.');
  const baselineId=invOfficialWsId_(row);
  if(typeof input.baselineId!=='string'||input.baselineId!==baselineId)
   throw Error('The active snapshot changed. Validate the latest sources again.');
  const p=invFreshConnectedWsPlan_();
  if(p.issues.length||!p.fingerprint||invProductIndexSha256_(JSON.stringify([sessionId,baselineId,p.fingerprint]))!==input.review)
   throw Error('The validated source data changed or has issues. Run Validate shared catalog sources again.');
  invRequireBaselineReplacement_(baselineId,input.replacementWord);
  const registered=invRows_('WSSnapshots'),versions=invWsVersionHistory_(row,registered);
  if(!baselineId&&registered.some(s=>String(s.SessionID)===sessionId&&!invWsVersionMeta_(s)))
   throw Error('An older unlinked WS snapshot needs administrator review before importing.');
  const sessions=invSheet_('InventorySessions'),history=invSheet_('WSSnapshots'),ws=invSheet_('WSRows');
  for(const [sheet,heads] of [[sessions,INV_HEADERS.InventorySessions],[history,INV_HEADERS.WSSnapshots],[ws,INV_WS_HEADERS]])
   if(sheet.getRange(1,1,1,heads.length).getDisplayValues()[0].join('|')!==heads.join('|'))throw Error('Unexpected snapshot database headers.');
  const s=invVersionedCatalogSheet_(true),catalogStart=s.getLastRow()+1,version=versions.length?Number(versions[0].Version)+1:1;
  const id='WS-'+Utilities.getUuid(),withId=list=>list.map(x=>[id,...x]);
  invWriteConnectedValues_(s,catalogStart,withId(p.productsForWrite),[[1,5],[7,3]]);
  invWriteConnectedValues_(ws,ws.getLastRow()+1,withId(p.balances),[[1,4],[6,2]]);
  const meta=JSON.stringify({kind:INV_WS_UPLOAD_KIND,pipeline:INV_WS_CONNECTED_PIPE,priorId:baselineId,
   catalogStart,catalogCount:p.productsForWrite.length,rows:p.balances.length,rawAt:p.rawAt,fgAt:p.fgAt,
   reason:'Validated latest WS and SPIRITS sources',review:input.review});
  invWriteConnectedValues_(history,history.getLastRow()+1,
   [[id,sessionId,baselineId?'REFRESHED':'ORIGINAL',new Date(),admin.email,p.cutoff,version,'ACTIVE',meta]],[[6,1]]);
  const live=sessions.getRange(index,1,1,9).getValues()[0];
  if(String(live[0])!==sessionId||String(live[2]).trim().toUpperCase()!=='OPEN'||String(live[8]||live[7]||'').trim()!==baselineId)
   throw Error('The session changed before activation. Reload and validate again.');
  const pointer=sessions.getRange(index,baselineId?9:8);
  pointer.setValue(id);SpreadsheetApp.flush();
  if(String(pointer.getValue())!==id)throw Error('Activation could not be verified. Reload the session.');
  let historyWarning='';
  if(baselineId){
   try{
    const oldRow=registered.findIndex(x=>String(x.SnapshotID)===baselineId)+2;
    if(oldRow<2||String(history.getRange(oldRow,1).getValue())!==baselineId)
     throw Error('Prior snapshot row could not be identified.');
    history.getRange(oldRow,8).setValue('SUPERSEDED');SpreadsheetApp.flush();
   }catch(e){
    // The pointer was verified first; the older version is not official even if the cosmetic status could not be updated.
    historyWarning='The new version is official, but the old version’s status marker could not be updated.';
    console.warn(historyWarning+' '+e.message);
   }
  }
  CacheService.getScriptCache().remove('inv_reference_v1');
  return {sessionId,snapshotId:id,version,uploadedAt:new Date().toISOString(),balances:p.balances.length,products:p.productsForWrite.length,historyWarning};
 }finally{lock.releaseLock();}
}
