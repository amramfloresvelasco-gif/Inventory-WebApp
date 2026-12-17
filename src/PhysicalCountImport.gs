/** Admin-only replay of physical count CSVs into an empty, active inventory session. */
const INV_COUNT_IMPORT_MAX_BYTES=1000000;
const INV_COUNT_IMPORT_MAX_ROWS=6000;
function invCountCsvTeam_(v){
 const t=String(v??'').trim().toUpperCase().replace(/[^A-Z0-9]/g,'');
 if(['A','1','COUNTA','COUNT1','1STCOUNT','TEAMA'].includes(t))return 'A';
 if(['B','2','COUNTB','COUNT2','2NDCOUNT','TEAMB'].includes(t))return 'B';
 return '';
}
function invCountCsvPlan_(grid,locations,products,append){
 const normalize=v=>String(v??'').trim().toUpperCase().replace(/[^A-Z0-9]/g,'');
 const value=v=>String(v??'').trim(),safe=v=>v.length<=150&&!/^[=+\-@]/.test(v);
 const cleanHeader=(grid[0]||[]).map(normalize);
 const legacy=['MULTIPLIER','EXTRABOTTLEQTY','SCRIPTFINISHED','APPINTERNALID'].some(h=>cleanHeader.includes(h));
 const legacyMustHave=['SCRIPTFINISHED','APPINTERNALID','MULTIPLIER','EXTRABOTTLEQTY'];
 if(legacy&&legacyMustHave.some(h=>cleanHeader.filter(x=>x===h).length!==1))
  throw Error('Legacy export must contain all original columns. Download the Inventory Log tab, not Summary.');
 const index=(aliases,required=true)=>{
  const found=cleanHeader.flatMap((h,i)=>aliases.includes(h)?[i]:[]);
  if((required&&found.length!==1)||found.length>1)
   throw Error('Missing or duplicate CSV column: '+aliases[0]+'. Download the template or use the original Inventory Log CSV.');
  return found[0]??-1;
 };
 const teamCol=index(['TEAM','COUNT','COUNTTEAM']),locCol=index(['LOCATION','LOCATIONID']),
  itemCol=index(['ITEMID','WSITEMID','PRODUCTID']),qtyCol=index(['QUANTITY','QTY']),
  uomCol=index(['UOM','UNITOFMEASUREMENT']),notesCol=index(['NOTES'],false);
 const scriptCol=legacy?index(['SCRIPTFINISHED']):-1,sourceCol=legacy?index(['APPINTERNALID']):-1,
  extraCol=legacy&&append?index(['EXTRABOTTLEQTY']):-1;
 const byCode=(rows,k,norm)=>{
  const m=new Map();
  for(const r of rows.filter(r=>String(r.Active).toLowerCase()==='true')){
   const key=norm(value(r[k]));
   if(m.has(key))m.set(key,null);else m.set(key,r);
  }
  return m;
 };
 const locs=byCode(locations,'LocationID',v=>v.toUpperCase()),items=byCode(products,'WSItemID',v=>v);
 const seenSource=new Set(),conditions=new Map(),issues=[],rows=[];
 const unresolved=new Map(),mapped=new Map(),destinations=new Map(),looseExpected=new Map(),looseFound=new Set();
 let skippedZeros=0;
 const distinct={A:new Set(),B:new Set()},teamRows={A:0,B:0};
 const headerWidth=cleanHeader.length,decls={'EMPTY':'EMPTY','NOCOUNT':'NO_COUNT'};
 let nonblank=0;
 for(let i=1;i<grid.length;i++){
  const line=grid[i];
  if(!line.some(x=>value(x)))continue;
  nonblank++;
  const error=message=>issues.push({row:i+1,message});
  if(line.length>headerWidth||line.length<=Math.max(teamCol,locCol,itemCol,qtyCol,uomCol)){
   error('Column count does not match the CSV header.');continue;
  }
  if(legacy){
   if(!['TRUE','YES','1'].includes(normalize(line[scriptCol]))){
    error('Legacy Script Finished is not true. Resolve incomplete pallet or loose-bottle entries first.');continue;
   }
   const source=value(line[sourceCol]);
   if(!source||seenSource.has(source)){error('Legacy App_Internal_ID is missing or duplicated.');continue;}
   seenSource.add(source);
  }
  const team=invCountCsvTeam_(line[teamCol]),location=value(line[locCol]),locationKey=location.toUpperCase();
  const replacement=append?.mappings.get(locationKey);
  const locationRow=locs.get(replacement||locationKey);
  const loc=value(locationRow?.LocationID),id=value(line[itemCol]),item=items.get(id);
  const qtyText=value(line[qtyCol]),u=value(line[uomCol]),kind=decls[normalize(u)],notes=value(line[notesCol]);
  const q=/^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)$/.test(qtyText)?Number(qtyText.replace(/,/g,'')):NaN;
  if(!team){error('Count Team must be A / Count 1 or B / Count 2.');continue;}
  if(!Number.isSafeInteger(q)||q<0){error('Quantity must be a nonnegative whole number.');continue;}
  if(append){
   if(kind){error('Bulk add is for item counts only. Handle Empty and No Count in Counts.');continue;}
   if(legacy){
    const bottleKey=JSON.stringify([locationKey,team,id]);
    if(q>0&&['BOTTLE','BOTTLES','BTL'].includes(normalize(u)))looseFound.add(bottleKey);
    if(Number(value(line[extraCol]))>0&&!looseExpected.has(bottleKey))looseExpected.set(bottleKey,i+1);
   }
   if(q===0){skippedZeros++;continue;}
   if(!location||!safe(location)){error('Location is missing or invalid.');continue;}
   if(!locs.get(locationKey)){
    const match=mapped.get(locationKey)||{source:location,rows:0,destination:replacement||''};
    match.rows++;mapped.set(locationKey,match);
    if(!loc||!safe(loc)){unresolved.set(locationKey,match);continue;}
   }else if(replacement){error('Do not remap an already active location: '+location.slice(0,100));continue;}
   const priorSource=destinations.get(loc);
   if(priorSource&&priorSource!==locationKey){error('Two different CSV locations point to '+loc+'. Keep them separate.');continue;}
   destinations.set(loc,locationKey);
  }
  if(!loc||!safe(loc)){error('Unknown, inactive or duplicated Location: '+location.slice(0,100));continue;}
  if(notes.length>480||/^[=+\-@]/.test(notes)){error('Notes are too long or begin with a formula character.');continue;}
  let unit='',method='CSV Import',pack=0;
  if(kind){
   if(q!==0||(id&&!(legacy&&decls[normalize(id)]===kind))){error('EMPTY and NO COUNT must have no Item ID and Quantity 0.');continue;}
   method=kind;
  }else{
   if(invInventoryItemExcluded_(id)){error('Case Label (80439) is excluded from inventory counts. Remove this line from the CSV.');continue;}
   if(!item||!safe(id)){error('Unknown, inactive or duplicated Item ID: '+id.slice(0,100));continue;}
   const cls=String(item.ClassOfMaterial).trim().toLowerCase();
   if(cls==='finished good'){
    pack=Number(item.UnitsPerCase);
    if(!Number.isSafeInteger(pack)||pack<1){error('Item has no verified bottles-per-case conversion.');continue;}
    unit=({'CASE':'Case','CASES':'Case','CS':'Case','BOTTLE':'Bottle','BOTTLES':'Bottle','BTL':'Bottle'})[normalize(u)]||'';
    if(!unit){error('Finished goods must use Case or Bottle.');continue;}
   }else{
    const configured=value(item.DefaultUOM);
    const uom=({EA:'EACH',EACH:'EACH',LB:'POUNDS',LBS:'POUNDS',POUND:'POUNDS',POUNDS:'POUNDS',GAL:'GALLONS',GALLON:'GALLONS',GALLONS:'GALLONS'})[normalize(u)];
    if(!INV_RAW_UOMS.includes(configured)||uom!==normalize(configured)){
     error('Use the product’s configured unit: '+(configured||'none')+'.');continue;
    }
    unit=configured;
   }
  }
  const key=team+'|'+loc,prior=conditions.get(key);
  if(prior&&(kind||prior!=='ITEM')){
   error('This team/location already has a declaration or counted items in the same CSV.');continue;
  }
  conditions.set(key,kind||'ITEM');teamRows[team]++;distinct[team].add(loc);
  rows.push({team,loc,id:kind?'':id,unit,qty:q,method,notes,pack,...(append?{csvRow:i+1}:{})});
 }
 if(!nonblank)issues.push({row:0,message:'No physical count records found.'});
 // One complete replay file, with the actual submissions from each count team.
 if(append){
  for(const k of append.mappings.keys())if(!mapped.has(k))issues.push({row:0,message:'Location mapping is no longer needed or not in this file: '+k});
  for(const [k,row] of looseExpected)if(!looseFound.has(k))issues.push({row,message:'Legacy extra bottles have no positive Bottle row for this item, team, and location. Check the source export.'});
  if(!rows.length&&!unresolved.size&&nonblank)issues.push({row:0,message:'No validated positive item counts to add.'});
 }else for(const team of ['A','B'])if(!teamRows[team])issues.push({row:0,message:'No validated Count '+(team==='A'?'1':'2')+' rows found.'});
 return {rows,issues,source:legacy?'Legacy Inventory Log':'Physical count template',
  ...(append?{skippedZeros,mappingRows:[...mapped.values()],unresolved:unresolved.size}:{}),
  summary:{rows:rows.length,team1:teamRows.A,team2:teamRows.B,locations:new Set([...distinct.A,...distinct.B]).size}};
}
function invPhysicalCountImportPlan_(input){
 if(typeof input?.csv!=='string'||!input.csv.trim()||input.csv.length>INV_COUNT_IMPORT_MAX_BYTES)
  throw Error('Select a UTF-8 physical count CSV no larger than 1 MB.');
 const id=invActiveCatalogSession_(input),session=invSession_(id);
 if(!session.GroundedWSSnapshotID||!session.CatalogSnapshotID)
  throw Error('The new session needs its Product Index and WS Baseline before importing counts.');
 const grid=Utilities.parseCsv(input.csv.replace(/^\uFEFF/,''));
 if(grid.length>INV_COUNT_IMPORT_MAX_ROWS+1||grid.some(r=>r.length>60))
  throw Error('The import supports up to 6,000 rows and 60 columns.');
 const result=invCountCsvPlan_(grid,invRows_('Locations'),invSessionProductRows_(session));
 const digest=result.issues.length?'':invProductIndexSha256_(JSON.stringify([id,result.rows]));
 const review=digest?invProductIndexSha256_(JSON.stringify([id,digest,session.CatalogSnapshotID,session.GroundedWSSnapshotID])):'';
 return {...result,id,digest,review};
}
function invPhysicalCountEntryId_(plan,i){return 'CSV-'+plan.digest.slice(0,40)+'-'+(i+1);}
function invPhysicalCountImportExisting_(plan,existing,permit){
 if(!existing.length)return false;
 const rowsById=new Map(existing.map(row=>[String(row.EntryID),row]));
 if(permit&&existing.length===plan.rows.length&&rowsById.size===existing.length&&plan.rows.every((r,i)=>{
  const x=rowsById.get(invPhysicalCountEntryId_(plan,i));
  return x&&String(x.SessionID)===plan.id&&String(x.Team)===r.team&&String(x.LocationID)===r.loc&&
   String(x.WSItemID)===r.id&&String(x.UOM)===r.unit&&Number(x.Quantity)===r.qty&&
   String(x.EntryMethod)===r.method&&String(x.Notes||'')===invPhysicalCountNote_(r)&&String(x.Status)==='ACTIVE';
 }))return true;
 throw Error('This session already has count activity. Use an empty session for a replay; no data was changed.');
}
function invPhysicalCountNote_(r){return '[CSV replay]'+(r.notes?' '+r.notes:'');}
function apiInventoryAdminPreviewPhysicalCounts(input){
 invRequireAdmin_();
 const plan=invPhysicalCountImportPlan_(input);
 const existing=invRows_('CountEntries').filter(row=>String(row.SessionID)===plan.id);
 const duplicate=plan.review?invPhysicalCountImportExisting_(plan,existing,true):false;
 return {ready:!!plan.review&&!duplicate,alreadyImported:duplicate,review:plan.review,source:plan.source,
  summary:plan.summary,issueCount:plan.issues.length,issues:plan.issues.slice(0,60)};
}
function apiInventoryAdminImportPhysicalCounts(input){
 const admin=invRequireAdmin_();
 if(input?.confirm!=='IMPORT_PHYSICAL_COUNTS'||!/^[a-f0-9]{64}$/.test(input?.review||''))
  throw Error('Preview and confirm the physical count import first.');
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(15000))throw Error('Inventory is busy. Retry the same import.');
 try{
  const plan=invPhysicalCountImportPlan_(input);
  if(!plan.review||plan.review!==input.review)throw Error('The CSV, session, or reference data changed. Preview again.');
  const existing=invRows_('CountEntries').filter(row=>String(row.SessionID)===plan.id);
  if(invPhysicalCountImportExisting_(plan,existing,true))return {duplicate:true,...plan.summary};
  const sheet=invSheet_('CountEntries'),headers=INV_HEADERS.CountEntries,start=sheet.getLastRow()+1;
  if(sheet.getRange(1,1,1,headers.length).getDisplayValues()[0].join('|')!==headers.join('|'))
   throw Error('Unexpected physical count database headers.');
  const at=new Date(),rows=plan.rows.map((r,i)=>[invPhysicalCountEntryId_(plan,i),plan.id,r.team,r.loc,r.id,r.unit,
   r.qty,'',1,admin.email,at,r.method,invPhysicalCountNote_(r),'ACTIVE']);
  invWsNeedRows_(sheet,start+rows.length-1);
  sheet.getRange(start,1,rows.length,6).setNumberFormat('@');
  const range=sheet.getRange(start,1,rows.length,headers.length);
  range.setValues(rows);SpreadsheetApp.flush();
  const actual=range.getValues();
  if(actual.length!==rows.length||!actual.every((r,i)=>JSON.stringify(r)===JSON.stringify(rows[i])))
   throw Error('The import could not be verified. Preview the same CSV before attempting another import.');
  return {duplicate:false,...plan.summary};
 }finally{lock.releaseLock();}
}
