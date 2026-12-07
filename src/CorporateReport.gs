/** Validate and export the Corporate XLSX from two reviewed WS sources. */
// Exclude bulk Water by WS item ID only; water bottles and other materials stay.
function invCorpItemExcluded_(id,name){
 return String(id??'').trim()==='71494'||invCorpExcluded_(name);
}
function invCorporateSheetRows_(report,extra,tank,barrel,costs){
 const names=new Map(),dry=new Map(),finished=[];
 for(const item of report.items){
  const cls=invCorpClass_(item.materialClass);
  if(!['Packaging','Finished Goods'].includes(cls)||invCorpItemExcluded_(item.id,item.name))continue;
  // Do not silently turn a team mismatch into zero or copy ERP stock into a physical-count row.
  if(!item.teamsMatch||!Number.isFinite(item.physical)||item.physical<0)
   throw Error('Resolve unverified physical counts for proprietary Finished Goods and Packaging before generating Corporate.');
  if(item.physical===0)continue;
  if(cls==='Finished Goods')finished.push([item.name,cls,'Case',item.physical,costs.finished(item.id)]);
  else dry.set(JSON.stringify([item.id,cls,item.unit]),[item.name,cls,item.unit,item.physical,costs.material(item.id,item.unit,true)]);
 }
 for(const [id,name,cls,uom,qty] of extra){
  if(!qty||invCorpItemExcluded_(id,name))continue;
  const key=JSON.stringify([id,cls,uom]),prior=dry.get(key);
  if(prior&&prior[0]!==name)throw Error('Conflicting names on a Corporate raw material ID.');
  if(prior)prior[3]+=qty;
  else dry.set(key,[name,cls,uom,qty,costs.material(id,uom)]);
 }
 const bulk=new Map();
 for(const [tankName,ist,,,pg] of tank){
  if(!pg||invCorpExcluded_(tankName)||invCorpExcluded_(ist))continue;
  const type=String(ist).trim().replace(/\s+/g,' '),key=type.toUpperCase();
  const item=bulk.get(key);
  if(item)item[2]+=pg;
  else bulk.set(key,[type,'PG',pg,costs.tankCost(type)]);
 }
 if(!Array.isArray(barrel[0])||!barrel[0].includes('Name'))throw Error('Reload the full Barrels Snapshot before generating Corporate.');
 const [barrelHeaders,...stored]=barrel,nameCol=barrelHeaders.indexOf('Name');
 const barrelRows=stored.map(r=>r[4]);
 if(barrelRows.some(r=>!Array.isArray(r)||r.length!==barrelHeaders.length||!String(r[nameCol]??'').trim()))
  throw Error('A saved barrel is missing its raw record or Name. Check the Barrels Snapshot.');
 const ordered=(a,b)=>a[0].localeCompare(b[0],undefined,{numeric:true,sensitivity:'base'});
 const headings=['Item Name','Class of Material','Unit of Measurement','Units','Cost'],widths=[54,25,23,20,20];
 return [
  {name:'Finished Goods',headers:headings,widths,costColumn:4,rows:finished.sort(ordered)},
  {name:'Dry and Raw Goods',headers:headings,widths,costColumn:4,rows:[...dry.values()].sort(ordered)},
  {name:'Bulk Spirits',headers:['Internal Spirit Type','Unit of Measurement','Sum of PG','Last Known Cost'],widths:[58,23,19,23],costColumn:3,rows:[...bulk.values()].sort(ordered)},
  {name:'Barrels',headers:barrelHeaders,rows:barrelRows.filter(r=>!invCorpExcluded_(r[nameCol]))}
 ];
}

