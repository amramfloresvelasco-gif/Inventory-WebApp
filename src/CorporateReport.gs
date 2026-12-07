/** Separate Corporate XLSX, or a zip containing two independently scoped XLSX files. */
function invCorporateSheetRows_(report,extra,tank,barrel,costs){
 const names=new Map(),dry=new Map(),finished=[];
 for(const item of report.items){
  const cls=invCorpClass_(item.materialClass);
  if(!['Packaging','Finished Goods'].includes(cls)||invCorpExcluded_(item.name))continue;
  // Do not silently turn a team mismatch into zero or copy ERP stock into a physical-count row.
  if(!item.teamsMatch||!Number.isFinite(item.physical)||item.physical<0)
   throw Error('Resolve unverified physical counts for proprietary Finished Goods and Packaging before generating Corporate.');
  if(item.physical===0)continue;
  if(cls==='Finished Goods')finished.push([item.name,cls,'Case',item.physical,costs.finished(item.id)]);
  else dry.set(JSON.stringify([item.id,cls,item.unit]),[item.name,cls,item.unit,item.physical,costs.material(item.id,item.unit,true)]);
 }
 for(const [id,name,cls,uom,qty] of extra){
  if(!qty||invCorpExcluded_(name))continue;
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
 const headings=['Item Name','Class of Material','Unit of Measurement','Units (Counts)','Cost'],widths=[54,25,23,20,20];
 return [
  {name:'Finished Goods',headers:headings,widths,costColumn:4,rows:finished.sort(ordered)},
  {name:'Dry and Raw Goods',headers:headings,widths,costColumn:4,rows:[...dry.values()].sort(ordered)},
  {name:'Bulk Spirits',headers:['Internal Spirit Type','Unit of Measurement','Sum of PG','Last Known Cost'],widths:[58,23,19,23],costColumn:3,rows:[...bulk.values()].sort(ordered)},
  {name:'Barrels',headers:barrelHeaders,rows:barrelRows.filter(r=>!invCorpExcluded_(r[nameCol]))}
 ];
}

function invCorporateInputs_(input,both){
 invRequireAdmin_();
 const lock=LockService.getScriptLock();
 if(!lock.tryLock(10000))throw Error('Inventory is busy. Try generating again shortly.');
 try{
  const id=invActiveCatalogSession_(input),session=invSession_(id);
  if(!session.GroundedWSSnapshotID||!session.LatestWSSnapshotID)
   return {ready:false,problems:['Load WS Baseline Inventory and a Latest WS Snapshot in Session.']};
  const report=invReconciliationPreview_(id,true);
  const executive=both?invExecutiveSummaryStateFrom_(id,session,report):null;
  if(executive&&!executive.ready)return executive;
  if(!report.bothTeamsStarted||report.invalid.length||report.locationReadiness?.issues)
   return {ready:false,problems:['Resolve invalid inventory records and verify both count teams in Reconciliation.']};
  const latest=invSplitRegistered_(invRows_('WSSnapshots'),session.LatestWSSnapshotID,id,'WS');
  const tank=invLatestReportSnapshot_(INV_TANK_REPORT,id),barrel=invLatestReportSnapshot_(INV_BARREL_REPORT,id);
  if(!tank||!barrel)return {ready:false,problems:[
   !tank?'Load the Tanks Snapshot for this session.':'',
   !barrel?'Load the full Barrels Snapshot for this session.':''
  ].filter(Boolean)};
  const extras=invCorpReadRaw_(String(latest.SnapshotID),id,invWsVersionMeta_(latest));
  return {ready:true,report,executive,tanks:tank.rows,barrels:barrel.rows,extras};
 }finally{lock.releaseLock();}
}
function apiInventoryAdminDownloadCorporateReport(input){
 const both=input?.both===true;
 const state=invCorporateInputs_(input,both);
 if(!state.ready)return state;
 const tabs=invCorporateSheetRows_(state.report,state.extras,state.tanks,state.barrels,invCorpCogs_(invCorpReadCogs_()));
 const name='Corporate Inventory Report.xlsx';
 const corporate=invInventoryExcelBlob_(invInventoryXlsxParts_(tabs),name);
 if(!both)return invReportDownload_(corporate,name,INV_EXEC_XLSX_MIME);
 const executive=invInventoryExcelBlob_(invExecutiveSummaryXlsxParts_(state.executive.rows),'Executive Inventory Summary.xlsx');
 const bundle='Inventory Reports.zip';
 return invReportDownload_(Utilities.zip([executive,corporate],bundle),bundle,'application/zip');
}
