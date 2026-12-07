/** Read-only comparison of manually archived periods, isolated from active inventory. */
const INV_MONTH_HISTORY_KINDS=['counts','baseline','latest'];
const INV_MONTH_HISTORY={tab:'MonthlyInventoryHistory',label:'monthly inventory',limit:100,summarize:rows=>rows[0]||[]};
const INV_MONTH_HISTORY_MAX_BYTES=2000000,INV_MONTH_HISTORY_MAX_ROWS=10000;
const invHistoryText_=v=>String(v??'').trim();
const invHistoryKey_=v=>invHistoryText_(v).toUpperCase().replace(/[^A-Z0-9]/g,'');
const invHistoryMonth_=v=>typeof v==='string'&&/^20\d{2}-(0[1-9]|1[0-2])$/.test(v);
function invHistoryPriorMonths_(month){
 if(!invHistoryMonth_(month))throw Error('Select the inventory month you are comparing.');
 const [y,m]=month.split('-').map(Number);
 return Array.from({length:6},(_,i)=>{
  const date=new Date(Date.UTC(y,m-2-i,1));
  return date.toISOString().slice(0,7);
 });
}
function invHistoryUnit_(v){
 return ({EA:'Each',EACH:'Each',EACHES:'Each',CASE:'Case',CASES:'Case',CS:'Case',
  BOTTLE:'Bottle',BOTTLES:'Bottle',BTL:'Bottle',LB:'Pounds',LBS:'Pounds',POUND:'Pounds',POUNDS:'Pounds',
  GAL:'Gallons',GALLON:'Gallons',GALLONS:'Gallons',FLUIDOUNCE:'Fluid Ounces',FLUIDOUNCES:'Fluid Ounces',FLOZ:'Fluid Ounces'})[invHistoryKey_(v)]||'';
}
function invHistoryNumber_(v){
 const s=invHistoryText_(v);
 return /^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s)?Number(s.replace(/,/g,'')):NaN;
}
function invHistoryFile_(file){
 const csv=file?.csv;
 if(typeof csv!=='string'||!csv.trim()||csv.length>INV_MONTH_HISTORY_MAX_BYTES)
  throw Error('Choose a UTF-8 CSV smaller than 2 MB.');
 const name=invHistoryText_(file.name).slice(0,160);
 const grid=Utilities.parseCsv(csv.replace(/^\uFEFF/,''));
 if(!grid[0]?.length||grid.length>INV_MONTH_HISTORY_MAX_ROWS+1||grid[0].length>100)
  throw Error('Unexpected CSV size. Include the header and at most 10,000 rows.');
 const header=grid[0].map(invHistoryKey_);
 const column=(aliases,optional=false)=>{
  const found=header.flatMap((x,i)=>aliases.includes(x)?[i]:[]);
  if(found.length>1||(!optional&&!found.length))throw Error('Missing or duplicate column: '+aliases[0]+'.');
  return found[0]??-1;
 };
 return {name,grid,header,column};
}
function invHistoryScope_(){
 const flag=v=>invHistoryText_(v).toUpperCase()==='TRUE';
 const raw=new Set(invReadRawCountingWarehouses_().filter(r=>flag(r.Active)&&flag(r.Counts)&&flag(r.Internal)).map(r=>invHistoryText_(r.WarehouseID)));
 const name=v=>invHistoryText_(v).toUpperCase().replace(/\s+/g,' ');
 const fg=new Set(invReadFinishedGoodsCountingWarehouses_().filter(r=>flag(r.Active)&&flag(r.ApprovedForPlanning)).map(r=>name(r.WarehouseName)));
 return {raw,fg,name};
}
function invHistoryPlanRows_(kind,files,scope,acknowledgeLegacy=false){
 const rows=[],issues=[],ids=new Set(),teams=new Set(),scopes=new Set();let skipped=0,errorCount=0,legacyReviewed=0;
 const addIssue=(file,row,message)=>{errorCount++;if(issues.length<20)issues.push({file,row,message});};
 if(!files.length||files.length>2)throw Error('Choose the CSV files for one historical dataset.');
 const shapes=files.map(f=>f.header.includes('RAWMATERIALID')?'raw':f.header.includes('MASTERID')?'fg':'template');
 if(kind==='counts'&&files.length!==1)throw Error('Select one Inventory Log or Counts template CSV.');
 if(kind!=='counts'&&!(files.length===1&&shapes[0]==='template')&&
    !(files.length===2&&shapes.includes('raw')&&shapes.includes('fg')&&scope))
  throw Error('For a WS snapshot, choose one prepared template CSV or both original WS raw-material and finished-goods CSVs.');
 for(const [i,f] of files.entries()){
  const shape=shapes[i],index=f.column,opt=(...x)=>index(x,true),req=(...x)=>index(x);
  let get;
  if(kind==='counts'){
   const item=req('ITEMID','WSITEMID','PRODUCTID'),qty=req('QTY','QUANTITY'),uom=req('UOM','UNITOFMEASURE','UNITOFMEASUREMENT'),
    team=req('COUNT','TEAM','COUNTTEAM'),loc=req('LOCATION','LOCATIONID'),wh=opt('WAREHOUSE'),bay=opt('BAY'),
    finished=opt('SCRIPTFINISHED'),sourceId=opt('APPINTERNALID','ENTRYID'),status=opt('STATUS'),pack=opt('UNITSPERCASE'),legacy=f.header.includes('APPINTERNALID');
   get=(r,line)=>{
    if(status>=0&&String(r[status]??'').trim()&&String(r[status]).trim().toUpperCase()!=='ACTIVE')
     throw Error('Use active/effective historical count rows only. Do not upload voided or superseded rows.');
    const method=invHistoryKey_(r[uom]);
    if(['EMPTY','NOCOUNT'].includes(method))return [];
    let acknowledged=false;
    if(finished>=0&&!['TRUE','YES','1'].includes(invHistoryKey_(r[finished]))){
     if(legacy&&!invHistoryText_(r[finished])&&acknowledgeLegacy)acknowledged=true;
     else throw Error('Legacy Script Finished is not true. A blank flag can be approved after checking the archived count.');
    }
    const recordId=invHistoryText_(r[sourceId]);
    if(recordId&&ids.has(recordId)){
     if(legacy&&acknowledgeLegacy)acknowledged=true;
     else throw Error('Duplicated count row ID. Older logs can share an ID across lines; verify the archived count before allowing it.');
    }
    if(acknowledged)legacyReviewed++;
    if(recordId)ids.add(recordId);
    const code=invCountCsvTeam_(r[team]),location=invHistoryText_(r[loc]).toUpperCase();
    if(!code||!location)throw Error('Count team (A/B) and location are required.');
    teams.add(code);
    return [[r[item],r[wh],r[bay],location,code,r[uom],r[qty],r[pack],line]];
   };
  }else if(shape==='raw'){
   const item=req('RAWMATERIALID'),warehouseId=req('WAREHOUSEID'),name=opt('WAREHOUSENAME'),qty=req('UNITS','QUANTITY'),
    unit=req('UNITOFMEASURE','UOM'),record=req('ID'),cls=opt('CLASSOFMATERIAL');
   get=(r,line)=>{
    if(!scope.raw.has(invHistoryText_(r[warehouseId]))||
       (cls>=0&&!['PACKAGING','BLENDINGINGREDIENT'].includes(invHistoryKey_(r[cls])))){skipped++;return [];}
    const key='raw:'+invHistoryText_(r[record]);if(key==='raw:'||ids.has(key))throw Error('Missing or duplicate WS raw-material record ID.');
    ids.add(key);
    return [[r[item],invHistoryText_(r[name])||r[warehouseId],'','','',r[unit],r[qty],null,line]];
   };
  }else if(shape==='fg'){
   const item=req('MASTERID'),warehouse=req('WAREHOUSELOCATION'),cases=req('CS'),bottles=req('BTL'),command=req('COMMANDS'),lot=opt('LOTNOYYMMDD');
   get=(r,line)=>{
    if(!scope.fg.has(scope.name(r[warehouse]))){skipped++;return [];}
    const cmd=invHistoryText_(r[command]),key=JSON.stringify(['fg',cmd,r[item],scope.name(r[warehouse]),r[lot]]);
    if(!cmd||ids.has(key))throw Error('Missing or duplicate WS finished-goods balance record.');
    ids.add(key);
    return [[r[item],r[warehouse],'','','','Case',r[cases],null,line],
      [r[item],r[warehouse],'','','','Bottle',r[bottles],null,line]];
   };
  }else{
   const item=req('WSITEMID','ITEMID'),warehouse=req('WAREHOUSE'),qty=req('QUANTITY','QTY'),unit=req('UOM','UNITOFMEASURE','UNITOFMEASUREMENT'),
    loc=opt('LOCATION','LOCATIONID'),bay=opt('BAY'),pack=opt('UNITSPERCASE');
   get=(r,line)=>[[r[item],r[warehouse],r[bay],r[loc],'',r[unit],r[qty],r[pack],line]];
  }
  for(let j=1;j<f.grid.length;j++){
   const r=f.grid[j];if(!r.some(v=>invHistoryText_(v)))continue;
   if(r.length>f.header.length){addIssue(f.name,j+1,'More columns than the header. Check the CSV.');continue;}
   try{
    for(const [item,wh,bay,loc,team,uom,qty,pack] of get(r,j+1)){
     const id=invHistoryText_(item),location=invHistoryText_(loc),warehouse=invHistoryText_(wh),bayName=invHistoryText_(bay);
     if(invInventoryItemExcluded_(id)){skipped++;continue;}
     const unit=invHistoryUnit_(uom),n=invHistoryNumber_(qty),p=invHistoryText_(pack)?invHistoryNumber_(pack):0;
     if(!id||id.length>150||!unit||(!warehouse&&kind!=='counts')||
        [warehouse,bayName,location].some(v=>v.length>150)||!Number.isFinite(n)||Math.abs(n)>Number.MAX_SAFE_INTEGER||
        (kind==='counts'&&n<0)||(['Case','Bottle'].includes(unit)&&!Number.isSafeInteger(n))||
        !Number.isSafeInteger(p)||p<0||p>100000)
      throw Error('Check Item ID, warehouse/location, quantity, UOM, and optional units per case.');
     rows.push([id,warehouse,bayName,location,team,unit,n,p]);
    }
   }catch(e){addIssue(f.name,j+1,e.message||String(e));}
  }
  scopes.add(shape);
 }
 if(!rows.length)addIssue('',0,'No items found in this historical dataset.');
 if(kind==='counts'&&teams.size!==2)addIssue('',0,'The historical count log must contain both count teams.');
 const packByItem=new Map();
 for(const row of rows){
  if(!row[7])continue;
  if(packByItem.has(row[0])&&packByItem.get(row[0])!==row[7])
   throw Error('Conflicting units per case in the same historical dataset for item '+row[0]+'.');
  packByItem.set(row[0],row[7]);
 }
 rows.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
 return {rows,issues,errorCount,skipped,legacyReviewed,scope:[...scopes].includes('raw')?'current-spirits':legacyReviewed?'reviewed-legacy':'as-uploaded'};
}
function invHistoryPrepare_(input){
 const {month,kind,files}=input||{};
 if(!invHistoryMonth_(month)||!INV_MONTH_HISTORY_KINDS.includes(kind)||!Array.isArray(files)||!files.length||files.length>2)
  throw Error('Select a historical month, dataset, and CSV file(s).');
 if(files.reduce((n,f)=>n+(typeof f?.csv==='string'?f.csv.length:0),0)>INV_MONTH_HISTORY_MAX_BYTES)
  throw Error('Combined CSV size cannot exceed 2 MB.');
 const parsed=files.map(invHistoryFile_);
 const rawScope=kind!=='counts'&&parsed.some(f=>f.header.includes('RAWMATERIALID')||f.header.includes('MASTERID'));
 if(rawScope&&input.acknowledgeScope!==true)throw Error('Confirm that original WS exports should use the current SPIRITS warehouse scope.');
 return {month,kind,key:month+'|'+kind,fileNames:parsed.map(f=>f.name||'CSV'),
  ...invHistoryPlanRows_(kind,parsed,rawScope?invHistoryScope_():null,input.acknowledgeLegacy===true)};
}
function invHistoryPack_(stage){
 return invPackReportSnapshot_(stage.month+'-01',[[stage.month,stage.kind,stage.fileNames,stage.scope,stage.rows.length],...stage.rows],null,INV_MONTH_HISTORY.limit);
}
function invHistoryReview_(stage,prev,plan,admin){
 return invProductIndexSha256_(JSON.stringify([admin.email,stage.key,prev?.snapshotId||'',plan.fingerprint]));
}
function apiInventoryAdminPreviewMonthlyHistory(input){
 const admin=invRequireAdmin_(),s=invHistoryPrepare_(input);
 if(s.errorCount)return {ready:false,issues:s.issues,errorCount:s.errorCount};
 const prev=invLatestReportSnapshot_(INV_MONTH_HISTORY,s.key),p=invHistoryPack_(s);
 return {ready:true,rows:s.rows.length,scope:s.scope,skipped:s.skipped,legacyReviewed:s.legacyReviewed,replace:!!prev&&prev.fingerprint!==p.fingerprint,
  review:invHistoryReview_(s,prev,p,admin),month:s.month,kind:s.kind};
}
function apiInventoryAdminSaveMonthlyHistory(input){
 const admin=invRequireAdmin_();
 if(typeof input?.review!=='string'||!/^[a-f0-9]{64}$/.test(input.review))throw Error('Preview this historical dataset first.');
 const s=invHistoryPrepare_(input);
 if(s.errorCount)throw Error('Fix the historical preview errors before saving.');
 const p=invHistoryPack_(s),lock=LockService.getScriptLock();
 if(!lock.tryLock(10000))throw Error('Inventory is busy. Try saving the historical dataset again.');
 try{
  const prev=invLatestReportSnapshot_(INV_MONTH_HISTORY,s.key);
  if(prev?.fingerprint!==p.fingerprint){
   if(input.review!==invHistoryReview_(s,prev,p,admin))throw Error('Historical data or warehouse settings changed. Preview the dataset again.');
   if(prev&&input.replace!==true)throw Error('Confirm replacement of this historical month and dataset.');
  }
  const saved=invStoreReviewedReportSnapshot_(INV_MONTH_HISTORY,s.key,prev,p,admin);
  return {month:s.month,kind:s.kind,rows:s.rows.length,snapshotId:saved.snapshotId};
 }finally{lock.releaseLock();}
}
function invHistoryPick_(sheet,months){
 const desired=new Set(months.flatMap(m=>INV_MONTH_HISTORY_KINDS.map(k=>m+'|'+k))),picked=new Map();
 if(!sheet||sheet.getLastRow()<2)return picked;
 const index=sheet.getRange(2,1,sheet.getLastRow()-1,2).getValues();
 for(let i=index.length-1;i>=0&&desired.size;i--){
  const key=String(index[i][1]);
  if(!desired.delete(key))continue;
  picked.set(key,{row:i+2,snapshotId:String(index[i][0])});
 }
 return picked;
}
function invHistoryAddUnit_(map,unit,n){
 const result=(map[unit]||0)+n;
 if(!Number.isFinite(result)||Math.abs(result)>Number.MAX_SAFE_INTEGER)throw Error('Historical item total is outside the supported range.');
 map[unit]=result;
}
function invHistoryTotals_(rows,counts){
 const unitTotals={},byLocation=new Map(),teams={A:{},B:{}};let packConflict=false;const packs=new Set();
 for(const [,warehouse,bay,location,team,unit,n,pack] of rows){
  if(pack)packs.add(pack);
  const key=JSON.stringify([warehouse,bay,location]),label=[warehouse,bay,location].filter(Boolean).join(' / ');
  if(!byLocation.has(key))byLocation.set(key,{label,warehouse,bay,location,units:{},teams:{A:{},B:{}},seen:new Set()});
  const group=byLocation.get(key);
  if(counts){
   group.seen.add(team);invHistoryAddUnit_(teams[team],unit,n);invHistoryAddUnit_(group.teams[team],unit,n);
  }else{invHistoryAddUnit_(unitTotals,unit,n);invHistoryAddUnit_(group.units,unit,n);}
 }
 const pack=packs.size===1?[...packs][0]:0;
 packConflict=packs.size>1;
 const normalized=v=>{
  if(!pack||!('Case' in v||'Bottle' in v))return v;
  const total=(v.Case||0)*pack+(v.Bottle||0);
  if(!Number.isSafeInteger(total))throw Error('Historical case conversion is outside the supported range.');
  return {...v,Case:Math.trunc(total/pack),Bottle:total%pack};
 };
 const matches=(a,b)=>[...new Set([...Object.keys(a),...Object.keys(b)])].every(u=>Math.abs((a[u]||0)-(b[u]||0))<1e-8);
 const locations=[...byLocation.values()].sort((a,b)=>a.label.localeCompare(b.label,undefined,{numeric:true})).map(g=>{
  if(!counts)return {label:g.label,units:g.units};
  const a=g.seen.has('A')?normalized(g.teams.A):null,b=g.seen.has('B')?normalized(g.teams.B):null;
  return {label:g.label,teamA:a,teamB:b,units:a&&b&&matches(a,b)?a:null};
 });
 const teamA=normalized(teams.A),teamB=normalized(teams.B);
 return counts?{units:locations.length&&locations.every(l=>l.units)?teamA:null,teamA,teamB,packConflict,locations}:
  {units:rows.length?unitTotals:null,locations};
}
function apiInventoryAdminMonthlyItemHistory(input){
 invRequireAdmin_();
 const {sessionId,month,itemId}=input||{};
 invSession_(sessionId);
 if(typeof itemId!=='string'||!itemId||itemId.length>150||invInventoryItemExcluded_(itemId))throw Error('Choose a valid inventory item.');
 const months=invHistoryPriorMonths_(month),sheet=invReportSnapshotSheet_(INV_MONTH_HISTORY,false),
  picked=invHistoryPick_(sheet,months),width=invReportSnapshotHeaders_(INV_MONTH_HISTORY.limit).length;
 let cache;try{cache=CacheService.getScriptCache();}catch(_){}
 return {sessionId,month,itemId,months:months.map(period=>{
  const out={month:period};
  for(const kind of INV_MONTH_HISTORY_KINDS){
   const key=period+'|'+kind,entry=picked.get(key);if(!entry){out[kind]=null;continue;}
   const cacheKey='inventory-month-item:'+invProductIndexSha256_(JSON.stringify([key,entry.snapshotId,itemId]));
   let hit=null;try{hit=cache?.get(cacheKey)||null;}catch(_){}
   if(hit){out[kind]=JSON.parse(hit);continue;}
   const saved=invReportSnapshotDecode_(INV_MONTH_HISTORY,sheet.getRange(entry.row,1,1,width).getValues()[0]);
   if(saved.snapshotId!==entry.snapshotId||saved.sessionId!==key||saved.summary?.[0]!==period||saved.summary?.[1]!==kind)throw Error('A historical dataset could not be verified.');
   const rows=saved.rows.slice(1).filter(v=>v[0]===itemId);
   const data={...invHistoryTotals_(rows,kind==='counts'),sources:saved.summary[2],scope:saved.summary[3],recorded:rows.length>0};
   if(data.locations.length>500){data.locations=data.locations.slice(0,500);data.locationsTruncated=true;}
   out[kind]=data;
   const json=JSON.stringify(data);if(json.length<45000)try{cache?.put(cacheKey,json,300);}catch(_){}
  }
  return out;
 })};
}