function invCorporateInputs_(input,{includeExecutive=false,captureArchive=null}={}){
 const user=invRequireAdmin_(),id=invActiveCatalogSession_(input);
 const fields=['barrelReview','tankReview'];
 if(fields.some(k=>typeof input?.[k]!=='string'||!/^[0-9a-f]{64}$/.test(input[k])))
  return {ready:false,problems:['Preview both Barrels and Tanks before generating the Corporate workbook.']};
 // Capture the source bytes before picking up the script lock. Under the lock, verify
 // both captured payloads and session links together before storing either source.
 const captures=[INV_BARREL_REPORT,INV_TANK_REPORT].map((config,i)=>({config,key:fields[i],plan:config.read()}));
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(10000))throw Error('Inventory is busy. Try generating again shortly.');
 try{
  if(invActiveCatalogSession_(input)!==id)throw Error('The active inventory session changed. Preview both snapshots again.');
  const session=invSession_(id);
  if(!session.GroundedWSSnapshotID||!session.LatestWSSnapshotID)
   return {ready:false,problems:['Load WS Baseline Inventory and a Latest WS Snapshot in Session.']};
  for(const capture of captures){
   const {config,key,plan}=capture;
   capture.previous=invLatestReportSnapshot_(config,id);
   if(input[key]!==invReportSnapshotReview_(config,id,capture.previous,plan))
    return {ready:false,previewAgain:true,problems:['The '+config.label+' source or saved snapshot changed. Preview both snapshots again.']};
  }
  const report=invReconciliationPreview_(id,true);
  const executive=includeExecutive?invExecutiveSummaryStateFrom_(id,session,report):null;
  if(executive&&!executive.ready)return executive;
  if(!report.bothTeamsStarted||report.invalid.length||report.locationReadiness?.issues)
   return {ready:false,problems:['Resolve invalid inventory records and verify both count teams in Reconciliation.']};
  if(report.items.some(item=>['Packaging','Finished Goods'].includes(invCorpClass_(item.materialClass))&&
    !invCorpItemExcluded_(item.id,item.name)&&(!item.teamsMatch||!Number.isFinite(item.physical)||item.physical<0)))
   return {ready:false,problems:['Resolve unverified physical counts for proprietary Finished Goods and Packaging before generating Corporate.']};
  const latest=invSplitRegistered_(invRows_('WSSnapshots'),session.LatestWSSnapshotID,id,'WS');
  const extras=invCorpReadRaw_(String(latest.SnapshotID),id,invWsVersionMeta_(latest));
  const saved=[],reviews={};
  for(const {config,key,plan,previous} of captures){
   try{
    const snapshot=invStoreReviewedReportSnapshot_(config,id,previous,plan,user);
    saved.push(snapshot);
    reviews[key]=invReportSnapshotReview_(config,id,snapshot,plan);
   }catch(_){
    const detail=saved.length?' The barrels snapshot was verified before the tanks save failed.':'';
    return {ready:false,previewAgain:true,problems:['Could not verify the '+config.label+' snapshot save.'+detail+
      ' No workbook was generated. Earlier copies remain available; preview both again before retrying.']};
   }
  }
  const [barrelSnapshot,tankSnapshot]=saved;
  const archive=captureArchive?captureArchive({session,report,executive,tankSnapshot,barrelSnapshot,extras}):null;
  return {ready:true,report,executive,tanks:tankSnapshot.rows,barrels:barrelSnapshot.rows,extras,
    barrelSnapshot,tankSnapshot,archive,reviews};
 }finally{lock.releaseLock();}
}

function invCorporateWorkbook_(state,filename='Corporate Inventory Report.xlsx'){
 const tabs=invCorporateSheetRows_(state.report,state.extras,state.tanks,state.barrels,invCorpCogs_(invCorpReadCogs_()));
 return {blob:invInventoryExcelBlob_(invInventoryXlsxParts_(tabs),filename),tabs,filename};
}
function apiInventoryAdminDownloadCorporateReport(input){
 const state=invCorporateInputs_(input);
 if(!state.ready)return state;
 try{
  const {blob,filename}=invCorporateWorkbook_(state);
  return {...invReportDownload_(blob,filename,INV_EXEC_XLSX_MIME),reviews:state.reviews,
   tankReceipt:invReportSnapshotReceipt_(state.tankSnapshot),barrelReceipt:invReportSnapshotReceipt_(state.barrelSnapshot)};
 }catch(error){
  return {ready:false,reviews:state.reviews,problems:[error?.message||String(error)]};
 }
}
